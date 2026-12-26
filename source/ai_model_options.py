"""Model-declared request options; unspecified options stay API defaults."""
import re
from urllib.parse import urlsplit

DEFAULT = {'mode': 'default', 'effort': 'default', 'speed': 'default'}
PROTOCOL_PROVIDERS = {
    'openai_chat': 'compatible', 'openai_responses': 'responses', 'anthropic': 'claude',
    'gemini': 'gemini', 'azure_openai': 'azure',
}
GEMINI_HOST = 'generativelanguage.googleapis.com'
_NON_CHAT_MODEL = re.compile(
    r'(?:^|[-_.])(?:embeddings?|aqa|imagen|veo|lyria|tts|audio|chirp|learnlm|speech|live)(?:[-_.]|$)')
GEMINI_GENERATION = re.compile(r'gemini-(2\.5|[34])(?:\.\d+)?(?:-|$)')
EFFORTS = ('none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra')
CLAUDE_ALWAYS_THINKS = ('claude-opus-5-5', 'claude-fable-5', 'claude-fable-5-1',
                        'claude-fable-5-2', 'claude-mythos-5', 'claude-mythos-5-1',
                        'claude-mythos-5-2', 'claude-mythos-preview')
CLAUDE_ADAPTIVE_ONLY = (*CLAUDE_ALWAYS_THINKS[:-1], 'claude-opus-5', 'claude-opus-4-8',
                       'claude-opus-4-7', 'claude-sonnet-5', 'claude-sonnet-5-5', 'claude-haiku-5-5')


def is_gemini_api(profile):
    protocol = profile.get('protocol', 'auto')
    if protocol not in ('auto', 'openai_chat'):
        return protocol == 'gemini'
    return profile['provider'] == 'gemini' or urlsplit(profile['base_url']).hostname == GEMINI_HOST


def _wire_profile(profile, protocol):
    provider = PROTOCOL_PROVIDERS[protocol]
    if protocol == 'openai_chat' and profile['provider'] in ('grok', 'deepseek', 'gemini'):
        provider = profile['provider']  # Chat transport with platform-specific options.
    if provider == 'responses' and profile['provider'] == 'responses':
        return profile
    return {**profile, 'provider': provider, 'protocol': protocol}


def resolve_auto_profile(profile, metadata):
    """Keep the saved preset intact; select a wire protocol without guessing from model names."""
    provider = profile['provider']
    protocol = profile.get('protocol')
    if protocol is not None and protocol != 'auto':
        return _wire_profile(profile, protocol)
    if protocol is None and provider not in ('responses', 'openai'):
        # Legacy connections other than the automatic relay have a fixed transport.
        if provider in ('grok', 'deepseek', 'claude', 'azure', 'compatible', 'gemini'):
            return profile
        return _wire_profile(profile, 'openai_chat')

    # A model-options query can precede URL setup for a new OpenAI connection.
    url = urlsplit(profile.get('base_url', ''))
    if url.hostname == GEMINI_HOST:
        if url.path.rstrip('/').lower().endswith('/openai'):
            return {**profile, 'provider': 'gemini', 'protocol': 'openai_chat'}
        return _wire_profile(profile, 'gemini')
    if url.hostname == 'api.anthropic.com':
        return _wire_profile(profile, 'anthropic')
    if url.hostname and url.hostname.endswith('.openai.azure.com'):
        return _wire_profile(profile, 'azure_openai')

    endpoints = metadata.get('supported_endpoint_types')
    if endpoints is None:
        endpoints = metadata.get('endpoint_types')
    default = {'openai': 'openai_responses', 'responses': 'openai_responses',
               'claude': 'anthropic', 'azure': 'azure_openai'}.get(provider, 'openai_chat')
    if endpoints is None:
        methods = metadata.get('supportedGenerationMethods')
        if isinstance(methods, list) and 'generateContent' in methods:
            return _wire_profile(profile, 'gemini')
        capabilities = metadata.get('capabilities')
        if (isinstance(capabilities, dict)
                and any(isinstance(capabilities.get(key), dict) for key in ('thinking', 'effort'))
                and metadata.get('supported_reasoning_levels') is None
                and metadata.get('supported_reasoning_modes') is None):
            return _wire_profile(profile, 'anthropic')
        return _wire_profile(profile, default)
    if not isinstance(endpoints, list) or any(not isinstance(item, str) for item in endpoints):
        raise ValueError('模型接口声明的协议列表格式无效')
    endpoints = {item.strip().lower().replace('_', '-').removeprefix('/v1/').removeprefix('/')
                 for item in endpoints if item.strip()}
    for protocol, aliases in (
            ('openai_responses', {'openai-response', 'responses', 'openai-responses'}),
            ('openai_chat', {'openai', 'chat', 'chat/completions', 'openai-chat', 'openai-chat-completions'}),
            ('anthropic', {'anthropic', 'claude', 'messages', 'claude-messages', 'anthropic-messages'}),
            ('gemini', {'gemini', 'google-gemini', 'generatecontent', 'gemini-generate-content', 'gemini-rest'})):
        if endpoints & aliases:
            return _wire_profile(profile, protocol)
    if endpoints:
        raise ValueError('当前模型声明的协议不受支持，请改选服务商对应连接协议')
    return _wire_profile(profile, default)


