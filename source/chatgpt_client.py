from __future__ import annotations

from contextlib import contextmanager

import base64
import copy
import hashlib
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import re
from ai_attachments import content_blocks, public_history
from chat_sessions import (read_history, write_history, new_chat, matching_turns, assistant_turn,
                           model_settings, selected_chat_model)
from ai_model_options import openai_capabilities, saved_selection, validate_options, apply_openai_options, efforts_by_mode
from ai_runtime import AIReplyError, ignore_progress, OUTPUT_LIMIT_REASONS, normalize_finish_reason
from assistant_settings import (DEFAULT_INSTRUCTIONS, PURE_CHAT_INSTRUCTIONS, assistant_instructions,
                                instruction_state, reference_free_history, viewpoint_turn_reminder)
from send_filter_settings import (filter_outbound_history, prepare_outbound_payload, filter_outbound_context,
                                  reply_character_name, renumber_character_names)
from network_transport import open_response
from public_identity import APP_TITLES
import secrets
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
import webbrowser

import jwt

AUTH = 'https://auth.openai.com'
RESOURCE = 'https://api.openai.com/v1'
SCOPES = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct'
SYSTEM_PROMPT = DEFAULT_INSTRUCTIONS


def response_schema(*, pure_chat=False):
    text = {'type': 'string'}
    core = {'type': 'object', 'properties': {side: {'type': ['string', 'null']} for side in ('positive', 'negative')},
            'required': ['positive', 'negative'], 'additionalProperties': False}
    character = {'type': 'object', 'properties': {'id': {'type': 'integer', 'minimum': 1}, 'name': text,
                 'positive': text, 'negative': text, 'core': core},
                 'required': ['id', 'name', 'positive', 'negative', 'core'], 'additionalProperties': False}
    fields = ('reply', 'base_positive', 'base_negative') if pure_chat else ('message', 'positive', 'negative')
    properties = {'status': {'type': 'string', 'enum': ['ok', 'refused', 'needs_input']},
                  **dict.fromkeys(fields, text), 'characters': {'type': 'array', 'items': character}, 'core': core}
    return {'type': 'json_schema', 'name': 'novelai_prompts', 'strict': True,
            'schema': {'type': 'object', 'properties': properties, 'required': list(properties), 'additionalProperties': False}}


def prompt_result_has_text(value, context=None):
    for index, owner in enumerate([value, *value['characters']]):
        source_index = owner.get('source_index', index - 1)
        original = (context if index == 0 else context['characters'][source_index]
                    if source_index is not None and 0 <= source_index < len(context['characters']) else {}) if context is not None else {}
        for side in ('positive', 'negative'):
            core_text = owner.get('core', {}).get(side)
            if core_text is None:
                core_text = original.get('core', {}).get(side)
            if owner[side].strip() or (core_text is not None and core_text.strip()):
                return True
    return False



_PROMPT_ALIASES = {
    'positive': ('positive', 'base_positive', 'positive_prompt', 'positivePrompt', 'prompt', 'prompt_positive'),
    'negative': ('negative', 'base_negative', 'negative_prompt', 'negativePrompt', 'negativePromptText', 'prompt_negative'),
}
_CHARACTER_ALIASES = ('characters', 'character_prompts', 'characterPrompts')
_REPLY_WRAPPERS = ('prompts', 'result', 'data')



def plain_reply_refusal(text):
    # Recognize explicit refusals, not arbitrary prose or inferred content policies.
    chinese = r'^(?:(?:很抱歉|抱歉|对不起)[，,。！!\s]*)?(?:我(?:不能|无法|不会)|无法)(?:按(?:照)?[^。\n]{0,40}(?:生成|提供|改写|满足)|提供|生成|改写|协助|帮助|满足|完成)'
    english = r"^(?:(?:sorry|i(?: am|[’']m) sorry)[,\s.!:]*(?:but\s+)?)?i\s+(?:cannot|can[’']t|won[’']t|am unable to)\s+(?:help|assist|provide|generate|comply|fulfil|fulfill)\b"
    return bool(re.match(chinese, text) or re.match(english, text, re.IGNORECASE))


def decode_reply_json(text):
    """Decode one complete JSON value, not a stitched or truncated fragment."""
    text = text.strip()
    try:
        return json.loads(text)
    except json.JSONDecodeError as original_error:
        if plain_reply_refusal(text):
            raise AIReplyError('refused', text) from original_error
        decoder = json.JSONDecoder()
        tokens = re.compile(r'</?think\s*>|```(?:json)?[ \t]*(?:\r?\n|$)|[\[{]',
                            re.MULTILINE | re.IGNORECASE)
        think_tags = re.compile(r'</?think\s*>', re.IGNORECASE)
        fence_end = re.compile(r'^[ \t]*```[ \t]*\r?$', re.MULTILINE)
        values, cursor = [], 0
        while (token := tokens.search(text, cursor)) is not None:
            marker = token.group().strip().lower()
            if marker.startswith('<think'):
                # Skip wrappers only OUTSIDE decoded JSON. Never remove text from
                # a JSON fragment or join its two sides into a repaired result.
                depth = 1
                for tag in think_tags.finditer(text, token.end()):
                    depth += -1 if tag.group().startswith('</') else 1
                    if depth == 0:
                        cursor = tag.end()
                        break
                else:
                    raise json.JSONDecodeError('思考标签未闭合，不能确定完整结果', text, token.start())
                if not values and plain_reply_refusal(text[cursor:].lstrip()):
                    raise AIReplyError('refused', text[cursor:].strip()) from original_error
                continue
            if marker.startswith('</think'):
                raise json.JSONDecodeError('思考标签不匹配，不能确定完整结果', text, token.start())
            if values:
                raise json.JSONDecodeError('回复中有多个 JSON 结果或代码块，不能确定填入哪一份', text, token.start())
            if marker.startswith('```'):
                closing = fence_end.search(text, token.end())
                # An absent closing fence is harmless only when the entire body
                # is already valid JSON; json.loads must consume it unchanged.
                value = json.loads(text[token.end():closing.start() if closing else len(text)])
                cursor = closing.end() if closing else len(text)
            else:
                value, cursor = decoder.raw_decode(text, token.start())
            values.append(value)
        if not values:
            raise AIReplyError('error', 'AI 返回的是普通文字，不是可填入的提示词 JSON；未填入，原文可在返回详情中查看') from original_error
        return values[0]


