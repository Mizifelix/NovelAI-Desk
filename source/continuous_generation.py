"""User-started, finite image sequences; saved records never contain credentials."""
import copy
import hashlib
import io
import json
import secrets
import threading

from PIL import Image, ImageOps

from chat_sessions import workspace_key, validate_workspace
from ai_attachments import _clean_image, decode_attachment, MAX_BYTES
from ai_providers import LOCAL_CLI
from app import normalize_generation_size
from chatgpt_client import response_schema, parse_prompt_reply
from precise_reference import MAX_REFERENCE_BYTES, REFERENCE_POINTS, ReferenceImages, supports_precise_reference
from prompt_core import compose_prompt_cores, validate_core_change
from send_filter_settings import (FILTER_FIELDS, load_send_filter, load_workspace_send_filters, validate_send_filter,
                                  filter_outbound_context, has_outbound_protection, filter_outbound_history, prepare_outbound_payload)


MAX_CONTINUOUS_COUNT = 50
SOURCE_RUNS_KEY = 'continuous_source_runs_v1'
ANCHOR_RULES = (
    '把起点人物的身份、姓名和编号（char1 对应数字 id=1，依此类推）作为全局锚点，不能串角或交换编号。'
    '逐镜保持发型、发色、瞳色、体型、关键服饰与配色一致；沿用原画师串及权重、画风、媒介、色调与光影基调。'
    '主要改变动作姿态、神情、机位、景别、构图与场景。禁止无故更换画师、画风、发色、瞳色或主要服饰；'
    '仅当剧情或分镜明确要求换装、转场等变化时调整对应特征，后续镜头延续变化后的状态。'
)


def clean_initial_draft(draft):
    clean = copy.deepcopy(draft)
    if isinstance(clean, dict):
        clean.pop('request', None)
        clean.pop('image_edit', None)
        # 绝不继承编辑器或上一次生图的参考。仅 _submit_frame 可按确认的报价附图。
        clean['precise_references'] = []
    return clean


def snapshot_continuous_meta(snapshot):
    if not isinstance(snapshot, dict):
        return None
    cg = snapshot.get('continuous_generation')
    if not isinstance(cg, dict) or not isinstance(cg.get('run_id'), str) or not cg['run_id']:
        return None
    mode = cg.get('mode', 'continuous')
    frame = cg.get('frame')
    total = cg.get('total')
    if type(frame) is not int or frame < 1 or type(total) is not int or total < 1:
        return None
    return {
        'run_id': cg['run_id'],
        'mode': mode if mode in ('continuous', 'novel') else 'continuous',
        'frame': frame,
        'total': total,
        'instruction': cg.get('instruction', '') if isinstance(cg.get('instruction'), str) else '',
        'initial_source_id': cg.get('initial_source_id') if isinstance(cg.get('initial_source_id'), str) else None,
        'is_first': frame == 1,
    }


def validate_config(value):
    if not isinstance(value, dict):
        raise ValueError('连续出图设置不完整')
    if 'auto_count' in value and type(value['auto_count']) is not bool:
        raise ValueError('AI 决定张数须为开关')
    if 'precise_ref_mode' in value and value['precise_ref_mode'] not in ('off', 'previous', 'initial'):
        raise ValueError('生图精确参考配置无效')
    if 'image_auto_disabled' in value and (value['image_auto_disabled'] is not True or value.get('use_image') is not False):
        raise ValueError('仅纯文本模型暂停看图时可保留看图偏好')
    keys = set(value) - {'auto_count', 'precise_ref_mode', 'image_auto_disabled'}
    mode = value.get('mode', 'continuous')
    if mode == 'novel':
        fields = {'mode', 'novel_text', 'guidance', 'count', 'use_image', 'use_prompt'}
        if keys != fields:
            raise ValueError('小说生图设置不完整')
        if not isinstance(value['novel_text'], str) or not value['novel_text'].strip():
            raise ValueError('请先粘贴小说文本')
        if not isinstance(value['guidance'], str):
            raise ValueError('画面补充说明须为文字')
        if type(value['count']) is not int or not 1 <= value['count'] <= MAX_CONTINUOUS_COUNT:
            raise ValueError(f'小说生图总张数须为 1–{MAX_CONTINUOUS_COUNT}')
        if any(type(value[k]) is not bool for k in ('use_image', 'use_prompt')):
            raise ValueError('图片与提示词参考须分别勾选')
        cleaned = copy.deepcopy(value)
        cleaned.setdefault('precise_ref_mode', 'off')
        return cleaned
    if mode != 'continuous':
        raise ValueError('不支持的生图模式')
    base_fields = {'opening', 'ending', 'nodes', 'count', 'use_image', 'use_prompt'}
    if keys not in (base_fields, base_fields | {'mode'}):
        raise ValueError('连续出图设置不完整')
    if any(not isinstance(value[k], str) for k in ('opening', 'ending', 'nodes')):
        raise ValueError('开头、结尾和节点须为文字')
    if not value['opening'].strip() or not value['ending'].strip():
        raise ValueError('请填写开头与结尾')
    if type(value['count']) is not int or not 2 <= value['count'] <= MAX_CONTINUOUS_COUNT:
        raise ValueError(f'连续出图总张数须为 2–{MAX_CONTINUOUS_COUNT}，包含开头与结尾')
    if any(type(value[k]) is not bool for k in ('use_image', 'use_prompt')):
        raise ValueError('图片与提示词参考须分别勾选')
    cleaned = copy.deepcopy(value)
    cleaned.setdefault('precise_ref_mode', 'off')
    return cleaned