def _declared(items, key, allowed):
    # Some relays return a string list rather than the upstream object list.
    if not isinstance(items, list):
        raise ValueError('模型档位声明须为列表')
    values = [item.get(key) if isinstance(item, dict) else item for item in items]
    return [value for value in values if value in allowed]


def openai_capabilities(model):
    efforts = _declared(model['supported_reasoning_levels'], 'effort', EFFORTS)
    modes = _declared(model.get('supported_reasoning_modes', []), 'id', ('standard', 'pro'))
    speeds = _declared(model.get('service_tiers', []), 'id', ('priority', 'fast', 'ultrafast', 'flex'))
    return {'modes': ['default', *dict.fromkeys(modes)],
            'efforts': ['default', *dict.fromkeys(efforts)],
            'speeds': ['default', *dict.fromkeys(speeds)]}


def _claude_family(model, names):
    return any(model == name or model.startswith(name + '-20') for name in names)


def gemini_non_chat(model):
    return bool(_NON_CHAT_MODEL.search(model.rsplit('/', 1)[-1].lower()))


def is_gemini_model(model):
    # A relay can namespace the ID (e.g. google/gemini-3-pro). Keep the wire ID intact.
    return model.rsplit('/', 1)[-1].lower().startswith('gemini-') and not gemini_non_chat(model)


def external_capabilities(profile, model, metadata):
    metadata = metadata or {}
    try:
        profile = resolve_auto_profile(profile, metadata)
    except ValueError:
        pass  # UI remains usable; sending validates the protocol declaration.
    provider = profile['provider']
    result = {'modes': ['default'], 'efforts': ['default'], 'speeds': ['default']}
    if provider in ('responses', 'compatible', 'gemini', 'azure'):
        levels = metadata.get('supported_reasoning_levels')
        if levels is None:
            levels = (metadata.get('effort') or {}).get('supported_levels')
        if levels is None:
            levels = []
            if ((provider == 'gemini' and not gemini_non_chat(model))
                    or (provider == 'compatible' and is_gemini_model(model))):
                name = model.rsplit('/', 1)[-1].lower()
                if GEMINI_GENERATION.match(name) or 'thinking' in name:
                    levels = ['low', 'medium', 'high']
        return openai_capabilities({
            'supported_reasoning_levels': levels,
            'supported_reasoning_modes': metadata.get('supported_reasoning_modes', []),
            'service_tiers': metadata.get('service_tiers', []),
        })
    if provider == 'grok':
        known = {'grok-4.7': ['low', 'medium', 'high', 'xhigh'],
                 'grok-4.6': ['low', 'medium', 'high', 'xhigh'],
                 'grok-4.5': ['low', 'medium', 'high'],
                 'grok-4.3': ['none', 'low', 'medium', 'high']}
        result['efforts'] += known.get(model, [])
        if urlsplit(profile['base_url']).hostname == 'api.x.ai' and (model in known or metadata.get('effort')):
            result['speeds'].append('priority')
    elif provider == 'deepseek':
        effort = metadata.get('effort') or {}
        levels = effort.get('supported_levels')
        if levels is None and model in ('deepseek-flash', 'deepseek-v4-flash', 'deepseek-v4-pro'):
            levels = ['low', 'high', 'max']
        if levels is not None:
            result['modes'] += ['enabled', 'disabled']
            result['efforts'] += [level for level in levels if level in EFFORTS]
    elif provider == 'claude':
        capabilities = metadata.get('capabilities') or {}
        effort = capabilities.get('effort') or {}
        thinking = capabilities.get('thinking') or {}
        if effort:
            result['efforts'] += [level for level in EFFORTS if effort.get(level, {}).get('supported')]
        if thinking:
            types = thinking.get('types') or {}
            result['modes'] += [kind for kind in ('adaptive', 'enabled', 'disabled', 'between_tools')
                                if types.get(kind, {}).get('supported')]
        if _claude_family(model, CLAUDE_ALWAYS_THINKS) and 'disabled' in result['modes']:
            result['modes'].remove('disabled')
        if _claude_family(model, CLAUDE_ADAPTIVE_ONLY) and 'enabled' in result['modes']:
            result['modes'].remove('enabled')
        if not _claude_family(model, ('claude-sonnet-5-5',)) and 'between_tools' in result['modes']:
            result['modes'].remove('between_tools')
        if _claude_family(model, ('claude-sonnet-5-5',)) and 'disabled' in result['modes']:
            result['modes'].remove('disabled')
        if urlsplit(profile['base_url']).hostname == 'api.anthropic.com' and _claude_family(
                model, ('claude-opus-5-5', 'claude-fable-5-2', 'claude-mythos-5-2')):
            result['speeds'].append('fast')
    if provider in ('grok', 'claude') and metadata.get('service_tiers'):
        tier = 'priority' if provider == 'grok' else 'fast'
        if tier not in result['speeds'] and _declared(metadata['service_tiers'], 'id', (tier,)):
            result['speeds'].append(tier)
    if provider == 'grok' and metadata.get('effort'):
        result['efforts'] = ['default', *[level for level in metadata['effort']['supported_levels'] if level in EFFORTS]]
        if model in known:
            result['efforts'] = [level for level in result['efforts'] if level == 'default' or level in known[model]]
    return result