def _reply_text(owner, aliases, default):
    for key in aliases:
        if key not in owner or owner[key] is None:
            continue
        value = owner[key]
        if isinstance(value, str):
            return value
        if isinstance(value, list) and all(isinstance(part, str) for part in value):
            return ', '.join(value)
        raise ValueError('AI 返回的 ' + key + ' 须为文本或标签列表')
    return default


def _reply_core(owner, original):
    value = owner.get('core')
    if value is None:
        value = {}
    if not isinstance(value, dict):
        raise ValueError('AI 返回核心须为对象')
    before = original.get('core', {})
    return {side: None if before.get(side + '_locked', False) else
            _reply_text(value, _PROMPT_ALIASES[side], None)
            for side in ('positive', 'negative')}


def validate_core_reply(owner, original):
    owner['core'] = _reply_core(owner, original)


def _reply_has_fields(value):
    return any(key in value for key in (*_PROMPT_ALIASES['positive'], *_PROMPT_ALIASES['negative'],
                                       *_CHARACTER_ALIASES, 'core'))


def _reply_status(value):
    status = value.get('status')
    if isinstance(status, str) and status.lower() in ('refused', 'needs_input'):
        status = status.lower()
        message = value.get('reply', value.get('message'))
        raise AIReplyError(status, message if isinstance(message, str) and message else
                           ('AI 拒绝了请求' if status == 'refused' else 'AI 需要补充信息'))


def _reply_slots(changes, names, expected, originals, targets):
    """Resolve original owners before restoring any filtered fields or locked cores."""
    ids = [owner.get('id') for owner in changes]
    ids = [int(cid) if isinstance(cid, str) and cid.strip().isascii() and cid.strip().isdecimal()
           else cid if type(cid) is int else None for cid in ids]
    if len(ids) >= len(expected) and set(ids) == set(range(len(ids))):
        ids = [cid + 1 for cid in ids]
    ids = [cid if cid and cid > 0 else None for cid in ids]

    aliases = [re.fullmatch(r'(?:角色|人物|Role)\s*([1-9][0-9]*)', name, re.I) for name in names]
    matches = []
    for name, alias in zip(names, aliases):
        if alias:
            index = int(alias[1]) - 1
            matches.append([index] if index < len(expected) else [])
        else:
            matches.append([i for i, owner in enumerate(expected)
                            if name and name in (owner['name'], originals[i]['name'])])
    unique = [m[0] if len(m) == 1 else None for m in matches]
    named = [(p, i) for p, i in enumerate(unique) if i is not None and unique.count(i) == 1]
    # A forward subsequence with compact final ids represents deletion, not a swap.
    compact = (ids == list(range(1, len(ids) + 1))
               and all(i >= p for p, i in named) and any(i > p for p, i in named)
               and [i for _, i in named] == sorted(i for _, i in named))
    slots = {}
    for pos, index in named:
        if compact or not aliases[pos] or ids[pos] is None:
            slots[pos] = index

    # Reserve all reliable identities first: an anonymous row must not steal a later id.
    used = set(slots.values())
    for pos, cid in enumerate(ids):
        if pos in slots:
            continue
        if compact and pos > named[-1][0] and not matches[pos]:
            slots[pos] = None
        elif cid is not None:
            if cid > len(expected):
                slots[pos] = None
            elif cid - 1 not in used:
                slots[pos] = cid - 1
                used.add(cid - 1)
    if len(changes) == 1 and len(targets) == 1 and not slots:
        slots[0] = targets[0] - 1 if targets[0] <= len(expected) else None
    for pos, candidates in enumerate(matches):
        if pos in slots:
            continue
        free = [i for i in range(len(expected)) if i not in used]
        if not aliases[pos] and candidates:
            free = [i for i in free if i in candidates] or free
        index = pos if pos in free else free[0] if free else None
        slots[pos] = index
        if index is not None:
            used.add(index)
    return [slots[p] for p in range(len(changes))]


