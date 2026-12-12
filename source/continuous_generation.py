"""User-started, finite image sequences; saved records never contain credentials."""
import copy
import json
import secrets
import threading

from chat_sessions import workspace_key, validate_workspace
from ai_attachments import decode_attachment, MAX_BYTES
from chatgpt_client import response_schema, parse_prompt_reply
from prompt_core import compose_prompt_cores, validate_core_change
from send_filter_settings import validate_send_filter, filter_outbound_context, has_outbound_protection, filter_outbound_history


MAX_CONTINUOUS_COUNT = 50
SOURCE_RUNS_KEY = 'continuous_source_runs_v1'


def clean_initial_draft(draft):
    clean = copy.deepcopy(draft)
    if isinstance(clean, dict):
        clean.pop('request', None)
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
    mode = value.get('mode', 'continuous')
    if mode == 'novel':
        fields = {'mode', 'novel_text', 'guidance', 'count', 'use_image', 'use_prompt'}
        if set(value) != fields:
            raise ValueError('小说生图设置不完整')
        if not isinstance(value['novel_text'], str) or not value['novel_text'].strip():
            raise ValueError('请先粘贴小说文本')
        if not isinstance(value['guidance'], str):
            raise ValueError('画面补充说明须为文字')
        if type(value['count']) is not int or not 1 <= value['count'] <= MAX_CONTINUOUS_COUNT:
            raise ValueError(f'小说生图总张数须为 1–{MAX_CONTINUOUS_COUNT}')
        if any(type(value[k]) is not bool for k in ('use_image', 'use_prompt')):
            raise ValueError('图片与提示词参考须分别勾选')
        return copy.deepcopy(value)
    if mode != 'continuous':
        raise ValueError('不支持的生图模式')
    base_fields = {'opening', 'ending', 'nodes', 'count', 'use_image', 'use_prompt'}
    if set(value) not in (base_fields, base_fields | {'mode'}):
        raise ValueError('连续出图设置不完整')
    if any(not isinstance(value[k], str) for k in ('opening', 'ending', 'nodes')):
        raise ValueError('开头、结尾和节点须为文字')
    if not value['opening'].strip() or not value['ending'].strip():
        raise ValueError('请填写开头与结尾')
    if type(value['count']) is not int or not 2 <= value['count'] <= MAX_CONTINUOUS_COUNT:
        raise ValueError(f'连续出图总张数须为 2–{MAX_CONTINUOUS_COUNT}，包含开头与结尾')
    if any(type(value[k]) is not bool for k in ('use_image', 'use_prompt')):
        raise ValueError('图片与提示词参考须分别勾选')
    return copy.deepcopy(value)


def validate_steps(steps, count):
    if not isinstance(steps, list) or len(steps) != count:
        raise ValueError('分镜数量与总张数不一致，请重新规划或补齐')
    if any(not isinstance(s, str) or not s.strip() for s in steps):
        raise ValueError('每张分镜都需要具体内容')
    return [s.strip() for s in steps]


def editable_plan(result, count):
    steps = result.get('steps') if isinstance(result, dict) else None
    if not isinstance(steps, list):
        raise ValueError('AI 没有返回分镜列表，未开始生图')
    if len(steps) > count:
        raise ValueError('AI 返回的分镜超过设定张数，未开始生图')
    return [step.strip() if isinstance(step, str) else '' for step in steps] + [''] * (count - len(steps))