def _combination_error(provider, model, value):
    if provider == 'deepseek' and value['mode'] == 'disabled' and value['effort'] != 'default':
        return '关闭思考时请将思考强度设为接口默认'
    if provider == 'claude' and value['effort'] in ('xhigh', 'max') and (
            value['mode'] == 'between_tools' or value['mode'] == 'disabled' and
            _claude_family(model, ('claude-opus-5', 'claude-haiku-5-5'))):
        return '当前关闭思考的模式不支持极高或最大强度，请降低强度或开启自适应思考'
    return None


def efforts_by_mode(capabilities, provider, model):
    return {mode: [effort for effort in capabilities['efforts']
                   if _combination_error(provider, model,
                                         {'mode': mode, 'effort': effort, 'speed': 'default'}) is None]
            for mode in capabilities['modes']}


def saved_selection(capabilities, saved, provider, model):
    result = {key: saved.get(key, 'default') for key in DEFAULT}
    if result['mode'] == 'standard' and 'standard' not in capabilities['modes']:
        result['mode'] = 'default'
    for key in DEFAULT:
        if result[key] not in capabilities[{'mode': 'modes', 'effort': 'efforts', 'speed': 'speeds'}[key]]:
            result[key] = 'default'
    if _combination_error(provider, model, result):
        result['effort'] = 'default'
    return result


def validate_options(capabilities, value, provider, model):
    if not isinstance(value, dict) or set(value) != set(DEFAULT):
        raise ValueError('请选择模式、思考强度和速度')
    for key, title in (('mode', '模式'), ('effort', '思考强度'), ('speed', '速度')):
        if value[key] not in capabilities[{'mode': 'modes', 'effort': 'efforts', 'speed': 'speeds'}[key]]:
            raise ValueError('当前模型不支持所选' + title + '，请重新选择')
    error = _combination_error(provider, model, value)
    if error:
        raise ValueError(error)
    return dict(value)


def apply_openai_options(payload, selected):
    reasoning = {}
    if selected['mode'] != 'default':
        reasoning['mode'] = selected['mode']
    if selected['effort'] != 'default':
        reasoning['effort'] = selected['effort']
    if reasoning:
        payload['reasoning'] = reasoning
    if selected['speed'] != 'default':
        payload['service_tier'] = selected['speed']


def apply_external_options(payload, provider, selected):
    mode, effort, speed = (selected[key] for key in ('mode', 'effort', 'speed'))
    if provider == 'claude':
        if mode != 'default':
            payload['thinking'] = {'type': mode}
            if mode == 'enabled':
                payload['thinking']['budget_tokens'] = 4096
        if effort != 'default':
            payload['output_config']['effort'] = effort
        if speed != 'default':
            payload['speed'] = speed
    else:
        if provider == 'deepseek' and mode != 'default':
            payload['thinking'] = {'type': mode}
        if effort != 'default':
            payload['reasoning_effort'] = effort
        if speed != 'default':
            payload['service_tier'] = speed