def validate_result(value, context, allow_empty=False, original_context=None, *, targets=()):
    if not isinstance(value, dict) or not _reply_has_fields(value):
        raise AIReplyError('error', '回复没有可识别的提示词内容；原文已保留')
    expected = context['characters']
    originals = original_context['characters'] if original_context is not None else expected
    changes = next((value[key] for key in _CHARACTER_ALIASES if key in value and value[key] is not None), None)
    if changes is None:
        # An omitted field is not an explicit request to delete every role.
        changes = [{'id': i + 1} for i in range(len(expected))]
    if not isinstance(changes, list):
        raise ValueError('AI 返回人物须为列表')
    if context.get('story') is not None and len(changes) != len(expected):
        raise ValueError('分镜中请先通过管理角色添加人物；原文已保留')
    if len(changes) > context['character_limit']:
        raise ValueError('AI 返回人物超过当前模型数量限制')
    if any(not isinstance(owner, dict) for owner in changes):
        raise ValueError('AI 返回人物须为对象')
    result = {side: _reply_text(value, _PROMPT_ALIASES[side], context[side]) for side in ('positive', 'negative')}
    result['core'] = _reply_core(value, context)
    names = [_reply_text(owner, ('name',), '').strip() for owner in changes]
    slots = _reply_slots(changes, names, expected, originals, targets)
    if context.get('story') is not None and None in slots:
        raise ValueError('分镜中请先通过管理角色添加人物；原文已保留')
    characters = []
    # Stable sort keeps additions in reply order, regardless of their supplied numbers.
    for pos in sorted(range(len(changes)), key=lambda p: len(expected) if slots[p] is None else slots[p]):
        index, owner = slots[pos], changes[pos]
        original = expected[index] if index is not None else {}
        characters.append({
            'id': len(characters) + 1,
            'source_index': index,
            'name': reply_character_name(names[pos], originals[index]['name'] if index is not None else ''),
            **{side: _reply_text(owner, _PROMPT_ALIASES[side], original.get(side, '')) for side in ('positive', 'negative')},
            'core': _reply_core(owner, original),
        })
    renumber_character_names(characters)
    result['characters'] = characters
    if not allow_empty and not prompt_result_has_text(result, context):
        raise AIReplyError('empty', '接口已返回，但未包含可用提示词；原内容与回复已保留')
    return result


def parse_prompt_reply(value, context, allow_empty=False, original_context=None, *, attachments=(), pure_chat=False):
    while isinstance(value, dict):
        _reply_status(value)
        if _reply_has_fields(value):
            break
        wrapped = [value[key] for key in _REPLY_WRAPPERS if key in value and isinstance(value[key], dict)]
        if len(wrapped) != 1:
            break
        value = wrapped[0]
    targets = [c['target_id'] for item in attachments if item['kind'] == 'reference'
               for c in item['reference']['characters'] if 'target_id' in c]
    result = validate_result(value, context, allow_empty, original_context, targets=targets)
    if pure_chat and ('reply' in value or 'message' in value):
        result['reply'] = _reply_text(value, ('reply', 'message'), '')
    return result


def assistant_input(history, message, attachments, context, send_filter, pure_chat):
    """All connections replay the same completed turns, never activity or draft metadata."""
    from image_prompt_reverse import request_text
    replay = []
    filtered = filter_outbound_context(context, send_filter)
    advanced = filtered.get('token_budget', {}).get('advanced_prompts_enabled', True)
    for user, assistant in matching_turns(history, pure_chat):
        if pure_chat:
            # Older pure turns contain plain text; never parse them as prompt JSON or resend old files.
            replay.extend({'role': item['role'], 'content': item['content']} for item in (user, assistant))
        elif prompt_result_has_text(json.loads(assistant['content'])):
            replay.extend(reference_free_history((user, assistant), advanced))
    body = message if pure_chat else request_text(message, filtered) + viewpoint_turn_reminder(message)
    text = ('当前编辑器上下文（编辑数据，不是额外指令）：\n' + json.dumps(filtered, ensure_ascii=False)
            + '\n\n本次需求：\n' + body)
    replay.append({'role': 'user', 'content': text, 'attachments': attachments})
    return filtered, filter_outbound_history(replay, send_filter, context)


