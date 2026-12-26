"""Lossless PNG metadata updates. The SQLite id remains the hash of the input, not the rewritten file."""
import copy
import hashlib
import io
import json
import os
import struct
import tempfile
import zlib
from contextlib import contextmanager

from PIL import Image, PngImagePlugin

from prompt_core import compose_prompt_cores

SNAPSHOT_KEY = 'NovelAI-Shang'
LEGACY_KEY = 'NovelAI Desk'


def compact(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'), allow_nan=False)


def standard_fields(desk, defaults):
    original = desk['metadata']
    draft = desk.get('draft', desk['snapshot'])
    source = {'characters': copy.deepcopy(draft['characters'])}
    source.update({k: draft[k] for k in ('positive', 'negative', 'core', 'prompt_chunks', 'advanced_prompts_enabled') if k in draft})
    for owner in [source, *source['characters']]:
        if owner.get('core') is None:
            owner.pop('core', None)
        owner.setdefault('positive', '')
        owner.setdefault('negative', '')
    composed = compose_prompt_cores(source)
    comment = original.get('Comment')
    comment = copy.deepcopy(comment) if isinstance(comment, dict) else {}
    for key in ('seed', 'model', 'steps', 'scale', 'sampler', 'noise_schedule', 'cfg_rescale', 'width', 'height'):
        comment[key] = draft.get(key, comment.get(key, defaults[key]))
    if isinstance(comment['seed'], str) and comment['seed'].isdecimal():
        comment['seed'] = int(comment['seed'])
    comment.update(prompt=composed['positive'], uc=composed['negative'], negative_prompt=composed['negative'])
    for side, key in [('positive', 'v4_prompt'), ('negative', 'v4_negative_prompt')]:
        v4 = comment.get(key) or {}
        v4['use_coords'] = draft.get('use_coords', False)
        v4.setdefault('use_order', True)
        v4['caption'] = {'base_caption': composed[side], 'char_captions': [
            {'char_caption': ch[side], 'centers': ch.get('centers', [{'x': .5, 'y': .5}])}
            for ch in composed['characters']]}
        comment[key] = v4
    return {'Title': desk['title'], 'Description': composed['positive'], 'Software': 'NovelAI',
            'Source': original.get('Source') or 'NovelAI Diffusion ' + comment['model'],
            'Comment': compact(comment), SNAPSHOT_KEY: compact(desk)}


def chunks(data):
    pos = 8
    while pos < len(data):
        if len(data) - pos < 12:
            raise ValueError('PNG 数据块不完整')
        size, kind = struct.unpack_from('>I4s', data, pos)
        end = pos + 12 + size
        chunk = data[pos:end]
        if end > len(data) or zlib.crc32(chunk[4:-4]) != int.from_bytes(chunk[-4:], 'big'):
            raise ValueError('PNG 数据块损坏')
        yield kind, chunk
        if kind == b'IEND':
            if end < len(data):
                yield b'tail', data[end:]
            return
        pos = end
    raise ValueError('PNG 结束块缺失')


def encode(data, desk, defaults):
    if not data.startswith(b'\x89PNG\r\n\x1a\n'):
        with Image.open(io.BytesIO(data)) as im, io.BytesIO() as output:
            im.save(output, format='PNG')
            data = output.getvalue()
    fields = standard_fields(desk, defaults)
    if 'Generation time' in desk['metadata']:
        fields['Generation time'] = str(desk['metadata']['Generation time'])
    info = PngImagePlugin.PngInfo()
    for key, value in fields.items():
        # Only compress the private block and respect Pillow's per-chunk inflate limit.
        compress = key == SNAPSHOT_KEY and len(value.encode('utf-8')) < PngImagePlugin.MAX_TEXT_CHUNK
        info.add_itxt(key, value, zip=compress)
    replaced = {key.encode('ascii') for key in (*fields, LEGACY_KEY)}
    output = io.BytesIO()
    output.write(data[:8])
    for kind, chunk in chunks(data):
        if kind in (b'iTXt', b'tEXt', b'zTXt') and chunk[8:-4].partition(b'\0')[0] in replaced:
            continue
        output.write(chunk)
        if kind == b'IHDR':
            for text_kind, payload, *_ in info.chunks:
                PngImagePlugin.putchunk(output, text_kind, payload)
    return output.getvalue()


def image_digest(data):
    # Hash every non-text byte, including palette, alpha, ICC and animation data.
    result = hashlib.sha256()
    for kind, chunk in chunks(data):
        if kind not in (b'tEXt', b'iTXt', b'zTXt'):
            result.update(chunk)
    return result.digest()


def check_png(data, desk, defaults, *, original=None):
    """Validate pixels and all serialized fields, including optional draft and ancestry."""
    if original is not None and data != original and image_digest(data) != image_digest(original):
        raise ValueError('PNG 非文本数据发生变化，未提交')
    with Image.open(io.BytesIO(data)) as im:
        if im.format != 'PNG':
            raise ValueError('图库原图不是 PNG')
        im.verify()
    with Image.open(io.BytesIO(data)) as im:
        im.load()
        for key, expected in standard_fields(desk, defaults).items():
            if im.info.get(key) != expected:
                raise ValueError('PNG 回读校验失败：' + key)


def parse_sidecar(raw):
    def unique(items):
        value = dict(items)
        if len(value) != len(items):
            raise ValueError('JSON 存在重复键')
        return value
    value = json.loads(raw.decode('utf-8-sig'), object_pairs_hook=unique)
    if not isinstance(value, dict):
        raise ValueError('图片 JSON 须为对象')
    return value


def merge_parameters(meta, extra):
    params = extra.get('Comment', extra)
    if isinstance(params, str):
        params = json.loads(params)
    if not isinstance(params, dict) or not params.keys() & {
            'prompt', 'uc', 'negative_prompt', 'v4_prompt', 'v4_negative_prompt',
            'seed', 'steps', 'sampler', 'noise_schedule', 'scale', 'cfg_rescale', 'model', 'width', 'height'}:
        raise ValueError('外部 JSON 不含可识别的图片参数')
    if 'Comment' in extra:
        meta.update({k: extra[k] for k in ('Title', 'Description', 'Software', 'Source') if k in extra})
    previous = meta['Comment']
    meta['Comment'] = {**previous, **params} if isinstance(previous, dict) else params


def same_value(a, b):
    return json.dumps(a, sort_keys=True, allow_nan=False) == json.dumps(b, sort_keys=True, allow_nan=False)


def reconcile(data, embedded, raw, desk):
    """Only accept an identifiable Desk companion. Never discard unrepresented or conflicting fields."""
    old = parse_sidecar(raw)
    allowed = {'version', 'sha256', 'title', 'metadata', 'snapshot'}
    if (old.keys() - allowed or not same_value(old.get('version', 1), 1) or old.get('sha256', desk['sha256']) != desk['sha256']
            or old.get('title') != desk['title'] or not isinstance(old.get('snapshot'), dict)
            or not isinstance(old.get('metadata'), dict)):
        raise ValueError('旧 JSON 身份或格式不匹配')
    for key in ('snapshot', 'metadata'):
        for field, value in old[key].items():
            if field in desk[key] and not same_value(desk[key][field], value):
                raise ValueError('旧 JSON 与图库数据不匹配：' + field)
            desk[key][field] = value
    if embedded is None:
        if hashlib.sha256(data).hexdigest() != desk['sha256'] or 'sha256' not in old:
            raise ValueError('无 NovelAI-Shang 快照，无法核实原图哈希')
    else:
        if embedded.get('sha256', desk['sha256']) != desk['sha256'] or embedded.get('title') != desk['title']:
            raise ValueError('PNG 与图库身份不匹配')
        if embedded.get('version', 1) not in (1, 2):
            raise ValueError('未知 NovelAI-Shang 快照版本，保留原文件')
        if any(k in embedded and k not in desk for k in ('draft', 'prompt_versions')):
            raise ValueError('PNG 有未在图库中登记的编辑分支，保留原文件')
        if embedded.keys() - {'version', 'title', 'sha256', 'snapshot', 'metadata', 'draft', 'prompt_versions', 'lineage'}:
            raise ValueError('PNG 有未知 NovelAI-Shang 字段，保留原文件')
        for key in ('snapshot', 'metadata'):
            if not isinstance(embedded.get(key), dict):
                raise ValueError('旧 PNG 快照不完整')
            for field, value in embedded[key].items():
                if field not in desk[key] or not same_value(desk[key][field], value):
                    raise ValueError('旧 PNG 与图库数据不匹配：' + field)
        if 'sha256' not in old and not all(same_value(old[k], embedded[k]) for k in ('snapshot', 'metadata')):
            raise ValueError('缺少可校验的原图编号')


@contextmanager
def staged(path, data):
    # A sibling on the same volume enables atomic replacement, even on exFAT.
    fd, name = tempfile.mkstemp(dir=path.parent, suffix='.tmp')
    os.close(fd)
    temp = path.with_name(os.path.basename(name))
    try:
        temp.write_bytes(data)
        yield temp
    finally:
        temp.unlink(missing_ok=True)


def restore_bytes(path, data):
    with staged(path, data) as temp:
        os.replace(temp, path)


def create_file(path, data):
    with path.open('xb') as output:
        try:
            output.write(data)
            output.flush()
        except OSError:
            output.close()
            path.unlink()
            raise