def validate_steps(steps, count):
    if not isinstance(steps, list) or len(steps) != count:
        raise ValueError('分镜数量与总张数不一致，请重新规划或补齐')
    if any(not isinstance(s, str) or not s.strip() for s in steps):
        raise ValueError('每张分镜都需要具体内容')
    return [s.strip() for s in steps]


def editable_plan(result, count, *, auto_minimum=None):
    steps = result.get('steps') if isinstance(result, dict) else None
    if not isinstance(steps, list):
        raise ValueError('AI 没有返回分镜列表，未开始生图')
    if auto_minimum is not None:
        if not auto_minimum <= len(steps) <= count:
            raise ValueError(f'AI 决定的分镜数量须为 {auto_minimum}–{count} 张，未开始生图')
        count = len(steps)
    elif len(steps) > count:
        raise ValueError('AI 返回的分镜超过设定张数，未开始生图')
    return [step.strip() if isinstance(step, str) else '' for step in steps] + [''] * (count - len(steps))


def frame_context(draft, include_prompts):
    full = compose_prompt_cores(draft)
    fields = lambda owner: {k: owner[k] if include_prompts else '' for k in ('positive', 'negative')}
    return {**fields(full), 'characters': [dict(id=i + 1, name=c['name'], **fields(c)) for i, c in enumerate(full['characters'])],
            'readonly': {'style': {'positive': '', 'negative': ''}, 'characters': [{'positive': '', 'negative': ''} for _ in full['characters']], 'basis': None},
            'character_limit': 22 if draft['model'].startswith('nai-diffusion-5-') else 6}


class _SequenceStopped(ValueError):
    """A requested stop, not a failed plan or frame."""


class SourceImageUnavailable(ValueError):
    """Lineage lookup failed before queuing or submitting a request."""


def resumable(run):
    return run['status'] in ('stopped', 'error') and 0 < len(run.get('completed', [])) < len(run['steps'])