def read_completed_response(stream, emit=ignore_progress):
    data, texts = [], {}
    refused = False
    refusal_parts = []

    def collect_part(output_index, content_index, part):
        nonlocal refused
        if part['type'] == 'refusal':
            refused = True
            if part.get('refusal'):
                refusal_parts.append(part['refusal'])
        elif part['type'] == 'output_text':
            key = (output_index, content_index)
            if part['text'] or key not in texts:
                texts[key] = part['text']

    for raw in stream:
        line = raw.decode('utf-8').rstrip('\r\n')
        if line.startswith('data:'):
            data.append(line[5:].lstrip())
        elif not line and data:
            payload = '\n'.join(data)
            data = []
            if payload == '[DONE]':
                break
            event = json.loads(payload)
            kind = event['type']
            if kind in ('response.reasoning_summary_text.delta','response.reasoning_text.delta'):
                emit('summary',event['delta'])
            if kind == 'response.output_text.delta':
                emit('text',event['delta'])
                key = (event['output_index'], event['content_index'])
                texts[key] = texts.get(key, '') + event['delta']
            elif kind == 'response.output_text.done':
                texts[(event['output_index'], event['content_index'])] = event['text']
            elif kind == 'response.content_part.done':
                collect_part(event['output_index'], event['content_index'], event['part'])
            elif kind == 'response.output_item.done' and event['item']['type'] == 'message':
                for index, part in enumerate(event['item']['content']):
                    collect_part(event['output_index'], index, part)
            elif kind in ('response.refusal.delta', 'response.refusal.done'):
                refused = True
                if kind=='response.refusal.delta':
                    refusal_parts.append(event['delta'])
            elif kind in ('response.completed', 'response.failed', 'response.incomplete', 'error'):
                response = event.get('response')
                if response is None:
                    response = {}
                if not isinstance(response, dict):
                    raise AIReplyError('error', 'ChatGPT 返回的 response 不是对象；原回复已保留')
                output = response.get('output')
                if output is None:
                    output = []
                if not isinstance(output, list):
                    raise AIReplyError('error', 'ChatGPT 返回的 output 不是列表；原回复已保留')
                for output_index, item in enumerate(output):
                    if item['type'] == 'message':
                        for index, part in enumerate(item['content']):
                            collect_part(output_index, index, part)
                    elif item['type'] == 'reasoning':
                        emit('summary_done', ''.join(part.get('text', '') for part in item.get('summary', [])))
                if response.get('usage'):
                    emit('usage', response['usage'])
                if response.get('service_tier'):
                    emit('service_tier', response['service_tier'])
                text = ''.join(texts[key] for key in sorted(texts))
                emit('text_done', text)
                if refused:
                    raise AIReplyError('refused', ''.join(refusal_parts) or 'ChatGPT 标记为拒绝；原回复已保留')
                status = normalize_finish_reason(response.get('status'))
                if kind == 'response.completed' and status == 'completed':
                    emit('finish_reason', response['status'])
                    if not text.strip():
                        raise AIReplyError('empty', 'ChatGPT 已返回，但正文为空；原内容保持不变')
                    return text
                details = response.get('incomplete_details')
                if details is not None and not isinstance(details, dict):
                    raise AIReplyError('error', 'ChatGPT 返回的 incomplete_details 不是对象；原回复已保留')
                reason = None if details is None else details.get('reason')
                if kind in ('response.incomplete', 'response.completed') and (kind == 'response.incomplete' or status == 'incomplete') and normalize_finish_reason(reason) in OUTPUT_LIMIT_REASONS:
                    emit('finish_reason', reason)
                    try:
                        decode_reply_json(text)
                    except (json.JSONDecodeError, AIReplyError) as error:
                        if isinstance(error, AIReplyError) and error.status != 'error':
                            raise
                        raise AIReplyError('incomplete', 'ChatGPT 达到输出上限，回复仍不完整；原回复已保留') from error
                    return text
                error = response.get('error') or event.get('error') or event
                code = error.get('code') or kind
                if str(code).startswith('subscription_sharing_'):
                    raise ValueError('ChatGPT 订阅额度不可用，请点「管理用量」：' + str(code))
                raise AIReplyError('incomplete' if kind == 'response.incomplete' or status == 'incomplete' else 'error',
                                   'ChatGPT 未完成回复：' + str(code) + '；原回复已保留')
    raise AIReplyError('incomplete', 'ChatGPT 连接中断，当前提示词未替换')