def frame_context(draft, include_prompts):
    full = compose_prompt_cores(draft)
    fields = lambda owner: {k: owner[k] if include_prompts else '' for k in ('positive', 'negative')}
    return {**fields(full), 'characters': [dict(id=i + 1, name=c['name'], **fields(c)) for i, c in enumerate(full['characters'])],
            'readonly': {'style': {'positive': '', 'negative': ''}, 'characters': [{'positive': '', 'negative': ''} for _ in full['characters']], 'basis': None},
            'character_limit': 22 if draft['model'].startswith('nai-diffusion-5-') else 6}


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
            'id', 'config', 'steps', 'status', 'completed', 'pending', 'error',
            'model', 'pid', 'workspace_id', 'outbound', 'initial_source_id', 'initial_draft', 'skills'
        )}

    def _save(self, run):
        public = self._public(run)
        mode = run['config'].get('mode', 'continuous')
        self.api._store.put('continuous_run:' + run['id'], public)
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

    def _existing_image_titles(self, ids):
        ordered = [iid for iid in dict.fromkeys(ids) if isinstance(iid, str) and iid]
        if not ordered or not hasattr(self.api._store, 'run'):
            return None
        placeholders = ','.join('?' for _ in ordered)
        rows = self.api._store.run(f'SELECT id, title FROM images WHERE id IN ({placeholders})', tuple(ordered))
        return {row['id']: row['title'] for row in rows}

    def run_details(self, rid):
        if not isinstance(rid, str) or not rid:
            return None
        # Image lookups may already own Store.lock. Never take the run lock
        # here: mutations publish a detached public snapshot in _save.
        public = self.api._store.get('continuous_run:' + rid, None)
        if not isinstance(public, dict):
            return None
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
        existing = self._existing_image_titles(ids)
        frames = []
        for entry in run.get('completed', []):
            frame_ids = [iid for iid in entry.get('ids', []) if isinstance(iid, str) and iid]
            iid = frame_ids[0] if frame_ids else None
            present = True if (iid and existing is None) else (iid in existing if iid else False)
            frames.append({
                'frame': entry.get('frame'),
                'id': iid,
                'present': present,
                'title': existing.get(iid, '') if existing and iid else '',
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
            'initial_source_title': existing.get(root_id, '') if existing and root_id else '',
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
        return self.api._store.get('continuous_run:' + rid, None) if rid else None

    def create(self, config, selection, draft, settings, source_id, skills=None):
        from ai_skills import normalize_selection
        config = validate_config(config)
        workspace_id = validate_workspace(selection['workspace_id'])
        if workspace_id is None:
            raise ValueError('连续出图需要绑定图片工作区')
        skills = normalize_selection([] if skills is None else skills, getattr(self.api, '_store', None))
        if selection['pid'] == 'chatgpt':
            raise ValueError('连续出图请先选择已保存的 API 连接；此入口暂不使用 ChatGPT 订阅登录')
        if not isinstance(selection['model'], str) or not selection['model'].strip():
            raise ValueError('请选择 API 模型')
        if 'workflow' in draft:
            raise ValueError('请在普通图片工作区启动连续出图，原分镜工作流保持独立')
        settings = validate_send_filter(settings)
        if config['use_image'] and self.api._ai.image_input_support(selection['pid'], selection['model']) is False:
            label = '接入当前图（看图）' if config.get('mode') == 'novel' else '上一张图片'
            raise ValueError(f'当前模型不支持图片：请换看图模型，或取消“{label}”')
        with self.api._ai.lock:
            profile = copy.deepcopy(self.api._ai._profile(selection['pid']))
            options = self.api._ai._selected_options(selection['pid'], selection['model'], selection['reasoning'])
        run = dict(id=secrets.token_hex(16), config=config, steps=[], status='created', completed=[], pending=None, error='',
                   pid=selection['pid'], workspace_id=workspace_id, model=selection['model'], profile=profile, options=copy.deepcopy(options),
                   draft=copy.deepcopy(draft), initial_draft=clean_initial_draft(draft), initial_source_id=source_id,
                   filter=settings, source_id=source_id, skills=skills,
                   stopped=False, seed=draft['seed'], generation_request=None, outbound=None)
        with self.lock:
            self.runs[run['id']] = run
            return self._save(run)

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
            run['status'] = 'error'
            run['error'] = str(error)
            run['stopped'] = True
            self._save(run)

    def _attachments(self, run):
        if not run['config']['use_image'] or run['source_id'] is None:
            return []
        with self.api._store.lock:
            rows = self.api._store.run('SELECT id,filename,title FROM images WHERE id=?', (run['source_id'],))
            if not rows:
                raise ValueError('上一张图片已删除，连续出图已停止')
            path = self.api._store.image_paths(rows[0])['image.png']
            if path.stat().st_size > MAX_BYTES:
                raise ValueError('上一张图片超过附件大小限制，未发送请求')
            attachment = decode_attachment(path.name, path.read_bytes())
        attachment.update(id='continuous-image:' + run['source_id'], name='上一张实际图片')
        return [attachment]

    def _complete(self, run, instructions, message, schema):
        from ai_skills import instructions as skill_instructions
        def progress(kind, value=None):
            if kind == 'outbound':
                with self.lock:
                    run['outbound'] = copy.deepcopy(value)
                    self._save(run)
        return self.api._ai._complete(run['profile'], run['model'], instructions + skill_instructions(run['skills'], getattr(self.api, '_store', None), strict=False),
            filter_outbound_history([{'role': 'user', 'content': message, 'attachments': self._attachments(run)}], run['filter']),
            schema, run['options'], progress, retry_incomplete=False, send_filter=run['filter'])

    def plan(self, rid):
        run = self._claim(rid, 'created', 'planning')
        try:
            n = run['config']['count']
            mode = run['config'].get('mode', 'continuous')
            schema = {'type': 'json_schema', 'name': 'novel_plan' if mode == 'novel' else 'continuous_plan', 'strict': True,
                      'schema': {'type': 'object', 'properties': {'steps': {'type': 'array', 'items': {'type': 'string'}, 'minItems': n, 'maxItems': n}},
                                 'required': ['steps'], 'additionalProperties': False}}
            data = {'requirements': run['config'], 'starting_context': filter_outbound_context(frame_context(run['draft'], run['config']['use_prompt']), run['filter'])}
            if mode == 'novel':
                instructions = (
                    '根据用户输入的小说文本规划分镜插图。题材完全由用户决定。'
                    '按小说情节先后顺序，将全文合理拆分为恰好设定张数的不同关键画面（1 张时提炼最具代表性的核心一幕；多张时确保每张对应不同剧情推进、动作、神态、构图或场景变化，不用重复画面凑数）。'
                    'steps 的每项必须是非空字符串，写清该张分镜的剧情节点、人物动作与神态、景别构图与场景氛围，不要返回编号对象、null 或占位符。'
                    '若提供了 starting_context 提示词或附图，则沿用其中的画风、人物外观与设定特征来演绎小说情节；无名或原创人物按外观和编号保持连贯，不要求先确认主要角色姓名。'
                    '若用户填写了 guidance 补充要求，同时遵循。只返回符合 schema 的 JSON。'
                )
            else:
                instructions = (
                    '规划连续图片分镜。题材完全由用户决定。总张数包含开头与结尾，结尾只在最后一张达成。'
                    '按顺序穿过用户节点，依据张数细化中间动作与状态变化，不用重复画面凑数。steps 的每项必须是非空字符串，包含该张可绘制的完整场景指令，不要返回编号对象、null 或占位符。'
                    '读取所选提示词或图片中的人物外观、动作、场景和当前状态，据此推进；不是识别角色姓名或按角色归档。'
                    '无名或原创人物也正常规划，沿用人物编号与外观特征，不要求先确认主要角色身份。'
                    '人物和环境连贯，但不能承诺画面完全一致。只返回符合 schema 的 JSON。'
                )
            result = self._complete(run, instructions, json.dumps(data, ensure_ascii=False), schema)
            steps = editable_plan(result, n)
            with self.lock:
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
                run['steps'] = validated
                run['status'] = 'stopped' if run['stopped'] else 'planned'
                return self._save(run)
        except Exception as error:
            self._failed(run, error)
            raise

    def quote(self, rid):
        with self.lock:
            run = self.runs[rid]
            if run['status'] != 'planned' or run['stopped']:
                raise ValueError('请先生成分镜计划')
            draft = dict(run['draft'], count=run['config']['count'])
        return self.api.quote_cost(draft, True)

    def start(self, rid, steps, max_cost):
        steps = validate_steps(steps, self.runs[rid]['config']['count'])
        if type(max_cost) not in (int, float) or not 0 <= max_cost < float('inf'):
            raise ValueError('请确认本轮生图费用')
        token = self.api._token()
        with self.lock:
            run = self._transition(rid, 'planned', 'ready')
            run['steps'], run['max_cost'], run['token'] = steps, max_cost, token
            return self._save(run)

    def prompt(self, rid):
        run = self._claim(rid, 'ready', 'thinking')
        try:
            index = len(run['completed'])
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
            result = self._complete(run, instructions, json.dumps(data, ensure_ascii=False), schema)
            prompts = parse_prompt_reply(result, context,
                allow_empty=has_outbound_protection(compose_prompt_cores(run['draft']), run['filter']), original_context=original_context)
            with self.lock:
                run['prompts'] = prompts
                run['pending'] = {'frame': index + 1, 'instruction': run['steps'][index], 'prompts': copy.deepcopy(prompts)}
                run['status'] = 'stopped' if run['stopped'] else 'prepared'
                self._save(run)
                return {'status': run['status'], 'prompts': prompts, 'draft': copy.deepcopy(run['draft']), 'filter': copy.deepcopy(run['filter']),
                        'source_id': run['source_id'], 'index': index, 'max_cost': run['max_cost']}
        except Exception as error:
            self._failed(run, error)
            raise

    def generate(self, rid, draft, request_id):
        run = self._claim(rid, 'prepared', 'generating')
        try:
            snapshot = copy.deepcopy(run['draft'])
            for key in ('positive', 'negative', 'core', 'prompt_chunks', 'characters'):
                snapshot[key] = copy.deepcopy(draft[key])
            validate_core_change(run['draft'], snapshot, run['draft']['advanced_prompts_enabled'])
            self.api.ai_validate_prompt_budget(snapshot)
            if self.api._token() != run['token']:
                raise ValueError('NovelAI 账号已切换；停止本次连续任务，未向新账号提交')
            index = len(run['completed'])
            mode = run['config'].get('mode', 'continuous')
            prefix = '小说' if mode == 'novel' else '连续'
            snapshot['count'] = 1
            snapshot['seed'] = secrets.randbits(32) if str(run['seed']).strip() == '' else (int(run['seed']) + index) & 0xffffffff
            snapshot['title'] = f'{prefix} {index + 1}/{len(run["steps"])} · ' + run['steps'][index][:60]
            snapshot['continuous_generation'] = {
                'run_id': rid, 'mode': mode, 'frame': index + 1,
                'total': len(run['steps']), 'instruction': run['steps'][index],
                'initial_source_id': run.get('initial_source_id'),
            }
            with self.lock:
                if run['stopped']:
                    run['status'] = 'stopped'
                    self._save(run)
                    return {'status': 'cancelled'}
                run['generation_request'] = request_id
            result = self.api.generate(snapshot, run['max_cost'], run['filter'], {'folder': run['draft'].get('continuous_folder')},
                                       request_id, run['source_id'], None)
            with self.lock:
                run['generation_request'] = None
                if result['status'] == 'cancelled':
                    run['stopped'] = True
                    run['status'] = 'stopped'
                elif result['status'] == 'generated':
                    run['completed'].append({'frame': index + 1, 'instruction': run['steps'][index], 'ids': result['ids'], 'prompts': run['prompts']})
                    run['pending'] = None
                    run['draft'] = snapshot
                    if len(result['ids']) != 1:
                        raise ValueError('本轮返回图片数量不是一张；已保存结果，停止后续，避免选错接续图片')
                    run['source_id'] = result['ids'][0]
                    run['status'] = 'completed' if len(run['completed']) == len(run['steps']) else 'stopped' if run['stopped'] else 'ready'
                else:
                    raise ValueError('生图费用或余额已变化；未生成，请重新确认后创建任务')
                self._save(run)
                return result
        except Exception as error:
            self._failed(run, error)
            raise

    def stop(self, rid):
        with self.lock:
            run = self.runs[rid]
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