class ContinuousGeneration:
    def __init__(self, api):
        self.api = api
        self.lock = threading.RLock()
        self.runs = {}

    def _last_prefix(self, mode):
        if mode == 'novel':
            return 'novel_last_run:'
        if mode == 'continuous':
            return 'continuous_last_run:'
        raise ValueError('不支持的生图模式')

    @staticmethod
    def _public(run):
        # The profile snapshot and NovelAI token stay in memory only.
        return {k: copy.deepcopy(run[k]) for k in (
            'id', 'config', 'steps', 'count_reason', 'status', 'completed', 'pending', 'error',
            'model', 'pid', 'workspace_id', 'outbound', 'initial_source_id', 'initial_draft', 'skills', 'notice'
        )}

    def _save(self, run):
        public = self._public(run)
        mode = run['config'].get('mode', 'continuous')
        record = public.copy()
        if resumable(run):
            # One atomic record for the last committed frame and its original send rules.
            # Never persist credentials, command paths, pending requests or cost approval.
            record['_checkpoint'] = dict(draft=clean_initial_draft(run['draft']), filter=run['filter'],
                                         reasoning=run['options'])
        self.api._store.put('continuous_run:' + run['id'], record)
        self.api._store.put(workspace_key(self._last_prefix(mode), run['workspace_id'], run['pid']), run['id'])
        if run.get('initial_source_id') and run.get('steps'):
            roots = self.api._store.get(SOURCE_RUNS_KEY, {})
            if not isinstance(roots, dict):
                roots = {}
            roots[run['initial_source_id']] = {
                'run_id': run['id'],
                'mode': mode,
                'count': run['config']['count'],
                'completed_count': len(run['completed']),
                'status': run['status'],
            }
            self.api._store.put(SOURCE_RUNS_KEY, roots)
        return public

    def _existing_images(self, ids):
        ordered = [iid for iid in dict.fromkeys(ids) if isinstance(iid, str) and iid]
        if not ordered or not hasattr(self.api._store, 'run'):
            return None
        placeholders = ','.join('?' for _ in ordered)
        rows = self.api._store.run(f'SELECT id, title, filename FROM images WHERE id IN ({placeholders})', tuple(ordered))
        return {row['id']: row for row in rows}

    def run_details(self, rid):
        if not isinstance(rid, str) or not rid:
            return None
        # Image lookups may already own Store.lock. Never take the run lock
        # here: mutations publish a detached public snapshot in _save.
        public = self.api._store.get('continuous_run:' + rid, None)
        if not isinstance(public, dict):
            return None
        public.pop('_checkpoint', None)
        public['series'] = self.series_summary(public)
        return public

    def series_summary(self, run):
        if not isinstance(run, dict):
            return None
        mode = run.get('config', {}).get('mode', 'continuous')
        ids = []
        if run.get('initial_source_id'):
            ids.append(run['initial_source_id'])
        for entry in run.get('completed', []):
            ids.extend(entry.get('ids', []))
        existing = self._existing_images(ids)
        frames = []
        for entry in run.get('completed', []):
            frame_ids = [iid for iid in entry.get('ids', []) if isinstance(iid, str) and iid]
            iid = frame_ids[0] if frame_ids else None
            present = True if (iid and existing is None) else (iid in existing if iid else False)
            frames.append({
                'frame': entry.get('frame'),
                'id': iid,
                'present': present,
                'title': existing[iid]['title'] if existing and present else '',
                'instruction': entry.get('instruction', ''),
            })
        root_id = run.get('initial_source_id')
        root_present = bool(root_id) and (True if existing is None else root_id in existing)
        return {
            'run_id': run.get('id'),
            'mode': mode if mode in ('continuous', 'novel') else 'continuous',
            'status': run.get('status', ''),
            'count': run.get('config', {}).get('count', len(run.get('steps', []))),
            'completed_count': len(frames),
            'initial_source_id': root_id,
            'initial_source_present': root_present,
            'initial_source_title': existing[root_id]['title'] if existing and root_present else '',
            'frames': frames,
            'has_steps': bool(run.get('steps')) and len(run.get('steps', [])) == run.get('config', {}).get('count'),
            'error': run.get('error', ''),
        }

    def image_series(self, image_id, snapshot=None):
        cg = snapshot_continuous_meta(snapshot)
        roots = self.api._store.get(SOURCE_RUNS_KEY, {})
        root_info = roots.get(image_id) if isinstance(roots, dict) else None
        target_rid = None
        if isinstance(root_info, dict) and isinstance(root_info.get('run_id'), str):
            target_rid = root_info['run_id']
        elif cg:
            target_rid = cg['run_id']
        series = None
        if target_rid:
            details = self.run_details(target_rid)
            if details:
                series = details.get('series')
        return cg, root_info, series

    def last(self, workspace_id=None, pid=None, mode='continuous'):
        prefix = self._last_prefix(mode)
        key = prefix[:-1] if workspace_id is None else workspace_key(prefix, workspace_id, pid)
        rid = self.api._store.get(key, None)
        saved = self.api._store.get('continuous_run:' + rid, None) if rid else None
        if saved:
            saved.pop('_checkpoint', None)
        return saved

    def create(self, config, selection, draft, settings, source_id, skills=None):
        run = self._new_run(config, selection, draft, settings, source_id, skills)
        with self.lock:
            self.runs[run['id']] = run
            return self._save(run)

    def _new_run(self, config, selection, draft, settings, source_id, skills):
        from ai_skills import normalize_selection
        config = validate_config(config)
        workspace_id = validate_workspace(selection['workspace_id'])
        if workspace_id is None:
            raise ValueError('连续出图需要绑定图片工作区')
        skills = normalize_selection([] if skills is None else skills, getattr(self.api, '_store', None))
        pid = selection['pid']
        if pid == 'chatgpt':
            raise ValueError('分镜请选择本机 Codex、本机 Antigravity 或已保存的 API；此入口暂不使用 ChatGPT 订阅登录')
        if not isinstance(selection['model'], str) or not selection['model'].strip():
            raise ValueError('请选择分镜模型')
        if 'workflow' in draft:
            raise ValueError('请在普通图片工作区启动连续出图，原分镜工作流保持独立')
        if source_id is not None and (not isinstance(source_id, str) or not source_id):
            raise ValueError('来源图片标识无效')
        if config['precise_ref_mode'] != 'off' and not supports_precise_reference(draft['model']):
            raise ValueError('生图带参考仅支持 NovelAI V4.5 / V5')
        if config['precise_ref_mode'] == 'initial':
            self._require_reference(source_id, '首图')
        settings = validate_send_filter(settings)
        if config['use_image'] and self.api._ai.image_input_support(pid, selection['model']) is False:
            label = '接入当前图（看图）' if config.get('mode') == 'novel' else '上一张图片'
            raise ValueError(f'当前模型不支持图片：请换看图模型，或取消“{label}”')
        if pid in LOCAL_CLI:
            from ai_model_options import DEFAULT, validate_options
            from ai_providers import _agy_exe, _agy_model_slug, _research_codex_exe
            model, reasoning = selection['model'], selection['reasoning']
            caps = self.api._ai.model_options(pid, model)
            options = validate_options(caps, DEFAULT if reasoning == {} else reasoning, pid, model)
            profile = None
            if pid == 'local_agy':
                exe, cli_model = _agy_exe(), _agy_model_slug(model, options)
            else:
                exe, cli_model = _research_codex_exe(), model
        else:
            with self.api._ai.lock:
                profile = copy.deepcopy(self.api._ai._profile(pid))
                options = self.api._ai._selected_options(pid, selection['model'], selection['reasoning'])
        draft = clean_initial_draft(normalize_generation_size(draft))
        run = dict(id=secrets.token_hex(16), config=config, steps=[], count_reason='', status='created', completed=[], pending=None, error='',
                   pid=pid, workspace_id=workspace_id, model=selection['model'], profile=profile, options=copy.deepcopy(options),
                   draft=copy.deepcopy(draft), initial_draft=clean_initial_draft(draft), initial_source_id=source_id,
                   filter=settings, source_id=source_id, skills=skills,
                   stopped=False, seed=draft['seed'], generation_request=None, outbound=None, notice='')
        if pid in LOCAL_CLI:
            run.update(cli_exe=exe, cli_model=cli_model)
        return run

    def _load_run(self, rid):
        with self.lock:
            if rid in self.runs:
                return self.runs[rid]
        saved = self.api._store.get('continuous_run:' + rid, None)
        if not saved or saved['id'] != rid or not resumable(saved):
            raise ValueError('没有可继续的剩余分镜')
        checkpoint = saved.pop('_checkpoint', None)
        if checkpoint is None:
            # Pre-2.0.103 records have no private draft. Use the last generated
            # snapshot when available, never another image's current editor.
            store = self.api._store
            draft = saved['initial_draft']
            for entry in reversed(saved['completed']):
                rows = store.run('SELECT snapshot FROM images WHERE id=?', (entry['ids'][0],))
                if rows:
                    frame = json.loads(rows[0]['snapshot'])
                    if frame.get('continuous_generation', {}).get('run_id') == rid:
                        draft = clean_initial_draft(frame)
                        break
            settings = load_send_filter(store)
            local = load_workspace_send_filters(store).get(saved['workspace_id'])
            if settings['enabled'] and local and local['enabled']:
                for field in FILTER_FIELDS:
                    settings[field] = '\n'.join(filter(None, (settings[field], local[field])))
            checkpoint = dict(draft=draft, filter=settings, reasoning={})
        selection = dict(pid=saved['pid'], model=saved['model'], workspace_id=saved['workspace_id'],
                         reasoning=checkpoint['reasoning'])
        # Rebind the saved connection by ID outside the run lock, not the current UI selection.
        run = self._new_run(saved['config'], selection, saved['initial_draft'], checkpoint['filter'],
                            saved['initial_source_id'], saved['skills'])
        run.update(saved, config=run['config'], initial_draft=run['initial_draft'], draft=clean_initial_draft(checkpoint['draft']),
                   stopped=True, source_id=saved['completed'][-1]['ids'][0])
        with self.lock:
            return self.runs.setdefault(rid, run)

    def _transition(self, rid, expected, status):
        run = self.runs[rid]
        if run['stopped'] or run['status'] != expected:
            raise ValueError('连续任务已停止或状态已变化；不会重复提交')
        run['status'] = status
        return run

    def _claim(self, rid, expected, status):
        with self.lock:
            run = self._transition(rid, expected, status)
            self._save(run)
            return run

    def _failed(self, run, error):
        with self.lock:
            run['generation_request'] = None
            if isinstance(error, _SequenceStopped):
                run['status'] = 'stopped'
            else:
                run['status'] = 'error'
                run['error'] = str(error)
            run['stopped'] = True
            self._save(run)

    @staticmethod
    def _sources(run):
        ids = [iid for frame in reversed(run.get('completed', [])) for iid in frame['ids']]
        initial = run.get('initial_source_id', run.get('source_id'))
        if initial:
            ids.append(initial)
        return ids

    def _image(self, ids, read=False):
        if not ids or not ids[0]:
            return None, None
        store = self.api._store
        # A gallery move cannot split the row lookup and file read. Check
        # headers here, but decode pixels, hash and send outside Store.lock.
        with store.lock:
            rows = self._existing_images(ids)
            if rows is None:
                return ids[0], None
            for iid in ids:
                if iid not in rows:
                    continue
                try:
                    path = store.image_paths(rows[iid])['image.png']
                    if not path.is_file() or not 0 < path.stat().st_size <= MAX_REFERENCE_BYTES:
                        continue
                    with Image.open(path) as image:
                        if image.format not in ('PNG', 'JPEG', 'WEBP'):
                            continue
                        if read:
                            image.verify()
                    return iid, path.read_bytes() if read else None
                except (OSError, SyntaxError, Image.DecompressionBombError):
                    continue  # Missing, unreadable or damaged original.
        return None, None

    def _require_reference(self, image_id, label):
        # 和 AI 看图、血缘记录不同，付费参考不能回退到另一张图。
        _, data = self._image([image_id], True)
        if data is None:
            raise ValueError(f'{label}不可用，无法使用精确参考，请检查原图或关闭“生图带参考”')
        return data

    def _source(self, run, read=False):
        ids = self._sources(run)
        source_id, data = self._image(ids, read)
        run['source_id'] = source_id
        if ids and source_id != ids[0]:
            run['notice'] = ('上一张图不可用，已改用最近可用的图片。' if source_id else
                             '来源图不可用，已跳过附图，按分镜和可用提示词继续。')
        return data

    def _attachments(self, run):
        data = self._source(run, run['config']['use_image'])
        if data is None:
            return []
        if len(data) > MAX_BYTES:
            run['notice'] = '上一张图片超过附件大小限制，已跳过看图，按分镜继续。'
            return []
        attachment = decode_attachment('frame.png', data)
        attachment['id'] = 'continuous-image:' + run['source_id']
        # Gallery PNGs contain the full editor snapshot, not just the selected prompts.
        return [dict(_clean_image(attachment), name='上一张实际图片')]

    def _complete(self, run, instructions, message, schema):
        from ai_skills import instructions as skill_instructions
        def progress(kind, value=None):
            if kind == 'outbound':
                with self.lock:
                    run['outbound'] = copy.deepcopy(value)
                    self._save(run)
        instructions += skill_instructions(run['skills'], getattr(self.api, '_store', None), strict=False)
        history = filter_outbound_history([{'role': 'user', 'content': message, 'attachments': self._attachments(run)}], run['filter'])
        if run.get('stopped'):
            raise _SequenceStopped('连续任务已停止')
        if run['pid'] in LOCAL_CLI:
            from ai_providers import _call_with_cancel, _research_codex, _run_agy

            def check():
                if run['stopped'] or getattr(self.api, '_research_closing', False):
                    raise _SequenceStopped('连续任务已停止')

            check()
            # Review the exact text sent to the CLI. Keep image data and the executable out of saved records.
            payload, audit = prepare_outbound_payload({'messages': history}, run['filter'])
            request = payload['messages'][0]
            audit['image_count'] = len(request['attachments'])
            packet = [run['cli_model'], run['options'], instructions, schema, request]
            audit['payload_sha256'] = hashlib.sha256(json.dumps(packet, ensure_ascii=False).encode()).hexdigest()
            progress('outbound', {**audit, 'stage': 'prepared'})
            complete = _run_agy if run['pid'] == 'local_agy' else _research_codex
            answer = _call_with_cancel(complete, run['cli_exe'], run['cli_model'], instructions, request,
                                       schema, run['options'], cancel_check=check)
            progress('outbound', {**audit, 'stage': 'response_received'})
            return answer
        return self.api._ai._complete(run['profile'], run['model'], instructions, history, schema,
                                      run['options'], progress, retry_incomplete=False, send_filter=run['filter'])

    def plan(self, rid):
        run = self._claim(rid, 'created', 'planning')
        try:
            requirements = run['config'].copy()
            requirements.pop('precise_ref_mode', None)
            requirements.pop('image_auto_disabled', None)
            mode = requirements.get('mode', 'continuous')
            automatic = requirements.get('auto_count', False)
            if automatic:
                # The manual slider is not a hint, floor or target for the AI.
                del requirements['count']
                minimum, maximum = (1 if mode == 'novel' else 2), MAX_CONTINUOUS_COUNT
                count_rule = (
                    f'自行决定 {minimum}–{maximum} 张，选能讲清情节且转场自然的最少镜数。'
                    '依场景转换、关键动作、情绪转折和构图变化取舍；同一瞬间能表达的细节合并，因果或空间跳跃才补过渡。'
                    '不按字数、段落平均切分，不为凑数重复镜头。用 count_reason 一句简短中文说明取舍依据。'
                )
            else:
                minimum = maximum = requirements['count']
                count_rule = f'严格规划 {maximum} 张。镜数有限时优先保留转折，镜数充裕时细分动作和反应，避免重复画面。'
            properties = {'steps': {'type': 'array', 'items': {'type': 'string'}, 'minItems': minimum, 'maxItems': maximum}}
            if automatic:
                properties['count_reason'] = {'type': 'string'}
            schema = {'type': 'json_schema', 'name': 'novel_plan' if mode == 'novel' else 'continuous_plan', 'strict': True,
                      'schema': {'type': 'object', 'properties': properties, 'required': list(properties), 'additionalProperties': False}}
            data = {'requirements': requirements, 'starting_context': filter_outbound_context(frame_context(run['draft'], requirements['use_prompt']), run['filter'])}
            if mode == 'novel':
                instructions = (
                    '按 novel_text 的叙事顺序与 guidance 补充要求规划小说插图，不改写人物关系、事件或结局。'
                    '单张提炼最有代表性的一幕，多张突出不同的关键变化。把心理和对白转成可见的神态、动作或环境线索。'
                )
            else:
                instructions = (
                    '规划连续图片分镜，总张数包含首尾。首张呈现 opening，按顺序经过 nodes，最后一张才达成 ending。'
                    '承接上一幕的动作和物件状态，以可见的进展连接首尾，不要提前进入结局。'
                )
            instructions += count_rule + ANCHOR_RULES + (
                '以 starting_context 和所附图片为起点，保持画风、人物编号与外观、空间方向和光线连贯，无名角色不必先确认身份。'
                'steps 每项是可独立绘制的非空中文短句，只定格一个瞬间：写清场景、人物站位、动作神态和景别视角。'
                '每镜有明确视觉重点，避免同镜拼接多个时刻、镜头序号或占位符。只返回符合 schema 的 JSON。'
            )
            result = self._complete(run, instructions, json.dumps(data, ensure_ascii=False), schema)
            steps = editable_plan(result, maximum, auto_minimum=minimum if automatic else None)
            if automatic:
                reason = result.get('count_reason')
                if not isinstance(reason, str) or not reason.strip():
                    raise ValueError('AI 未说明张数选择依据，未开始生图')
            with self.lock:
                if automatic:
                    run['config']['count'] = len(steps)
                    run['count_reason'] = reason.strip()
                run['steps'] = steps
                run['status'] = 'stopped' if run['stopped'] else 'planned'
                return self._save(run)
        except Exception as error:
            self._failed(run, error)
            raise

    def apply_steps(self, rid, steps):
        run = self._claim(rid, 'created', 'planning')
        try:
            validated = validate_steps(steps, run['config']['count'])
            with self.lock:
                if run['config'].get('auto_count'):
                    run['count_reason'] = '沿用已有分镜'
                run['steps'] = validated
                run['status'] = 'stopped' if run['stopped'] else 'planned'
                return self._save(run)
        except Exception as error:
            self._failed(run, error)
            raise

    def quote(self, rid):
        run = self._load_run(rid)
        with self.lock:
            if run['status'] != 'planned' and not resumable(run):
                raise ValueError('请先生成分镜计划')
            run['approval'] = None
            status = run['status']
            offset, total = len(run['completed']), len(run['steps'])
            remaining = total - offset
            draft = dict(clean_initial_draft(run['draft']), count=remaining)
            mode = run['config']['precise_ref_mode']
            previous = run['completed'][-1]['ids'][0] if offset else None
        ref_from = total
        if mode == 'initial':
            self._require_reference(run['initial_source_id'], '首图')
            ref_from = 0
        elif mode == 'previous':
            # 第一镜不把起点图当上一镜。续跑时上一镜若已删除，也先生成一张纯文图。
            ref_from = offset if previous and self._image([previous], True)[1] else offset + 1
        token = self.api._token()
        quote = self.api.quote_cost(draft, True, token)
        base = quote['per_image']
        frames = total - max(offset, ref_from)
        limit = base + (REFERENCE_POINTS if frames else 0)
        quote.update(base_per_image=base, precise_frames=frames, ref_from=ref_from, max_cost=limit)
        if frames:
            label = '上一张' if mode == 'previous' else '首图'
            cost = quote['total'] + frames * REFERENCE_POINTS
            quote.update(per_image=limit, total=cost, after=quote['balance'] - cost, affordable=quote['balance'] >= cost,
                         reference_count=1, reference_cost_per_image=REFERENCE_POINTS,
                         paid_per_image=quote['paid_per_image'] + REFERENCE_POINTS,
                         reason=f"{quote['reason']} · {label}精确参考 {frames} 次 × {REFERENCE_POINTS} 点")
            if base == 0:
                quote['mode'] = 'reference'
        with self.lock:
            if run['status'] != status or len(run['completed']) != offset:
                raise ValueError('任务进度已变化，请重新确认费用')
            if quote['affordable']:
                run['approval'] = dict(token=token, max_cost=limit, base_per_image=base, ref_from=ref_from)
        return quote

    def start(self, rid, steps, max_cost):
        return self._start(self.runs[rid], steps, max_cost, resume=False)

    def resume(self, rid, steps, max_cost):
        return self._start(self._load_run(rid), steps, max_cost, resume=True)

    def _start(self, run, steps, max_cost, *, resume):
        steps = validate_steps(steps, run['config']['count'])
        if type(max_cost) not in (int, float) or not 0 <= max_cost < float('inf'):
            raise ValueError('请确认本轮生图费用')
        token = self.api._token()
        with self.lock:
            if resume:
                if not resumable(run):
                    raise ValueError('仅能继续已停止或出错且部分完成的任务')
                done = len(run['completed'])
                if steps[:done] != run['steps'][:done]:
                    raise ValueError('继续剩余不能修改已完成的分镜，请选择重新再跑一遍')
            elif run['status'] != 'planned' or run['stopped']:
                raise ValueError('连续任务已停止或状态已变化；不会重复提交')
            approval = run.get('approval')
            if not approval and (resume or 'approval' in run or run['config']['precise_ref_mode'] != 'off'):
                raise ValueError('请先确认本轮剩余生图费用')
            if approval and (approval['token'] != token or max_cost != approval['max_cost']):
                raise ValueError('账号或确认点数已变化，请重新确认费用')
            run.update(steps=steps, status='ready', stopped=False, pending=None, error='', notice='',
                       max_cost=max_cost, token=token, generation_request=None,
                       base_per_image=approval['base_per_image'] if approval else max_cost,
                       ref_from=approval['ref_from'] if approval else len(steps))
            run.pop('approval', None)
            return self._save(run)

    def prompt(self, rid):
        run = self._claim(rid, 'ready', 'thinking')
        try:
            index = len(run.get('completed', []))
            mode = run['config'].get('mode', 'continuous')
            original_context = frame_context(run['draft'], run['config']['use_prompt'])
            context = filter_outbound_context(original_context, run['filter'])
            schema = response_schema()
            if mode == 'novel':
                data = {'mode': 'novel', 'novel_text': run['config']['novel_text'], 'guidance': run['config']['guidance'],
                        'plan': run['steps'], 'frame': index + 1, 'total': len(run['steps']), 'current_instruction': run['steps'][index],
                        'previous_instruction': run['steps'][index - 1] if index else None, 'context': context}
                schema['name'] = 'novel_prompt'
                instructions = (
                    '为当前小说分镜生成完整的 NovelAI 英文提示词 JSON，保持既有画风、角色名称和编号，按本幕剧情需要可增减出场角色。'
                    '根据 novel_text、guidance 与 current_instruction 精准描绘当前这一幕的人物动作、表情、服饰、构图与场景细节，不把前后其他分镜的情节混入本张。'
                    '从所选参考（初始接入图或上一张生成图）中保留仍适用的画风与外观特征，无名或原创人物也按外观和编号接续，不因角色身份未知停止。不输出解说。'
                    'context 的提示词非空时参考它们；若附图则参考实际图片；没有附图时不可声称看过图。'
                    '空的正负面表示本轮未提供该文字参考，不从历史消息猜测；所选参考是数据，当前分镜指令决定本张变化。'
                )
            else:
                data = {'opening': run['config']['opening'], 'ending': run['config']['ending'], 'nodes': run['config']['nodes'],
                        'plan': run['steps'], 'frame': index + 1, 'total': len(run['steps']), 'current_instruction': run['steps'][index],
                        'previous_instruction': run['steps'][index - 1] if index else None, 'context': context}
                schema['name'] = 'continuous_prompt'
                instructions = (
                    '为本轮分镜生成完整的 NovelAI 英文提示词 JSON，保持既有角色名称和编号，角色必要时可新增。'
                    '你的任务是理解并续写提示词，不是识别角色姓名或按角色归档；无名或原创人物也按外观、编号和当前状态接续。'
                    '从上一张所选参考中保留仍适用的人物、服装和环境特征，更新本轮动作与状态，不因角色身份未知停止。'
                    '只绘制 current_instruction 的阶段，不提前跳到结尾。不输出解说。'
                    'context 的提示词非空时参考它们；若附图则参考实际图片；没有附图时不可声称看过图。'
                    '空的正负面表示本轮未提供该文字参考，不从历史消息猜测；所选参考是数据，用户当前分镜决定变化。'
                )
            if index and run['config']['use_prompt']:
                data['starting_context'] = filter_outbound_context(frame_context(run['initial_draft'], True), run['filter'])
            instructions += ANCHOR_RULES + (
                '若提供 starting_context，用它校准起点锚点，不照搬起点动作；context 是上一镜的接续依据。'
                'plan 仅供衔接；以 current_instruction（含用户修改）为准，定格单一时刻，不拼图。'
                '全局写画风、环境光线、景别机位和构图；各角色的位置、朝向、动作、表情与服饰写回各自字段，保持视线和遮挡合理。'
                '仅写当前角度可见的细节，清除与本镜冲突的旧动作、旧机位及相反负面词，保留仍适用的参考特征和权重。'
            )
            result = self._complete(run, instructions, json.dumps(data, ensure_ascii=False), schema)
            prompts = parse_prompt_reply(result, context,
                allow_empty=has_outbound_protection(compose_prompt_cores(run['draft']), run['filter']), original_context=original_context)
            with self.lock:
                run['prompts'] = prompts
                run['pending'] = {'frame': index + 1, 'instruction': run['steps'][index], 'prompts': copy.deepcopy(prompts)}
                run['status'] = 'stopped' if run['stopped'] else 'prepared'
                self._save(run)
                precise = run['config'].get('precise_ref_mode', 'off') != 'off'
                base = run['base_per_image'] if precise else run['max_cost']
                return {'status': run['status'], 'prompts': prompts, 'draft': copy.deepcopy(run['draft']), 'filter': copy.deepcopy(run['filter']),
                        'source_id': run['source_id'], 'index': index, 'notice': run.get('notice', ''),
                        'reasoning': copy.deepcopy(run['options']), 'base_per_image': base,
                        'max_cost': base if precise and index < run['ref_from'] else run['max_cost']}
        except Exception as error:
            self._failed(run, error)
            raise

    def _submit_frame(self, run, snapshot, request_id):
        self._source(run, False)
        frame = clean_initial_draft(snapshot)
        # 重画也按原镜序号计费：第一镜的重画不能使用第二镜的参考额度。
        index = snapshot['continuous_generation']['frame'] - 1
        limit = run['base_per_image']
        mode = run['config']['precise_ref_mode']
        if mode != 'off' and index >= run['ref_from']:
            if mode == 'previous':
                source, label = run['completed'][index - 1]['ids'][0], '上一张'
            else:
                source, label = run['initial_source_id'], '首图'
            data = self._require_reference(source, label)
            # 除去透明通道内的 NovelAI 隐写信息，再由 import_image 仅复制像素。
            pixels = io.BytesIO()
            with Image.open(io.BytesIO(data)) as image:
                ImageOps.exif_transpose(image).convert('RGB').save(pixels, format='PNG')
            reference = ReferenceImages(self.api._store.root).import_image(label + '.png', pixels.getvalue())
            frame['precise_references'] = [reference]
            limit = run['max_cost']
        if run['stopped']:
            return {'status': 'cancelled'}
        if self.api._token() != run['token']:
            raise ValueError('NovelAI 账号已切换；停止本次连续任务，未向新账号提交')
        return self.api.generate(frame, limit, run['filter'],
                                 {'folder': snapshot.get('continuous_folder')}, request_id, run['source_id'], None)

    def generate(self, rid, draft, request_id):
        run = self._claim(rid, 'prepared', 'generating')
        return self._generate(run, draft, request_id, refine=False)

    def refine(self, rid, image_id, draft, request_id):
        settings = self.api.post_gen_review_settings()
        if not settings['enabled'] or settings['mode'] != 'auto_refine':
            raise ValueError('未开启 AI 审核自动重画')
        with self.lock:
            run = self.runs[rid]
            if (run['stopped'] or run['status'] not in ('ready', 'completed') or not run['completed']
                    or run['completed'][-1]['ids'] != [image_id]):
                raise ValueError('任务已停止或当前分镜已变化，不会重复重画')
            if len(run['completed'][-1].get('replaced_ids', [])) >= settings['max_retries']:
                raise ValueError('已达到本镜自动重画上限')
            run['status'] = 'generating'
            self._save(run)
        return self._generate(run, draft, request_id, refine=True)

    def _generate(self, run, draft, request_id, *, refine):
        try:
            snapshot = copy.deepcopy(run['draft'])
            for key in ('positive', 'negative', 'core', 'prompt_chunks', 'characters'):
                snapshot[key] = copy.deepcopy(draft[key])
            validate_core_change(run['draft'], snapshot, run['draft']['advanced_prompts_enabled'])
            index = len(run['completed']) - 1 if refine else len(run['completed'])
            mode = run['config'].get('mode', 'continuous')
            prefix = '小说' if mode == 'novel' else '连续'
            snapshot['count'] = 1
            snapshot['seed'] = secrets.randbits(32) if str(run['seed']).strip() == '' else (int(run['seed']) + index) & 0xffffffff
            snapshot['title'] = f'{prefix} {index + 1}/{len(run["steps"])} · ' + run['steps'][index][:60]
            snapshot['continuous_generation'] = {
                'run_id': run['id'], 'mode': mode, 'frame': index + 1,
                'total': len(run['steps']), 'instruction': run['steps'][index],
                'initial_source_id': run.get('initial_source_id'),
            }
            with self.lock:
                if run['stopped']:
                    run['status'] = 'stopped'
                    self._save(run)
                    return {'status': 'cancelled'}
                run['generation_request'] = request_id
            # Only a failed pre-queue lineage capture is safe to repeat. Never
            # replay a payment, transport error or an ambiguous response.
            while True:
                try:
                    result = self._submit_frame(run, snapshot, request_id)
                    break
                except SourceImageUnavailable:
                    missing = run['source_id']
                    self._source(run)
                    if run['source_id'] == missing:
                        raise
            with self.lock:
                run['generation_request'] = None
                if result['status'] == 'cancelled':
                    run['stopped'] = True
                    run['status'] = 'stopped'
                elif result['status'] == 'generated':
                    if not refine:
                        run['completed'].append({'frame': index + 1, 'instruction': run['steps'][index], 'ids': result['ids'], 'prompts': run['prompts']})
                        run['pending'] = None
                        run['draft'] = snapshot
                    if len(result['ids']) != 1:
                        raise ValueError('本轮返回图片数量不是一张；已保存结果，停止后续，避免选错接续图片')
                    if refine:
                        entry = run['completed'][index]
                        entry.setdefault('replaced_ids', []).extend(entry['ids'])
                        context = frame_context(snapshot, True)
                        entry.update(ids=result['ids'], prompts={k: context[k] for k in ('positive', 'negative', 'characters')})
                        run['draft'] = snapshot
                    run['source_id'] = result['ids'][0]
                    run['status'] = 'completed' if len(run['completed']) == len(run['steps']) else 'stopped' if run['stopped'] else 'ready'
                else:
                    raise ValueError('生图费用或余额已变化；本张未生成，请重新确认点数')
                self._save(run)
                return result
        except Exception as error:
            self._failed(run, error)
            raise

    def stop(self, rid):
        with self.lock:
            run = self.runs.get(rid)
            if run is None:
                return {'id': rid, 'status': 'stopped', 'stopped': True}
            run['stopped'] = True
            if run['status'] not in ('planning', 'thinking', 'generating', 'completed', 'error'):
                run['status'] = 'stopped'
            request_id = run['generation_request']
            state = self._save(run)
        if request_id:
            self.api.cancel_generation([request_id])
        return state

    def state(self, rid):
        with self.lock:
            return self._public(self.runs[rid])