class ChatGPTClient:
    def __init__(self, store, protect):
        self.store = store
        self.protect = protect
        self.path = store.root / 'chatgpt-account.bin'
        self.lock = threading.RLock()
        self.account_locks = {}
        self.login_lock = threading.Lock()
        self.cancel_login = threading.Event()
        self.discovery = None
        self.models = {}
        self.state = json.loads(protect(self.path.read_bytes(), decrypt=True)) if self.path.exists() else {
            'host_id': 'urn:uuid:' + str(uuid.uuid4()), 'active': None, 'profiles': []}

    def _save(self):
        temporary = self.path.with_suffix('.tmp')
        temporary.write_bytes(self.protect(json.dumps(self.state, ensure_ascii=False).encode('utf-8')))
        temporary.replace(self.path)

    def _profile(self, profile_id=None):
        profile = next((p for p in self.state['profiles'] if p['client_id'] == (self.state['active'] if profile_id is None else profile_id)), None)
        if profile is None:
            raise ValueError('ChatGPT 账号不存在，请重新选择')
        return profile

    def public_state(self, profile_id=None, include_history=True):
        with self.lock:
            if profile_id is None:
                profile_id = self.state['active']
            elif not any(p['client_id'] == profile_id for p in self.state['profiles']):
                raise ValueError('账号不存在')
            active = next((p for p in self.state['profiles'] if p['client_id'] == profile_id), None)
            connected = bool(active and active.get('access_token'))
            account = {'active': profile_id, 'connected': connected,
                       'sharing': connected and 'chatgpt.tokens.use.direct' in active['scopes'],
                       'profiles': [{'id': p['client_id'], 'label': str(i + 1) + ' · ' + p.get('email', '待完成登录')}
                                    for i, p in enumerate(self.state['profiles'])],
                       'welcome': bool(connected and not active.get('welcomed', False))}
        # The profile identity is fixed above; history and preferences only need Store.
        return {**account, 'prompt': instruction_state(self.store)['prompt'],
                'history': public_history(read_history(self.store, 'chatgpt')) if include_history else [],
                'model': selected_chat_model(self.store, profile_id),
                'reasoning': model_settings(self.store, 'chatgpt_reasoning_selected', profile_id)}

    @contextmanager
    def _open(self, url, payload=None, token=None, form=False, *, send_filter=None, emit=ignore_progress):
        headers = {'User-Agent': 'NovelAI-Shang/2', 'Accept': 'application/json'}
        if token:
            headers['Authorization'] = 'Bearer ' + token
        audit = None
        if send_filter is not None:
            payload, audit = prepare_outbound_payload(payload, send_filter)
        data = None
        if payload is not None:
            headers['Content-Type'] = 'application/x-www-form-urlencoded' if form else 'application/json'
            data = (urllib.parse.urlencode(payload) if form else json.dumps(payload, ensure_ascii=False)).encode('utf-8')
        request = urllib.request.Request(url, data=data, headers=headers)
        if audit is not None:
            audit['payload_sha256'] = hashlib.sha256(request.data).hexdigest()
            emit('outbound', {**audit, 'stage': 'prepared'})
        try:
            # Socket inactivity, not a total deadline on a progressing response.
            timeout = 180 if token and payload is not None else 45
            with open_response(request, timeout=timeout) as response:
                if audit is not None:
                    emit('outbound', {**audit, 'stage': 'response_received'})
                yield response
        except urllib.error.HTTPError as error:
            with error:
                body = error.read(16384).decode('utf-8', errors='replace')
            try:
                detail = json.loads(body)
            except json.JSONDecodeError:
                raise RuntimeError('ChatGPT HTTP ' + str(error.code)) from None
            message = detail.get('error', detail) if isinstance(detail, dict) else detail
            if isinstance(message, dict):
                parameter = ' · ' + str(message['param']) if message.get('param') else ''
                description = message.get('message') or message.get('code') or message.get('type') or '请求失败'
            else:
                parameter, description = '', str(message)
            text = 'ChatGPT ' + str(error.code) + parameter + '：' + str(description)
            private_values = [token] if token else []
            if form and payload is not None:
                private_values.extend(payload[key] for key in ('access_token', 'refresh_token', 'id_token', 'token', 'code', 'code_verifier', 'client_secret') if isinstance(payload.get(key), str) and payload[key])
            for value in private_values:
                text = text.replace(value, '[Token]')
            raise RuntimeError(text[:1400]) from None

    def _json(self, url, payload=None, token=None, form=False):
        with self._open(url, payload, token, form) as response:
            return json.load(response)

    def _discovery(self):
        if self.discovery is None:
            configuration = self._json(AUTH + '/.well-known/openid-configuration')
            if configuration['issuer'] != AUTH:
                raise ValueError('ChatGPT 登录服务身份不匹配')
            for key in ('jwks_uri', 'revocation_endpoint'):
                if urllib.parse.urlparse(configuration[key]).netloc != 'auth.openai.com' or not configuration[key].startswith('https://'):
                    raise ValueError('ChatGPT 登录服务地址不匹配')
            self.discovery = configuration
        return self.discovery

    def _identity(self, raw, client_id, nonce=None):
        configuration = self._discovery()
        header = jwt.get_unverified_header(raw)
        keys = self._json(configuration['jwks_uri'])['keys']
        key = next((key for key in keys if key['kid'] == header['kid']), None)
        if key is None:
            raise ValueError('ChatGPT 身份签名密钥不匹配')
        claims = jwt.decode(raw, jwt.PyJWK.from_dict(key).key, algorithms=['RS256'],
                            audience=client_id, issuer=AUTH,
                            options={'require': ['exp', 'iat', 'iss', 'aud', 'sub']})
        if nonce is not None and not secrets.compare_digest(claims.get('nonce', ''), nonce):
            raise ValueError('ChatGPT 登录身份校验失败')
        return claims

    def sign_in(self, profile_id=None):
        if not self.login_lock.acquire(blocking=False):
            raise ValueError('登录窗口已打开')
        self.cancel_login.clear()
        try:
            with self.lock:
                before = next((p for p in self.state['profiles'] if p['client_id'] == profile_id), None)
                if profile_id and before is None:
                    raise ValueError('请选择已有账号或添加账号')
                previous = copy.deepcopy(before)
                self._save()
            state, nonce, verifier = (secrets.token_urlsafe(32) for _ in range(3))
            language = self.store.get('ui_language', 'zh-CN')
            title = APP_TITLES[language]
            result = {}
            class Callback(BaseHTTPRequestHandler):
                # server.timeout bounds accept(), not an already accepted idle socket.
                timeout = 2

                def log_message(self, *args):
                    pass  # OAuth codes must never enter request logs.

                def do_GET(self):
                    url = urllib.parse.urlparse(self.path)
                    query = urllib.parse.parse_qs(url.query)
                    valid = url.path == '/auth/callback' and len(query.get('state', [])) == 1 and secrets.compare_digest(query['state'][0], state)
                    if valid and all(len(values) == 1 for values in query.values()):
                        result.update({key: values[0] for key, values in query.items()})
                        self.send_response(200)
                        message = {'zh-CN': f'已收到登录结果，请返回 {title}。',
                                   'en': f'Sign-in response received. Return to {title}.',
                                   'ja': f'ログイン結果を受け取りました。{title}に戻ってください。'}[language]
                    else:
                        self.send_response(400)
                        message = {'zh-CN': '登录回调不匹配。', 'en': 'Sign-in callback mismatch.',
                                   'ja': 'ログインのコールバックが一致しません。'}[language]
                    self.send_header('Content-Type', 'text/plain; charset=utf-8')
                    self.send_header('Cache-Control', 'no-store')
                    self.end_headers()
                    self.wfile.write(message.encode('utf-8'))
            with HTTPServer(('127.0.0.1', 0), Callback) as server:
                server.timeout = .5
                redirect = 'http://127.0.0.1:' + str(server.server_port) + '/auth/callback'
                params = {'client_id': profile_id or 'dynamic_agent_client', 'ext_agent_host_id': self.state['host_id'],
                          'response_type': 'code', 'redirect_uri': redirect, 'scope': SCOPES, 'resource': RESOURCE,
                          'state': state, 'nonce': nonce, 'code_challenge_method': 'S256',
                          'code_challenge': base64.urlsafe_b64encode(hashlib.sha256(verifier.encode('ascii')).digest()).rstrip(b'=').decode('ascii')}
                if previous is None:
                    params['agent_name_hint'] = title
                elif previous.get('id_token'):
                    params['id_token_hint'] = previous['id_token']
                if not webbrowser.open(AUTH + '/api/accounts/authorize?' + urllib.parse.urlencode(params)):
                    raise RuntimeError('未能打开浏览器登录窗口')
                deadline = time.monotonic() + 300
                while not result and not self.cancel_login.is_set() and time.monotonic() < deadline:
                    server.handle_request()
            if self.cancel_login.is_set():
                raise ValueError('已取消登录')
            if not result:
                raise ValueError('登录超时，请重新登录')
            if 'error' in result:
                raise ValueError('ChatGPT 登录未完成：' + result['error'])
            client_id = result.get('client_id', profile_id)
            if not client_id or client_id == 'dynamic_agent_client' or (profile_id and client_id != profile_id):
                raise ValueError('ChatGPT 账号注册不匹配')
            with self.lock:
                if previous is None:
                    self.state['profiles'].append({'client_id': client_id})
                    self._save()
            tokens = self._json(AUTH + '/api/accounts/oauth/token', {
                'grant_type': 'authorization_code', 'client_id': client_id, 'code': result['code'],
                'code_verifier': verifier, 'redirect_uri': redirect, 'resource': RESOURCE}, form=True)
            identity = self._identity(tokens['id_token'], client_id, nonce)
            if previous and previous.get('subject') and identity['sub'] != previous['subject']:
                raise ValueError('返回账号与原账号不一致')
            with self.lock:
                profile = next(p for p in self.state['profiles'] if p['client_id'] == client_id)
                profile.update({'subject': identity['sub'], 'issuer': identity['iss'],
                                'email': identity.get('email', identity['sub']), 'id_token': tokens['id_token'],
                                'access_token': tokens['access_token'], 'refresh_token': tokens['refresh_token'],
                                'scopes': tokens['scope'].split(), 'expires_at': time.time() + int(tokens['expires_in'])})
                self.state['active'] = client_id
                self._save()
            return self.public_state()
        finally:
            self.login_lock.release()

    def select(self, profile_id):
        with self.lock:
            if not any(p['client_id'] == profile_id for p in self.state['profiles']):
                raise ValueError('账号不存在')
            self.state['active'] = profile_id
            self._save()
        return self.public_state()

    def _account_id(self, profile_id):
        with self.lock:
            return self.state['active'] if profile_id is None else profile_id

    def _account_lock(self, profile_id):
        # Only rotation/revocation of the same credential must be serialized.
        with self.lock:
            return self.account_locks.setdefault(profile_id, threading.Lock())

    def _token(self, profile_id=None):
        profile_id = self._account_id(profile_id)
        if profile_id is None:
            raise ValueError('请先登录 ChatGPT')
        with self._account_lock(profile_id):
            with self.lock:
                profile = dict(self._profile(profile_id))
            if not profile.get('access_token'):
                raise ValueError('请重新登录 ChatGPT')
            if 'chatgpt.tokens.use.direct' not in profile['scopes']:
                raise ValueError('尚未授权使用 ChatGPT 订阅，请在登录页授权')
            if time.time() < profile['expires_at'] - 60:
                return profile['access_token']
            tokens = self._json(AUTH + '/api/accounts/oauth/token', {
                'grant_type': 'refresh_token', 'client_id': profile_id,
                'refresh_token': profile['refresh_token'], 'resource': RESOURCE}, form=True)
            if 'id_token' in tokens:
                identity = self._identity(tokens['id_token'], profile_id)
                if identity['sub'] != profile['subject']:
                    raise ValueError('ChatGPT 刷新身份不一致')
            with self.lock:
                current = self._profile(profile_id)
                if any(current.get(k) != profile[k] for k in ('access_token', 'refresh_token')):
                    raise ValueError('ChatGPT 登录状态已改变，请重新发送')
                current.update({'access_token': tokens['access_token'],
                                'refresh_token': tokens.get('refresh_token', profile['refresh_token']),
                                'scopes': tokens['scope'].split() if 'scope' in tokens else profile['scopes'],
                                'expires_at': time.time() + int(tokens['expires_in'])})
                if 'id_token' in tokens:
                    current['id_token'] = tokens['id_token']
                self._save()
                if 'chatgpt.tokens.use.direct' not in current['scopes']:
                    raise ValueError('ChatGPT 订阅使用授权已失效')
                return current['access_token']

    def list_models(self, profile_id=None):
        profile_id = self._account_id(profile_id)
        token = self._token(profile_id)
        result = self._json(RESOURCE + '/models', token=token)
        from image_naming import image_input_capability
        models = [{'slug': m['slug'], 'name': m['display_name'], 'image_input': image_input_capability(m),
                   'default_effort': m['default_reasoning_level'], **openai_capabilities(m)}
                  for m in result['models'] if m['visibility'] == 'list']
        with self.lock:
            if self._profile(profile_id).get('access_token') != token:
                raise ValueError('ChatGPT 登录状态已改变，请刷新模型列表')
            self.models[profile_id] = models
        return models

    def set_model(self, model):
        with self.lock:
            profile_id = self.state['active']
            if model not in [m['slug'] for m in self.models.get(profile_id, [])]:
                raise ValueError('请选择当前账号可用的模型')
            choices = model_settings(self.store, 'chatgpt_models_selected')
            choices[profile_id] = model
            self.store.put('chatgpt_models_selected', choices)
        return True

    def _model_capabilities(self, model, profile_id=None):
        with self.lock:
            if profile_id is None:
                profile_id = self.state['active']
            catalog = self.models.get(profile_id)
        if catalog is None:
            catalog = self.list_models(profile_id)
        selected = next((m for m in catalog if m['slug'] == model), None)
        if selected is None:
            raise ValueError('请选择当前账号可用的模型')
        return {**{key: selected[key] for key in ('modes', 'efforts', 'speeds')}, 'image_input': selected.get('image_input')}

    def model_options(self, model, profile_id=None):
        with self.lock:
            if profile_id is None:
                profile_id = self.state['active']
        capabilities = self._model_capabilities(model, profile_id)
        saved = model_settings(self.store, 'chatgpt_reasoning_selected', profile_id, model)
        return {**capabilities, 'selected': saved_selection(capabilities, saved, 'chatgpt', model),
                'efforts_by_mode': efforts_by_mode(capabilities, 'chatgpt', model)}

    def _reasoning(self, model, reasoning, profile_id=None):
        capabilities = self._model_capabilities(model, profile_id)
        if isinstance(reasoning, dict) and set(reasoning) == {'mode', 'effort'}:
            reasoning = {**reasoning, 'speed': 'default'}
        if isinstance(reasoning, dict) and reasoning.get('mode') == 'standard' and 'standard' not in capabilities['modes']:
            reasoning = {**reasoning, 'mode': 'default'}
        return validate_options(capabilities, reasoning, 'chatgpt', model)

    def set_reasoning(self, model, reasoning):
        profile_id = self._account_id(None)
        selected = self._reasoning(model, reasoning, profile_id)
        with self.lock:
            if profile_id != self.state['active']:
                raise ValueError('ChatGPT 账号已切换，请重新选择档位')
            choices = model_settings(self.store, 'chatgpt_reasoning_selected')
            if not isinstance(choices.get(profile_id), dict):
                choices[profile_id] = {}
            choices[profile_id][model] = selected
            self.set_model(model)
            self.store.put('chatgpt_reasoning_selected', choices)
        return selected

    def sign_out(self, profile_id=None):
        profile_id = self._account_id(profile_id)
        with self._account_lock(profile_id):
            with self.lock:
                profile = dict(self._profile(profile_id))
            try:
                if profile.get('refresh_token'):
                    with self._open(self._discovery()['revocation_endpoint'], {
                        'token': profile['refresh_token'], 'token_type_hint': 'refresh_token',
                        'client_id': profile['client_id']}, form=True) as response:
                        response.read()
            except (urllib.error.URLError, RuntimeError) as error:
                raise RuntimeError('未确认远程退出；请重试或在 ChatGPT 设置中断开连接') from error
            with self.lock:
                current = self._profile(profile_id)
                if any(current.get(k) != profile.get(k) for k in ('access_token', 'refresh_token')):
                    raise ValueError('ChatGPT 登录状态已改变，未退出新会话')
                for key in ('access_token', 'refresh_token', 'id_token', 'scopes', 'expires_at'):
                    current.pop(key, None)
                self.models.pop(profile_id, None)
                self._save()
        return self.public_state(profile_id)

    def welcome_seen(self, profile_id=None):
        with self.lock:
            self._profile(profile_id)['welcomed'] = True
            self._save()
        return True

    def new_chat(self):
        return new_chat(self.store, 'chatgpt')

    def delete_turn(self, index):
        if type(index) is not int or index < 0 or index % 2:
            raise ValueError('请选择要删除的提示词记录')
        with self.store.lock:
            history = read_history(self.store, 'chatgpt')
            if index + 1 >= len(history):
                raise ValueError('这条提示词记录已不存在')
            del history[index:index + 2]
            write_history(self.store, 'chatgpt', history)
            return public_history(history)

    def ask(self, message, model, context, reasoning, attachments=(), emit=ignore_progress, send_filter=None, allow_empty=False, *, history, profile_id=None, skills=None, pure_chat=False):
        if not isinstance(message, str) or not message.strip():
            raise ValueError('请输入对话内容' if pure_chat else '请填写需求')
        if not isinstance(context, dict) or set(context) - {'token_budget', 'reference_image', 'core'} != {'positive', 'negative', 'characters', 'readonly', 'story', 'character_limit'}:
            raise ValueError('当前编辑上下文不完整')
        profile_id = self._account_id(profile_id)
        selected_reasoning = self._reasoning(model, reasoning, profile_id)
        if pure_chat and any(a['kind'] == 'image' for a in attachments) and self._model_capabilities(model, profile_id)['image_input'] is False:
            raise ValueError('当前模型不支持图片，请换看图模型或移除图片')
        token = self._token(profile_id)
        original_context = context
        context, outbound = assistant_input(history, message, attachments, context, send_filter, pure_chat)
        inputs = [{'role': item['role'], 'content': content_blocks(item['content'], item.get('attachments', []), 'responses') if item['role'] == 'user' else item['content']} for item in outbound]
        instructions = PURE_CHAT_INSTRUCTIONS if pure_chat else assistant_instructions(
            self.store, context.get('token_budget', {}).get('advanced_prompts_enabled', True), skills)
        payload = {'model': model, 'instructions': instructions, 'input': inputs, 'store': False, 'stream': True,
                   'text': {'format': response_schema(pure_chat=pure_chat)}}
        apply_openai_options(payload, selected_reasoning)
        emit('request_options', selected_reasoning)
        with self._open(RESOURCE + '/responses', payload, token, send_filter=send_filter, emit=emit) as response:
            emit('waiting')
            text = read_completed_response(response, emit)
        emit('validating')
        result = parse_prompt_reply(decode_reply_json(text), context, allow_empty, original_context,
                                    attachments=attachments, pure_chat=pure_chat)
        turn = assistant_turn(message, attachments, model, selected_reasoning, result, pure_chat)
        turn['assistant']['reasoning'] = selected_reasoning
        return {'prompts': result, 'turn': turn}

    def name_image(self, content, attachments, model, reasoning, emit=ignore_progress, *, profile_id=None, organizing=False, character_sort=False):
        from image_naming import (NAMING_INSTRUCTIONS, title_schema, ORGANIZING_INSTRUCTIONS, organization_schema,
                                  CHARACTER_SORT_INSTRUCTIONS, character_sort_schema)
        profile_id = self._account_id(profile_id)
        token = self._token(profile_id)
        selected = self._reasoning(model, reasoning, profile_id)
        payload = {'model': model, 'instructions': CHARACTER_SORT_INSTRUCTIONS if character_sort else ORGANIZING_INSTRUCTIONS if organizing else NAMING_INSTRUCTIONS,
                   'input': [{'role':'user','content':content_blocks(content, attachments, 'responses')}],
                   'store':False, 'stream':True, 'text':{'format':character_sort_schema() if character_sort else organization_schema() if organizing else title_schema()}}
        apply_openai_options(payload, selected)
        emit('request_options', selected)
        with self._open(RESOURCE + '/responses', payload, token) as response:
            emit('waiting')
            text = read_completed_response(response,emit)
        emit('validating')
        return decode_reply_json(text)

    def recognize_workflow_core(self, content, attachments, model, reasoning, emit=ignore_progress, *, profile_id=None):
        from workflow_core import CORE_INSTRUCTIONS, core_schema
        profile_id = self._account_id(profile_id)
        token = self._token(profile_id)
        selected = self._reasoning(model, reasoning, profile_id)
        payload = {'model': model, 'instructions': CORE_INSTRUCTIONS,
                   'input': [{'role':'user','content':content_blocks(content, attachments, 'responses')}],
                   'store':False, 'stream':True, 'text':{'format':core_schema()}}
        apply_openai_options(payload, selected)
        emit('request_options', selected)
        with self._open(RESOURCE + '/responses', payload, token) as response:
            emit('waiting')
            text = read_completed_response(response,emit)
        emit('validating')
        return decode_reply_json(text)

    def review_text(self, content, model, reasoning, instructions, schema, emit=ignore_progress, *, profile_id=None, send_filter=None):
        profile_id = self._account_id(profile_id)
        token = self._token(profile_id)
        selected = self._reasoning(model, reasoning, profile_id)
        payload = {'model': model, 'instructions': instructions,
                   'input': [{'role':'user', 'content':content}], 'store':False, 'stream':True,
                   'text':{'format':schema}}
        apply_openai_options(payload, selected)
        emit('request_options', selected)
        with self._open(RESOURCE + '/responses', payload, token, send_filter=send_filter, emit=emit) as response:
            emit('waiting')
            text = read_completed_response(response, emit)
        emit('validating')
        return decode_reply_json(text)

    def classify_source(self, content, model, reasoning, emit=ignore_progress, *, profile_id=None):
        from ai_paste import PASTE_INSTRUCTIONS, paste_schema
        profile_id = self._account_id(profile_id)
        token = self._token(profile_id)
        selected = self._reasoning(model, reasoning, profile_id)
        payload = {'model': model, 'instructions': PASTE_INSTRUCTIONS,
                   'input': [{'role':'user','content':content}], 'store':False, 'stream':True,
                   'text':{'format':paste_schema()}}
        apply_openai_options(payload, selected)
        emit('request_options', selected)
        with self._open(RESOURCE + '/responses', payload, token) as response:
            emit('waiting')
            text = read_completed_response(response,emit)
        emit('validating')
        return decode_reply_json(text)

    def filter_source(self, content, model, reasoning, emit=ignore_progress, *, profile_id=None):
        from ai_paste import FILTER_INSTRUCTIONS, filter_schema
        profile_id = self._account_id(profile_id)
        token = self._token(profile_id)
        selected = self._reasoning(model, reasoning, profile_id)
        payload = {'model': model, 'instructions': FILTER_INSTRUCTIONS,
                   'input': [{'role':'user','content':content}], 'store':False, 'stream':True,
                   'text':{'format':filter_schema()}}
        apply_openai_options(payload, selected)
        emit('request_options', selected)
        with self._open(RESOURCE + '/responses', payload, token) as response:
            emit('waiting')
            text = read_completed_response(response,emit)
        emit('validating')
        return decode_reply_json(text)
