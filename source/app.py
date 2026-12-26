from __future__ import annotations

import argparse
import atexit
import base64
from collections import OrderedDict
import copy
from contextlib import closing, contextmanager, ExitStack, nullcontext
import ctypes
from ctypes import wintypes
import errno
import gzip
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import io
import json
import math
import os
from pathlib import Path
import re
import secrets
import sqlite3
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
import weakref
import zipfile

from PIL import Image, ExifTags
import gallery_png
import image_edit
from mobile_server import MobileServer
from send_filter import filter_prompt_tags
from network_transport import open_response
from public_identity import APP_TITLES, public_data_dir
from gallery_folders import FOLDER_SQL
from prompt_tokens import MODEL_ALIASES, normalize_model_id
from send_filter_settings import (DEFAULT_SEND_FILTER, validate_send_filter, load_send_filter,
                                  filter_outbound_context,
                                  has_outbound_protection, load_workspace_send_filters,
                                  save_workspace_send_filter, inherit_workspace_send_filters,
                                  prune_workspace_send_filters_in_conn)

VERSION = '2.0.136'
PUBLIC_VERSION = VERSION + '-public.1'
AI_PINNED_MODELS_KEY = 'ai_pinned_models_v1'
AI_CHAT_MODES = ('prompt', 'strict', 'pure_chat')
DEFAULT_DATA_DIR = public_data_dir()
MODELS = {
    'nai-diffusion-4-5-full': 'V4.5 Full',
    'nai-diffusion-4-5-curated': 'V4.5 Curated',
    'nai-diffusion-5-full': 'V5 Full',
    'nai-diffusion-5-curated': 'V5 Curated',
}
DEFAULT = {
    'title': '', 'positive': '', 'negative': '', 'characters': [], 'use_coords': False,
    'model': 'nai-diffusion-4-5-full', 'width': 832, 'height': 1216,
    'steps': 28, 'scale': 5, 'seed': '', 'sampler': 'k_euler_ancestral',
    'noise_schedule': 'karras', 'cfg_rescale': 0, 'count': 1, 'precise_references': [],
}
GALLERY_CHARACTERS_SQL = """
SELECT images.id AS image_id, trim(json_extract(person.value,'$.name')) AS name
FROM images, json_each(images.snapshot,'$.characters') AS person
WHERE trim(json_extract(person.value,'$.name')) <> ''
UNION
SELECT images.id AS image_id, trim(json_extract(state.value,'$.character')) AS name
FROM images JOIN state ON state.key = 'image_character_sort:' || images.id
WHERE json_extract(state.value,'$.status') = 'classified'
  AND trim(json_extract(state.value,'$.character')) <> ''
"""
RESERVED_FOLDER = re.compile(r'(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\..*)?', re.IGNORECASE)


def dumps(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'))


def data_url(data, mime='image/png'):
    return 'data:' + mime + ';base64,' + base64.b64encode(data).decode('ascii')


class Blob(ctypes.Structure):
    _fields_ = [('cbData', wintypes.DWORD), ('pbData', ctypes.POINTER(ctypes.c_ubyte))]


def crypt(data, decrypt=False):
    buf = (ctypes.c_ubyte * len(data)).from_buffer_copy(data)
    source, result = Blob(len(data), buf), Blob()
    library = ctypes.WinDLL('crypt32', use_last_error=True)
    func = library.CryptUnprotectData if decrypt else library.CryptProtectData
    func.argtypes = [ctypes.POINTER(Blob), ctypes.c_void_p, ctypes.c_void_p,
                     ctypes.c_void_p, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(Blob)]
    func.restype = wintypes.BOOL
    if not func(ctypes.byref(source), None, None, None, None, 1, ctypes.byref(result)):
        raise ctypes.WinError(ctypes.get_last_error())
    output = ctypes.string_at(result.pbData, result.cbData)
    local_free = ctypes.WinDLL('kernel32').LocalFree
    local_free.argtypes = [ctypes.c_void_p]
    local_free.restype = ctypes.c_void_p
    local_free(result.pbData)
    return output


def read_metadata(data, *, jpeg_exif=False):
    with Image.open(io.BytesIO(data)) as im:
        im.load()
        meta = {k: im.info[k] for k in ('Description', 'Comment', 'Software', 'Source', 'Title', 'Generation time') if k in im.info}
        key = gallery_png.SNAPSHOT_KEY if gallery_png.SNAPSHOT_KEY in im.info else gallery_png.LEGACY_KEY
        desk = json.loads(im.info[key]) if key in im.info else None
        if key in im.info and not isinstance(desk, dict):
            raise ValueError('NovelAI-Shang 快照格式无效')
        if 'Comment' not in meta and (im.format == 'WEBP' or (jpeg_exif and im.format == 'JPEG')):
            exif = im.getexif()
            meta['Description'] = exif.get(270, '')
            meta['Source'] = exif.get(305, '')
            comment = exif.get_ifd(ExifTags.IFD.Exif).get(37510, exif.get(37510, ''))
            if isinstance(comment, bytes):
                if comment.startswith(b'UNICODE\x00'):
                    # EXIF Unicode may omit the BOM. A JSON opening brace or
                    # leading whitespace starts with a zero byte in UTF-16BE.
                    text = comment[8:]
                    comment = text.decode('utf-16-be' if text.startswith(b'\x00') else 'utf-16')
                else:
                    comment = comment.removeprefix(b'ASCII\x00\x00\x00').decode('utf-8')
            if comment:
                meta['Comment'] = comment.rstrip('\x00')
        if 'Comment' not in meta and 'A' in im.getbands():
            alpha = im.getchannel('A').transpose(Image.Transpose.TRANSPOSE).tobytes()

            def unpack(start, count):
                if (start + count) * 8 > len(alpha):
                    raise ValueError('图片元数据不完整')
                return bytes(sum((alpha[(start + i) * 8 + j] & 1) << (7 - j)
                                 for j in range(8)) for i in range(count))

            if len(alpha) >= 120 and unpack(0, 15) == b'stealth_pngcomp':
                bits = int.from_bytes(unpack(15, 4), 'big')
                if not bits or bits % 8:
                    raise ValueError('图片元数据长度无效')
                length = bits // 8
                with gzip.GzipFile(fileobj=io.BytesIO(unpack(19, length))) as stream:
                    raw = stream.read(4 * 1024 * 1024 + 1)
                if len(raw) > 4 * 1024 * 1024:
                    raise ValueError('图片元数据超过 4 MB')
                meta = json.loads(raw)
                if 'Comment' not in meta and ('prompt' in meta or 'v4_prompt' in meta or 'v4_negative_prompt' in meta):
                    meta = {'Comment': meta}
        comment = meta.get('Comment', {})
        if isinstance(comment, str):
            try:
                parsed_comment = json.loads(comment)
            except json.JSONDecodeError:
                pass  # Ordinary image comments are not NovelAI parameter JSON.
            else:
                if isinstance(parsed_comment, dict):
                    comment = parsed_comment
        meta['Comment'] = comment
        if desk is not None:
            meta['Desk'] = desk
        return meta, im.size, im.format


def _oriented_size(source):
    # Match ImageOps.exif_transpose when quoting or previewing without decoding the bitmap.
    swap = source.getexif().get(ExifTags.Base.Orientation) in (5, 6, 7, 8)
    return source.size[::-1] if swap else source.size


def normalize_generation_size(draft):
    """Align an image-derived draft, not the source pixels or its recorded metadata."""
    result = draft.copy()
    for key in ('width', 'height'):
        if key in result:
            result[key] = image_edit.align_dimension(result[key])
    return result


def _restore_image_draft(key, value):
    # A prompt switch saves the working copy before returning. Align it on read,
    # whether it comes from saved edits or the original gallery snapshot.
    if key.startswith('image_draft:') and value is not None:
        draft = normalize_generation_size(value)
        # Archived edit settings describe the last job, not an active input.
        for name in ('image_edit', 'upscaled_from', 'upscale_scale', 'director_tool', 'composed_manga'):
            draft.pop(name, None)
        return draft
    return value


def draft_from_metadata(meta, size):
    c = meta['Comment'] if isinstance(meta.get('Comment'), dict) else {}
    positive = c.get('v4_prompt') or {}
    if 'Desk' in meta:
        draft = copy.deepcopy(meta['Desk'].get('draft', meta['Desk']['snapshot']))
        draft['model'] = normalize_model_id(draft['model'])
        draft.setdefault('precise_references', [])
        draft.setdefault('use_coords', positive.get('use_coords', False))
        return normalize_generation_size(draft)
    draft = copy.deepcopy(DEFAULT)
    draft['use_coords'] = positive.get('use_coords', False)
    draft['positive'] = c.get('prompt', meta.get('Description', ''))
    draft['negative'] = c.get('uc', c.get('negative_prompt', ''))
    draft['width'], draft['height'] = c.get('width', size[0]), c.get('height', size[1])
    for key in ('steps', 'scale', 'seed', 'sampler', 'noise_schedule', 'cfg_rescale'):
        if key in c:
            draft[key] = c[key]
    model = c.get('model', c.get('model_name'))
    if model:
        draft['model'] = normalize_model_id(model)
    elif 'V5' in meta.get('Source', ''):
        draft['model'] = 'nai-diffusion-5-full'
    if 'v4_prompt' in c or 'v4_negative_prompt' in c:
        cap = c['v4_prompt']['caption'] if c.get('v4_prompt') is not None else {}
        draft['positive'] = cap.get('base_caption', draft['positive'])
        negatives = c['v4_negative_prompt']['caption'] if c.get('v4_negative_prompt') is not None else {}
        draft['negative'] = negatives.get('base_caption', draft['negative'])
        pc, nc = cap.get('char_captions', []), negatives.get('char_captions', [])
        if not isinstance(pc, list) or not isinstance(nc, list):
            raise ValueError('图片角色提示词须为列表')
        for i in range(max(len(pc), len(nc))):
            ch = pc[i] if i < len(pc) and pc[i] is not None else {}
            neg = nc[i] if i < len(nc) and nc[i] is not None else {}
            draft['characters'].append({
                'name': f'角色 {i + 1}', 'positive': ch.get('char_caption', ''),
                'negative': neg.get('char_caption', ''),
                'centers': ch.get('centers', neg.get('centers', [{'x': .5, 'y': .5}])),
            })
    return normalize_generation_size(draft)


def image_with_snapshot(data, snapshot, meta, title):
    desk = dict(meta['Desk']) if 'Desk' in meta else {'metadata': meta}
    desk.update(version=2, title=title, snapshot=snapshot)
    return gallery_png.encode(data, desk, DEFAULT)


def _encode_record(data, desk):
    return image_with_snapshot(data, desk['snapshot'], {'Desk': desk}, desk['title'])


def _png_record(row):
    desk = dict(version=2, title=row['title'], sha256=row['id'], snapshot=json.loads(row['snapshot']),
                metadata=json.loads(row['metadata']), lineage={'parent_id': row['parent_id'], 'label': row['label'] or ''})
    if row['draft']:
        desk['draft'] = json.loads(row['draft'])
        if row['versions']:
            desk['prompt_versions'] = json.loads(row['versions'])
    return desk


def _validate_legacy(data, raw, desk):
    meta, _, fmt = read_metadata(data)
    if fmt != 'PNG':
        raise ValueError('原图不是 PNG，未清理')
    gallery_png.reconcile(data, meta.get('Desk'), raw, desk)


def prompt_protected_ranges(text):
    stack, ranges = [], []
    for match in re.finditer(r'[-+]?\d+(?:\.\d+)?::|::|[{}\[\]()]', text):
        token = match.group(0)
        if token == '::':
            if stack and stack[-1][0] == 'weight':
                _, start = stack.pop()
                ranges.append((start, match.end()))
        elif token.endswith('::'):
            stack.append(('weight', match.start()))
        elif token in '{[(':
            stack.append((token, match.start()))
        else:
            opener = {'}': '{', ']': '[', ')': '('}[token]
            if stack and stack[-1][0] == opener:
                _, start = stack.pop()
                ranges.append((start, match.end()))
    ranges.extend((start, len(text)) for _, start in stack)
    return ranges


def split_prompt_tags(text):
    ranges = prompt_protected_ranges(text)
    parts, start, index = [], 0, 0
    while index < len(text):
        char = text[index]
        inside = any(begin < index < end for begin, end in ranges)
        if char not in ',，\n\r' or inside:
            index += 1
            continue
        end = index + 1
        if char == '\r' and end < len(text) and text[end] == '\n':
            end += 1
        while end < len(text) and text[end] in ' \t':
            end += 1
        parts.append((text[start:index], text[index:end]))
        start = index = end
    parts.append((text[start:], ''))
    return parts


def normalize_prompt_tag(value):
    return re.sub(r'\s+', ' ', value.strip()).casefold()


def build_request(draft, send_filter=None, reference_root=None):
    from prompt_core import validate_core_output, compose_prompt_cores
    use_coords = draft.get('use_coords', False)
    if type(use_coords) is not bool:
        raise ValueError('角色站位开关 use_coords 须为布尔值')
    enabled = draft.get('advanced_prompts_enabled', True)
    if type(enabled) is not bool:
        raise ValueError('高级提示词开关须为布尔值')
    validate_send_filter(send_filter)
    validate_core_output(draft)
    draft = compose_prompt_cores(draft)
    draft['model'] = normalize_model_id(draft['model'])
    if draft['model'] not in MODELS:
        raise ValueError('请选择模型')
    if not draft['positive'].strip() and not draft['characters']:
        raise ValueError('请填写提示词')
    width, height = int(draft['width']), int(draft['height'])
    if not (64 <= width <= 2048 and 64 <= height <= 2048 and width % 64 == height % 64 == 0):
        raise ValueError('尺寸须为 64 的倍数，范围 64–2048')
    if not 1 <= int(draft['steps']) <= 50 or not 0 <= float(draft['scale']) <= 10:
        raise ValueError('步数范围 1–50，Guidance 范围 0–10')
    seed = secrets.randbelow(2**32) if str(draft['seed']).strip() == '' else int(draft['seed'])
    if not 0 <= seed < 2**32:
        raise ValueError('Seed 范围 0–4294967295')
    characters = draft['characters']
    if len(characters) > (22 if draft['model'].startswith('nai-diffusion-5-') else 6):
        raise ValueError('角色数量超出模型上限')
    for index, character in enumerate(characters, 1):
        centers = character.setdefault('centers', [{'x': .5, 'y': .5}])
        if not isinstance(centers, list) or not centers or not all(
                isinstance(point, dict) and all(type(point.get(axis)) in (int, float)
                                                and 0 <= point[axis] <= 1 for axis in ('x', 'y'))
                for point in centers):
            raise ValueError(f'角色 {index} 的 centers 须为非空坐标列表，x、y 须为 0 到 1 的数值')

    def caption(key):
        return {'caption': {'base_caption': draft[key], 'char_captions': [
            {'char_caption': c[key], 'centers': c['centers']} for c in characters
        ]}, 'use_coords': use_coords, 'use_order': True}
    p = {
        'params_version': 3, 'width': width, 'height': height,
        'scale': float(draft['scale']), 'steps': int(draft['steps']),
        'seed': seed, 'n_samples': 1, 'sampler': draft['sampler'],
        'noise_schedule': draft['noise_schedule'], 'cfg_rescale': float(draft['cfg_rescale']),
        'negative_prompt': draft['negative'], 'qualityToggle': False, 'ucPreset': 3,
        'sm': False, 'sm_dyn': False, 'dynamic_thresholding': False,
        'legacy': False, 'legacy_v3_extend': False, 'image_format': 'png',
        'v4_prompt': caption('positive'), 'v4_negative_prompt': caption('negative'),
    }
    from precise_reference import ReferenceImages, validate_references
    references = validate_references(draft.get('precise_references', []), draft['model'])
    if references:
        if reference_root is None:
            raise ValueError('参考图片库未指定')
        p.update(ReferenceImages(reference_root).parameters(references, draft['model']))
    request = {'input': draft['positive'], 'model': draft['model'], 'action': 'generate', 'parameters': p}
    return image_edit.apply_edit(request, draft)


def estimate_cost(draft, account):
    from precise_reference import REFERENCE_POINTS, validate_references
    draft = dict(draft, model=normalize_model_id(draft['model']))
    reference_count = len(validate_references(draft.get('precise_references', []), draft['model']))
    reference_cost = reference_count * REFERENCE_POINTS
    if draft['model'] not in MODELS:
        raise ValueError('请选择模型')
    width, height, steps, count = (draft[key] for key in ('width', 'height', 'steps', 'count'))
    if not all(isinstance(value, (int, float)) and math.isfinite(value) and int(value) == value
               for value in (width, height, steps, count)):
        raise ValueError('尺寸、步数和张数须为整数')
    if not (64 <= width <= 2048 and 64 <= height <= 2048 and width % 64 == height % 64 == 0):
        raise ValueError('尺寸须为 64 的倍数，范围 64–2048')
    if not 1 <= steps <= 50 or not 1 <= count <= 50:
        raise ValueError('步数和张数范围 1–50')
    if account is None:
        return {'known': False, 'account': None}
    pixels = width * height
    base = math.ceil(2.951823174884865e-6 * pixels + 5.753298233447344e-7 * pixels * steps)
    v5 = draft['model'].startswith('nai-diffusion-5-')
    edit = image_edit.settings(draft)
    paid = max(math.ceil(base * (1.5 if v5 else 1) * (edit['strength'] if edit else 1)), 2)
    eligible = account['active'] and account['tier'] >= 3 and pixels <= 1048576 and steps <= 28
    mode, price, reason = 'paid', paid, '按当前模型、尺寸和步数计点'
    usage = account['usage']
    if edit:
        name = '图生图' if edit['mode'] == 'img2img' else '局部重绘'
        reason = f"{name}（强度 {edit['strength']:.2f}）按模型、尺寸与步数计点"
    elif eligible and not v5:
        mode, price, reason = 'free', 0, 'Opus · 标准尺寸且不超过 28 Steps'
    elif eligible and usage is not None and not usage['isNegative']:
        mode, price, reason = 'allowance', 0, 'V5 额度内 · 耗尽后按点数计费'
    elif eligible and usage is None:
        mode, reason = 'uncertain', 'V5 额度未返回 · 按扣点上限预估'
    elif eligible:
        reason = 'V5 额度已耗尽'
    elif steps > 28 and account['active'] and account['tier'] >= 3:
        reason = '超过 28 Steps' + (' · 同时超出标准尺寸' if pixels > 1048576 else '')
    elif pixels > 1048576 and account['active'] and account['tier'] >= 3:
        reason = '超出标准尺寸'
    if reference_count:
        price += reference_cost
        paid += reference_cost
        reason += f' · 精确参考 {reference_count} 张 × {REFERENCE_POINTS} 点'
        if mode in ('free', 'allowance'):
            mode = 'reference'
    if edit and edit['mode'] == 'infill' and v5 and reference_count:
        reason += ' · V5 局部重绘可能不支持精确参考，可改用 V4.5'
    if pixels > 3 * 1024 * 1024:
        reason += ' · 超过官网 3,145,728 像素范围，建议调小尺寸'
    total = price * int(count)
    return {'known': True, 'model': draft['model'], 'mode': mode, 'reason': reason, 'per_image': price, 'total': total,
            'paid_per_image': paid, 'reference_count': reference_count, 'reference_cost_per_image': reference_cost,
            'count': int(count), 'balance': account['anlas'],
            'after': account['anlas'] - total, 'affordable': account['anlas'] >= total,
            'account': account}


def _png_io(operation, *args):
    # Windows Explorer and virus scanners can briefly deny opens / replacement.
    for delay in (0.01, 0.02, 0.04):
        try:
            return operation(*args)
        except OSError as exc:
            if (not isinstance(exc, PermissionError) and exc.errno not in (errno.EBUSY, errno.EAGAIN)
                    and getattr(exc, 'winerror', None) not in (32, 33)):
                raise
            time.sleep(delay)
    return operation(*args)


def _copy_state(value):
    """Isolate JSON containers; even very large image strings stay shared."""
    if isinstance(value, dict):
        return {k if isinstance(k, str) else dumps(k): _copy_state(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_copy_state(v) for v in value]
    return value


class _DraftTransaction:
    """Share the branch store interface, coalescing state keys until validation succeeds."""
    def __init__(self, conn, *, defer=False):
        self.conn = conn
        conn.row_factory = sqlite3.Row
        if not defer:
            conn.execute('BEGIN')
        self.pending = {}
        self.reads = {}
        self.revisions = []

    def run(self, sql, args=()):
        return self.conn.execute(sql, args).fetchall()

    def get(self, key, default):
        if key in self.pending:
            return self.pending[key]
        row = self.conn.execute('SELECT value FROM state WHERE key=?', (key,)).fetchone()
        self.reads[key] = row[0] if row else None
        return _restore_image_draft(key, json.loads(row[0]) if row else default)

    def put(self, key, value):
        self.pending[key] = value

    def flush(self):
        if self.revisions:
            self.conn.executemany('INSERT INTO revisions (label,payload,created) VALUES (?,?,?)', self.revisions)
        dirty = []
        for key, value in self.pending.items():
            changed = self.conn.execute(
                'INSERT INTO state VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value '
                'WHERE state.value<>excluded.value', (key, dumps(value))).rowcount
            if changed and key.startswith('image_draft:'):
                self.conn.execute('UPDATE gallery_versions SET naming=naming+1')
                dirty.append(key.partition(':')[2])
        return dirty


class Store:
    _open = weakref.WeakSet()

    def __init__(self, root):
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True)
        (self.root / 'images').mkdir(exist_ok=True)
        (self.root / 'thumbs').mkdir(exist_ok=True)
        (self.root / 'trash').mkdir(exist_ok=True)
        self.db = self.root / 'library.sqlite3'
        self.lock = threading.RLock()
        self._conn = None
        self._cache = OrderedDict()
        self._cache_size = 0
        self._prune_after = 0
        self._naming_lock = threading.Lock()
        self._naming_index = None
        self._lineage_index = None
        self._prompt_tag_cache = None
        self.run('CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
        self.run('CREATE TABLE IF NOT EXISTS presets (id TEXT PRIMARY KEY, kind TEXT, name TEXT, payload TEXT, updated REAL)')
        self.run('CREATE TABLE IF NOT EXISTS images (id TEXT PRIMARY KEY, filename TEXT, title TEXT, snapshot TEXT, metadata TEXT, favorite INTEGER DEFAULT 0, created REAL)')
        self.run('CREATE TABLE IF NOT EXISTS revisions (id INTEGER PRIMARY KEY, label TEXT, payload TEXT, created REAL)')
        self.run('CREATE TABLE IF NOT EXISTS deleted_images (id TEXT PRIMARY KEY, record TEXT NOT NULL, deleted REAL NOT NULL)')
        # Image writes also happen on dedicated transaction connections. Keep cache
        # versions in those same transactions so a rollback never publishes a change.
        with self.lock, self._connection() as conn:
            conn.executescript("""
                CREATE INDEX IF NOT EXISTS gallery_recent ON images(created DESC,id);
                CREATE INDEX IF NOT EXISTS gallery_filename ON images(filename COLLATE NOCASE);
                CREATE TABLE IF NOT EXISTS gallery_versions (
                    id INTEGER PRIMARY KEY, gallery INTEGER, folders INTEGER,
                    characters INTEGER, lineage INTEGER, naming INTEGER, sorts INTEGER);
                INSERT OR IGNORE INTO gallery_versions VALUES (1,0,0,0,0,0,0);
                CREATE TRIGGER IF NOT EXISTS gallery_insert AFTER INSERT ON images BEGIN
                    UPDATE gallery_versions SET gallery=gallery+1, folders=folders+1,
                        characters=characters+1, lineage=lineage+1, naming=naming+1;
                END;
                CREATE TRIGGER IF NOT EXISTS gallery_delete AFTER DELETE ON images BEGIN
                    UPDATE gallery_versions SET gallery=gallery+1, folders=folders+1,
                        characters=characters+1, lineage=lineage+1, naming=naming+1;
                END;
                CREATE TRIGGER IF NOT EXISTS gallery_favorite AFTER UPDATE OF favorite ON images BEGIN
                    UPDATE gallery_versions SET gallery=gallery+1;
                END;
                CREATE TRIGGER IF NOT EXISTS gallery_update AFTER UPDATE OF id,title,filename,snapshot,created ON images BEGIN
                    UPDATE gallery_versions SET gallery=gallery+1,
                        folders=folders+(NEW.filename IS NOT OLD.filename),
                        characters=characters+(NEW.snapshot IS NOT OLD.snapshot OR NEW.id IS NOT OLD.id),
                        lineage=lineage+(NEW.title IS NOT OLD.title OR NEW.created IS NOT OLD.created OR NEW.id IS NOT OLD.id),
                        naming=naming+(NEW.filename IS NOT OLD.filename OR NEW.snapshot IS NOT OLD.snapshot
                                       OR NEW.title IS NOT OLD.title OR NEW.id IS NOT OLD.id);
                END;
            """)

    def _connection(self):
        # The caller holds lock for the entire operation, not just connect().
        if self._conn is None:
            conn = sqlite3.connect(self.db, check_same_thread=False, timeout=10)
            conn.row_factory = sqlite3.Row
            try:
                conn.execute('PRAGMA busy_timeout=10000')
                try:
                    mode = conn.execute('PRAGMA journal_mode=WAL').fetchone()[0]
                except sqlite3.OperationalError as exc:
                    if getattr(exc, 'sqlite_errorcode', None) in (sqlite3.SQLITE_BUSY, sqlite3.SQLITE_LOCKED):
                        raise
                    mode = None
                if mode != 'wal':
                    mode = conn.execute('PRAGMA journal_mode=TRUNCATE').fetchone()[0]
                    if mode != 'truncate':
                        raise sqlite3.OperationalError('无法启用 WAL 或 TRUNCATE 日志')
                conn.execute('PRAGMA synchronous=NORMAL')
                conn.execute('PRAGMA temp_store=MEMORY')
                conn.execute('PRAGMA cache_size=-65536')
                self._data_version = conn.execute('PRAGMA data_version').fetchone()[0]
                self._changes = conn.total_changes
            except BaseException:
                conn.close()
                raise
            self._conn = conn
            self._open.add(self)
        return self._conn

    def close(self):
        with self.lock:
            conn = self._conn
            if conn is None:
                return
            try:
                conn.execute('PRAGMA wal_checkpoint(PASSIVE)').fetchall()
            finally:
                conn.close()
                self._conn = None
                self._cache.clear()
                self._cache_size = 0
                self._open.discard(self)

    def __del__(self):
        if getattr(self, '_conn', None) is not None:
            self.close()

    def _check_cache(self, conn):
        # data_version covers commits on other connections (including imports,
        # moves and deletes). total_changes covers untracked SQL on this one.
        version = conn.execute('PRAGMA data_version').fetchone()[0]
        if version != self._data_version or conn.total_changes != self._changes:
            self._cache.clear()
            self._cache_size = 0
            self._data_version = version
            self._changes = conn.total_changes

    def _forget(self, key):
        if key in self._cache:
            self._cache_size -= self._cache.pop(key)[1]

    def _remember(self, key, value, size):
        self._forget(key)
        self._cache[key] = value, size
        self._cache_size += size
        while len(self._cache) > 256 or self._cache_size > 96 * 1024 ** 2:
            self._cache_size -= self._cache.popitem(last=False)[1][1]

    def gallery_versions(self):
        return self.run("""SELECT gallery,folders,characters,lineage,naming,sorts,
                           EXISTS(SELECT 1 FROM state WHERE key='gallery_order_v1') AS custom_order
                           FROM gallery_versions""")[0]

    def gallery_version(self):
        return self.gallery_versions()['gallery']

    def naming_version(self):
        return self.gallery_versions()['naming']

    def run(self, sql, args=()):
        with self.lock:
            conn = self._connection()
            # A nested call must not commit its caller's transaction.
            with nullcontext() if conn.in_transaction else conn:
                return [dict(r) for r in conn.execute(sql, args)]

    def get(self, key, default):
        encoded = None
        with self.lock:
            conn = self._connection()
            self._check_cache(conn)
            if not conn.in_transaction and key in self._cache:
                self._cache.move_to_end(key)
                value = self._cache[key][0]
            else:
                rows = self.run('SELECT value FROM state WHERE key=?', (key,))
                if not rows:
                    return _restore_image_draft(key, copy.deepcopy(default))
                encoded = rows[0]['value']
                stamp = self._data_version, conn.total_changes
        if encoded is not None:
            # Do not hold the connection while parsing a legacy multi-MiB row.
            # A racing write can supersede this snapshot but not be cached over.
            value = json.loads(encoded)
            with self.lock:
                if self._conn is conn and not conn.in_transaction and (self._data_version, conn.total_changes) == stamp:
                    self._remember(key, value, len(encoded))
        return _restore_image_draft(key, _copy_state(value))

    def put(self, key, value):
        snapshot = _copy_state(value)
        encoded = dumps(snapshot)
        with self.lock:
            conn = self._connection()
            self._check_cache(conn)
            nested = conn.in_transaction
            with nullcontext() if nested else conn:
                conn.execute('INSERT OR REPLACE INTO state VALUES (?,?)', (key, encoded))
                self._update_versions(conn, key, snapshot)
                expired = ()
                if key.startswith('ai_request_status:'):
                    from ai_runtime import COMPLETED, prune_request_status
                    if snapshot is None or snapshot.get('status') in COMPLETED:
                        if not self._prune_after:
                            expired = prune_request_status(conn)
                        self._prune_after = (self._prune_after - 1) % 32
            if not nested:
                self._changes = conn.total_changes
                self._remember(key, snapshot, len(encoded))
            for old_key in expired:
                self._forget(old_key)

    @staticmethod
    def _update_versions(conn, key, value):
        if key.startswith('image_draft:'):
            conn.execute('UPDATE gallery_versions SET naming=naming+1')
        elif key in ('image_lineage_v1', 'image_lineage_labels_v1'):
            conn.execute('UPDATE gallery_versions SET gallery=gallery+1, lineage=lineage+1')
        elif key.startswith('image_character_sort:'):
            conn.execute('UPDATE gallery_versions SET gallery=gallery+1, characters=characters+1, sorts=sorts+1')
        elif key.startswith('ai_request_status:') and (value is None or value.get('operation') == 'character_sort'):
            conn.execute('UPDATE gallery_versions SET gallery=gallery+1, sorts=sorts+1')
        elif key == 'gallery_folder_order_v1':
            conn.execute('UPDATE gallery_versions SET folders=folders+1')
        elif key in ('gallery_order_v1', 'continuous_source_runs_v1'):
            conn.execute('UPDATE gallery_versions SET gallery=gallery+1')

    def folder_path(self, name):
        from image_naming import validate_folder_name
        validate_folder_name(name, allow_root=True)
        parts = name.split('/') if name else []
        from gallery_folders import is_link
        raw = self.root / 'images'
        if not raw.is_dir():
            raise FileNotFoundError('图库根目录 images 不存在，请检查图库目录')
        if is_link(raw):
            raise ValueError('图库文件夹不能是符号链接或重解析点')
        image_root = raw.resolve()
        for part in parts:
            raw = raw / part
            if raw.is_symlink() or (raw.exists() and is_link(raw)):
                raise ValueError('图库文件夹不能是符号链接或重解析点')
            if not raw.resolve().is_relative_to(image_root):
                raise ValueError('请选择图库内的文件夹')
        return raw.resolve()

    def character_folder(self, snapshot, subfolder_mode=None):
        if subfolder_mode is None:
            subfolder_mode = self.get('archive_subfolder_mode', False)
        if type(subfolder_mode) is not bool:
            raise ValueError('子级分层选项须为布尔值')
        from image_naming import is_placeholder_character_name
        raw_names = list(dict.fromkeys(c['name'].strip() for c in snapshot['characters'] if c['name'].strip()))
        names = [n for n in raw_names if not is_placeholder_character_name(n)]
        def clean(value):
            name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', '_', value).strip().rstrip('.')[:64].rstrip(' .')
            return '_' + name[:63] if RESERVED_FOLDER.fullmatch(name) else name
        if not names:
            return ''
        primary = names[0]
        if not subfolder_mode:
            return clean(primary)
        if '/' in primary:
            return '/'.join(clean(part) for part in primary.split('/', 1) if clean(part))
        if '+' in primary:
            return '/'.join(part for part in (clean(primary.split('+', 1)[0]), clean(primary)) if part)
        return clean(primary)

    @contextmanager
    def png_changes(self):
        # Keep compensation actions live until *after* SQLite COMMIT.
        with ExitStack() as undo:
            yield undo
            undo.pop_all()

    @staticmethod
    def _png_row(conn, iid):
        from image_naming import NAMING_SQL
        cursor = conn.execute(NAMING_SQL + ' WHERE i.id=?', (iid,))
        cursor.row_factory = sqlite3.Row
        return cursor.fetchone()

    def _flush_draft(self, tx):
        self._check_cache(tx.conn)
        dirty = tx.flush()
        for key in tx.pending:
            self._forget(key)
        self._changes = tx.conn.total_changes
        return dirty

    @contextmanager
    def draft_transaction(self):
        # No open SQLite transaction while packing/staging PNGs. Capture the
        # exact branch inputs first, then compare again in the commit transaction.
        with self.lock, self.png_changes() as undo, self._connection() as conn:
            tx = _DraftTransaction(conn, defer=True)
            yield tx
            originals = {}
            for key, value in tx.pending.items():
                if key.startswith('image_draft:'):
                    iid = key.partition(':')[2]
                    row = self._png_row(conn, iid)
                    if row and row['draft'] != dumps(value):
                        originals[iid] = row
            if not originals or conn.in_transaction:
                # Also support callers doing direct SQL: never unlock mid-write.
                if not conn.in_transaction:
                    conn.execute('BEGIN')
                for iid in self._flush_draft(tx):
                    self.sync_png(conn, undo, iid, editing=True)
                return

        with ExitStack() as staging:
            prepared = {}
            for iid, row in originals.items():
                projected = dict(row, draft=dumps(tx.pending['image_draft:' + iid]))
                version_key = 'image_prompt_versions:' + iid
                if version_key in tx.pending:
                    projected['versions'] = dumps(tx.pending[version_key])
                prepared[iid] = self._prepare_png(staging, projected, editing=True)
            with self.lock, self.png_changes() as undo, self._connection() as conn:
                conn.execute('BEGIN')
                for iid, row in originals.items():
                    if self._png_row(conn, iid) != row:
                        raise ValueError('图片或编辑分支已变化，未覆盖')
                for key, expected in tx.reads.items():
                    row = conn.execute('SELECT value FROM state WHERE key=?', (key,)).fetchone()
                    if (row[0] if row else None) != expected:
                        if key == 'draft_image_id' and key not in tx.pending:
                            # Background apply follows its image, not the current tab.
                            active = json.loads(row[0]) if row else None
                            tx.pending.pop('draft', None)
                            if active in originals:
                                tx.put('draft', tx.pending['image_draft:' + active])
                        else:
                            raise ValueError('画稿已变化，未覆盖')
                tx.conn = conn
                for iid in self._flush_draft(tx):
                    prepared[iid](conn, undo)

    def sync_png(self, conn, undo, iid, *, paths=None, snapshot=None, editing=False):
        """Project this transaction's exact branch and ancestry onto the original pixels."""
        with ExitStack() as staging:
            commit = self._prepare_png(staging, self._png_row(conn, iid), paths, snapshot, editing)
            return commit(conn, undo)

    def _prepare_png(self, staging, row, paths=None, snapshot=None, editing=False):
        from image_naming import file_versions
        if paths is None:
            paths = self.image_paths(row)
        path, sidecar = paths['image.png'], paths['parameters.json']
        # Missing cards deliberately remain editable from SQLite until the file returns.
        if editing and not path.exists():
            return lambda conn, undo: (False, 0)
        versions = _png_io(file_versions, paths)
        data = _png_io(path.read_bytes)
        desk = _png_record(row)
        raw = None
        if versions[1] is not None:
            raw = _png_io(sidecar.read_bytes)
            _validate_legacy(data, raw, desk)
        if snapshot is not None:
            desk['snapshot'].update(snapshot)
        update = (raw is not None or snapshot is not None) and (
            desk['snapshot'] != json.loads(row['snapshot']) or desk['metadata'] != json.loads(row['metadata']))
        encoded = _encode_record(data, desk)
        if encoded != data:
            temp = _png_io(lambda: staging.enter_context(gallery_png.staged(path, encoded)))
            gallery_png.check_png(_png_io(temp.read_bytes), desk, DEFAULT, original=data)

        def replace():
            if file_versions(paths) != versions:
                raise ValueError('图片或旧 JSON 已变化，未覆盖')
            os.replace(temp, path)

        def commit(conn, undo):
            if update:
                conn.execute('UPDATE images SET snapshot=?,metadata=? WHERE id=?',
                             (dumps(desk['snapshot']), dumps(desk['metadata']), row['id']))
            if encoded != data:
                _png_io(replace)
                undo.callback(_png_io, gallery_png.restore_bytes, path, data)
            if raw is not None:
                saved = _png_io(path.read_bytes)
                if saved != encoded or _png_io(sidecar.read_bytes) != raw:
                    raise ValueError('图片或旧 JSON 已变化，未清理')
                gallery_png.check_png(saved, desk, DEFAULT, original=data)
                _png_io(sidecar.unlink)
                undo.callback(_png_io, gallery_png.create_file, sidecar, raw)
            return encoded != data, len(raw) if raw is not None else 0

        return commit

    def cleanup_redundant_image_sidecars(self):
        result = dict(checked=0, rewritten=0, removed=0, bytes_freed=0, skipped=0, errors=[], ids=[])
        with self.lock, closing(sqlite3.connect(self.db)) as conn:
            rows = conn.execute("SELECT id,filename FROM images WHERE lower(filename) LIKE '%.png'").fetchall()
            for iid, filename in rows:
                try:
                    paths = self.image_paths({'filename': filename, 'id': iid})
                    if not paths['parameters.json'].is_file():
                        continue
                    result['checked'] += 1
                    with self.png_changes() as undo, conn:
                        conn.execute('BEGIN IMMEDIATE')
                        changed, size = self.sync_png(conn, undo, iid, paths=paths)
                except (OSError, ValueError, SyntaxError, TypeError, KeyError, sqlite3.Error,
                        Image.DecompressionBombError) as exc:
                    result['skipped'] += 1
                    result['errors'].append(f'{filename}：{exc}')
                    continue
                if changed:
                    result['ids'].append(iid)
                    result['rewritten'] += 1
                result['removed'] += 1
                result['bytes_freed'] += size
        return result

    def move_image(self, iid, folder, number_conflicts=False):
        self.move_images([iid], folder, number_conflicts=number_conflicts)

    def move_images(self, ids, folder, number_conflicts=False, cleanup_empty=None):
        from gallery_folders import reserved_filenames, reserve_pair
        if type(number_conflicts) is not bool:
            raise ValueError('同名自动编号选项须为布尔值')
        if not isinstance(ids, list) or not ids or any(not isinstance(iid, str) or not iid for iid in ids):
            raise ValueError('请选择要移动的图片')
        if len(ids) != len(set(ids)):
            raise ValueError('图片选择重复')
        if not isinstance(folder, str):
            raise ValueError('请选择目标文件夹')
        with self.lock:
            destination_dir = self.folder_path(folder)
            if not destination_dir.is_dir():
                raise FileNotFoundError('文件夹不存在')
            image_root = (self.root / 'images').resolve()
            rows = {row['id']: row for row in self.run(
                'SELECT id,filename FROM images WHERE id IN (SELECT value FROM json_each(?))', (dumps(ids),))}
            if len(rows) != len(ids):
                raise ValueError('部分图片记录不存在，请刷新图库')
            reserved = reserved_filenames(self, {folder: destination_dir})[folder.casefold()]
            plans, result, already_there = [], [], []
            for iid in ids:
                paths = self.image_paths(rows[iid])
                source = paths['image.png']
                if not source.is_file():
                    raise FileNotFoundError('图片缺失，未移动任何图片')
                if source.parent == destination_dir:
                    if paths['parameters.json'].exists():
                        already_there.append(iid)
                    result.append({'id': iid, 'folder': folder, 'path': str(source)})
                    continue
                destination = destination_dir / reserve_pair(source, reserved, number_conflicts)
                filename = destination.relative_to(image_root).as_posix()
                result.append({'id': iid, 'folder': folder, 'path': str(destination)})
                plans.append((iid, filename, source, destination))
            cleanup_empty = self.cleanup_enabled(cleanup_empty)
            with self.png_changes() as undo, closing(sqlite3.connect(self.db)) as conn, conn:
                for iid in already_there:
                    self.sync_png(conn, undo, iid)
                for iid, filename, source, destination in plans:
                    self.sync_png(conn, undo, iid)
                    conn.execute('UPDATE images SET filename=? WHERE id=?', (filename, iid))
                    source.rename(destination)
                    undo.callback(destination.rename, source)
                if cleanup_empty:
                    from gallery_folders import cleanup_empty_after_change
                    removed = cleanup_empty_after_change(self, conn, [p[2].parent.relative_to(image_root).as_posix() for p in plans])
                    for name in removed:
                        undo.callback(self.folder_path(name).mkdir)
            return result

    def rename_image(self, iid, name, folder=None, snapshot=None, *, before=None, changes=(), create_folder=False):
        title = name.strip()
        if title.lower().endswith('.png'):
            title = title[:-4]
        if (not title or len(title) > 120 or title.endswith(('.', ' '))
                or re.search(r'[<>:"/\\|?*\x00-\x1f]', title) or RESERVED_FOLDER.fullmatch(title)):
            raise ValueError('名称限 1–120 字，不能含路径符号、保留名称或末尾空格和句点')
        from gallery_folders import ensure_target_folder, removed_category
        from image_naming import StaleNamingInput, file_versions, draft_role_edits, naming_rows
        with self.lock:
            if before is None:
                rows = naming_rows(self, [iid])
                if not rows:
                    raise ValueError('图片记录不存在')
                before = rows[0]
            paths = self.image_paths(before)
            source, sidecar = paths['image.png'], paths['parameters.json']
            destination = (source.parent if folder is None else self.folder_path(folder)) / (title + '.png')
            companion = destination.with_suffix('.json')
            if destination != source and (destination.exists() or companion.exists()):
                raise FileExistsError('该文件夹已有同名图片或参数文件，请换个名称')
            filename = destination.relative_to((self.root / 'images').resolve()).as_posix()
            if 'files' in before and (not source.is_file() or file_versions(paths) != before['files']):
                raise StaleNamingInput('图片文件或位置已变化；未覆盖你的修改')
            files = file_versions(paths)
            original_png = before['png'] if 'png' in before else source.read_bytes()
            original_json = sidecar.read_bytes() if files[1] else None
        # Keep metadata encoding and caller-supplied draft processing outside Store.lock.
        draft = draft_role_edits(before, changes, snapshot) if changes else None
        desk, png = self._encode_named_png(before, title, snapshot, original_png, original_json, draft)
        with self.lock:
            if (self.image_paths(before) != paths or not source.is_file()
                    or file_versions(paths) != files):
                raise StaleNamingInput('图片文件或位置已变化；未覆盖你的修改')
            if folder and removed_category(self, folder):
                raise StaleNamingInput('目标分类已删除；未重建文件夹或修改图片')
            if folder is not None and self.folder_path(folder) != destination.parent:
                raise StaleNamingInput('目标分类已变化；未覆盖你的修改')
            with ensure_target_folder(self, folder) if create_folder else nullcontext():
                staged = None
                with self.png_changes() as undo, closing(sqlite3.connect(self.db)) as conn, conn:
                    self._commit_named_png(conn, before, title, filename, desk, draft)
                    if destination == source:
                        # Windows may otherwise keep the old casing. Never overwrite a hard link.
                        if not os.access(source, os.W_OK):
                            raise PermissionError('图片为只读，未修改文件')
                        staged = source.with_name('_rename_' + secrets.token_hex(12))
                        source.rename(staged)
                        undo.callback(staged.rename, source)
                    elif companion.exists():
                        raise FileExistsError('目标位置已有同名 JSON')
                    gallery_png.create_file(destination, png)
                    undo.callback(destination.unlink)
                    gallery_png.check_png(destination.read_bytes(), desk, DEFAULT, original=original_png)
                    if not staged:
                        source.unlink()
                        undo.callback(gallery_png.create_file, source, original_png)
                    if original_json is not None:
                        if sidecar.read_bytes() != original_json:
                            raise StaleNamingInput('旧 JSON 已变化，未覆盖')
                        sidecar.unlink()
                        undo.callback(gallery_png.create_file, sidecar, original_json)
                if staged:
                    staged.unlink()
        parent = Path(filename).parent
        return {'id': iid, 'title': title, 'path': str(destination),
                'folder': '' if parent == Path('.') else parent.as_posix()}

    @staticmethod
    def _encode_named_png(before, title, snapshot, original_png, original_json, draft):
        desk = _png_record(before)
        if original_json is not None:
            _validate_legacy(original_png, original_json, desk)
        desk['title'] = title
        if snapshot is not None:
            desk['snapshot'].update(snapshot)
        if draft:
            desk['draft'] = draft
            if draft.get('prompt_version') == 'ai' and 'prompt_versions' in desk:
                desk['prompt_versions']['ai']['characters'] = draft['characters']
        return desk, _encode_record(original_png, desk)

    @staticmethod
    def _commit_named_png(conn, before, title, filename, desk, draft):
        from image_naming import StaleNamingInput
        iid = before['id']
        if conn.execute('SELECT id FROM images WHERE filename=? COLLATE NOCASE AND id<>?', (filename, iid)).fetchone():
            raise FileExistsError('该文件夹已有同名图片记录，请换个名称')
        committed = conn.execute("""UPDATE images SET title=?,filename=?,snapshot=?,metadata=?
            WHERE id=? AND title=? AND filename=? AND snapshot=? AND metadata=?
              AND (SELECT value FROM state WHERE key=?) IS ?""",
            (title, filename, dumps(desk['snapshot']), dumps(desk['metadata']), iid, before['title'], before['filename'],
             before['snapshot'], before['metadata'], 'image_draft:' + iid, before['draft']))
        if not committed.rowcount:
            raise StaleNamingInput('图片、角色或提示词版本已变化；未覆盖你的修改')
        if draft:
            Store.commit_role_draft(conn, before, draft)

    @staticmethod
    def commit_role_draft(conn, before, draft):
        iid = before['id']
        payload = dumps(draft)
        conn.execute('UPDATE state SET value=? WHERE key=?', (payload, 'image_draft:' + iid))
        conn.execute('UPDATE gallery_versions SET naming=naming+1')
        conn.execute("""UPDATE state SET value=? WHERE key='draft'
            AND (SELECT value FROM state WHERE key='draft_image_id')=? AND value=?""",
            (payload, dumps(iid), before['draft']))
        if draft.get('prompt_version') == 'ai':
            conn.execute("""UPDATE state SET value=json_set(value,'$.ai.characters',json(?))
                WHERE key=? AND json_extract(value,'$.revision')=? AND json_extract(value,'$.active')='ai'""",
                (dumps(draft['characters']), 'image_prompt_versions:' + iid, draft['prompt_revision']))

    def _stage_sort_group_image(self, plan, target, reserved, staging):
        from gallery_folders import reserve_pair
        from image_naming import draft_role_edits, file_versions
        row = plan['row']
        with self.lock:
            paths = self.image_paths(row)
            source, sidecar = paths['image.png'], paths['parameters.json']
            if not source.is_file():
                raise FileNotFoundError('图片缺失，未整理任何图片')
            if not os.access(source, os.W_OK):
                raise PermissionError('图片为只读，未整理任何图片')
            plan.update(paths=paths, files=file_versions(paths))
        own = {source.name.casefold(), sidecar.name.casefold()} if source.parent == target else set()
        reserved.difference_update(own)
        desired = Path(plan['title'] + '.png') if plan['rename'] else source
        destination = target / reserve_pair(desired, reserved)
        reserved.update(own)
        if plan['rename']:
            plan['title'] = destination.stem
        snapshot = plan.pop('snapshot')
        draft = draft_role_edits(row, plan['changes'], snapshot)
        original = source.read_bytes()
        legacy = sidecar.read_bytes() if plan['files'][1] else None
        desk, png = self._encode_named_png(row, plan['title'], snapshot, original, legacy, draft)
        encoded = None
        if png != original:
            encoded = staging.with_suffix('.png')
            encoded.write_bytes(png)
            gallery_png.check_png(encoded.read_bytes(), desk, DEFAULT, original=original)
        elif legacy is not None:
            gallery_png.check_png(original, desk, DEFAULT)
        plan.update(destination=destination, desk=desk, draft=draft, encoded=encoded, staging=staging)

    def _revive_folders(self, conn, names):
        removed = [n for n in self.get('removed_gallery_folders_v1', []) if n.casefold() not in names]
        redirects = {k: v for k, v in self.get('gallery_folder_redirects_v1', {}).items() if k.casefold() not in names}
        conn.executemany('INSERT OR REPLACE INTO state VALUES (?,?)',
                         [('removed_gallery_folders_v1', dumps(removed)), ('gallery_folder_redirects_v1', dumps(redirects))])
        conn.execute('UPDATE gallery_versions SET gallery=gallery+1, folders=folders+1')

    def _commit_sort_groups(self, plans, targets, existing, cleanup_empty):
        from gallery_folders import ensure_target_folder, cleanup_empty_after_change
        from image_naming import StaleNamingInput, file_versions
        moves, sources, items, cleaned = [], [], [], []

        def move(before, after):
            if after.exists() or after.is_symlink():
                raise FileExistsError('目标位置已被占用，请刷新后重试')
            before.rename(after)
            moves.append((before, after))

        with self.lock, ExitStack() as dirs:
            root = self.folder_path('')
            for name, path in targets.items():
                if self.folder_path(name) != path or (name in existing and not path.is_dir()):
                    raise StaleNamingInput('目标文件夹已变化，请刷新后重试')
                dirs.enter_context(ensure_target_folder(self, name))
            try:
                with closing(sqlite3.connect(self.db)) as conn, conn:
                    # Only explicitly requested creations can revive a deleted category.
                    revived = {n.casefold() for name in targets.keys() - existing for n in (name, name.split('/')[0])}
                    if revived:
                        self._revive_folders(conn, revived)
                    for plan in plans:
                        row, paths, dest = plan['row'], plan['paths'], plan['destination']
                        if self.image_paths(row) != paths or file_versions(paths) != plan['files']:
                            raise StaleNamingInput('图片文件或位置已变化；未覆盖你的修改')
                        filename = dest.relative_to(root).as_posix()
                        self._commit_named_png(conn, row, plan['title'], filename, plan['desk'], plan['draft'])
                        folder = filename.rpartition('/')[0]
                        state = {'status': 'classified', 'character': plan['role'], 'folder': folder,
                                 'message': '已按 ' + plan['role'] + ' 归档到 ' + folder, 'source_mode': 'local',
                                 'model': '', 'request_sent': False, 'updated': time.time()}
                        conn.execute('INSERT OR REPLACE INTO state VALUES (?,?)',
                                     ('image_character_sort:' + row['id'], dumps(state)))
                        # Same-volume rename preserves original bytes and hard links, including
                        # on exFAT where link() is unavailable. Never rewrite an original in place.
                        old = paths['image.png']
                        if plan['encoded']:
                            move(old, plan['staging'].with_suffix('.png.old'))
                            move(plan['encoded'], dest)
                        elif old != dest:
                            move(old, dest)
                        if plan['files'][1]:
                            gallery_png.check_png(dest.read_bytes(), plan['desk'], DEFAULT)
                            move(paths['parameters.json'], plan['staging'].with_suffix('.json.old'))
                        moved = paths['image.png'].parent != dest.parent
                        if moved:
                            sources.append(row['filename'].rpartition('/')[0])
                        items.append({'id': row['id'], 'title': plan['title'], 'path': str(dest), 'folder': folder,
                                      'auto_archived_to': folder if moved else '', 'renamed_roles': plan['changes'],
                                      'character_sort': state})
                    conn.execute('UPDATE gallery_versions SET characters=characters+1, sorts=sorts+1')
                    if cleanup_empty:
                        cleaned = cleanup_empty_after_change(self, conn, sources)
            except Exception:
                for name in reversed(cleaned):
                    self.folder_path(name).mkdir()
                for before, after in reversed(moves):
                    after.rename(before)
                raise
        return {'updated': len(items), 'archived': len(sources),
                'role_updated': sum(bool(item['renamed_roles']) for item in items),
                'cleaned_folders': cleaned, 'items': items}

    def image_paths(self, row):
        from gallery_folders import is_link
        raw = self.root / 'images' / row['filename']
        self.folder_path(Path(row['filename']).parent.as_posix() if Path(row['filename']).parent != Path('.') else '')
        for candidate in (raw, raw.with_suffix('.json')):
            if candidate.is_symlink() or (candidate.exists() and is_link(candidate)):
                raise ValueError('图片不在图库内的普通文件中：禁止链接或重解析点')
        image_root = (self.root / 'images').resolve()
        path = (image_root / row['filename']).resolve()
        thumb_root = (self.root / 'thumbs').resolve()
        thumb = (thumb_root / (row['id'] + '.jpg')).resolve()
        if not path.is_relative_to(image_root) or not thumb.is_relative_to(thumb_root):
            raise ValueError('图片不在图库内')
        return {'image.png': path, 'parameters.json': path.with_suffix('.json'), 'thumbnail.jpg': thumb}

    def _detach_deleted_draft(self, conn, image_ids):
        row = conn.execute("SELECT value FROM state WHERE key='draft_image_id'").fetchone()
        iid = json.loads(row[0]) if row else None
        if iid is None or iid not in image_ids:
            return
        draft = conn.execute("SELECT value FROM state WHERE key='draft'").fetchone()
        conn.executemany('INSERT OR REPLACE INTO state VALUES (?,?)', [
            ('ordinary_draft', draft[0] if draft else dumps(DEFAULT)),
            ('draft_image_id', 'null'),
            ('detached_draft_image_id', dumps(iid)),
        ])

    def cleanup_enabled(self, enabled):
        if enabled is None:
            enabled = self.get('auto_cleanup_empty_folders', False)
        if type(enabled) is not bool:
            raise ValueError('自动清理选项须为布尔值')
        return enabled

    def delete_image(self, iid, cleanup_empty=None):
        self.delete_images([iid], cleanup_empty)

    def delete_images(self, ids, cleanup_empty=None):
        if not isinstance(ids, list) or not 1 <= len(ids) <= 150 or any(not isinstance(iid, str) for iid in ids):
            raise ValueError('请选择 1–150 张图片')
        if len(ids) != len(set(ids)):
            raise ValueError('图片选择重复')
        with self.lock:
            placeholders = ','.join('?' for _ in ids)
            rows = self.run(f'SELECT * FROM images WHERE id IN ({placeholders})', ids)
            if len(rows) != len(ids):
                raise ValueError('部分图片记录不存在，请刷新图库')
            files = [(row['id'], self.image_paths(row)) for row in rows]
            paths = [path for _, item in files for key, path in item.items() if key != 'parameters.json']
            enabled = self.cleanup_enabled(cleanup_empty)
            # Only directories that can become empty need cleanup and its rollback.
            candidates = []
            if enabled:
                deleting = {path for _, item in files for path in item.values()}
                for name in dict.fromkeys(Path(row['filename']).parent.as_posix() for row in rows):
                    if name == '.':
                        continue
                    directory = self.folder_path(name)
                    if directory.is_dir() and all(path in deleting for path in directory.iterdir()):
                        candidates.append(name)
            # Hard links retain original bytes in O(1), including when unlink or commit
            # fails. PNG-only deletes require no pixel reads or persistent trash entry.
            with self.png_changes() as undo:
                staged = {}
                staging = None
                removed = []
                try:
                    with closing(sqlite3.connect(self.db)) as conn, conn:
                        conn.execute('PRAGMA secure_delete=ON')
                        for iid, item in files:
                            if item['parameters.json'].exists():
                                self.sync_png(conn, undo, iid, paths=item)
                        conn.execute(f'DELETE FROM images WHERE id IN ({placeholders})', ids)
                        self._detach_deleted_draft(conn, ids)
                        prune_workspace_send_filters_in_conn(conn, ids)
                        import tempfile
                        staging = Path(tempfile.mkdtemp(prefix='.delete-', dir=self.root))
                        for index, path in enumerate(paths):
                            if path.exists():
                                backup = staging / str(index)
                                try:
                                    os.link(path, backup)
                                except PermissionError:
                                    raise
                                except OSError:
                                    # exFAT does not support hard links; O(1) rename keeps zero-read rollback.
                                    path.rename(backup)
                                staged[path] = backup
                        for path in paths:
                            path.unlink(missing_ok=True)
                        if candidates:
                            from gallery_folders import cleanup_empty_after_change
                            removed = cleanup_empty_after_change(self, conn, candidates)
                    # Failure to remove a backup after commit cannot undo the SQLite deletion.
                    undo.pop_all()
                except Exception:
                    for name in reversed(removed):
                        self.folder_path(name).mkdir()
                    for path, backup in staged.items():
                        if not path.exists():
                            backup.rename(path)
                    raise
                finally:
                    for backup in staged.values():
                        backup.unlink(missing_ok=True)
                    if staging is not None:
                        staging.rmdir()
        return len(ids)

    def purge_deleted_image(self, tid):
        with self.lock:
            if not self.run('SELECT id FROM deleted_images WHERE id=?', (tid,)):
                raise ValueError('回收站记录不存在')
            trash = (self.root / 'trash').resolve()
            directory = (trash / tid).resolve()
            if directory == trash or not directory.is_relative_to(trash):
                raise ValueError('记录不在回收站内')
            with closing(sqlite3.connect(self.db)) as conn, conn:
                conn.execute('PRAGMA secure_delete=ON')
                conn.execute('DELETE FROM deleted_images WHERE id=?', (tid,))
                for name in ('image.png', 'parameters.json', 'thumbnail.jpg'):
                    (directory / name).unlink(missing_ok=True)
                if directory.exists():
                    directory.rmdir()

    def empty_trash(self):
        with self.lock:
            records = self.run('SELECT id FROM deleted_images ORDER BY deleted')
            for record in records:
                self.purge_deleted_image(record['id'])
            return len(records)

    def restore_image(self, tid):
        with self.lock:
            records = self.run('SELECT record FROM deleted_images WHERE id=?', (tid,))
            if not records:
                raise ValueError('回收站记录不存在')
            record = json.loads(records[0]['record'])
            row, files = record['row'], record['files']
            paths = self.image_paths(row)
            from gallery_folders import is_link
            trash = self.root / 'trash'
            directory = trash / tid
            if (Path(tid).name != tid or tid in ('', '.', '..') or is_link(trash)
                    or not directory.is_dir() or is_link(directory) or directory.resolve().parent != trash.resolve()):
                raise ValueError('记录不在回收站内')
            if self.run('SELECT id FROM images WHERE id=?', (row['id'],)) or any(path.exists() for path in paths.values()):
                raise FileExistsError('图库已有同名图片或记录，未覆盖')
            if 'image.png' not in files or not set(files) <= paths.keys():
                raise ValueError('回收站文件记录无效，未恢复')
            if any(not (directory / name).is_file() or is_link(directory / name)
                   for name in files if name != 'parameters.json'):
                raise FileNotFoundError('回收站文件缺失，记录已保留')
            originals = {name: directory / name for name in paths}
            sidecar = originals['parameters.json']
            if sidecar.is_symlink() or sidecar.exists() and is_link(sidecar):
                raise ValueError('回收站参数文件不能是链接')
            paths['image.png'].parent.mkdir(parents=True, exist_ok=True)
            with self.png_changes() as undo, closing(sqlite3.connect(self.db)) as conn, conn:
                conn.execute('INSERT INTO images (id,filename,title,snapshot,metadata,favorite,created) VALUES (?,?,?,?,?,?,?)',
                             tuple(row[key] for key in ('id','filename','title','snapshot','metadata','favorite','created')))
                self.sync_png(conn, undo, row['id'], paths=originals)
                for name in files:
                    if name != 'parameters.json':
                        originals[name].rename(paths[name])
                        undo.callback(paths[name].rename, originals[name])
                conn.execute('DELETE FROM deleted_images WHERE id=?', (tid,))
                directory.rmdir()
                undo.callback(directory.mkdir)
            return row['id']

    def archive(self, data, title, snapshot=None, folder=None, parent_id=None, sidecar=None):
        from gallery_folders import archive_destination, reserve_pair, reserved_filenames
        from image_lineage import KEY, LABEL_KEY, record_generated
        with self.lock:
            folder = archive_destination(self, folder)
            meta, size, fmt = read_metadata(data)
            if fmt not in ('PNG', 'WEBP', 'JPEG'):
                raise ValueError('请选择 PNG、WebP 或 JPG')
            digest = hashlib.sha256(data).hexdigest()
            embedded = meta.get('Desk') if snapshot is None else None
            if sidecar is not None:
                extra = gallery_png.parse_sidecar(sidecar)
                if embedded:
                    gallery_png.reconcile(data, embedded, sidecar, dict(embedded, sha256=embedded.get(
                        'sha256', extra.get('sha256', digest))))
                else:
                    if extra.get('sha256', digest) != digest:
                        raise ValueError('外部 JSON 与原图哈希不匹配')
                    if 'snapshot' in extra:
                        title = extra.get('title', title)
                        meta.update(extra.get('metadata', {}))
                        snapshot = dict(draft_from_metadata(meta, size), **extra['snapshot'])
                    else:
                        gallery_png.merge_parameters(meta, extra)
            existing = self.run('SELECT * FROM images WHERE id=?', (digest,))
            edit_keys = ('image_edit', 'upscaled_from', 'director_tool', 'composed_manga')
            if existing and snapshot is not None and any(key in snapshot for key in edit_keys):
                # Identical pixels can be returned for multiple edits. Never move the
                # old gallery item or lose this paid result's snapshot and parent.
                unique = dict(snapshot, edit_result_id=secrets.token_hex(16))
                data = image_with_snapshot(data, unique, meta, title)
                digest = hashlib.sha256(data).hexdigest()
                existing = []
            if existing:
                if sidecar is not None and not embedded:
                    expected = snapshot if snapshot is not None else draft_from_metadata(meta, size)
                    if json.loads(existing[0]['snapshot']) != expected:
                        raise ValueError('图片已入库，但外部 JSON 与图库快照不同，未覆盖')
                if folder is not None:
                    self.move_image(digest, folder)
                elif self.image_paths(existing[0])['parameters.json'].exists():
                    with self.png_changes() as undo, closing(sqlite3.connect(self.db)) as conn, conn:
                        self.sync_png(conn, undo, digest)
                return digest
            if embedded:
                title = embedded['title']
                snapshot = draft_from_metadata({'Desk': {'snapshot': embedded['snapshot']}}, size)
            elif snapshot is None and meta.get('Title'):
                title = meta['Title']
            if 'Desk' in meta:
                meta = meta['Desk']['metadata']
            snapshot = (draft_from_metadata(meta, size) if snapshot is None
                        else normalize_generation_size(copy.deepcopy(snapshot)))
            if 'upscaled_from' in snapshot or 'director_tool' in snapshot or snapshot.get('composed_manga'):
                snapshot['width'], snapshot['height'] = size
            if snapshot.get('composed_manga'):
                meta.update(title=title, composed_manga=True, width=size[0], height=size[1])
            if (snapshot.get('precise_references') or any(key in snapshot for key in edit_keys)) and isinstance(meta.get('Comment'), dict):
                for key in ('image', 'mask', 'director_reference_images'):
                    meta['Comment'].pop(key, None)
            folder = archive_destination(self, self.character_folder(snapshot) if folder is None else folder)
            destination = self.folder_path(folder)
            destination.mkdir(parents=True, exist_ok=True)
            path = destination / (digest + '.png')
            if (path.exists() or path.with_suffix('.json').exists()
                    or self.run('SELECT 1 FROM images WHERE filename=? COLLATE NOCASE',
                                ((Path(folder) / path.name).as_posix(),))):
                reserved = reserved_filenames(self, {folder: destination})[folder.casefold()]
                path = destination / reserve_pair(path, reserved)
            filename = path.relative_to(self.folder_path('')).as_posix()
            incoming = embedded.get('lineage', {}) if embedded else {}
            parent_id = incoming.get('parent_id', parent_id)
            parents = record_generated(self, digest, parent_id)
            labels = self.get(LABEL_KEY, {})
            label = incoming.get('label', labels.get(digest, ''))
            if not isinstance(label, str) or len(label) > 120:
                raise ValueError('图片分支名称无效')
            desk = dict(version=2, title=title, sha256=digest, snapshot=snapshot, metadata=meta,
                        lineage={'parent_id': parents.get(digest), 'label': label})
            state = {}
            if parent_id is not None:
                state[KEY] = parents
            if label:
                labels[digest] = label
                state[LABEL_KEY] = labels
            for key, prefix in (('draft', 'image_draft:'), ('prompt_versions', 'image_prompt_versions:')):
                value = embedded.get(key) if embedded else self.get(prefix + digest, None)
                if value is not None:
                    if key == 'prompt_versions' and embedded and 'sha256' in embedded:
                        # Imported PNG bytes get their own content id. Keep the prior slot
                        # namespace so switching branches doesn't regenerate character ids.
                        value.setdefault('slot_origin', embedded['sha256'])
                    desk[key] = value
                    state[prefix + digest] = value
            archived = _encode_record(data, desk)
            with Image.open(io.BytesIO(data)) as im, io.BytesIO() as thumb:
                im.thumbnail((280, 280))
                im.convert('RGB').save(thumb, format='JPEG', quality=82)
                thumbnail = thumb.getvalue()
            thumb_path = self.root / 'thumbs' / (digest + '.jpg')
            with self.png_changes() as undo, closing(sqlite3.connect(self.db)) as conn, conn:
                conn.execute('INSERT INTO images VALUES (?,?,?,?,?,0,?)',
                             (digest, filename, title, dumps(snapshot), dumps(meta), time.time()))
                conn.executemany('INSERT OR REPLACE INTO state VALUES (?,?)', [(k, dumps(v)) for k, v in state.items()])
                gallery_png.create_file(path, archived)
                undo.callback(path.unlink)
                gallery_png.check_png(path.read_bytes(), desk, DEFAULT, original=data if fmt == 'PNG' else None)
                gallery_png.create_file(thumb_path, thumbnail)
                undo.callback(thumb_path.unlink)
            return digest


WORKFLOW_PARAMETERS = tuple(key for key in DEFAULT if key not in ('title', 'positive', 'negative', 'characters'))


@atexit.register
def _close_stores():
    for store in list(Store._open):
        store.close()


def workflow_scene(draft, title):
    draft = copy.deepcopy(draft)
    draft.setdefault('use_coords', False)
    draft.setdefault('precise_references', [])
    if 'workflow' in draft:
        scene = copy.deepcopy(draft['workflow']['scene'])
        scene.update(id=secrets.token_hex(12), images=[], image_id=None, status='draft', locked=True)
        scene['parameters'] = {key: copy.deepcopy(draft[key]) for key in WORKFLOW_PARAMETERS}
        return scene
    if 'core' in draft:
        basis = {'positive': '', 'negative': '', 'core': copy.deepcopy(draft['core']),
                 'prompt_chunks': copy.deepcopy(draft.get('prompt_chunks', {'positive': [], 'negative': []})),
                 'characters': [dict(copy.deepcopy(c), positive='', negative='') for c in draft['characters']]}
        return {'id': secrets.token_hex(12), 'title': title, 'locked': True, 'basis': basis,
                'positive': draft['positive'], 'negative': draft['negative'],
                'actions': [{'positive': c['positive'], 'negative': c['negative']} for c in draft['characters']],
                'state': '', 'parameters': {key: copy.deepcopy(draft[key]) for key in WORKFLOW_PARAMETERS},
                'images': [], 'image_id': None, 'status': 'draft'}
    return {'id': secrets.token_hex(12), 'title': title, 'locked': True,
            'basis': dict({'positive': draft['positive'], 'negative': draft['negative'], 'characters': copy.deepcopy(draft['characters'])}, **({'core': copy.deepcopy(draft['core'])} if 'core' in draft else {})),
            'positive': '', 'negative': '', 'actions': [{'positive': '', 'negative': ''} for _ in draft['characters']],
            'state': '', 'parameters': {key: copy.deepcopy(draft[key]) for key in WORKFLOW_PARAMETERS},
            'images': [], 'image_id': None, 'status': 'draft'}


def compose_workflow(project, scene_id):
    index = next(i for i, scene in enumerate(project['scenes']) if scene['id'] == scene_id)
    scene = copy.deepcopy(project['scenes'][index])
    scene['parameters'].setdefault('use_coords', False)
    scene['parameters'].setdefault('precise_references', [])
    basis = scene['basis']
    join = lambda left, right: ', '.join(value.strip() for value in (left, right) if value.strip())
    draft = dict(copy.deepcopy(scene['parameters']), title=f"{project['name']}_{index + 1:02d}_{scene['title']}",
                 positive=join(basis['positive'], scene['positive']), negative=join(basis['negative'], scene['negative']), characters=[])
    if 'core' in basis:
        draft['core'] = copy.deepcopy(basis['core'])
    if 'prompt_chunks' in basis:
        draft['prompt_chunks'] = copy.deepcopy(basis['prompt_chunks'])
    draft['core_review'] = scene.get('core_review', '')
    for character, action in zip(basis['characters'], scene['actions']):
        draft['characters'].append(dict(copy.deepcopy(character),
            positive=join(character['positive'], action['positive']), negative=join(character['negative'], action['negative']), core_review=action.get('core_review', '')))
    previous = project['scenes'][index - 1] if index else None
    draft['workflow'] = {'project_id': project['id'], 'project_name': project['name'], 'scene_id': scene_id,
                         'scene': copy.deepcopy(scene), 'previous_state': previous['state'] if previous else '',
                         'previous_image_id': previous['image_id'] if previous else None}
    return draft


class Workflows:
    def __init__(self, store):
        self.store = store
        store.run('CREATE TABLE IF NOT EXISTS workflows (id TEXT PRIMARY KEY, name TEXT NOT NULL, payload TEXT NOT NULL, updated REAL NOT NULL)')

    def index(self):
        return self.store.run('SELECT id,name,updated FROM workflows ORDER BY updated DESC')

    def get(self, pid):
        rows = self.store.run('SELECT payload FROM workflows WHERE id=?', (pid,))
        if not rows:
            raise ValueError('故事工作流不存在')
        project = json.loads(rows[0]['payload'])
        for scene in project['scenes']:
            scene['parameters'].setdefault('use_coords', False)
            scene['parameters'].setdefault('precise_references', [])
        return project

    def write(self, project):
        self.store.run('INSERT OR REPLACE INTO workflows VALUES (?,?,?,?)',
                       (project['id'], project['name'], dumps(project), time.time()))
        return copy.deepcopy(project)

    def validate(self, project):
        if not isinstance(project['name'], str) or not project['name'].strip() or len(project['name']) > 64:
            raise ValueError('故事名称限 1–64 字')
        ids = [scene['id'] for scene in project['scenes']]
        if not ids or len(set(ids)) != len(ids) or project['active'] not in ids:
            raise ValueError('分镜列表或当前分镜无效')
        from precise_reference import validate_references
        for scene in project['scenes']:
            scene['parameters'].setdefault('use_coords', False)
            scene['parameters'].setdefault('precise_references', [])
            validate_references(scene['parameters']['precise_references'])
            if not isinstance(scene['locked'], bool):
                raise ValueError('基础锁定状态无效')
            for key in ('title', 'positive', 'negative', 'state'):
                if not isinstance(scene[key], str):
                    raise ValueError('分镜内容须为文本')
            basis = scene['basis']
            if not isinstance(basis['positive'], str) or not isinstance(basis['negative'], str):
                raise ValueError('画风须为文本')
            if len(basis['characters']) != len(scene['actions']) or len(basis['characters']) > 22:
                raise ValueError('角色基础与本镜动作数量不一致')
            for character, action in zip(basis['characters'], scene['actions']):
                if not all(isinstance(character[key], str) for key in ('name', 'positive', 'negative')):
                    raise ValueError('角色基础须为文本')
                if not all(isinstance(action[key], str) for key in ('positive', 'negative')):
                    raise ValueError('角色动作须为文本')
            for key in WORKFLOW_PARAMETERS:
                scene['parameters'][key]

    def create(self, name, draft, image_id=None):
        pid = secrets.token_hex(12)
        scene = workflow_scene(draft, '开场')
        folder = '故事_' + re.sub(r'[<>:"/\\|?*\x00-\x1f]', '_', name.strip())[:45].rstrip(' .') + '_' + pid[:6]
        project = {'version': 1, 'id': pid, 'name': name.strip(), 'folder': folder, 'active': scene['id'], 'scenes': [scene]}
        self.validate(project)
        if image_id is not None:
            self.require_image(image_id)
            scene.update(images=[image_id], image_id=image_id, status='ready')
        self.store.folder_path(folder).mkdir()
        return self.write(project)

    def save(self, project, enabled):
        self.validate(project)
        with self.store.lock:
            stored = self.get(project['id'])
            old = {scene['id']: scene for scene in stored['scenes']}
            if set(old) != {scene['id'] for scene in project['scenes']}:
                raise ValueError('分镜列表已变化，请重新打开工作流')
            incoming = copy.deepcopy(project)
            incoming['folder'] = stored['folder']
            for scene in incoming['scenes']:
                before = old[scene['id']]
                from prompt_core import validate_core_change, variable_basis
                validate_core_change(before['basis'], scene['basis'], enabled)
                if before['locked'] and scene['locked'] and variable_basis(scene['basis']) != variable_basis(before['basis']):
                    raise ValueError('角色基础和画风已锁定，请先解锁')
                for key in ('images', 'image_id', 'status'):
                    scene[key] = before[key]
            return self.write(incoming)

    def next_scene(self, pid, source_id):
        with self.store.lock:
            project = self.get(pid)
            index = next(i for i, scene in enumerate(project['scenes']) if scene['id'] == source_id)
            source = project['scenes'][index]
            scene = copy.deepcopy(source)
            scene.update(id=secrets.token_hex(12), title='新分镜', locked=True, positive='', negative='', state='',
                         actions=[{'positive': '', 'negative': ''} for _ in source['basis']['characters']],
                         images=[], image_id=None, status='draft')
            scene['parameters']['seed'] = ''
            project['scenes'].insert(index + 1, scene)
            project['active'] = scene['id']
            return self.write(project)

    def require_image(self, iid):
        rows = self.store.run('SELECT * FROM images WHERE id=?', (iid,))
        if not rows or not self.store.image_paths(rows[0])['image.png'].is_file():
            raise ValueError('图片已删除或原图缺失，不能设为分镜图片')

    def attach(self, pid, scene_id, ids):
        with self.store.lock:
            for iid in ids:
                self.require_image(iid)
            project = self.get(pid)
            scene = next(scene for scene in project['scenes'] if scene['id'] == scene_id)
            scene['images'] = list(dict.fromkeys(scene['images'] + ids))
            scene['image_id'] = ids[-1]
            scene['status'] = 'ready'
            return self.write(project)

    def finish(self, pid, scene_id, image_id=None):
        with self.store.lock:
            project = self.get(pid)
            scene = next(scene for scene in project['scenes'] if scene['id'] == scene_id)
            if image_id is not None and scene['image_id'] != image_id:
                raise ValueError('本镜图片已更换，请确认后再定稿')
            self.require_image(scene['image_id'])
            scene['status'] = 'done'
            return self.write(project)

    def previews(self, pid):
        result = {}
        for scene in self.get(pid)['scenes']:
            iid = scene['image_id']
            rows = self.store.run('SELECT * FROM images WHERE id=?', (iid,)) if iid else []
            present = bool(rows)
            path = self.store.root / 'thumbs' / (iid + '.jpg') if iid else None
            result[scene['id']] = {'id': iid, 'present': present,
                'missing': not present or not self.store.image_paths(rows[0])['image.png'].is_file(),
                'thumb': data_url(path.read_bytes(), 'image/jpeg') if path and path.is_file() and present else None}
        return result

    def generation_folder(self, draft):
        context = draft['workflow']
        project = self.get(context['project_id'])
        if not any(scene['id'] == context['scene_id'] for scene in project['scenes']):
            raise ValueError('分镜不存在，请重新选择')
        return project['folder']


ROLL_IMAGE_LIMIT = 50 * 1024 * 1024


def _roll_preferences(prefs):
    from artist_sections import CATEGORY_IDS
    if not isinstance(prefs, dict):
        prefs = {}

    def choice(key, options, default):
        value = prefs.get(key)
        return value if isinstance(value, str) and value in options else default

    def weight(key, default):
        value = prefs.get(key)
        if type(value) in (int, float) and 0.10 <= value <= 3 and (value * 20) % 1 == 0:
            return value
        return default

    low, high = weight('min', 0.60), weight('max', 1.20)
    if low > high:
        low, high = 0.60, 1.20
    count = prefs.get('count')
    return {
        'source': choice('source', ('all', 'section', 'artist', 'favorites', 'gallery_fav', 'own'), 'all'),
        'count': count if type(count) is int and 1 <= count <= 5 else 2,
        'weight': choice('weight', ('keep', 'random', 'tiered'), 'keep'),
        'min': low, 'max': high,
        'mode': choice('mode', ('append', 'replace_roll', 'prepend', 'replace'), 'append'),
        'extract_mode': choice('extract_mode', ('style', 'full'), 'style'),
        'cover_mode': choice('cover_mode', ('auto', 'current', 'file', 'none'), 'auto'),
        'save_category': choice('save_category', CATEGORY_IDS, 'v5_artist'),
        'auto_sync': prefs.get('auto_sync') is True,
        'anti_collab': prefs.get('anti_collab') is True,
    }


def _roll_style_text(positive):
    """Keep the weights around style tags, not poses or outfits in the same group."""
    from send_filter import _leaves, _render
    styles = {'watercolor', 'oil painting', 'ink wash painting', 'anime style', 'anime coloring',
              'manga', 'pixel art', 'digital art', 'digital painting', 'traditional media', 'sketch',
              'lineart', 'cel shading', 'painterly', 'retro artstyle', 'ukiyo-e'}
    return _render([leaf for leaf in _leaves(positive)
                    if leaf['key'] in styles or re.search(r'^(artist|style)\s*[:：]\s*\S|\((style|medium)\)$',
                                                        leaf['key'])])


def _copy_png_to_clipboard(path):
    """CF_HDROP owns a movable global block after a successful SetClipboardData."""
    class DropFiles(ctypes.Structure):
        _fields_ = [('pFiles', wintypes.DWORD), ('pt', wintypes.POINT),
                    ('fNC', wintypes.BOOL), ('fWide', wintypes.BOOL)]

    user = ctypes.WinDLL('user32', use_last_error=True)
    kernel = ctypes.WinDLL('kernel32', use_last_error=True)
    kernel.GlobalAlloc.argtypes = [wintypes.UINT, ctypes.c_size_t]
    kernel.GlobalAlloc.restype = wintypes.HGLOBAL
    kernel.GlobalLock.argtypes = kernel.GlobalUnlock.argtypes = kernel.GlobalFree.argtypes = [wintypes.HGLOBAL]
    kernel.GlobalLock.restype = ctypes.c_void_p
    kernel.GlobalFree.restype = wintypes.HGLOBAL
    user.OpenClipboard.argtypes = user.DestroyWindow.argtypes = [wintypes.HWND]
    user.SetClipboardData.argtypes = [wintypes.UINT, wintypes.HANDLE]
    user.SetClipboardData.restype = wintypes.HANDLE
    user.CreateWindowExW.restype = wintypes.HWND
    # A bridge worker has no active window. EmptyClipboard needs a non-null owner.
    owner = user.CreateWindowExW(0, 'STATIC', '', 0, 0, 0, 0, 0, wintypes.HWND(-3), None, None, None)
    if not owner:
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        if not user.OpenClipboard(owner):
            raise OSError('剪贴板正在被占用，请稍后重试')
        try:
            header = DropFiles(pFiles=ctypes.sizeof(DropFiles), fWide=True)
            data = bytes(header) + (str(path) + '\0\0').encode('utf-16-le')
            handle = kernel.GlobalAlloc(2, len(data))  # GMEM_MOVEABLE
            if not handle:
                raise ctypes.WinError(ctypes.get_last_error())
            try:
                pointer = kernel.GlobalLock(handle)
                if not pointer:
                    raise ctypes.WinError(ctypes.get_last_error())
                ctypes.memmove(pointer, data, len(data))
                kernel.GlobalUnlock(handle)
                if not user.EmptyClipboard() or not user.SetClipboardData(15, handle):  # CF_HDROP
                    raise ctypes.WinError(ctypes.get_last_error())
                handle = None
            finally:
                if handle:
                    kernel.GlobalFree(handle)
        finally:
            user.CloseClipboard()
    finally:
        user.DestroyWindow(owner)


class Api:
    def __init__(self, root):
        self._store = Store(root)
        self._drag_export_base = ''
        self._folder_cache = None
        self._gallery_preview_cache = {}
        self._character_cache = None
        self._sort_cache = None
        self._workflows = Workflows(self._store)
        self._window = None
        self._account = None
        from chatgpt_client import ChatGPTClient
        self._chatgpt = ChatGPTClient(self._store, crypt)
        from ai_providers import AIProviders
        from ai_attachments import Attachments
        self._ai = AIProviders(self._store, crypt, self._chatgpt)
        self._attachments = Attachments()
        from generation_queue import GenerationQueue
        self._generation_queue = GenerationQueue()
        self._generated_character_sorts = {}
        self._image_actions = set()
        from continuous_generation import ContinuousGeneration
        self._continuous = ContinuousGeneration(self)
        from post_gen_review import PostGenReview
        self._post_gen_review = PostGenReview(self)
        self._research_jobs = {}
        self._research_closing = False
        self._agy_requests = {}
        self._mobile_server = MobileServer(self, render_ui_html, _mobile_icons)

    def mobile_server_status(self):
        return self._mobile_server.status()

    def start_mobile_server(self, port=0):
        return self._mobile_server.start(port)

    def stop_mobile_server(self):
        return self._mobile_server.stop()

    def reset_mobile_token(self):
        return self._mobile_server.reset()

    def close(self):
        self.stop_mobile_server()
        self._store.close()

    def bootstrap(self):
        with self._store.lock, closing(sqlite3.connect(self._store.db)) as conn, conn:
            if not conn.execute("SELECT 1 FROM state WHERE key='core_lock_default_off_v1'").fetchone():
                conn.executemany('INSERT OR REPLACE INTO state VALUES (?,?)',
                                 [('advanced_prompts_enabled', 'false'), ('core_lock_default_off_v1', 'true')])
            row = conn.execute("SELECT value FROM state WHERE key='draft_image_id'").fetchone()
            iid = json.loads(row[0]) if row else None
            if iid is not None and not conn.execute('SELECT id FROM images WHERE id=?', (iid,)).fetchone():
                self._store._detach_deleted_draft(conn, [iid])
            existing = {row[0] for row in conn.execute('SELECT id FROM images')}
            stale = [key[6:] for key in load_workspace_send_filters(self._store)
                     if key.startswith('image:') and key[6:] not in existing]
            if stale:
                prune_workspace_send_filters_in_conn(conn, stale)
        if iid is not None and self._store.run('SELECT id FROM images WHERE id=?', (iid,)):
            with self._store.lock:
                from image_prompt_versions import current
                self._store.put('draft', current(self._store, iid))
        gallery_folder = self._store.get('gallery_folder', None)
        gallery = self.gallery_snapshot('', False, gallery_folder)
        return {'version': PUBLIC_VERSION, 'ui_language': self._store.get('ui_language', 'zh-CN'),
                'draft': self._store.get('draft', DEFAULT),
                'drag_export_base': self._drag_export_base,
                'prompt_autocomplete': self._store.get('prompt_autocomplete', True),
                'prompt_preferences': self._store.get('prompt_preferences', None),
                'director_budget_mode': self._store.get('director_budget_mode', 'saver'),
                'advanced_prompts_enabled': self._store.get('advanced_prompts_enabled', False),
                'concise_mode': bool(self._store.get('concise_mode_enabled', False)),
                'concise_workspace_ui': self._store.get('concise_workspace_ui', {'left': 0.19, 'right': 0.54}),
                'concise_auto_audit': bool(self._store.get('concise_auto_audit_enabled', True)),
                'concise_fail_auto_ai': bool(self._store.get('concise_fail_auto_ai_enabled', True)),
                'ai_auto_generate': self._store.get('ai_auto_generate', False),
                'artist_ai_image': self._store.get('artist_ai_image', True),
                'ai_chat_mode': self.ai_chat_mode(),
                'ai_recent_selections': self.ai_recent_selections(),
                'ai_switcher_recent_models': self._ai.recent_selections(include_tail=True),
                'ai_pinned_models': self.ai_pinned_models(),
                'ai_replace_clean': bool(self._store.get('ai_replace_clean_enabled', True)),
                'ai_new_chat_replace_old': bool(self._store.get('ai_new_chat_replace_old', False)),
                'draft_image_id': self._store.get('draft_image_id', None),
                'presets': self.presets(), 'images': gallery['images'], 'hasMore': gallery['hasMore'],
                'gallery_total': gallery['total'],
                'prompt_chunks': self.prompt_chunks(), 'image_lineages': gallery['lineages'],
                'send_filter': load_send_filter(self._store),
                'workspace_send_filters': load_workspace_send_filters(self._store),
                'folders': gallery['folders'], 'gallery_folder': gallery_folder, 'gallery_characters': gallery['characters'],
                'gallery_folder_order': self.folder_order(),
                'archive_folder': self._store.get('archive_folder', None),
                'archive_subfolder_mode': self._store.get('archive_subfolder_mode', False),
                'auto_cleanup_empty_folders': self._store.get('auto_cleanup_empty_folders', None),
                'generated_auto_organize': self._store.get('generated_auto_organize', None),
                'seamless_delete': self._store.get('seamless_delete', False),
                'connected': (self._store.root / 'account.bin').exists(),
                'models': MODELS, 'model_aliases': MODEL_ALIASES, 'data_dir': str(self._store.root),
                'workflow_mode': self._store.get('workflow_mode', False), 'workflow_id': self._store.get('workflow_id', None)}

    def chatgpt_state(self, profile_id=None):
        return self._chatgpt.public_state(profile_id)

    def chatgpt_status(self, profile_id=None):
        # 切图时只需账号与模型状态；不读取旧版全局对话记录，避免每次解析大段历史
        return self._chatgpt.public_state(profile_id, include_history=False)

    def chatgpt_sign_in(self, profile_id=None):
        return self._chatgpt.sign_in(profile_id)

    def chatgpt_cancel_login(self):
        self._chatgpt.cancel_login.set()
        return True

    def chatgpt_select(self, profile_id):
        return self._chatgpt.select(profile_id)

    def chatgpt_models(self, profile_id=None):
        return self._chatgpt.list_models(profile_id)

    def chatgpt_set_model(self, model):
        return self._chatgpt.set_model(model)

    def chatgpt_set_reasoning(self, model, reasoning):
        return self._chatgpt.set_reasoning(model, reasoning)

    def chatgpt_sign_out(self, profile_id=None):
        state = self._chatgpt.sign_out(profile_id)
        self._ai.forget_recent_selections(lambda item: item['pid'] == 'chatgpt' and item['profile_id'] == state['active'])
        return state

    def chatgpt_usage(self):
        return webbrowser.open('https://chatgpt.com/settings/usage')

    def chatgpt_welcome_seen(self, profile_id=None):
        return self._chatgpt.welcome_seen(profile_id)

    def chatgpt_new_chat(self):
        return self._ai.clear_history('chatgpt')

    def chatgpt_delete_turn(self, index):
        return self._ai.delete_turn('chatgpt',index)

    def chatgpt_ask(self, message, model, context, reasoning):
        from assistant_settings import STRICT_TURN
        settings = load_send_filter(self._store)
        mode = self.ai_chat_mode()
        with ExitStack() as turn:
            turn.callback(STRICT_TURN.reset, STRICT_TURN.set(mode == 'strict'))
            return self._ai.ask('chatgpt', message, model, context,
                                reasoning, [], secrets.token_hex(16), send_filter=settings,
                                allow_empty=has_outbound_protection(context, settings),
                                pure_chat=mode == 'pure_chat')

    def prompt_tag_index(self):
        from prompt_lexicon import prompt_tag_index
        return prompt_tag_index(self._store)

    def set_prompt_autocomplete(self, enabled):
        if type(enabled) is not bool:
            raise ValueError('Tag 联想开关须为布尔值')
        self._store.put('prompt_autocomplete', enabled)
        return enabled

    def save_prompt_preferences(self, view, layout):
        # Each launch uses a new loopback port. Keep the UI preferences (never
        # the prompt text or selection) available across WebView origins.
        groups = {'positive', 'characterPositive', 'scenePositive', 'actionPositive'}
        fields = groups | {'negative', 'characterNegative', 'sceneNegative', 'actionNegative'}
        if (view not in ('text', 'tags') or not isinstance(layout, dict)
                or layout.keys() != {'mode', 'size', 'split', 'height', 'zoom'}
                or layout['mode'] not in ('side', 'stack')
                or layout['size'] not in ('standard', 'tall', 'large')
                or not isinstance(layout['zoom'], str) or layout['zoom'] not in fields | {''}):
            raise ValueError('提示词视图设置无效')
        split, height = layout['split'], layout['height']
        if (not isinstance(split, dict) or split.keys() != groups
                or not isinstance(height, dict) or not height.keys() <= groups
                or any(type(v) is not int or not 24 <= v <= 76 for v in split.values())
                or any(type(v) is not int or not 120 <= v <= 680 for v in height.values())):
            raise ValueError('提示词框大小或比例无效')
        self._store.put('prompt_preferences', {'view': view, 'layout': layout})

    def save_advanced_prompts(self, enabled):
        if type(enabled) is not bool:
            raise ValueError('核心锁定开关值无效')
        with self._store.lock, closing(sqlite3.connect(self._store.db)) as conn, conn:
            conn.executemany('INSERT OR REPLACE INTO state VALUES (?,?)',
                             [('advanced_prompts_enabled', dumps(enabled)), ('core_lock_default_off_v1', 'true')])
        return enabled

    def ai_chat_mode(self):
        return self._store.get('ai_chat_mode', 'prompt')

    def set_ai_chat_mode(self, mode):
        if mode not in AI_CHAT_MODES:
            raise ValueError('AI 对话模式无效')
        self._store.put('ai_chat_mode', mode)
        return mode

    def save_ai_replace_clean(self, enabled):
        if type(enabled) is not bool:
            raise ValueError('换风清冲突开关值无效')
        self._store.put('ai_replace_clean_enabled', enabled)
        return enabled

    def save_ai_new_chat_replace_old(self, enabled):
        if type(enabled) is not bool:
            raise ValueError('新开删旧开关值无效')
        self._store.put('ai_new_chat_replace_old', enabled)
        return enabled

    def save_concise_mode(self, enabled):
        if type(enabled) is not bool:
            raise ValueError('简洁模式开关值无效')
        self._store.put('concise_mode_enabled', enabled)
        return enabled

    def save_concise_auto_audit(self, enabled):
        if type(enabled) is not bool:
            raise ValueError('审查过滤开关值无效')
        self._store.put('concise_auto_audit_enabled', enabled)
        return enabled

    def save_concise_fail_auto_ai(self, enabled):
        if type(enabled) is not bool:
            raise ValueError('未过自动启用 AI 开关值无效')
        self._store.put('concise_fail_auto_ai_enabled', enabled)
        return enabled

    def continuous_create(self, config, selection, draft, settings, source_id, skills=None):
        return self._continuous.create(config, selection, draft, settings, source_id, skills)

    def continuous_plan(self, run_id):
        return self._continuous.plan(run_id)

    def continuous_quote(self, run_id):
        return self._continuous.quote(run_id)

    def continuous_start(self, run_id, steps, max_cost):
        return self._continuous.start(run_id, steps, max_cost)

    def continuous_resume(self, run_id, steps, max_cost):
        return self._continuous.resume(run_id, steps, max_cost)

    def continuous_prompt(self, run_id):
        return self._continuous.prompt(run_id)

    def continuous_generate(self, run_id, draft, request_id):
        return self._continuous.generate(run_id, draft, request_id)

    def continuous_refine(self, run_id, image_id, draft, request_id):
        return self._continuous.refine(run_id, image_id, draft, request_id)

    def continuous_stop(self, run_id):
        return self._continuous.stop(run_id)

    def continuous_state(self, run_id):
        return self._continuous.state(run_id)

    def continuous_last(self, workspace_id=None, pid=None, mode='continuous'):
        return self._continuous.last(workspace_id, pid, mode)

    def continuous_apply_steps(self, run_id, steps):
        return self._continuous.apply_steps(run_id, steps)

    def continuous_run(self, run_id):
        return self._continuous.run_details(run_id)

    def ai_workspace_state(self, workspace_id, follow_model=False, pin_own_model=False):
        return self._ai.workspace_state(workspace_id, follow_model=follow_model, pin_own_model=pin_own_model)

    def ai_recent_selections(self):
        return self._ai.recent_selections()

    def ai_pinned_models(self):
        return self._store.get(AI_PINNED_MODELS_KEY, [])

    def save_ai_pinned_models(self, items):
        from ai_model_options import EFFORTS
        if not isinstance(items, list) or len(items) > 12:
            raise ValueError('常用模型最多 12 套')
        tiers = {
            'mode': ('default', 'standard', 'pro', 'enabled', 'disabled', 'adaptive', 'between_tools'),
            'effort': ('default', 'persistent', *EFFORTS),
            'speed': ('default', 'priority', 'fast', 'ultrafast', 'flex'),
        }
        # Never persist a connection object, credential field or arbitrary option payload.
        for item in items:
            if not isinstance(item, dict) or item.keys() != {'pid', 'model', 'profile_id', 'label', 'options'}:
                raise ValueError('常用模型字段无效')
            fields = {'pid': 100, 'model': 200, 'label': 200}
            if item['pid'] == 'chatgpt':
                fields['profile_id'] = 100
            elif item['profile_id'] is not None:
                raise ValueError('常用模型账号无效')
            for field, limit in fields.items():
                value = item[field]
                if (not isinstance(value, str) or not value.strip() or len(value) > limit or
                        re.search(r'[\x00-\x1f]|(?:sk-|AIza)[\w-]{12,}|Bearer\s|(?:key|token)=', value, re.I)):
                    raise ValueError('常用模型名称或标识无效，请勿填写密钥')
            options = item['options']
            if not isinstance(options, dict) or (options and
                    (options.keys() != tiers.keys() or any(options[k] not in tiers[k] for k in tiers))):
                raise ValueError('常用模型档位无效')
        self._store.put(AI_PINNED_MODELS_KEY, items)
        return items

    def forget_ai_recent_selection(self, selection):
        self._ai.forget_recent_selections(lambda item: item == selection)

    def save_ai_workspace(self, workspace_id, state, remember=True):
        return self._ai.save_workspace(workspace_id, state, remember)

    def ai_quick_tools(self):
        from ai_shortcuts import read
        return read(self._store)

    def ai_skills(self):
        from ai_skills import state
        return state(self._store)

    def save_ai_skills(self, enabled):
        from ai_skills import save
        return save(self._store, enabled)

    def save_ai_skill(self, title, instruction, description='', skill_id=None, auto_enable=True):
        from ai_skills import save_custom_skill
        return save_custom_skill(self._store, title, instruction, description, skill_id, auto_enable)

    def rename_ai_skill(self, skill_id, title):
        from ai_skills import rename_skill
        return rename_skill(self._store, skill_id, title)

    def delete_ai_skill(self, skill_id):
        from ai_skills import delete_custom_skill
        return delete_custom_skill(self._store, skill_id)

    def remember_ai_instruction(self, text, title=None):
        from ai_shortcuts import instruction
        return instruction(self._store, text, title)

    def save_ai_shortcut(self, title, selection, instruction, shortcut_id=None):
        from ai_shortcuts import preset
        return preset(self._store, self._ai, title, selection, instruction, shortcut_id)

    def delete_ai_shortcut(self, kind, iid):
        from ai_shortcuts import remove
        return remove(self._store, kind, iid)

    def default_ai_shortcut(self, iid):
        from ai_shortcuts import set_default
        return set_default(self._store, iid)

    def apply_ai_shortcut(self, iid, workspace_id):
        from ai_shortcuts import read, validate_selection, set_default
        item = next((x for x in read(self._store)['presets'] if x['id'] == iid), None)
        if item is None:
            raise ValueError('快捷预设不存在')
        selection = validate_selection(self._ai, item['selection'])
        state = self._ai.workspace_state(workspace_id, inherit_preset=False)
        with self._ai.lock:
            with self._chatgpt.lock, self._store.lock:
                import chat_sessions
                state = self._store.get(chat_sessions.workspace_key('ai_workspace_state_v1:', workspace_id), state)
                current = next((x for x in read(self._store)['presets'] if x['id'] == iid), None)
                if current != item:
                    raise ValueError('预设已修改或删除，请重新选择')
                pid = selection.pop('pid')
                state['active'] = pid
                state['profiles'][pid] = selection
                saved = self._ai._save_workspace_locked(workspace_id, state)
                set_default(self._store, iid)
                return {'state': saved, 'instruction': item['instruction'], 'default_preset': iid}

    def ai_default_instruction(self, workspace_id):
        import chat_sessions
        chat_sessions.validate_workspace(workspace_id)
        return self._store.get('ai_workspace_instruction:' + workspace_id, '')

    def set_auto_cleanup_empty_folders(self, enabled):
        if type(enabled) is not bool:
            raise ValueError('自动清理选项须为布尔值')
        self._store.put('auto_cleanup_empty_folders', enabled)
        return enabled

    def set_seamless_delete(self, enabled):
        if type(enabled) is not bool:
            raise ValueError('无缝删除选项须为布尔值')
        self._store.put('seamless_delete', enabled)
        return enabled

    def set_generated_auto_organize(self, enabled):
        if type(enabled) is not bool:
            raise ValueError('生图自动命名整理选项须为布尔值')
        self._store.put('generated_auto_organize', enabled)
        return enabled

    def post_gen_review_settings(self):
        return self._post_gen_review.settings()

    def save_post_gen_review_settings(self, settings):
        return self._post_gen_review.save(settings)

    def review_generated_image(self, image_id, selection, goal='', compare_image_id=None, send_filter=None, review_id=None):
        return self._post_gen_review.review(image_id, selection, goal, compare_image_id, send_filter, review_id)

    def cancel_post_gen_review(self, review_id):
        return self._post_gen_review.cancel(review_id)

    def ai_review_settings(self):
        from ai_review import settings
        return {key: settings(self._store, key) for key in ('prompt_inspector_ai_review', 'ai_failure_diagnosis')}

    def save_ai_review_settings(self, key, value):
        from ai_review import save_settings
        if key not in ('prompt_inspector_ai_review', 'ai_failure_diagnosis'):
            raise ValueError('审查设置名称无效')
        return save_settings(self._store, key, value)

    def ai_review_prompt(self, snapshot, workspace_id, allow_concise=False):
        from ai_review import review
        return review(self, snapshot, workspace_id, allow_concise)

    def ai_analyze_failure(self, pid, request_id, automatic=False, fallback_to_request=False):
        from ai_review import analyze_failure
        return analyze_failure(self, pid, request_id, automatic, fallback_to_request)

    def ai_state(self):
        return self._ai.state()

    def ai_save_profile(self, value):
        return self._ai.save_profile(value)

    def ai_test_profile(self, value):
        return self._ai.ai_test_profile(value)

    def ai_delete_profile(self, pid):
        return self._ai.delete_profile(pid)

    def ai_select(self, pid):
        return self._ai.select(pid)

    def ai_models(self, pid):
        if pid == 'local_agy':
            return self._ai.test_connection(pid)
        return self._ai.list_models(pid)

    def ai_set_model(self, pid, model):
        return self._ai.set_model(pid, model)

    def ai_model_options(self, pid, model, profile_id=None):
        return self._ai.model_options(pid,model,profile_id)

    def ai_set_options(self, pid, model, options):
        return self._ai.set_options(pid,model,options)

    def ai_history(self, pid, workspace_id=None):
        return self._ai.history(pid,workspace_id)

    def ai_conversations(self, pid, workspace_id=None):
        return self._ai.conversations(pid,workspace_id)

    def ai_new_chat(self, pid, workspace_id=None):
        return self._ai.clear_history(pid,workspace_id)

    def ai_select_chat(self, pid, cid, workspace_id=None):
        return self._ai.select_chat(pid,cid,workspace_id)

    def ai_rename_chat(self, pid, cid, title, workspace_id=None):
        return self._ai.rename_chat(pid,cid,title,workspace_id)

    def ai_delete_chat(self, pid, cid, workspace_id=None):
        return self._ai.delete_chat(pid,cid,workspace_id)

    def ai_delete_turn(self, pid, index, conversation_id=None, workspace_id=None):
        return self._ai.delete_turn(pid,index,conversation_id,workspace_id)

    def ai_request_status(self, pid, request_id='', workspace_id=None):
        return self._ai.request_status(pid,request_id,workspace_id)

    def ai_stop_agy(self, request_id):
        stop = self._agy_requests.get(request_id)
        if stop is None:
            return False
        stop.set()
        return True

    def ai_clear_status(self, pid, request_id='', workspace_id=None):
        self._ai.clear_status(pid,request_id,workspace_id)
        return True

    def ai_applied(self, pid, request_id, applied, message, workspace_id=None):
        return self._ai.applied(pid,request_id,applied,message,workspace_id)

    def ai_generation_status(self, pid, request_id, status, message, task_id, completed, workspace_id=None):
        if status not in ('submitted', 'running', 'completed', 'error', 'cancelled', 'skipped') or not isinstance(message, str):
            raise ValueError('自动生图状态无效')
        if (task_id is not None and (type(task_id) is not int or task_id < 1)) or type(completed) is not int or completed < 0:
            raise ValueError('自动生图任务编号或数量无效')
        with self._store.lock:
            current = self._ai.request_status(pid, request_id, workspace_id)
            if current is None or current['workspace_id'] != workspace_id or current['operation'] not in ('prompt', 'pure_chat', 'paste', 'filter'):
                raise ValueError('自动生图对应的 AI 任务不存在')
            self._ai.set_generation_status(pid, request_id,
                            {'status': status, 'message': message, 'task_id': task_id,
                             'completed': completed, 'updated': time.time()})
            return self._ai.request_status(pid, request_id, workspace_id)

    def ai_instructions(self):
        from assistant_settings import instruction_state
        return instruction_state(self._store)

    def ai_save_instructions(self, text, mode='prompt'):
        from assistant_settings import save_instructions
        return save_instructions(self._store, text, mode)

    save_ai_instructions = ai_save_instructions

    def ai_reset_instructions(self, mode='prompt'):
        from assistant_settings import DEFAULT_INSTRUCTIONS, STRICT_EXECUTION_INSTRUCTIONS, save_instructions
        return save_instructions(self._store, STRICT_EXECUTION_INSTRUCTIONS if mode == 'strict' else DEFAULT_INSTRUCTIONS, mode)

    def ai_prompt_budget(self, draft):
        from assistant_settings import prompt_budget
        return prompt_budget(draft)

    def ai_validate_prompt_budget(self, draft):
        # Token budgets are advisory for both editing and local generation.
        return self.ai_prompt_budget(draft)

    def ai_ask(self, pid, message, model, context, reasoning, attachment_ids, request_id,
               current_image_id=None, budget_draft=None, send_filter=None, conversation_id=None, chatgpt_profile_id=None, workspace_id=None, reverse_images=None, skills=None, references=None, image_modes=None, pure_chat=None, chat_mode=None,
               transient_edit_image=None):
        from assistant_settings import ACTIVE_EDIT_TURN, STRICT_TURN, validate_active_edit_context
        from ai_attachments import decode_attachment, reference_attachments, _clean_image, MAX_BYTES, MAX_TOTAL
        from send_filter_settings import reference_protection
        from prompt_core import compose_prompt_cores
        # The UI snapshots the mode at submission. Never re-read it during a request.
        if chat_mode is None:
            if pure_chat is not None and type(pure_chat) is not bool:
                raise ValueError('纯净对话开关须为布尔值')
            chat_mode = self.ai_chat_mode() if pure_chat is None else ('pure_chat' if pure_chat else 'prompt')
        if chat_mode not in AI_CHAT_MODES:
            raise ValueError('AI 对话模式无效')
        pure_chat = chat_mode == 'pure_chat'
        send_filter = load_send_filter(self._store) if send_filter is None else validate_send_filter(send_filter)
        if not isinstance(context, dict) or not isinstance(budget_draft, dict):
            raise ValueError('当前编辑上下文无效')
        enabled = budget_draft.get('advanced_prompts_enabled', True)
        if type(enabled) is not bool:
            raise ValueError('高级提示词开关须为布尔值')
        if not enabled:
            context = copy.deepcopy(context)
            from assistant_settings import fold_context_core
            for owner in [context, *context['characters']]:
                fold_context_core(owner)
                owner['core'] = {'positive': '', 'negative': '', 'positive_locked': False, 'negative_locked': False}
        allow_empty = has_outbound_protection(compose_prompt_cores(budget_draft), send_filter)
        # Token counts are local editor statistics, not instructions to shorten a reply.
        context = {**context, 'token_budget': {'advanced_prompts_enabled': enabled}}
        # Both transports validate a fixed legacy envelope before assistant_input.
        # Keep the optional edit data request-local until the outbound filter runs.
        active_edit = validate_active_edit_context(context.pop('active_edit_context', None))
        if pure_chat:
            skills = None
        else:
            from ai_skills import normalize_selection
            skills = normalize_selection([] if skills is None else skills, self._store)
        owner = workspace_id, pid, conversation_id
        attachments = self._attachments.resolve(attachment_ids, *owner, image_modes)
        has_source = current_image_id is not None or bool(transient_edit_image)
        if (has_source or any(a['kind'] == 'image' for a in attachments)) and self._ai.image_input_support(pid, model, chatgpt_profile_id) is False:
            raise ValueError('当前模型不支持图片，请切换为仅图片信息或移除图片')
        if reverse_images is not None:
            from image_prompt_reverse import prepare_request
            if has_source:
                raise ValueError('示例反推已包含图片，请勿重复添加当前图')
            if self._ai.image_input_support(pid, model, chatgpt_profile_id) is False:
                raise ValueError('所选模型不支持看图，请选择支持图片输入的模型')
            context, visual = prepare_request(self._store, workspace_id, reverse_images, context)
            attachments = visual + attachments
        if current_image_id is not None:
            if not isinstance(current_image_id, str) or not current_image_id:
                raise ValueError('请选择要参考的当前图片')
            with self._store.lock:
                rows = self._store.run('SELECT id,filename,title FROM images WHERE id=?', (current_image_id,))
                if not rows:
                    raise ValueError('当前参考图已删除，请重新选择图片')
                row = rows[0]
                path = self._store.image_paths(row)['image.png']
                if not path.is_file():
                    raise ValueError('当前参考图文件缺失，请重新选择图片')
                if path.stat().st_size > MAX_BYTES:
                    raise ValueError('当前参考图超过 20 MB，请缩小后作为附件添加')
                pixels = path.read_bytes()
            reference = decode_attachment(path.name, pixels)
            reference.update(id='current-image:' + current_image_id, name='当前图片：' + row['title'])
            attachments.append(_clean_image(reference) if pure_chat or active_edit else reference)
            context['reference_image'] = {'id': current_image_id, 'name': row['title']}
        elif transient_edit_image:
            if not isinstance(transient_edit_image, str) or len(transient_edit_image) > 28 * 1024 * 1024:
                raise ValueError('改图底图须为 20 MB 以内的图片')
            reference = decode_attachment('edit.png', image_edit.decode(transient_edit_image))
            reference['id'] = 'edit-source'
            attachments.append(_clean_image(reference))
        cards = reference_attachments(references, context['character_limit']) if references is not None else []
        protection = reference_protection(cards, references, send_filter) if cards else []
        if any(item.get('target_mode') == 'action_only' and item['target_id'] > len(context['characters'])
               for item in protection):
            raise ValueError('只换动作必须选择已有的目标角色，不能用于新增角色')
        if sum(not item.get('with_image') for item in attachments) > 8 or sum(item['size'] for item in attachments + cards) > MAX_TOTAL:
            raise ValueError('当前图片与附件合计最多 8 个、32 MB')
        # Keep each example immediately after its card, even if two reads finished out of order.
        if cards:
            examples = {item['id']: item for item in attachments
                        if item['kind'] == 'image' and item['id'] in attachment_ids and not item.get('turn_only')}
            for source, card in zip(references, cards):
                attachments.append(card)
                if 'image_id' in source:
                    aid = source['image_id']
                    if not isinstance(aid, str) or aid not in examples:
                        raise ValueError('引用资料的例图缺失或重复，请重新添加或移除例图')
                    example = examples.pop(aid)
                    attachments.remove(example)
                    attachments.append(example)
                    card['with_image'] = True
            allow_empty |= any(item['positive'] or item['negative'] for item in protection)

        def check_closing():
            if self._research_closing:
                raise ValueError('软件正在退出，本机 AI 已停止')
            if pid == 'local_agy' and stop.is_set():
                raise ValueError('本机 Antigravity 已停止')

        with self._attachments.sending(attachment_ids, *owner), ExitStack() as requests:
            # Shared with the subscription client and reference formatter; scoped to this request.
            requests.callback(STRICT_TURN.reset, STRICT_TURN.set(chat_mode == 'strict'))
            requests.callback(ACTIVE_EDIT_TURN.reset, ACTIVE_EDIT_TURN.set(active_edit))
            if pid == 'local_agy':
                stop = threading.Event()
                with self._ai.lock:
                    if request_id in self._agy_requests:
                        raise ValueError('请求标识已存在')
                    self._agy_requests[request_id] = stop
                requests.callback(self._agy_requests.pop, request_id)
            reply = self._ai.ask(pid, message, model, context, reasoning, attachments, request_id, send_filter,
                                 allow_empty, conversation_id, chatgpt_profile_id, workspace_id, skills,
                                 cancel_check=check_closing, pure_chat=pure_chat)
        if cards:
            reply['reference_protection'] = protection
        return reply

    def image_reverse_state(self, image_id):
        from image_prompt_reverse import state
        return state(self._store, image_id)

    def reverse_codex_models(self):
        from ai_providers import research_codex_models
        return research_codex_models()

    def reverse_research_state(self, image_id):
        from image_prompt_reverse import research_state
        return research_state(self._store, image_id)

    def reverse_research_run(self, image_id, example_id, result_id, version, goal, online, selection, settings):
        from image_prompt_reverse import run_research
        return run_research(self, image_id, example_id, result_id, version, goal, online, selection, settings)

    def reverse_research_edit(self, image_id, example_id, version, prompt, window_id):
        from image_prompt_reverse import edit_study
        return edit_study(self._store, image_id, example_id, version, prompt, window_id)

    def reverse_trial_generate(self, image_id, example_id, version, frame, max_cost, settings, request_id):
        from image_prompt_reverse import _study_source, _save_study, research_folder, link_trial
        if version is None or frame['count'] != 1 or 'workflow' in frame:
            raise ValueError('请选择一个反推版本试生成一张普通图片')
        with self._store.lock:
            versions = _study_source(self._store, image_id, example_id, None, version)
            item = versions[version - 1]
            if 'folder' not in item:
                item['folder'] = research_folder(self._store)
                _save_study(self._store, image_id, example_id, versions)
        frame = normalize_generation_size(frame)
        result = self._generate(frame, max_cost, settings, {'folder': item['folder']}, request_id,
                                image_id, None, research=True)
        if result['status'] == 'generated':
            for iid in result['ids']:
                link_trial(self._store, image_id, example_id, version, iid, result['folder'])
        return result

    def reverse_auto_prepare(self, spec, draft):
        from image_prompt_reverse import ResearchJob
        job = ResearchJob(self, spec, draft)
        self._research_jobs[job.id] = job
        return {'id': job.id, 'quote': job.quote, 'ai_calls': job.calls, 'folder': job.folder}

    def reverse_auto_step(self, job_id, phase):
        return self._research_jobs[job_id].step(phase)

    def reverse_auto_generate(self, job_id, frame, request_id):
        return self._research_jobs[job_id].step('generate', frame, request_id)

    def reverse_auto_steer(self, job_id, goal, saved_styles):
        job = self._research_jobs.get(job_id)
        if job is None:
            raise ValueError('任务已结束，可用新方向再启动')
        return job.steer(goal, saved_styles)

    def reverse_auto_stop(self, job_id):
        job = self._research_jobs.get(job_id)
        if job:
            job.stopped = True

    def reverse_auto_close(self, job_id):
        self._research_jobs.pop(job_id)

    def reverse_trial_prompt(self, image_id, example_id, result_id):
        from image_prompt_reverse import _study_source
        with self._store.lock:
            _study_source(self._store, image_id, example_id, result_id, None)
            from image_prompt_reverse import trial_prompt
            return trial_prompt(self._store, result_id)

    def reverse_research_link(self, image_id, example_id, version, result_id):
        from image_prompt_reverse import link_trial
        link_trial(self._store, image_id, example_id, version, result_id)

    def image_reverse_use(self, image_id):
        from image_prompt_reverse import set_example
        return set_example(self._store, image_id)

    def image_reverse_import(self, filename, encoded):
        from image_prompt_reverse import set_example
        if not isinstance(filename, str) or not isinstance(encoded, str) or len(encoded) > 70 * 1024 * 1024:
            raise ValueError('请选择 50 MB 以内的示例图片')
        data = base64.b64decode(encoded, validate=True)
        if len(data) > 50 * 1024 * 1024:
            raise ValueError('单张图片限 50 MB')
        with self._store.lock:
            image_id = self._store.archive(data, Path(filename).stem)
            set_example(self._store, image_id)
        return image_id

    def ai_image_processing_targets(self, action, ids=None, skip_completed=True):
        from image_processing import targets
        return targets(self._store, action, ids, skip_completed)

    def image_organizing_settings(self):
        from image_processing import DEFAULT_SETTINGS
        return self._store.get('image_organizing_settings', DEFAULT_SETTINGS)

    def save_image_organizing_settings(self, value):
        from image_processing import save_settings
        return save_settings(self._store, value)

    def ai_image_library_targets(self):
        return self._store.run('SELECT id,title FROM images ORDER BY created,id')

    def character_sort_settings(self):
        from image_naming import validate_character_sort_settings
        return validate_character_sort_settings(self._store.get('character_sort_settings', {'mode': 'auto', 'auto_generate': True}))

    def save_character_sort_settings(self, value):
        from image_naming import validate_character_sort_settings
        value = validate_character_sort_settings(value)
        self._store.put('character_sort_settings', value)
        return value

    def _folder_role_rename_enabled(self, enabled):
        if enabled is None:
            return self.character_sort_settings()['auto_rename_folder_role']
        if type(enabled) is not bool:
            raise ValueError('命中已有文件夹自动改名选项须为布尔值')
        return enabled

    def _naming_folders(self):
        with self._store.lock:
            rows = self._gallery_folders(self._store.gallery_versions()['folders'], False)
        return [row['name'] for row in sorted(rows, key=lambda row: -row['count']) if row['name']]

    def _naming_input(self, image_id, source_mode, action):
        from image_naming import naming_rows, file_versions, effective_image_snapshot
        with self._store.lock:
            rows = naming_rows(self._store, [image_id])
            if not rows:
                raise ValueError(f'要{action}的图片已删除')
            row = rows[0]
            paths = self._store.image_paths(row)
            if not paths['image.png'].is_file():
                raise ValueError(f'要{action}的图片文件缺失，原名称未修改')
            row['files'] = file_versions(paths)
            if source_mode == 'image':
                row['png'] = paths['image.png'].read_bytes()
        return row, effective_image_snapshot(row), row.get('png')

    def _rename_to_folder_role(self, row, title, folder, snapshot=None, changes=(), *, create_folder=False, numbers=None):
        base_title = title
        key = (Path(row['filename']).parent if folder is None else Path(folder), title.casefold())
        suffix = numbers.get(key, 1) if numbers is not None else 1
        while True:
            if suffix > 1:
                tail = '（' + str(suffix) + '）'
                title = base_title[:120-len(tail)].rstrip(' .') + tail
            try:
                item = self._store.rename_image(row['id'], title, folder, snapshot, before=row, changes=changes,
                                                create_folder=create_folder)
                if numbers is not None:
                    numbers[key] = suffix + 1
                return item
            except FileExistsError:
                suffix += 1

    def character_sort_statuses(self):
        from image_naming import unrecognized_character_message
        states = {}
        # Read the old terminal records explicitly; this labels the previous unrecognized images without resending them.
        rows = self._store.run("SELECT json_extract(value,'$.workspace_id') AS workspace, json_extract(value,'$.status') AS status, json_extract(value,'$.message') AS message, json_extract(value,'$.model') AS model, json_extract(value,'$.updated') AS updated FROM state WHERE key LIKE 'ai_request_status:%' AND json_extract(value,'$.operation')='character_sort' ORDER BY CAST(json_extract(value,'$.updated') AS REAL)")
        for row in rows:
            if not row['workspace'] or not row['workspace'].startswith('image:'):
                continue
            status = ('classified' if row['status'] == 'applied' else 'unrecognized'
                      if row['status'] == 'not_applied' and row['message'] == '未能确定主要角色，保留原文件夹' else None)
            if status is not None:
                states[row['workspace'][6:]] = {'status': status, 'message': row['message'], 'model': row['model'], 'source_mode': 'legacy', 'updated': row['updated']}
        for row in self._store.run("SELECT key,value FROM state WHERE key LIKE 'image_character_sort:%'"):
            states[row['key'].partition(':')[2]] = json.loads(row['value'])
        for state in states.values():
            if state['status'] == 'unrecognized' and state['message'] == '未能确定主要角色，保留原文件夹':
                state['message'] = unrecognized_character_message(state['source_mode'])
        return states

    def ai_unrecognized_image_targets(self):
        states = self.character_sort_statuses()
        return [row for row in self.ai_image_library_targets() if states.get(row['id'], {}).get('status') == 'unrecognized']

    def ai_unclassified_image_targets(self):
        states = self.character_sort_statuses()
        rows = self._store.run('SELECT id,title,filename FROM images ORDER BY created,id')
        return [{'id': row['id'], 'title': row['title']} for row in rows
                if Path(row['filename']).parent == Path('.') or states.get(row['id'], {}).get('status') == 'unrecognized']

    def _record_character_sort(self, image_id, state):
        state = dict(state, updated=time.time())
        with self._store.lock:
            if self._store.run('SELECT id FROM images WHERE id=?', (image_id,)):
                self._store.put('image_character_sort:' + image_id, state)
        return state

    def _cleanup_source_after_move(self, source_folder, target_folder, cleanup_empty):
        if not source_folder or source_folder.casefold() == target_folder.casefold() or not self._store.cleanup_enabled(cleanup_empty):
            return []
        from gallery_folders import cleanup_empty_after_change
        with self._store.lock, closing(sqlite3.connect(self._store.db)) as conn, conn:
            return cleanup_empty_after_change(self._store, conn, [source_folder])

    def ai_sort_image_by_character(self, pid, image_id, model, reasoning, request_id, source_mode='auto', chatgpt_profile_id=None, workspace_id=None, auto_rename_folder_role=None, cleanup_empty=None):
        from image_processing import claim_image_action
        with claim_image_action(self, image_id):
            return self._ai_sort_image_by_character(pid, image_id, model, reasoning, request_id, source_mode, chatgpt_profile_id, workspace_id, auto_rename_folder_role, cleanup_empty)

    def _ai_sort_image_by_character(self, pid, image_id, model, reasoning, request_id, source_mode='auto', chatgpt_profile_id=None, workspace_id=None, auto_rename_folder_role=None, cleanup_empty=None):
        auto_rename_folder_role = self._folder_role_rename_enabled(auto_rename_folder_role)
        from image_naming import character_sort_input, resolve_character_source, has_character_sort_hints, unrecognized_character_message, library_naming_context
        from gallery_folders import removed_category, ensure_target_folder
        from image_naming import StaleNamingInput, is_placeholder_character_name, file_versions, naming_rows
        if not isinstance(image_id, str) or not image_id or workspace_id != 'image:' + image_id:
            raise ValueError('角色归档请求必须属于对应图片工作区')
        try:
            source_mode = resolve_character_source(source_mode, self._ai.image_input_support(pid,model,chatgpt_profile_id) if source_mode != 'prompt' else None)
            before, snapshot, data = self._naming_input(image_id, source_mode, '归档')
            folders = self._naming_folders()
            naming_ctx = library_naming_context(self._store, image_id, snapshot)
            content, attachments = character_sort_input(snapshot, data)
            if naming_ctx['hint_text']:
                content += naming_ctx['hint_text']
            request_sent = source_mode != 'prompt' or has_character_sort_hints(snapshot)
            if request_sent:
                suggestion = self._ai.name_image(pid,content,attachments,model,reasoning,request_id,chatgpt_profile_id,workspace_id,
                                                 folders=folders,character_sort=True)
            else:
                suggestion = {'character': '', 'folder': '', 'reason': '本图未保存可用的正面提示词或明确角色名；没有发送 AI 请求，请切换看图或补充角色名。'}
                trace = self._ai._begin(pid, request_id, model, 'character_sort', workspace_id=workspace_id)
                trace.finish('ready', '本图无可用身份线索，未发送 AI 请求')
            result = dict(suggestion, image_id=image_id,title=before['title'],classified=False,renamed=False,source_mode=source_mode,request_sent=request_sent)
            status = 'skipped'
            existing = next((name for name in folders if name.casefold() == suggestion['folder'].casefold()), None)
            folder = suggestion['folder']
            source_folder = Path(before['filename']).parent.as_posix()
            source_folder = '' if source_folder == '.' else source_folder
            try:
                if not suggestion['character']:
                    status = 'unrecognized'
                    result['message'] = unrecognized_character_message(source_mode, suggestion.get('reason', ''))
                elif auto_rename_folder_role and existing and self._store.folder_path(existing).is_dir():
                    changes = []
                    if snapshot['characters'] and is_placeholder_character_name(snapshot['characters'][0]['name']):
                        role = snapshot['characters'][0]
                        changes.append({'index': 0, 'before': role['name'], 'after': existing.split('/')[0]})
                        role['name'] = changes[0]['after']
                    item = self._rename_to_folder_role(before, existing.split('/')[-1], folder,
                                                       snapshot if changes else None, changes)
                    cleaned = self._cleanup_source_after_move(source_folder, folder, cleanup_empty)
                    result.update(renamed=True, title=item['title'], role_changes=changes, image=item,
                                  role_name_change=changes[0] if changes else None, cleaned_folders=cleaned)
                else:
                    with self._store.lock:
                        rows = naming_rows(self._store, [image_id])
                        if not rows:
                            raise StaleNamingInput('图片已删除；未修改其他图片')
                        if (any(rows[0][key] != before[key] for key in rows[0])
                                or file_versions(self._store.image_paths(rows[0])) != before['files']):
                            raise StaleNamingInput('图片、角色或提示词版本已变化；未覆盖你的修改')
                        if removed_category(self._store, folder):
                            raise StaleNamingInput('目标分类已删除；保留归档建议，未重建文件夹或移动图片')
                        with ensure_target_folder(self._store, folder):
                            moved, = self._store.move_images([image_id], folder, number_conflicts=True, cleanup_empty=cleanup_empty)
                        result['cleaned_folders'] = ([source_folder] if source_folder and self._store.cleanup_enabled(cleanup_empty) and not self._store.folder_path(source_folder).exists() else [])
                        result['image'] = dict(moved, title=before['title'])
                if suggestion['character']:
                    status = 'classified'
                    result.update(classified=True, message='已按 '+suggestion['character']+' 归档到 '+folder)
            except StaleNamingInput as conflict:
                result['message'] = str(conflict)
            with self._store.lock:
                result['classification'] = self._record_character_sort(image_id, {'status':status,'message':result['message'],
                    'source_mode':source_mode,'model':model,'request_id':request_id,'character':suggestion['character'],'folder':suggestion['folder'],'reason':suggestion.get('reason', ''),'request_sent':request_sent})
                if result['classified']:
                    from image_processing import record_success
                    record_success(self._store, image_id, 'character', model, request_id)
        except Exception as error:
            self._record_character_sort(image_id, {'status':'error','message':str(error),'source_mode':source_mode,'model':model,'request_id':request_id})
            state = self._ai.request_status(pid, request_id, workspace_id)
            if state and state['status'] == 'ready':
                self._ai.applied(pid,request_id,False,'角色归档失败：'+str(error),workspace_id)
            raise
        self._ai.applied(pid,request_id,result['classified'],result['message'],workspace_id)
        return result

    def ai_organize_image(self, pid, image_id, model, reasoning, request_id, source_mode='prompt', chatgpt_profile_id=None, workspace_id=None, auto_rename_folder_role=None, cleanup_empty=None):
        from image_processing import claim_image_action
        with claim_image_action(self, image_id):
            return self._ai_organize_image(pid, image_id, model, reasoning, request_id, source_mode, chatgpt_profile_id, workspace_id, auto_rename_folder_role, cleanup_empty)

    def _ai_organize_image(self, pid, image_id, model, reasoning, request_id, source_mode='prompt', chatgpt_profile_id=None, workspace_id=None, auto_rename_folder_role=None, cleanup_empty=None):
        auto_rename_folder_role = self._folder_role_rename_enabled(auto_rename_folder_role)
        from image_naming import (image_input, prompt_input, resolve_character_source,
                                  library_naming_context, is_placeholder_character_name)
        from image_naming import StaleNamingInput
        if not isinstance(image_id, str) or not image_id or workspace_id != 'image:' + image_id:
            raise ValueError('整理请求必须属于对应图片工作区')
        source_mode = resolve_character_source(source_mode, self._ai.image_input_support(pid, model, chatgpt_profile_id) if source_mode != 'prompt' else None)
        before, snapshot, data = self._naming_input(image_id, source_mode, '整理')
        folders = self._naming_folders()
        naming_ctx = library_naming_context(self._store, image_id, snapshot)
        content, attachments = image_input(data) if source_mode == 'image' else prompt_input(snapshot)
        primary_hint = naming_ctx['primary_hint']
        slot_matches = naming_ctx['slot_matches']
        if primary_hint:
            content += '\n首选归档角色：' + primary_hint
        if naming_ctx['hint_text']:
            content += naming_ctx['hint_text']
        suggestion = self._ai.name_image(pid,content,attachments,model,reasoning,request_id,chatgpt_profile_id,workspace_id,folders=folders,**({'naming_folders': folders} if auto_rename_folder_role else {}))
        result = dict(suggestion, image_id=image_id,old_title=before['title'],renamed=False,organized=False)
        title = suggestion['title']
        existing = next((name for name in folders if name.casefold() == suggestion['folder'].casefold()), None)
        if auto_rename_folder_role and existing is not None and self._store.folder_path(existing).is_dir():
            role = existing.split('/')[-1]
            if role.casefold() not in title.casefold():
                title = (role + ' - ' + title)[:120].rstrip(' .')
        # Draft names are hints, not permission to overwrite a manual override.
        updated = json.loads(before['snapshot'])
        suggested_chars = list(suggestion.get('characters') or [])
        role_changes = []
        for idx, ch in enumerate(updated.get('characters', [])):
            new_name = suggested_chars[idx] if idx < len(suggested_chars) else ''
            if not new_name and idx in slot_matches and is_placeholder_character_name(ch.get('name', '')):
                folder_root = suggestion['folder'].split('/')[0].casefold() if suggestion.get('folder') else ''
                if idx > 0 or not folder_root or folder_root == slot_matches[idx].casefold():
                    new_name = slot_matches[idx]
            if not new_name and idx == 0 and auto_rename_folder_role and existing is not None and self._store.folder_path(existing).is_dir() and is_placeholder_character_name(ch.get('name', '')):
                new_name = existing.split('/')[0]
            if new_name and new_name.casefold() != str(ch.get('name', '')).strip().casefold():
                role_changes.append({'index': idx, 'before': ch.get('name', ''), 'after': new_name})
                ch['name'] = new_name
        source_folder = Path(before['filename']).parent.as_posix()
        source_folder = '' if source_folder == '.' else source_folder
        try:
            item = self._rename_to_folder_role(before, title, suggestion['folder'],
                                               updated if role_changes else None, role_changes, create_folder=True)
            cleaned = self._cleanup_source_after_move(source_folder, suggestion['folder'], cleanup_empty)
            slot0_change = next((c for c in role_changes if c['index'] == 0), None)
            result.update(renamed=True, organized=True, title=item['title'], cleaned_folders=cleaned,
                          role_changes=role_changes, role_name_change=slot0_change, image=item,
                          message='已命名并归档到 '+suggestion['folder'])
            from image_processing import record_success
            with self._store.lock:
                record_success(self._store, image_id, 'organize', model, request_id)
        except StaleNamingInput as conflict:
            result['message'] = str(conflict)
        except Exception as error:
            self._ai.applied(pid,request_id,False,'整理保存失败：'+str(error),workspace_id)
            raise
        self._ai.applied(pid,request_id,result['organized'],result['message'],workspace_id)
        return result

    def ai_name_image(self, pid, image_id, model, reasoning, request_id, source_mode='image', chatgpt_profile_id=None, workspace_id=None, auto_rename_folder_role=None):
        from image_processing import claim_image_action
        with claim_image_action(self, image_id):
            return self._ai_name_image(pid, image_id, model, reasoning, request_id, source_mode, chatgpt_profile_id, workspace_id, auto_rename_folder_role)

    def _ai_name_image(self, pid, image_id, model, reasoning, request_id, source_mode='image', chatgpt_profile_id=None, workspace_id=None, auto_rename_folder_role=None):
        auto_rename_folder_role = self._folder_role_rename_enabled(auto_rename_folder_role)
        from image_naming import image_input, prompt_input, library_naming_context
        if not isinstance(image_id, str) or not image_id or workspace_id != 'image:' + image_id:
            raise ValueError('命名请求必须属于对应图片工作区')
        if source_mode not in ('image', 'prompt'):
            raise ValueError('请选择按图片或按提示词命名')
        from image_naming import StaleNamingInput
        before, snapshot, data = self._naming_input(image_id, source_mode, '命名')
        folders = self._naming_folders() if auto_rename_folder_role else None
        naming_ctx = library_naming_context(self._store, image_id, snapshot)
        content, attachments = image_input(data) if source_mode == 'image' else prompt_input(snapshot)
        if naming_ctx['hint_text']:
            content += naming_ctx['hint_text']
        title = self._ai.name_image(pid,content,attachments,model,reasoning,request_id,chatgpt_profile_id,workspace_id,**({'naming_folders': folders} if auto_rename_folder_role else {}))
        result = {'image_id':image_id,'title':title,'old_title':before['title'],'source_mode':source_mode,'renamed':False}
        try:
            item = self._rename_to_folder_role(before, title, None)
            result.update(title=item['title'], renamed=True, image=item, message='图片名称已更新')
            from image_processing import record_success
            with self._store.lock:
                record_success(self._store, image_id, 'name', model, request_id)
        except StaleNamingInput as conflict:
            result['message'] = str(conflict)
        except Exception as error:
            self._ai.applied(pid,request_id,False,'命名保存失败：'+str(error),workspace_id)
            raise
        # Never acquire the provider lock while holding Store.lock.
        self._ai.applied(pid,request_id,result['renamed'],result['message'],workspace_id)
        return result

    def ai_recognize_workflow_core(self, pid, project_id, scene_id, image_id, model, reasoning, request_id, chatgpt_profile_id=None, workspace_id=None):
        from workflow_core import core_input
        if (not all(isinstance(value, str) and value for value in (project_id, scene_id, image_id))
                or workspace_id != 'workflow:' + project_id + ':' + scene_id):
            raise ValueError('核心识别请求必须属于对应分镜工作区')
        with self._store.lock:
            project = self._workflows.get(project_id)
            scene = next((item for item in project['scenes'] if item['id'] == scene_id), None)
            if scene is None or scene['image_id'] != image_id:
                raise ValueError('分镜图片已变化，请在目标分镜重新识别')
            self._workflows.require_image(image_id)
            row = self._store.run('SELECT id,filename FROM images WHERE id=?', (image_id,))[0]
            source = self._store.image_paths(row)['image.png'].read_bytes()
        content, attachments = core_input(source)
        result = self._ai.recognize_workflow_core(pid,content,attachments,model,reasoning,request_id,chatgpt_profile_id,workspace_id)
        try:
            with self._store.lock:
                project = self._workflows.get(project_id)
                scene = next((item for item in project['scenes'] if item['id'] == scene_id), None)
                if scene is None or scene['image_id'] != image_id:
                    raise ValueError('识别期间分镜图片已变化，未覆盖原内容；请重新识别')
                self._workflows.require_image(image_id)
        except Exception as error:
            self._ai.applied(pid,request_id,False,str(error),workspace_id)
            raise
        return {'project_id':project_id,'scene_id':scene_id,'image_id':image_id,**result}

    def ai_classify(self, pid, text, model, reasoning, characters, limit, request_id, chatgpt_profile_id=None, workspace_id=None):
        return self._ai.classify(pid,text,model,reasoning,characters,limit,request_id,chatgpt_profile_id,workspace_id)

    def ai_filter(self, pid, items, model, reasoning, request_id, chatgpt_profile_id=None, workspace_id=None):
        return self._ai.filter_tags(pid,items,model,reasoning,request_id,chatgpt_profile_id,workspace_id)

    def ai_import_attachments(self, workspace_id, pid, conversation_id):
        import webview
        paths = self._window.create_file_dialog(webview.FileDialog.OPEN, allow_multiple=True,
                    file_types=('参考文件 (*.png;*.jpg;*.jpeg;*.webp;*.gif;*.txt;*.md;*.json;*.csv;*.pdf;*.docx;*.yaml;*.yml)',))
        if not paths:
            return []
        result = []
        try:
            for path in paths:
                file = Path(path)
                from ai_attachments import MAX_BYTES
                if file.stat().st_size > MAX_BYTES:
                    raise ValueError(file.name+' 超过 20 MB')
                result.append(self._attachments.add(file.name, file.read_bytes(), workspace_id, pid, conversation_id))
            return result
        except Exception:
            for item in result:
                self._attachments.remove(item['id'], workspace_id, pid, conversation_id)
            raise

    def ai_gallery_reference(self, iid, pixels_only=False):
        """Read clean pixels; prompt mode also reads the active branch without activating it."""
        from image_prompt_versions import current
        from prompt_bundle import prompt_bundle
        from prompt_core import compose_prompt_cores
        from quicktag import ai_example_copy

        if not isinstance(iid, str) or not iid:
            raise ValueError('请选择图库图片')
        with self._store.lock, closing(sqlite3.connect(self._store.db)) as conn:
            store = _DraftTransaction(conn)  # current() may stage a version; never flush it here.
            rows = store.run('SELECT id, filename, title FROM images WHERE id=?', (iid,))
            if not rows:
                raise ValueError('图库图片已删除，请重新选择')
            title = Path(rows[0]['title']).name
            if not pixels_only:
                draft = current(store, iid)
            path = self._store.image_paths(rows[0])['image.png']
            try:
                data = path.read_bytes()
            except FileNotFoundError:
                data, notice = None, '原图缺失'
            except OSError:
                data, notice = None, '无法读取原图'

        prompt = None
        if not pixels_only:
            for owner in [draft, *draft['characters']]:
                if owner.get('core') is None:
                    owner.pop('core', None)  # Legacy Desk snapshots can carry a null core.
            prompt = prompt_bundle(compose_prompt_cores(draft))
            if not any(owner['positive'].strip() or owner['negative'].strip()
                       for owner in [prompt, *prompt['characters']]):
                prompt = None
        image = None
        if data is not None:
            try:
                image = data_url(ai_example_copy(data), 'image/jpeg')
                notice = ''
            except (OSError, ValueError, Image.DecompressionBombError) as error:
                notice = f'无法生成净图（{type(error).__name__}）'
        if pixels_only and not image:
            raise ValueError(f'「{title}」{notice}，无法添加图片')
        if not prompt and not image:
            raise ValueError(f'「{title}」暂无保存提示词，{notice}，无法引用')
        return {'title': title, 'prompt': prompt, 'ai_image': image, 'image_notice': notice}

    def ai_import_attachment_bytes(self, name, encoded, workspace_id, pid, conversation_id):
        if not isinstance(encoded,str) or len(encoded)>28*1024*1024:
            raise ValueError('附件超过 20 MB')
        return self._attachments.add(name, base64.b64decode(encoded, validate=True), workspace_id, pid, conversation_id)

    def ai_remove_attachment(self, aid, workspace_id, pid, conversation_id):
        return self._attachments.remove(aid, workspace_id, pid, conversation_id)

    def ai_pending_attachment_ids(self, workspace_id, pid, conversation_id):
        return self._attachments.available(workspace_id, pid, conversation_id)

    def ai_preview_image_info(self, aid, mode, workspace_id, pid, conversation_id, settings, context):
        items = self._attachments.resolve([aid], workspace_id, pid, conversation_id, {aid: mode})
        if mode == 'original':
            return '普通附件会发送原图，文件内可能包含未过滤的元数据。'
        return self._preview_reference_text(items, settings, context)

    def _preview_reference_text(self, items, settings, context):
        from ai_attachments import content_blocks
        from assistant_settings import STRICT_TURN
        from send_filter_settings import filter_outbound_history, prepare_outbound_payload
        history = [{'role': 'user', 'content': '', 'attachments': items}]
        checked = filter_outbound_history(history, settings, context)[0]
        with ExitStack() as turn:
            turn.callback(STRICT_TURN.reset, STRICT_TURN.set(self.ai_chat_mode() == 'strict'))
            blocks = content_blocks('', checked['attachments'], 'responses')
        payload, _ = prepare_outbound_payload({'input': [{'role': 'user', 'content': blocks}]}, settings)
        return '\n\n'.join(block['text'] for block in payload['input'][0]['content'][1:] if block['type'] == 'input_text')

    def prompt_chunks(self):
        from prompt_chunks import EMPTY_LIBRARY
        return self._store.get('prompt_chunks', EMPTY_LIBRARY)

    def save_prompt_chunks(self, library):
        from prompt_chunks import validate_library
        validate_library(library)
        self._store.put('prompt_chunks', library)
        return self.prompt_chunks()

    def prompt_tokens(self, model, texts):
        from prompt_tokens import count_prompt_tokens
        return count_prompt_tokens(model, texts)

    def workflow_index(self):
        return self._workflows.index()

    def workflow(self, pid):
        return self._workflows.get(pid)

    def create_workflow(self, name, draft, image_id=None):
        return self._workflows.create(name, draft, image_id)

    def save_workflow(self, project, advanced_enabled=None):
        enabled = self._store.get('advanced_prompts_enabled', False) if advanced_enabled is None else advanced_enabled
        return self._workflows.save(project, enabled)

    def save_workflow_core(self, project, scene_id, image_id):
        if not isinstance(image_id, str) or not image_id:
            raise ValueError('核心识别写入必须绑定分镜图片')
        with self._store.lock:
            stored = self._workflows.get(project['id'])
            before = next((scene for scene in stored['scenes'] if scene['id'] == scene_id), None)
            incoming = next((scene for scene in project['scenes'] if scene['id'] == scene_id), None)
            if before is None or incoming is None:
                raise ValueError('对应分镜已不存在，未写入其他分镜')
            if before['image_id'] != image_id or incoming['image_id'] != image_id:
                raise ValueError('本镜图片已更换，识别结果未写入')
            self._workflows.require_image(image_id)
            return self._workflows.save(project, self._store.get('advanced_prompts_enabled', False))

    def next_workflow_scene(self, pid, scene_id):
        return self._workflows.next_scene(pid, scene_id)

    def workflow_previews(self, pid):
        return self._workflows.previews(pid)

    def use_workflow_image(self, pid, scene_id, image_id):
        return self._workflows.attach(pid, scene_id, [image_id])

    def finish_workflow_scene(self, pid, scene_id, image_id=None):
        return self._workflows.finish(pid, scene_id, image_id)

    def set_workflow_mode(self, active, pid):
        if pid is not None:
            self._workflows.get(pid)
        self._store.put('workflow_mode', bool(active))
        self._store.put('workflow_id', pid)
        return True

    def save_ui_language(self, language):
        if language not in APP_TITLES:
            raise ValueError('Unsupported interface language')
        self._store.put('ui_language', language)
        if self._window is not None:
            self._window.set_title(APP_TITLES[language])
        window = getattr(self, '_quicktag_window', None)
        if window is not None:
            from quicktag import SITE_TITLES

            def update_toolbar():
                window.set_title(SITE_TITLES[language])
                window.evaluate_js(f'window.__naiDeskArtist?.({json.dumps(language)})')

            threading.Thread(target=update_toolbar, daemon=True).start()
        return language

    def workspace_ui(self):
        return {'order': ['ai', 'editor', 'viewer'],
                **self._store.get('workspace_ui', {'left': 0.24, 'right': 0.40, 'core_open': False})}

    def gallery_view(self):
        return self._store.get('gallery_view', {'height': 0.30, 'thumb_size': 144})

    def save_concise_workspace_ui(self, value):
        if (not isinstance(value, dict) or set(value) != {'left', 'right'}
                or any(type(value[k]) not in (int, float) or not 0 < value[k] < 1
                       or not math.isfinite(value[k]) for k in ('left', 'right'))
                or value['left'] + value['right'] >= 1):
            raise ValueError('简洁模式布局尺寸无效')
        self._store.put('concise_workspace_ui', value)
        return value

    def save_gallery_view(self, value):
        if (not isinstance(value, dict) or not {'height', 'thumb_size'} <= value.keys() <= {'height', 'thumb_size', 'collapsed', 'width', 'dock'}
                or ('dock' in value and value['dock'] not in ('bottom', 'right'))
                or ('width' in value and (type(value['width']) not in (int, float) or not 0.2 <= value['width'] <= 0.8))
                or ('collapsed' in value and type(value['collapsed']) is not bool)
                or type(value['height']) not in (int, float) or not 0.15 <= value['height'] <= 0.78
                or type(value['thumb_size']) is not int or not 64 <= value['thumb_size'] <= 280):
            raise ValueError('图库布局设置无效')
        self._store.put('gallery_view', value)
        return value

    def workspace_tabs(self):
        with self._store.lock:
            value = self._store.get('workspace_tabs_v2', {'ids': [], 'active': None})
            titles = self.image_titles(value['ids'] + ([value['active']] if value['active'] else []))
            current = {'ids': [iid for iid in value['ids'] if iid in titles],
                       'active': value['active'] if value['active'] in titles else None}
            if current != value:
                self._store.put('workspace_tabs_v2', current)
            return {'images': [{'id': iid, 'title': titles[iid]} for iid in current['ids']], 'active': current['active']}

    def save_workspace_tabs(self, value):
        if not isinstance(value, dict) or set(value) != {'ids', 'active'}:
            raise ValueError('工作区标签数据不完整')
        ids, active = value['ids'], value['active']
        if (not isinstance(ids, list) or any(not isinstance(iid, str) or not iid for iid in ids)
                or len(ids) != len(set(ids)) or (active is not None and (not isinstance(active, str) or not active))):
            raise ValueError('工作区标签无效')
        with self._store.lock:
            existing = {row['id'] for row in self._store.run(
                'SELECT id FROM images WHERE id IN (SELECT value FROM json_each(?))', (dumps([*ids, active]),))}
            current = {'ids': [iid for iid in ids if iid in existing],
                       'active': active if active in existing else None}
            self._store.put('workspace_tabs_v2', current)
        return current

    def image_prompt_comparison(self, image_id):
        from prompt_comparison import read_comparison
        with self._store.lock:
            return read_comparison(self._store, image_id)

    def save_workspace_ui(self, value):
        if not isinstance(value, dict) or set(value) not in ({'left', 'right', 'core_open'}, {'left', 'right', 'core_open', 'order'}):
            raise ValueError('布局数据不完整')
        if type(value['core_open']) is not bool or any(type(value[k]) not in (int, float) or not 0 < value[k] < 1 for k in ('left', 'right')) or value['left'] + value['right'] >= 1:
            raise ValueError('布局尺寸无效')
        order = value.get('order', ['ai', 'editor', 'viewer'])
        if not isinstance(order, list) or len(order) != 3 or any(not isinstance(item, str) for item in order) or set(order) != {'ai', 'editor', 'viewer'}:
            raise ValueError('栏位顺序无效')
        self._store.put('workspace_ui', {**value, 'order': order})
        return True

    def save_draft(self, draft, image_id=None, advanced_enabled=None):
        from prompt_core import validate_core_change
        from precise_reference import validate_references
        if 'image_edit' in draft:
            draft = draft.copy()
            draft.pop('image_edit')
        draft.setdefault('precise_references', [])
        validate_references(draft['precise_references'])
        with self._store.draft_transaction() as store:
            enabled = store.get('advanced_prompts_enabled', False) if advanced_enabled is None else advanced_enabled
            if image_id is not None and not store.run('SELECT id FROM images WHERE id=?', (image_id,)):
                active = store.get('draft_image_id', None)
                if active != image_id and (active is not None or store.get('detached_draft_image_id', None) != image_id):
                    return {'saved': False, 'image_id': None}
                if active == image_id:
                    store.put('ordinary_draft', store.get('draft', DEFAULT))
                image_id = None
            if image_id is not None:
                from image_prompt_versions import save
                draft, prompt_changed, prompt_refreshed = save(store, image_id, draft, enabled)
            else:
                before = store.get('ordinary_draft', None)
                if before is None:
                    before = store.get('draft', DEFAULT)
                validate_core_change(before, draft, enabled)
                store.put('ordinary_draft', draft)
            store.put('draft', draft)
            store.put('draft_image_id', image_id)
            store.put('detached_draft_image_id', None)
        result = {'saved': True, 'image_id': image_id}
        if image_id is not None:
            result.update(prompt_version=draft['prompt_version'], prompt_revision=draft['prompt_revision'], prompt_digest=draft['prompt_digest'], prompt_changed=prompt_changed, prompt_refreshed=prompt_refreshed)
            if prompt_refreshed:
                from image_prompt_versions import fields
                result['prompt_current'] = fields(draft)
        return result

    def new_draft(self, mode='blank', snapshot=None):
        """Start a separate document, without saving edits to the source image."""
        from image_prompt_versions import FIELDS
        from precise_reference import validate_references
        from prompt_core import validate_core_change
        if mode not in ('blank', 'copy'):
            raise ValueError('请选择空白新建或带词新建')
        with self._store.lock, closing(sqlite3.connect(self._store.db)) as conn, conn:
            store = _DraftTransaction(conn)
            before = store.get('draft', DEFAULT) if snapshot is None else snapshot
            if (not isinstance(before, dict) or not isinstance(before.get('characters'), list)
                    or not (DEFAULT.keys() - {'precise_references', 'use_coords'}) <= before.keys()):
                raise ValueError('画稿快照无效')
            # Only editor content crosses the boundary, never an image branch,
            # workflow, lineage or continuous-generation identity.
            draft = copy.deepcopy(DEFAULT)
            draft['core'] = {'positive': '', 'negative': '', 'positive_locked': False, 'negative_locked': False}
            draft['prompt_chunks'] = {'positive': [], 'negative': []}
            for key in WORKFLOW_PARAMETERS:
                if key not in ('precise_references', 'use_coords'):
                    draft[key] = before[key]
            if mode == 'copy':
                for key in (*FIELDS, 'precise_references', 'use_coords'):
                    if key in before:
                        draft[key] = copy.deepcopy(before[key])
                validate_references(draft['precise_references'])
                validate_core_change(DEFAULT, draft)
            label = '带词新建前' if mode == 'copy' else '新建空白画稿前'
            revision = conn.execute('INSERT INTO revisions (label,payload,created) VALUES (?,?,?)',
                                    (label, dumps(before), time.time()))
            store.put('draft', draft)
            store.put('ordinary_draft', draft)
            store.put('draft_image_id', None)
            # Only deletion may accept a late save for a now missing image.
            store.put('detached_draft_image_id', None)
            store.flush()
        return {'draft': draft, 'revision_id': revision.lastrowid}

    def image_prompt_version_state(self, image_id):
        from image_prompt_versions import current
        with self._store.lock:
            return current(self._store, image_id)

    def switch_image_prompt_version(self, image_id, version):
        from image_prompt_versions import switch
        with self._store.draft_transaction() as store:
            return switch(store, image_id, version)

    def activate_image_draft(self, iid, version='original'):
        """Browse and activate a prompt branch atomically, without a checkpoint."""
        from image_prompt_versions import current, switch
        with self._store.draft_transaction() as store:
            draft = current(store, iid) if version is None else switch(store, iid, version)
            draft.pop('workflow', None)
            store.put('draft', draft)
            store.put('draft_image_id', iid)
            store.put('detached_draft_image_id', None)
        return draft

    def load_image_draft(self, iid):
        # A different image is a different document, not an edit to locked cores.
        from image_prompt_versions import current
        with self._store.lock, closing(sqlite3.connect(self._store.db)) as conn, conn:
            versioned = current(self._store, iid)
            row = conn.execute('SELECT snapshot FROM images WHERE id=?', (iid,)).fetchone()
            if row is None:
                raise ValueError('图片记录不存在')
            saved = conn.execute('SELECT value FROM state WHERE key=?', ('image_draft:' + iid,)).fetchone()
            draft = versioned
            draft.pop('workflow', None)
            previous = conn.execute("SELECT value FROM state WHERE key='draft'").fetchone()
            payload = previous[0] if previous else dumps(DEFAULT)
            conn.execute('INSERT INTO revisions (label,payload,created) VALUES (?,?,?)',
                         ('载入图片前', payload, time.time()))
            conn.execute('INSERT OR REPLACE INTO state VALUES (?,?)', ('draft', dumps(draft)))
            conn.execute('INSERT OR REPLACE INTO state VALUES (?,?)', ('draft_image_id', dumps(iid)))
            conn.execute('INSERT OR REPLACE INTO state VALUES (?,?)', ('detached_draft_image_id', 'null'))
        return draft


    @staticmethod
    def _ai_target_content(draft, scene=None):
        if scene is not None:
            return {key: scene.get(key) for key in ('basis', 'positive', 'negative', 'actions', 'locked')} | {'model': scene['parameters']['model']}
        return {key: draft.get(key) for key in ('positive', 'negative', 'core', 'prompt_chunks', 'characters', 'model')}

    def ai_apply_target(self, target, plan, return_draft=False):
        from prompt_core import validate_core_change
        if not isinstance(target, dict) or target.get('kind') not in ('image', 'draft', 'workflow'):
            raise ValueError('AI 填入目标无效')
        if target['kind'] == 'image':
            from image_prompt_versions import apply, current as current_image
            iid = target['image_id']
            with self._store.draft_transaction() as store:
                if plan.get('image_information') and 'prompt_version' in target['draft']:
                    if not store.run('SELECT id FROM images WHERE id=?', (iid,)):
                        return False
                    if current_image(store, iid)['prompt_version'] != target['draft']['prompt_version']:
                        return False

                def checkpoint(draft, label):
                    store.revisions.append((label, dumps(draft), time.time()))

                applied = apply(store, target, plan, checkpoint)
                return store.pending['image_draft:' + iid] if applied and return_draft else applied
        with self._store.lock:
            if target['kind'] == 'workflow':
                rows = self._store.run('SELECT payload FROM workflows WHERE id=?', (target['project_id'],))
                if not rows:
                    return False
                project = json.loads(rows[0]['payload'])
                scene = next((s for s in project['scenes'] if s['id'] == target['scene_id']), None)
                if scene is None or self._ai_target_content({}, scene) != self._ai_target_content({}, target['scene']):
                    return False
                self.checkpoint(target['draft'], 'AI 填入对应分镜前')
                for key in ('basis', 'positive', 'negative', 'actions'):
                    scene[key] = copy.deepcopy(plan['scene'][key])
                self._workflows.save(project, target['draft']['advanced_prompts_enabled'])
                return True
            iid = target.get('image_id') if target['kind'] == 'image' else None
            key = 'image_draft:' + iid if iid is not None else 'ordinary_draft'
            if iid is not None:
                rows = self._store.run('SELECT snapshot FROM images WHERE id=?', (iid,))
                if not rows:
                    return False
                fallback = json.loads(rows[0]['snapshot'])
                fallback.pop('workflow', None)
            else:
                fallback = self._store.get('draft', DEFAULT) if self._store.get('draft_image_id', None) is None else DEFAULT
            current = self._store.get(key, fallback)
            if self._ai_target_content(current) != self._ai_target_content(target['draft']):
                return False
            updated = copy.deepcopy(current)
            for field in ('positive', 'negative', 'core', 'prompt_chunks', 'characters'):
                if field in plan['draft']:
                    updated[field] = copy.deepcopy(plan['draft'][field])
            validate_core_change(current, updated, target['draft']['advanced_prompts_enabled'])
            self.checkpoint(current, 'AI 填入对应图片任务前')
            self._store.put(key, updated)
            if self._store.get('draft_image_id', None) == iid:
                self._store.put('draft', updated)
            return True

    def save_artist_ai_image(self, enabled):
        if type(enabled) is not bool:
            raise ValueError('AI 附例图开关须为布尔值')
        self._store.put('artist_ai_image', enabled)
        return enabled

    def save_ai_auto_generate(self, enabled):
        if type(enabled) is not bool:
            raise ValueError('AI 填入后生图开关须为布尔值')
        self._store.put('ai_auto_generate', enabled)
        return enabled

    def ai_auto_generation_snapshot(self, target, plan):
        if not isinstance(target, dict) or target.get('kind') not in ('image', 'draft', 'workflow'):
            raise ValueError('自动生图目标无效')
        with self._store.lock:
            if not self._store.get('ai_auto_generate', False):
                return None
            fields = ('positive', 'negative', 'core', 'prompt_chunks', 'characters')
            if target['kind'] == 'image':
                if not self._store.run('SELECT id FROM images WHERE id=?', (target['image_id'],)):
                    return None
                from image_prompt_versions import current
                draft = current(self._store, target['image_id'])
                if draft['prompt_version'] != 'ai':
                    return None
                if (plan.get('image_information') and 'prompt_revision' in target['draft']
                        and draft['prompt_revision'] != target['draft']['prompt_revision'] + 1):
                    return None
            elif target['kind'] == 'workflow':
                rows = self._store.run('SELECT payload FROM workflows WHERE id=?', (target['project_id'],))
                if not rows:
                    return None
                project = json.loads(rows[0]['payload'])
                scene = next((s for s in project['scenes'] if s['id'] == target['scene_id']), None)
                if scene is None or any(scene[key] != plan['scene'][key] for key in ('basis', 'positive', 'negative', 'actions')):
                    return None
                draft = compose_workflow(project, target['scene_id'])
            else:
                draft = self._store.get('ordinary_draft', DEFAULT)
            if target['kind'] != 'workflow' and any(draft.get(key) != plan['draft'].get(key) for key in fields):
                return None
            enabled = self._store.get('advanced_prompts_enabled', False)
            draft = copy.deepcopy(draft)
            draft['advanced_prompts_enabled'] = enabled
            settings = load_send_filter(self._store)
            return {'draft': draft, 'filter': settings, 'folder': self._store.get('archive_folder', None),
                    'advanced_prompts_enabled': enabled}

    def preview_send_filter(self, context, draft, settings, references=None):
        from ai_attachments import reference_attachments
        from prompt_core import compose_prompt_cores
        settings = validate_send_filter(settings)
        result = {'context': filter_outbound_context(context, settings),
                  'draft': compose_prompt_cores(draft)}
        if references is not None:
            cards = reference_attachments(references, context['character_limit'])
            for card, source in zip(cards, references):
                card['with_image'] = 'image_id' in source
            result['references'] = self._preview_reference_text(cards, settings, context)
        return result

    def save_workspace_send_filter(self, workspace, value):
        return save_workspace_send_filter(self._store, workspace, value)

    def save_send_filter(self, value):
        value = validate_send_filter(value)
        self._store.put('send_filter_v2', value)
        return value

    def read_clipboard(self):
        user = ctypes.WinDLL('user32', use_last_error=True)
        kernel = ctypes.WinDLL('kernel32', use_last_error=True)
        user.OpenClipboard.argtypes = [wintypes.HWND]
        user.OpenClipboard.restype = wintypes.BOOL
        user.IsClipboardFormatAvailable.argtypes = [wintypes.UINT]
        user.IsClipboardFormatAvailable.restype = wintypes.BOOL
        user.GetClipboardData.argtypes = [wintypes.UINT]
        user.GetClipboardData.restype = wintypes.HANDLE
        kernel.GlobalLock.argtypes = [wintypes.HGLOBAL]
        kernel.GlobalLock.restype = ctypes.c_void_p
        kernel.GlobalUnlock.argtypes = [wintypes.HGLOBAL]
        if not user.OpenClipboard(None):
            raise OSError('剪贴板正在被占用，请直接在输入框按 Ctrl+V')
        try:
            if not user.IsClipboardFormatAvailable(13):
                raise ValueError('剪贴板里没有文字，请先复制 AI 回复')
            handle = user.GetClipboardData(13)
            if not handle:
                raise ctypes.WinError(ctypes.get_last_error())
            pointer = kernel.GlobalLock(handle)
            if not pointer:
                raise ctypes.WinError(ctypes.get_last_error())
            try:
                return ctypes.wstring_at(pointer)
            finally:
                kernel.GlobalUnlock(handle)
        finally:
            user.CloseClipboard()

    def checkpoint(self, draft, label):
        if 'image_edit' in draft:
            draft = draft.copy()
            draft.pop('image_edit')
        self._store.run('INSERT INTO revisions (label,payload,created) VALUES (?,?,?)', (label, dumps(draft), time.time()))
        return True

    def revisions(self):
        return self._store.run('SELECT id,label,created FROM revisions ORDER BY id DESC LIMIT 60')

    def revision(self, rid):
        return json.loads(self._store.run('SELECT payload FROM revisions WHERE id=?', (rid,))[0]['payload'])

    def delete_revision(self, rid):
        if type(rid) is not int or rid < 1:
            raise ValueError('请选择要删除的草稿历史')
        self._store.run('DELETE FROM revisions WHERE id=?', (rid,))
        return self.revisions()

    def presets(self):
        return [dict(r, payload=json.loads(r['payload'])) for r in self._store.run('SELECT * FROM presets ORDER BY updated DESC')]

    def save_preset(self, kind, name, payload, pid=None):
        if not name.strip() or kind not in ('character', 'base', 'full'):
            raise ValueError('请填写名称')
        pid = pid or secrets.token_hex(12)
        self._store.run('INSERT OR REPLACE INTO presets VALUES (?,?,?,?,?)', (pid, kind, name.strip(), dumps(payload), time.time()))
        return self.presets()

    def folders(self):
        with self._store.lock:
            return self._gallery_folders(self._store.gallery_versions()['folders'], True)

    def _gallery_folders(self, version, force):
        from gallery_folders import folder_listing
        if force or self._folder_cache is None or self._folder_cache[0] != version:
            self._folder_cache = (version, folder_listing(self._store))
        return self._folder_cache[1]

    def rename_folder(self, old_name, new_name):
        from gallery_folders import rename_folder
        return rename_folder(self._store, old_name, new_name)

    def merge_folders(self, source_name, target_name):
        from gallery_folders import merge_folders
        return merge_folders(self._store, source_name, target_name)

    def empty_folders(self):
        return [row['name'] for row in self.folders() if row['empty']]

    def cleanup_redundant_image_sidecars(self):
        return self._store.cleanup_redundant_image_sidecars()

    def cleanup_empty_folders(self, names=None):
        from gallery_folders import cleanup_empty_folders
        return cleanup_empty_folders(self._store, names)

    def preview_reclassify_by_first_character(self):
        from gallery_folders import preview_reclassify_by_first_character
        return preview_reclassify_by_first_character(self._store)

    def reclassify_by_first_character(self, cleanup_empty=True):
        from gallery_folders import reclassify_by_first_character
        return reclassify_by_first_character(self._store, cleanup_empty)

    def batch_rename_folder_character(self, folder, role_name=None):
        from gallery_folders import batch_rename_folder_character
        return batch_rename_folder_character(self._store, folder, role_name)

    def folder_preferences(self):
        from gallery_folders import folder_preferences
        return folder_preferences(self._store)

    def save_folder_preferences(self, value):
        from gallery_folders import save_folder_preferences
        return save_folder_preferences(self._store, value)

    def folder_order(self):
        from gallery_folders import folder_order
        return folder_order(self._store)

    def save_folder_order(self, order):
        from gallery_folders import save_folder_order
        return save_folder_order(self._store, order)

    def reset_folder_order(self):
        from gallery_folders import reset_folder_order
        return reset_folder_order(self._store)

    def delete_folder(self, name):
        from gallery_folders import remove_keep_images
        return remove_keep_images(self._store, name)

    def create_folder(self, name, parent=None):
        if not isinstance(name, str) or not name:
            raise ValueError('请填写角色或文件夹名称')
        with self._store.lock:
            if parent is not None:
                if not isinstance(parent, str) or not parent or '/' in parent or '/' in name:
                    raise ValueError('父级和子级名称须分别为合法单段名称')
                self._store.folder_path(parent)
                self._store.folder_path(name)
                name = parent + '/' + name
            path = self._store.folder_path(name)
            if path.exists():
                raise ValueError('文件夹已存在')
            created = []
            try:
                if not path.parent.exists():
                    path.parent.mkdir()
                    created.append(path.parent)
                path.mkdir()
                created.append(path)
                names = {name.casefold(), name.split('/')[0].casefold()}
                with closing(sqlite3.connect(self._store.db)) as conn, conn:
                    self._store._revive_folders(conn, names)
            except Exception:
                for directory in reversed(created):
                    directory.rmdir()
                raise
        return name

    def set_archive_subfolder_mode(self, enabled):
        if type(enabled) is not bool:
            raise ValueError('子级分层选项须为布尔值')
        self._store.put('archive_subfolder_mode', enabled)
        return enabled

    def set_archive_folder(self, name):
        with self._store.lock:
            if name is not None and not self._store.folder_path(name).is_dir():
                raise FileNotFoundError('文件夹不存在')
            self._store.put('archive_folder', name)
        return True

    def set_gallery_folder(self, name):
        with self._store.lock:
            if name is not None and not self._store.folder_path(name).is_dir():
                raise FileNotFoundError('文件夹不存在')
            self._store.put('gallery_folder', name)
        return True

    def move_image(self, iid, folder, number_conflicts=False):
        self._store.move_image(iid, folder, number_conflicts=number_conflicts)
        return self.image(iid)

    def move_images(self, ids, folder, number_conflicts=False, cleanup_empty=None):
        return self._store.move_images(ids, folder, number_conflicts=number_conflicts, cleanup_empty=cleanup_empty)

    def rename_image(self, iid, name):
        self._store.rename_image(iid, name)
        return self.image(iid)

    def _save_local_name(self, row, title, folder, move_to, updated, changes, cleanup_empty, numbers):
        item = self._rename_to_folder_role(row, title, move_to, updated if changes else None, changes, numbers=numbers)
        cleaned = self._cleanup_source_after_move(folder, move_to, cleanup_empty) if move_to else []
        item.update(renamed_roles=changes, auto_archived_to=move_to or '', cleaned_folders=cleaned)
        return item

    def _apply_prompt_auto_name(self, row, profiles, folders, cleanup_empty, numbers):
        from image_naming import effective_image_snapshot, resolve_prompt_characters_and_title, file_versions
        from gallery_folders import removed_category
        paths = self._store.image_paths(row)
        if not paths['image.png'].is_file():
            raise ValueError('图片文件缺失，无法按提示词命名')
        row['files'] = file_versions(paths)
        parent = Path(row['filename']).parent.as_posix()
        folder = '' if parent == '.' else parent
        effective_snap = effective_image_snapshot(row)
        updated, title, recognized, role_changes = resolve_prompt_characters_and_title(effective_snap, profiles, folder)
        move_to = None
        if recognized:
            first_role = recognized[0]
            current_root = folder.split('/')[0].casefold() if folder else ''
            existing = folders.get(first_role.casefold())
            if existing and current_root != first_role.casefold() and not removed_category(self._store, existing) and self._store.folder_path(existing).is_dir():
                move_to = existing
        item = self._save_local_name(row, title, folder, move_to, updated, role_changes, cleanup_empty, numbers)
        return item, updated if role_changes else json.loads(row['snapshot'])

    def auto_name_image_from_prompt(self, iid, cleanup_empty=None):
        from image_naming import build_character_prompt_profiles, naming_rows
        rows = naming_rows(self._store, [iid])
        if not rows:
            raise ValueError('图片记录不存在')
        profiles = build_character_prompt_profiles(self._store, exclude_image_id=iid)
        folders = {name.casefold(): name for name in self._naming_folders()}
        item, snapshot = self._apply_prompt_auto_name(rows[0], profiles, folders, cleanup_empty, None)
        return dict(item, snapshot=snapshot)

    def batch_auto_name_from_prompt(self, ids, cleanup_empty=None):
        from image_naming import naming_index, naming_rows
        if not isinstance(ids, list) or not ids or any(not isinstance(iid, str) or not iid for iid in ids):
            raise ValueError('请选择要按提示词命名的图片')
        unique_ids = list(dict.fromkeys(ids))
        rows = {r['id']: r for r in naming_rows(self._store, unique_ids)}
        if len(rows) != len(unique_ids):
            raise ValueError('图片记录不存在')
        index = naming_index(self._store)
        folders = {name.casefold(): name for name in self._naming_folders()}
        numbers = {}
        items, cleaned_all, archived, role_updated = [], [], 0, 0
        for iid in unique_ids:
            item, _ = self._apply_prompt_auto_name(rows[iid], index.profiles(iid), folders, cleanup_empty, numbers)
            items.append(item)
            if item.get('auto_archived_to'):
                archived += 1
            if item.get('renamed_roles'):
                role_updated += 1
            for name in item.get('cleaned_folders', []):
                if name not in cleaned_all:
                    cleaned_all.append(name)
        return {'updated': len(items), 'archived': archived, 'role_updated': role_updated,
                'cleaned_folders': cleaned_all, 'items': items}

    def preview_character_sort_groups(self, scope='unclassified', ids=None):
        from image_naming import preview_character_sort_groups
        return preview_character_sort_groups(self._store, scope, ids, self.character_sort_statuses(), self._naming_folders())

    def apply_character_sort_groups(self, groups, cleanup_empty=None):
        from tempfile import mkdtemp
        from gallery_folders import reserved_filenames
        from image_naming import (validate_character_sort_groups, naming_rows, naming_index,
                                  group_naming_plans, sort_aliases)
        from image_processing import claim_image_action
        ids = validate_character_sort_groups(groups)
        store = self._store
        cleanup_empty = store.cleanup_enabled(cleanup_empty)
        with ExitStack() as claims:
            with store.lock:
                rows = {row['id']: row for row in naming_rows(store, ids)}
                if len(rows) != len(ids):
                    raise ValueError('部分图片记录不存在，请刷新图库')
                for iid in ids:
                    claims.enter_context(claim_image_action(self, iid))
                targets = {g['target_folder']: store.folder_path(g['target_folder']) for g in groups}
                existing = {name for name, path in targets.items() if path.is_dir()}
                if any(g['target_folder'] not in existing and not g.get('create_folder') for g in groups):
                    raise FileNotFoundError('目标文件夹不存在，请确认新建或刷新后重试')
                reserved = reserved_filenames(store, targets)
            index = naming_index(store)
            aliases = sort_aliases(index, self._naming_folders())
            staging = Path(mkdtemp(prefix='.organize-', dir=store.root))
            plans, committed = [], False
            try:
                for pos, plan in enumerate(group_naming_plans(groups, rows, index, aliases)):
                    name = plan['folder']
                    store._stage_sort_group_image(plan, targets[name], reserved[name.casefold()], staging / str(pos))
                    plans.append(plan)
                result = store._commit_sort_groups(plans, targets, existing, cleanup_empty)
                committed = True
                return result
            finally:
                # Never discard originals if the volume itself prevents a rollback.
                if committed or not any(staging.glob('*.old')):
                    try:
                        for path in staging.iterdir():
                            path.unlink()
                        staging.rmdir()
                    except OSError as error:
                        if not committed:
                            raise
                        result['cleanup_warning'] = f'归档已完成，旧文件未能清理：{staging}（{error}）'

    def unify_naming_from_reference(self, reference_id, scope='unclassified', ids=None, cleanup_empty=None):
        from image_naming import build_character_prompt_profiles, effective_image_snapshot, unify_plan_from_reference, naming_rows, file_versions
        from gallery_folders import removed_category
        if not isinstance(reference_id, str) or not reference_id:
            raise ValueError('请先选择一张已命名的参考图片')
        if scope not in ('unclassified', 'all', 'selected'):
            raise ValueError('请选择有效的近似统一范围')
        selected_set = None
        if scope == 'selected':
            if not isinstance(ids, list) or not ids or any(not isinstance(iid, str) or not iid for iid in ids):
                raise ValueError('请先在图库多选要统一命名的图片')
            selected_set = set(ids)
        all_rows = naming_rows(self._store)
        ref_row = next((r for r in all_rows if r['id'] == reference_id), None)
        if not ref_row:
            raise ValueError('参考图片已删除，请重新选择')
        ref_snap = effective_image_snapshot(ref_row)
        ref_parent = Path(ref_row['filename']).parent.as_posix()
        ref_folder = '' if ref_parent == '.' else ref_parent
        profiles = build_character_prompt_profiles(self._store)
        folders = self._naming_folders()
        states = self.character_sort_statuses() if scope == 'unclassified' else {}
        numbers = {}
        items, cleaned_all, archived, role_updated = [], [], 0, 0
        for row in all_rows:
            iid = row['id']
            if iid == reference_id:
                continue
            if selected_set is not None and iid not in selected_set:
                continue
            parent = Path(row['filename']).parent.as_posix()
            folder = '' if parent == '.' else parent
            if scope == 'unclassified' and folder and states.get(iid, {}).get('status') != 'unrecognized':
                continue
            paths = self._store.image_paths(row)
            if not paths['image.png'].is_file():
                continue
            row['files'] = file_versions(paths)
            cand_snap = effective_image_snapshot(row)
            plan = unify_plan_from_reference(ref_row['title'], ref_snap, ref_folder, cand_snap, folder, folders, profiles.get('idf'))
            if plan is None:
                continue
            move_to = plan['move_to']
            if move_to and (removed_category(self._store, move_to) or not self._store.folder_path(move_to).is_dir()):
                move_to = None
            item = self._save_local_name(row, plan['title'], folder, move_to, plan['updated'],
                                         plan['role_changes'], cleanup_empty, numbers)
            role_updated += bool(plan['role_changes'])
            archived += bool(move_to)
            for name in item['cleaned_folders']:
                if name not in cleaned_all:
                    cleaned_all.append(name)
            items.append(dict(item, similarity=plan['similarity']))
        return {'reference_id': reference_id, 'matched': len(items), 'updated': len(items),
                'archived': archived, 'role_updated': role_updated, 'cleaned_folders': cleaned_all, 'items': items}

    def batch_unify_name_images(self, ids, base_name='', reference_image_id=None, cleanup_empty=None, role_names=None, create_folder=False):
        from image_naming import (validate_title, validate_folder_name, effective_image_snapshot, naming_rows, file_versions,
                                  _title_roles_hint, is_placeholder_character_name, prompt_auto_title)
        from gallery_folders import removed_category
        if not isinstance(ids, list) or not ids or any(not isinstance(iid, str) or not iid for iid in ids):
            raise ValueError('请先在图库多选要命名或分配角色的图片')
        unique_ids = list(dict.fromkeys(ids))
        raw_name = base_name.strip() if isinstance(base_name, str) else ''
        assigned_roles, seen_assigned = [], set()
        if isinstance(role_names, str):
            raw_roles = [p.strip() for p in re.split(r'[、,，/／]+', role_names) if p.strip()]
        elif isinstance(role_names, list):
            raw_roles = [str(p).strip() for p in role_names if str(p).strip()]
        elif role_names is None:
            raw_roles = []
        else:
            raise ValueError('角色名称格式无效')
        for rname in raw_roles:
            if is_placeholder_character_name(rname):
                continue
            if len(rname) > 64 or re.search(r'[<>:"/\\|?*\x00-\x1f]', rname):
                raise ValueError('角色名称限 1–64 字且不能含路径或系统禁用字符：' + rname)
            if rname.casefold() not in seen_assigned:
                seen_assigned.add(rname.casefold())
                assigned_roles.append(rname)

        unified_roles, ref_folder = list(assigned_roles), ''
        rows = {r['id']: r for r in naming_rows(self._store, unique_ids + ([reference_image_id] if reference_image_id else []))}
        if any(iid not in rows for iid in unique_ids):
            raise ValueError('所选图片不存在或已删除')
        if reference_image_id in rows:
            ref_row = rows[reference_image_id]
            if not raw_name and not assigned_roles:
                raw_name = str(ref_row['title']).strip()
            ref_parent = Path(ref_row['filename']).parent.as_posix()
            ref_folder = '' if ref_parent == '.' else ref_parent
            if not assigned_roles:
                ref_snap = effective_image_snapshot(ref_row)
                for ch in ref_snap.get('characters', []) or []:
                    nm = str(ch.get('name', '')).strip()
                    if nm and not is_placeholder_character_name(nm):
                        unified_roles.append(nm)
        if not raw_name and not assigned_roles:
            raise ValueError('请输入角色名或统一名称，或先选中一张已命名参考图')
        if raw_name:
            if assigned_roles and '·' not in raw_name:
                prefix = '、'.join(assigned_roles)
                if not raw_name.casefold().startswith(prefix.casefold()):
                    raw_name = (prefix + ' · ' + raw_name)[:120].rstrip(' .')
            target_base = validate_title({'title': raw_name})
        else:
            target_base = None
        if not assigned_roles:
            title_roles = _title_roles_hint(target_base)
            if title_roles:
                unified_roles = title_roles
            elif not unified_roles and ref_folder and not is_placeholder_character_name(ref_folder.split('/')[0]):
                unified_roles = [ref_folder.split('/')[0].strip()]
        folders = self._naming_folders()

        first_role = unified_roles[0] if unified_roles else ''
        target_folder = None
        if ref_folder and first_role and ref_folder.split('/')[0].casefold() == first_role.casefold():
            cand = next((f for f in folders if f.casefold() == ref_folder.casefold()), None)
            if cand and not removed_category(self._store, cand) and self._store.folder_path(cand).is_dir():
                target_folder = cand
        if target_folder is None and first_role:
            cand = next((f for f in folders if f.casefold() == first_role.casefold()), None)
            if cand and not removed_category(self._store, cand) and self._store.folder_path(cand).is_dir():
                target_folder = cand
            elif create_folder:
                folder_name = validate_folder_name(first_role)
                if not self._store.folder_path(folder_name).is_dir():
                    self.create_folder(folder_name)
                target_folder = folder_name

        items, cleaned_all, archived, role_updated = [], [], 0, 0
        numbers = {}
        for iid in unique_ids:
            row = rows[iid]
            paths = self._store.image_paths(row)
            if not paths['image.png'].is_file():
                raise ValueError('所选图片文件缺失，无法统一命名')
            row['files'] = file_versions(paths)
            parent = Path(row['filename']).parent.as_posix()
            folder = '' if parent == '.' else parent
            updated = effective_image_snapshot(row)
            role_changes = []
            if unified_roles:
                updated.setdefault('characters', [])
                if assigned_roles:
                    while len(updated['characters']) < len(assigned_roles):
                        updated['characters'].append({'name': '', 'positive': '', 'negative': '', 'centers': [{'x': 0.5, 'y': 0.5}]})
                    for idx, new_name in enumerate(assigned_roles):
                        old_name = str(updated['characters'][idx].get('name', '')).strip()
                        if new_name.casefold() != old_name.casefold():
                            updated['characters'][idx]['name'] = new_name
                            role_changes.append({'index': idx, 'before': old_name, 'after': new_name})
                elif updated['characters']:
                    for idx, ch in enumerate(updated['characters']):
                        if idx >= len(unified_roles):
                            break
                        old_name = str(ch.get('name', '')).strip()
                        if not old_name or is_placeholder_character_name(old_name):
                            new_name = unified_roles[idx]
                            ch['name'] = new_name
                            role_changes.append({'index': idx, 'before': old_name, 'after': new_name})
            move_to = target_folder if (target_folder and folder.casefold() != target_folder.casefold()) else None
            if target_base is not None:
                desired_title = target_base
            else:
                try:
                    desired_title = prompt_auto_title(updated, move_to or folder, roles=unified_roles)
                except ValueError:
                    desired_title = validate_title({'title': '、'.join(unified_roles)})
            item = self._save_local_name(row, desired_title, folder, move_to, updated, role_changes, cleanup_empty, numbers)
            role_updated += bool(role_changes)
            archived += bool(move_to)
            for name in item['cleaned_folders']:
                if name not in cleaned_all:
                    cleaned_all.append(name)
            items.append(item)
        return {'updated': len(items), 'title': target_base or (items[0]['title'] if items else ''), 'roles': unified_roles,
                'archived': archived, 'role_updated': role_updated, 'cleaned_folders': cleaned_all, 'items': items}

    def _gallery_image_path(self, iid):
        rows = self._store.run('SELECT id,filename FROM images WHERE id=?', (iid,))
        if not rows:
            raise ValueError('图片记录不存在')
        return self._store.image_paths(rows[0])['image.png']

    def _export_png_path(self, image_id):
        if not isinstance(image_id, str) or not re.fullmatch('[0-9a-f]{64}', image_id):
            raise ValueError('无效的图库图片标识')
        path = self._gallery_image_path(image_id)
        if not path.is_file():
            raise FileNotFoundError('原图不存在，无法导出图片文件')
        with path.open('rb') as file:
            if path.suffix.lower() != '.png' or file.read(8) != b'\x89PNG\r\n\x1a\n':
                raise ValueError('只能导出图库中的 PNG 图片')
        return path

    def copy_image_file(self, image_id):
        with self._store.lock:
            path = self._export_png_path(image_id)
        if sys.platform != 'win32':
            raise OSError('仅 Windows 支持复制图片文件')
        _copy_png_to_clipboard(path)
        return True

    def image_folder(self, iid):
        """查询列表外图片的所属目录，不读取原图；缺图时仍可打开目录。"""
        path = self._gallery_image_path(iid)
        return '/'.join(path.parent.relative_to((self._store.root / 'images').resolve()).parts)

    def locate_image(self, iid):
        path = self._gallery_image_path(iid)
        if not path.is_file():
            raise FileNotFoundError('原图不存在，无法定位文件')
        subprocess.Popen(['explorer.exe', '/select,', str(path)])
        return str(path)

    def image_lineages(self, version=None):
        from image_lineage import catalog
        state = catalog(self._store)
        return None if state['version'] == version else state

    def set_image_parent(self, ids, parent_id):
        from image_lineage import set_parent
        return set_parent(self._store, ids, parent_id)

    def save_image_lineage_settings(self, ids, parent_id, name):
        from image_lineage import save_settings
        return save_settings(self._store, ids, parent_id, name)

    def image_titles(self, ids):
        if not isinstance(ids, list) or any(not isinstance(iid, str) or not iid for iid in ids):
            raise ValueError('图片标识无效')
        rows = self._store.run('SELECT id,title FROM images WHERE id IN (SELECT value FROM json_each(?))', (dumps(ids),))
        return {row['id']: row['title'] for row in rows}

    def image_lineage_thumbnails(self, ids):
        if not isinstance(ids, list) or any(not isinstance(iid, str) or not iid for iid in ids):
            raise ValueError('图片标识无效')
        with self._store.lock:
            rows = self._store.run('SELECT id FROM images WHERE id IN (SELECT value FROM json_each(?))', (dumps(ids),))
            previews = {}
            for row in rows:
                path = self._store.root / 'thumbs' / (row['id'] + '.jpg')
                if path.is_file():
                    previews[row['id']] = path.read_bytes()
        return {iid: data_url(previews[iid], 'image/jpeg') if iid in previews else None for iid in dict.fromkeys(ids)}

    def gallery_previews(self, ids, edge):
        if (not isinstance(ids, list) or not 1 <= len(ids) <= 4 or
                any(not isinstance(iid, str) or not iid for iid in ids) or
                type(edge) is not int or edge not in (384, 512, 768, 1024, 1280)):
            raise ValueError('无效的图库预览尺寸或图片列表')
        store, cache = self._store, self._gallery_preview_cache
        result = dict.fromkeys(ids)
        for iid in result:
            with store.lock:
                rows = store.run('SELECT id,filename FROM images WHERE id=?', (iid,))
                if not rows:
                    continue
                path = store.image_paths(rows[0])['image.png']
                if not path.is_file():
                    continue
                stat = path.stat()
                key = (iid, stat.st_mtime_ns, stat.st_size, edge)
                if key in cache:
                    result[iid] = cache[key] = cache.pop(key)
                    continue
                raw = path.read_bytes()
            # Release the gallery lock before doing CPU-intensive work.
            with Image.open(io.BytesIO(raw)) as original:
                preview = original.convert('RGB')
                preview.thumbnail((edge, edge), Image.Resampling.LANCZOS)
                output = io.BytesIO()
                preview.save(output, 'JPEG', quality=93, subsampling=0)
            result[iid] = data_url(output.getvalue(), 'image/jpeg')
            with store.lock:
                cache[key] = result[iid]
                if len(cache) > 32:
                    del cache[next(iter(cache))]
        return result

    def promote_images(self, ids):
        if not isinstance(ids, list) or any(not isinstance(iid, str) or not iid for iid in ids):
            raise ValueError('任务图片标识无效')
        with self._store.lock:
            order = self._gallery_ids(self._store.gallery_versions(), '', False, None, full=True)
            existing = set(order)
            front = list(dict.fromkeys(iid for iid in ids if iid in existing))
            selected = set(front)
            self._store.put('gallery_order_v1', front + [iid for iid in order if iid not in selected])
            return front

    def _gallery_character_index(self, version):
        if self._character_cache is None or self._character_cache['version'] != version:
            by_id, members = {}, {}
            # UNION already deduplicates (image, name), including classified names.
            for row in self._store.run(GALLERY_CHARACTERS_SQL):
                by_id.setdefault(row['image_id'], []).append(row['name'])
                members.setdefault(row['name'], []).append(row['image_id'])
            counts = [{'name': name, 'count': len(ids)} for name, ids in members.items()]
            # Match SQLite COLLATE NOCASE (ASCII only).
            fold = str.maketrans('ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz')
            counts.sort(key=lambda item: (-item['count'], item['name'].translate(fold), item['name']))
            self._character_cache = {'version': version, 'counts': counts, 'by_id': by_id, 'members': members}
        return self._character_cache

    def _gallery_sort_statuses(self, version):
        if self._sort_cache is None or self._sort_cache[0] != version:
            self._sort_cache = (version, self.character_sort_statuses())
        return self._sort_cache[1]

    def _gallery_names(self, ids, version):
        if self._character_cache is not None and self._character_cache['version'] == version:
            return self._character_cache['by_id']
        # Selecting the next picture or filling the tail after a delete should
        # never rebuild all character statistics just for this small subset.
        sql = """WITH images AS NOT MATERIALIZED (
                     SELECT id,snapshot FROM main.images WHERE id IN (SELECT value FROM json_each(?))
                 ) """ + GALLERY_CHARACTERS_SQL
        names = {}
        for row in self._store.run(sql, (dumps(ids),)):
            names.setdefault(row['image_id'], []).append(row['name'])
        return names

    def gallery_characters(self):
        with self._store.lock:
            return self._gallery_character_index(self._store.gallery_versions()['characters'])['counts']

    def _gallery_filter(self, versions, query, favorite, folder, lineage, character):
        from image_lineage import index
        if not isinstance(query, str) or type(favorite) is not bool or (folder is not None and not isinstance(folder, str)):
            raise ValueError('图库筛选条件无效')
        conditions, args = [], []
        if query:
            conditions.append('(title LIKE ? OR snapshot LIKE ?)')
            args.extend(['%' + query + '%'] * 2)
        if favorite:
            conditions.append('favorite=1')
        if folder is not None:
            self._store.folder_path(folder)
            conditions.append(FOLDER_SQL + '=?')
            args.append(folder)
        if character is not None:
            if not isinstance(character, str) or not character.strip():
                raise ValueError('请选择有效的图库角色')
            names = self._gallery_character_index(versions['characters'])
            conditions.append('images.id IN (SELECT value FROM json_each(?))')
            args.append(dumps(names['members'].get(character, [])))
        if lineage is not None:
            if not isinstance(lineage, str) or not lineage:
                raise ValueError('图谱系筛选无效')
            tree = index(self._store, versions['lineage'])
            members = tree['children'].get(None, []) if lineage == '@roots' else tree['families'].get(lineage, [])
            conditions.append('images.id IN (SELECT value FROM json_each(?))')
            args.append(dumps(members))
        return (' WHERE ' + ' AND '.join(conditions) if conditions else ''), args

    def _gallery_ordered_ids(self, versions, where, args, limit):
        # No LIKE/JSON work on the normal recent-images path. For saved manual
        # ordering, NULL positions sort first: unseen images precede the old order.
        sql, order = 'SELECT id FROM images', 'created DESC,id'
        if versions['custom_order']:
            sql = """WITH positions(iid,pos) AS MATERIALIZED (
                         SELECT value,key FROM json_each((SELECT value FROM state WHERE key='gallery_order_v1'))
                     ) SELECT images.id FROM images LEFT JOIN positions ON positions.iid=images.id"""
            order = 'positions.pos,created DESC,images.id'
        sql += where + ' ORDER BY ' + order
        if limit is not None:
            sql += ' LIMIT ?'
            args = [*args, limit + 1]
        return [row['id'] for row in self._store.run(sql, args)]

    def _gallery_ids(self, versions, query, favorite, folder, lineage=None, character=None, *, full=False, limit=150):
        where, args = self._gallery_filter(versions, query, favorite, folder, lineage, character)
        return self._gallery_ordered_ids(versions, where, args, None if full else limit)

    def _gallery_cards(self, ids, versions):
        from continuous_generation import SOURCE_RUNS_KEY, snapshot_continuous_meta
        from image_lineage import index
        if not ids:
            return []
        tree = index(self._store, versions['lineage'])['by_id']
        characters = self._gallery_names(ids, versions['characters'])
        statuses = self._gallery_sort_statuses(versions['sorts'])
        source_runs = self._store.get(SOURCE_RUNS_KEY, {})
        if not isinstance(source_runs, dict):
            source_runs = {}
        rows = self._store.run(f"""SELECT id,favorite,{FOLDER_SQL} AS folder,
                                   json_extract(snapshot,'$.width') AS width,
                                   json_extract(snapshot,'$.height') AS height,
                                   json_quote(json_extract(snapshot,'$.continuous_generation')) AS series
                                   FROM images WHERE id IN (SELECT value FROM json_each(?))""", (dumps(ids),))
        by_id = {row['id']: row for row in rows}
        return [{'id': iid, 'title': tree[iid]['title'], 'created': tree[iid]['created'], 'lineage': tree[iid],
                 'width': by_id[iid]['width'], 'height': by_id[iid]['height'],
                 'folder': by_id[iid]['folder'], 'favorite': by_id[iid]['favorite'],
                 'character_sort': statuses.get(iid), 'character_names': characters.get(iid, []),
                 'continuous': snapshot_continuous_meta({'continuous_generation': json.loads(by_id[iid]['series'])}),
                 'continuous_root': source_runs.get(iid)} for iid in ids]

    @staticmethod
    def _check_gallery_limit(limit):
        if not isinstance(limit, int) or isinstance(limit, bool) or not 1 <= limit <= 50000:
            raise ValueError('图库加载数量应为 1–50000 的整数')

    @staticmethod
    def _check_gallery_visible_ids(visible_ids):
        if not isinstance(visible_ids, list) or any(not isinstance(i, str) for i in visible_ids):
            raise ValueError('图库图片列表无效')

    def _gallery_window(self, versions, query, favorite, folder, lineage, character, limit, visible_ids=()):
        where, args = self._gallery_filter(versions, query, favorite, folder, lineage, character)
        ids = self._gallery_ordered_ids(versions, where, args, limit)
        offset = len(visible_ids)
        if offset and ids[:offset] != visible_ids:
            return None
        # The extra ID proves the window is incomplete. Otherwise the IDs already
        # give the exact count, including for a full request or the last page.
        more = limit is not None and len(ids) > limit
        total = len(ids)
        if more:
            total = self._store.run('SELECT COUNT(*) AS count FROM images' + where, args)[0]['count']
        if offset or more:
            ids = ids[offset:limit]
        return {'images': self._gallery_cards(ids, versions), 'hasMore': more, 'total': total}

    def gallery_snapshot(self, query, favorite, folder=None, lineage=None, character=None, lineage_version=None, force=False, full=False, limit=150):
        from image_lineage import index
        if not full:
            self._check_gallery_limit(limit)
        with self._store.lock:
            versions = self._store.gallery_versions()
            counts = self._gallery_character_index(versions['characters'])['counts']
            page = self._gallery_window(versions, query, favorite, folder, lineage, character, None if full else limit)
            folders = self._gallery_folders(versions['folders'], force)
            tree = index(self._store, versions['lineage'])
            return {'version': versions['gallery'], **page, 'folders': folders,
                    'emptyFolders': [row['name'] for row in folders if row['empty']],
                    'lineages': None if lineage_version == tree['version'] else tree['catalog'],
                    'characters': counts}

    def gallery_more(self, query, favorite, folder=None, lineage=None, character=None, visible_ids=None, limit=150, full=False):
        self._check_gallery_visible_ids(visible_ids)
        if len(visible_ids) != len(set(visible_ids)):
            raise ValueError('图库图片不能重复')
        if not full:
            self._check_gallery_limit(limit)
        with self._store.lock:
            versions = self._store.gallery_versions()
            target = None if full else len(visible_ids) + limit
            page = self._gallery_window(versions, query, favorite, folder, lineage, character, target, visible_ids)
            return None if page is None else {'version': versions['gallery'], **page}

    def gallery_tail(self, query, favorite, folder, lineage, character, visible_ids, target=150):
        self._check_gallery_limit(target)
        self._check_gallery_visible_ids(visible_ids)
        if len(visible_ids) > target:
            raise ValueError('图库图片列表无效')
        with self._store.lock:
            versions = self._store.gallery_versions()
            return self._gallery_window(versions, query, favorite, folder, lineage, character, target, visible_ids)

    def images(self, query, favorite, folder=None, lineage=None, character=None):
        with self._store.lock:
            versions = self._store.gallery_versions()
            ids = self._gallery_ids(versions, query, favorite, folder, lineage, character)
            return self._gallery_cards(ids[:150], versions)

    def reorder_images(self, ids, query, favorite, folder=None, lineage=None, character=None):
        if not isinstance(ids, list) or not 1 <= len(ids) <= 50000 or any(not isinstance(iid, str) or not iid for iid in ids):
            raise ValueError('请选择 1–50000 张图库图片排序')
        if len(ids) != len(set(ids)):
            raise ValueError('图片排序不能重复')
        with self._store.lock:
            versions = self._store.gallery_versions()
            visible = self._gallery_ids(versions, query, favorite, folder, lineage, character, limit=len(ids))[:len(ids)]
            selected = set(ids)
            if selected != set(visible):
                raise ValueError('图库内容已变化，请刷新后重新拖动')
            ordered = self._gallery_ids(versions, '', False, None, full=True)
            replacements = iter(ids)
            order = [next(replacements) if iid in selected else iid for iid in ordered]
            self._store.put('gallery_order_v1', order)
            return self._gallery_cards(ids, versions)

    def image(self, iid):
        with self._store.lock:
            row = self._store.run('SELECT filename,title,snapshot,metadata,favorite FROM images WHERE id=?', (iid,))[0]
            path = self._store.root / 'images' / row['filename']
            missing = not path.is_file()
            snapshot = json.loads(row['snapshot'])
            if 'upscaled_from' not in snapshot and 'director_tool' not in snapshot and not snapshot.get('composed_manga'):
                snapshot = normalize_generation_size(snapshot)
            versions = self._store.gallery_versions()
            characters = self._gallery_names([iid], versions['characters'])
            item = {'id': iid, 'title': row['title'], 'snapshot': snapshot,
                    'character_sort': self._gallery_sort_statuses(versions['sorts']).get(iid),
                    'character_names': characters.get(iid, []),
                    'folder': (Path(row['filename']).parent.as_posix() if Path(row['filename']).parent != Path('.') else ''),
                    'metadata': json.loads(row['metadata']), 'favorite': row['favorite'],
                    'image': None if missing else data_url(path.read_bytes()), 'path': str(path), 'missing': missing}
        item['continuous'], item['continuous_root'], item['continuous_series'] = self._continuous.image_series(iid, snapshot)
        return item

    def favorite(self, iid, enabled):
        self._store.run('UPDATE images SET favorite=? WHERE id=?', (int(enabled), iid))
        if enabled:
            try:
                self.artist_style_save_from_gallery(iid)
            except Exception as error:
                # A damaged or unavailable archive must not undo the gallery star.
                import logging
                logging.getLogger(__name__).warning('图库标星已保存，画师串同步失败：%s', error)
        return True

    def delete_image(self, iid, cleanup_empty=None):
        return self._store.delete_image(iid, cleanup_empty)

    def delete_images(self, ids, cleanup_empty=None):
        return self._store.delete_images(ids, cleanup_empty)

    def purge_deleted_image(self, tid):
        return self._store.purge_deleted_image(tid)

    def empty_trash(self):
        return self._store.empty_trash()

    def deleted_images(self):
        result = []
        for item in self._store.run('SELECT * FROM deleted_images ORDER BY deleted DESC'):
            record = json.loads(item['record'])
            row = record['row']
            thumb = self._store.root / 'trash' / item['id'] / 'thumbnail.jpg'
            result.append({'id': item['id'], 'title': row['title'], 'deleted': item['deleted'],
                           'folder': (Path(row['filename']).parent.as_posix() if Path(row['filename']).parent != Path('.') else ''),
                           'thumb': data_url(thumb.read_bytes(), 'image/jpeg') if thumb.is_file() else None})
        return result

    def restore_image(self, tid):
        return self._store.restore_image(tid)

    def recent_precise_references(self):
        from precise_reference import ReferenceImages
        assets = ReferenceImages(self._store.root)
        return [item for item in self._store.get('recent_precise_references', [])
                if assets.path(item['id']).is_file()]

    def _remember_precise_references(self, references):
        from precise_reference import ReferenceImages
        assets = ReferenceImages(self._store.root)
        with self._store.lock:
            recent = {item['id']: item for item in reversed(self.recent_precise_references())}
            for reference in references:
                key = reference['id']
                if assets.path(key).is_file():
                    recent.pop(key, None)
                    item = reference.copy()
                    del item['enabled']
                    recent[key] = dict(item, used_at=time.time())
            self._store.put('recent_precise_references', list(reversed(recent.values()))[:16])

    def update_recent_precise_reference(self, reference):
        from precise_reference import validate_references
        validate_references([reference])
        with self._store.lock:
            recent = self.recent_precise_references()
            for item in recent:
                if item['id'] == reference['id']:
                    for field in ('type', 'strength', 'prefer_same_outfit', 'fidelity'):
                        item[field] = reference[field]
                    self._store.put('recent_precise_references', recent)
                    break

    def remove_recent_precise_reference(self, ref_id):
        with self._store.lock:
            recent = [item for item in self.recent_precise_references() if item['id'] != ref_id]
            self._store.put('recent_precise_references', recent)
            return recent

    def favorite_precise_references(self):
        from precise_reference import ReferenceImages
        assets = ReferenceImages(self._store.root)
        with self._store.lock:
            return [item for item in self._store.get('favorite_precise_references', [])
                    if assets.path(item['id']).is_file()]

    def save_favorite_precise_reference(self, reference):
        from precise_reference import ReferenceImages, validate_references
        if not isinstance(reference, dict):
            raise ValueError('参考收藏须为对象')
        item = {'enabled': True, **reference}
        item.pop('saved_at', None)
        item.pop('used_at', None)
        validate_references([item])
        if not 0 <= item['fidelity'] <= 1:
            raise ValueError('参考图保真度范围 0–1')
        del item['enabled']
        item['name'] = item['name'].strip()[:120] or '参考图'
        with self._store.lock:
            if not ReferenceImages(self._store.root).path(item['id']).is_file():
                raise ValueError('参考图缺失，请重新导入')
            item['saved_at'] = time.time()
            favorites = [item] + [ref for ref in self.favorite_precise_references() if ref['id'] != item['id']]
            self._store.put('favorite_precise_references', favorites)
            return favorites

    def remove_favorite_precise_reference(self, ref_id):
        from precise_reference import ReferenceImages
        ReferenceImages(self._store.root).path(ref_id)  # Validate only; other drafts may still use this asset.
        with self._store.lock:
            favorites = [ref for ref in self.favorite_precise_references() if ref['id'] != ref_id]
            self._store.put('favorite_precise_references', favorites)
            return favorites

    def favorite_precise_reference_from_image(self, image_id):
        if not isinstance(image_id, str) or not re.fullmatch(r'[0-9a-f]{64}', image_id):
            raise ValueError('图库图片编号无效')
        with self._store.lock:
            reference = self._reference_from_gallery(image_id, use_title=True)
            return {'reference': reference, 'favorites': self.save_favorite_precise_reference(reference)}

    def favorite_precise_reference_from_bytes(self, filename, data_base64):
        with self._store.lock:
            reference = self._reference_from_bytes(filename, data_base64)
            return {'reference': reference, 'favorites': self.save_favorite_precise_reference(reference)}

    def precise_reference_preview(self, ref_id):
        from precise_reference import ReferenceImages
        path = ReferenceImages(self._store.root).path(ref_id)
        if not path.is_file():
            raise ValueError('参考图缺失，请重新导入')
        return data_url(path.read_bytes())

    def _reference_from_bytes(self, filename, data_base64):
        from precise_reference import MAX_REFERENCE_BYTES, ReferenceImages
        if not isinstance(filename, str) or not Path(filename).name.strip() or not isinstance(data_base64, str):
            raise ValueError('参考图片文件名或内容无效')
        if len(data_base64) > 4 * ((MAX_REFERENCE_BYTES + 2) // 3):
            raise ValueError('单张参考图片限 50 MB')
        return ReferenceImages(self._store.root).import_image(filename, base64.b64decode(data_base64, validate=True))

    def precise_reference_from_bytes(self, filename, data_base64):
        reference = self._reference_from_bytes(filename, data_base64)
        self._remember_precise_references([reference])
        return reference

    def import_precise_references(self):
        import webview
        from precise_reference import ReferenceImages
        paths = self._window.create_file_dialog(webview.FileDialog.OPEN, allow_multiple=True,
                                               file_types=('参考图片 (*.png;*.webp;*.jpg;*.jpeg)',))
        if not paths:
            return []
        assets = ReferenceImages(self._store.root)
        references = [assets.import_image(Path(path).name, Path(path).read_bytes()) for path in paths]
        self._remember_precise_references(references)
        return references

    def _reference_from_gallery(self, image_id, *, use_title):
        from precise_reference import ReferenceImages
        rows = self._store.run('SELECT id,title,filename FROM images WHERE id=?', (image_id,))
        if not rows:
            raise ValueError('要参考的图片已删除')
        row = rows[0]
        path = self._store.image_paths(row)['image.png']
        reference = ReferenceImages(self._store.root).import_image(path.name, path.read_bytes())
        if use_title and row['title'].strip():
            reference['name'] = row['title'].strip()[:120]
        return reference

    def precise_reference_from_image(self, image_id):
        with self._store.lock:
            reference = self._reference_from_gallery(image_id, use_title=False)
            self._remember_precise_references([reference])
            return reference

    def gallery_roll_candidates(self, favorite_only=False, query='', limit=60):
        if type(favorite_only) is not bool or not isinstance(query, str) or type(limit) is not int or not 1 <= limit <= 200:
            raise ValueError('混搭图库筛选无效，读取数量须为 1–200')
        query = query.strip()
        sql = """SELECT id,title,favorite,json_extract(snapshot,'$.positive') AS positive
                 FROM images WHERE typeof(positive)='text' AND trim(positive,char(9,10,13,32,12288))<>''"""
        args = []
        if favorite_only:
            sql += ' AND favorite=1'
        # Direct selection and drops can come from outside the latest page.
        if re.fullmatch(r'id:[0-9a-f]{64}', query):
            sql += ' AND id=?'
            args.append(query[3:])
        elif query:
            sql += ' AND (instr(lower(title),lower(?)) OR instr(lower(positive),lower(?)))'
            args.extend([query, query])
        with self._store.lock:
            rows = self._store.run(sql + ' ORDER BY created DESC,id LIMIT ?', [*args, limit])
            thumbs = self.image_lineage_thumbnails([row['id'] for row in rows])
        return [dict(row, favorite=bool(row['favorite']), style_text=_roll_style_text(row['positive']),
                     thumb=thumbs[row['id']]) for row in rows]

    def read_local_image_style(self, filename, data_base64):
        from PIL import ImageOps
        if not isinstance(filename, str) or not Path(filename).name.strip() or not isinstance(data_base64, str):
            raise ValueError('混搭图片文件名或内容无效')
        encoded = re.sub(r'^data:image/(?:png|jpeg|jpg|webp);base64,', '', data_base64, count=1, flags=re.I)
        if len(encoded) > 4 * ((ROLL_IMAGE_LIMIT + 2) // 3):
            raise ValueError('单张混搭图片限 50 MB')
        data = base64.b64decode(encoded, validate=True)
        if len(data) > ROLL_IMAGE_LIMIT:
            raise ValueError('单张混搭图片限 50 MB')
        try:
            with Image.open(io.BytesIO(data), formats=('PNG', 'JPEG', 'WEBP')) as source:
                meta, size, fmt = read_metadata(data, jpeg_exif=True)
                source.thumbnail((192, 192), Image.Resampling.LANCZOS)
                output = io.BytesIO()
                ImageOps.exif_transpose(source).convert('RGB').save(output, 'JPEG', quality=85)
        except OSError as error:
            raise ValueError('混搭图片仅支持完好的 PNG、JPEG 和 WebP') from error
        positive = draft_from_metadata(meta, size)['positive']
        if not isinstance(positive, str):
            raise ValueError('图片正面提示词须为文本')
        return {'name': Path(filename).name, 'positive': positive, 'style_text': _roll_style_text(positive),
                'thumb': data_url(output.getvalue(), 'image/jpeg'), 'image_data': data_url(data, Image.MIME[fmt])}

    def _artist_styles(self):
        from artist_styles import ArtistStyles
        if getattr(self, '_artists', None) is None:
            self._artists = ArtistStyles(self._store)
        return self._artists

    def artist_styles(self):
        return self._artist_styles().list()

    def artist_save_quicktag(self, url, only_artist=False):
        return self._quicktag_save(url, only_artist)

    def artist_categories(self):
        from artist_sections import CATEGORIES
        return [{'id': key, 'label': label} for key, label in CATEGORIES]

    def artist_roll_preferences(self):
        try:
            prefs = self._store.get('artist_roll_preferences', None)
        except json.JSONDecodeError:
            prefs = None
        return _roll_preferences(prefs)

    def save_artist_roll_preferences(self, prefs):
        value = _roll_preferences(prefs)
        self._store.put('artist_roll_preferences', value)
        return value

    def artist_classify_saved(self):
        from quicktag import QuickTagCatalog
        if getattr(self, '_quicktag', None) is None:
            self._quicktag = QuickTagCatalog(self._store.root)
        return self._artist_styles().classify_saved(self._quicktag)

    def artist_sync_site_prompts(self, refresh=False):
        from quicktag import QuickTagCatalog
        if getattr(self, '_quicktag', None) is None:
            self._quicktag = QuickTagCatalog(self._store.root)
        return self._artist_styles().sync_site_prompts(self._quicktag, refresh)

    def artist_style_example(self, sid):
        return self._artist_styles().example(sid)

    def artist_style_import_to_gallery(self, sid, folder=None):
        item, data = self._artist_styles().export_record(sid)
        if folder is not None:
            if not isinstance(folder, str):
                raise ValueError('目标文件夹无效')
            self._store.folder_path(folder)
            target_folder = folder
        else:
            target_folder = self._store.get('archive_folder', None)
        meta, size, _ = read_metadata(data)
        snapshot = draft_from_metadata(meta, size)
        bundle = item.get('prompt_data')
        if isinstance(bundle, dict):
            snapshot['positive'] = bundle.get('positive', '')
            snapshot['negative'] = bundle.get('negative', '')
            chars = bundle.get('characters', [])
            snapshot['characters'] = [
                {'name': c.get('name') or f'角色 {i + 1}', 'positive': c.get('positive', ''),
                 'negative': c.get('negative', ''), 'centers': [{'x': .5, 'y': .5}]}
                for i, c in enumerate(chars)
            ]
            if len(snapshot['characters']) > 6 and not snapshot['model'].startswith('nai-diffusion-5-'):
                snapshot['model'] = 'nai-diffusion-5-full'
        else:
            snapshot['positive'] = item.get('text', '')
        title = (item.get('name') or item.get('text') or '画师串例图').strip()[:80]
        digest = hashlib.sha256(data).hexdigest()
        with self._store.lock:
            existed = bool(self._store.run('SELECT id FROM images WHERE id=?', (digest,)))
        iid = self._store.archive(data, title, snapshot=snapshot, folder=target_folder)
        record = self.image(iid)
        return {'id': iid, 'title': record['title'], 'folder': record['folder'], 'existed': existed}

    def artist_style_save_from_gallery(self, image_id, category='my_favorites'):
        from artist_styles import MAX_UPLOAD, resize_example
        if not isinstance(image_id, str) or not re.fullmatch(r'[0-9a-f]{64}', image_id):
            raise ValueError('图库图片编号无效')
        with self._store.lock:
            rows = self._store.run('SELECT id,title,filename,snapshot FROM images WHERE id=?', (image_id,))
            if not rows:
                raise ValueError('选中的图片已删除')
            row = rows[0]
            path = self._store.image_paths(row)['image.png']
            data = path.read_bytes() if path.is_file() else None
        # Use the archive, not a later edited draft or the active workspace.
        snapshot = json.loads(row['snapshot'])
        if data and not {'positive', 'negative', 'characters'} <= snapshot.keys():
            meta, size, _ = read_metadata(data)
            snapshot = meta['Desk']['snapshot'] if 'Desk' in meta else draft_from_metadata(meta, size)
        if data and len(data) > MAX_UPLOAD:
            data = resize_example(data)
        return self._artist_styles().save_from_gallery(image_id, row['title'], snapshot, category, data)

    def artist_style_save(self, value, image_source=None):
        data = None
        if image_source is not None:
            from artist_styles import MAX_UPLOAD, resize_example
            if not isinstance(image_source, dict):
                raise ValueError('例图来源无效')
            kind = image_source.get('kind')
            if kind == 'gallery':
                with self._store.lock:
                    rows = self._store.run('SELECT id,title,filename FROM images WHERE id=?', (image_source.get('id'),))
                    if not rows:
                        raise ValueError('选中的图片已删除')
                    data = self._store.image_paths(rows[0])['image.png'].read_bytes()
            elif kind == 'file':
                import webview
                paths = self._window.create_file_dialog(webview.FileDialog.OPEN, allow_multiple=False,
                                                       file_types=('图片 (*.png;*.webp;*.jpg;*.jpeg)',))
                if not paths:
                    return None
                data = Path(paths[0]).read_bytes()
            elif kind == 'bytes':
                encoded = image_source.get('data')
                if not isinstance(encoded, str):
                    raise ValueError('例图数据无效')
                data = base64.b64decode(encoded.split(',', 1)[-1], validate=True)
            else:
                raise ValueError('例图来源无效')
            # The roll accepts 50 MB, while the style library accepts 40 MB.
            # Reduce only oversized covers to the library's own display size.
            if MAX_UPLOAD < len(data) <= ROLL_IMAGE_LIMIT:
                data = resize_example(data)
            value = {**value, 'image': 'replace'}
        return self._artist_styles().save(value, data)

    def artist_open_quicktag(self):
        import webview
        from quicktag import SITE_URL, SITE_TITLES, INJECT_JS
        window = getattr(self, '_quicktag_window', None)
        if window is not None:
            try:
                window.restore()
                window.show()
                return True
            except Exception:
                self._quicktag_window = None
        window = webview.create_window(SITE_TITLES[self._store.get('ui_language', 'zh-CN')],
                                       url=SITE_URL, js_api=QuickTagBridge(self),
                                       width=1320, height=880, min_size=(900, 600), text_select=True)

        def loaded():
            language = self._store.get('ui_language', 'zh-CN')
            window.evaluate_js(INJECT_JS.replace('/*UI_LANGUAGE*/', json.dumps(language)))

        window.events.loaded += loaded

        def closed():
            self._quicktag_window = None
        window.events.closed += closed
        self._quicktag_window = window
        return True

    def _quicktag_entry(self, url):
        from quicktag import QuickTagCatalog
        if getattr(self, '_quicktag', None) is None:
            self._quicktag = QuickTagCatalog(self._store.root)
        return self._quicktag.entry(url)

    def _quicktag_image(self, url):
        from http.client import HTTPException
        from urllib.error import HTTPError
        try:
            return self._quicktag.fetch_image(url), ''
        except HTTPError as error:
            if error.code in (404, 410):
                return None, '例图暂不可用（HTTP ' + str(error.code) + '，可能已移除或需要网站权限）；完整提示词已保留，未下载例图。'
            if error.code not in (401, 403):
                raise
            return None, '例图需要网站访问权限；完整提示词已保留，未下载例图。'
        except (OSError, RuntimeError) as error:
            # open_response wraps connection and read failures, retaining the original cause.
            if isinstance(error, RuntimeError) and not isinstance(error.__cause__, (OSError, HTTPException)):
                raise
            return None, '例图下载超时，完整提示词已保存。'

    def _quicktag_save(self, url, only_artist=False):
        from prompt_bundle import artist_tags, prompt_bundle
        from artist_sections import CATEGORIES
        entry = self._quicktag_entry(url)
        bundle = prompt_bundle(entry)
        artists = self._artist_styles()
        key = entry['source_key']
        existing = artists.find_source(key, full=not only_artist)
        if not existing and any(item.get('source') == entry['filename'] and not item.get('source_key')
                                and not item.get('reference_detached') for item in artists._items()):
            artists.sync_site_prompts(self._quicktag, legacy_source=entry['filename'])
            existing = artists.find_source(key, full=not only_artist)
        data, image_notice = None, ''
        if not existing or not (existing['has_example'] or existing.get('image_removed')):
            data, image_notice = self._quicktag_image(url)
        value = {'name': entry['title'][:80], 'source': entry['filename'], 'source_key': key,
                 'source_restricted': entry['source_restricted'], 'image': 'replace' if data else 'keep',
                 'text': artist_tags(entry['positive']) if only_artist else entry['positive'].strip() or '（完整提示词）',
                 'ai_reference' if only_artist else 'prompt_data': bundle}
        section = entry['section']
        if only_artist and section['category'].startswith('v5_') and not entry['source_restricted']:
            section = {**section, 'category': 'v5_artist'}
        with artists.lock:
            saved = artists.save(value, data)
            category = artists.set_section(saved['id'], section)['category']
        status = 'saved' if not existing else 'updated' if data else 'exists'
        # Never wait on another WebView2 window from the site bridge callback.
        if self._window is not None:
            threading.Thread(target=self._window.evaluate_js, daemon=True,
                             args=("typeof loadArtistStyles==='function'&&loadArtistStyles()",)).start()
        return {'status': status, 'id': saved['id'], 'source_key': key, 'name': entry['title'][:80],
                'text': image_notice, 'category': dict(CATEGORIES)[category], 'category_id': category}

    def _quicktag_import(self, url):
        return self._quicktag_save(url)

    def _quicktag_send(self, url, to_ai=False):
        from quicktag import ai_example_copy
        from PIL.Image import DecompressionBombError
        if to_ai:
            # Only the local window receives the draft key; never expose it to the website.
            scope = self._window.evaluate_js("typeof quicktagAIScope==='function' && quicktagAIScope()")
            if not scope:
                return {'status': 'switched'}
        entry = self._quicktag_entry(url)
        try:
            data, entry['image_notice'] = self._quicktag_image(url)
            entry['image_notice'] = entry['image_notice'].replace('完整提示词已保存。', '完整提示词已保留。')
        except (OSError, ValueError) as error:
            if not to_ai:
                raise
            data = None
            entry['image_notice'] = f'例图读取失败（{type(error).__name__}），已保留完整提示词。'
        clean = None
        if data:
            try:
                clean = ai_example_copy(data)
            except (OSError, ValueError, DecompressionBombError) as error:
                entry['image_notice'] = f'例图无法用于 AI：{error}'
        status = 'sent'
        if to_ai:
            # Commit only a public attachment handle to the bound conversation. Never report
            # success while a later FileReader or attachment-size check could still fail.
            entry['attachment'] = None
            if clean:
                try:
                    entry['attachment'] = self._attachments.add('法典例图.jpg', clean, *json.loads(scope))
                except ValueError as error:
                    entry['image_notice'] = str(error)
            transferred = False
            try:
                transferred = self._window.evaluate_js('receiveQuickTagForAI(' + json.dumps(entry) + ',' + json.dumps(scope) + ')')
            finally:
                if not transferred and entry['attachment']:
                    self._attachments.remove(entry['attachment']['id'], *json.loads(scope))
            if not transferred:
                return {'status': 'switched', 'title': entry['title']}
            status = 'with_image' if entry['attachment'] else 'text_only'
        else:
            entry['image'] = data_url(data, 'image/jpeg' if entry['filename'].lower().endswith(('.jpg', '.jpeg')) else 'image/webp' if entry['filename'].lower().endswith('.webp') else 'image/png') if data is not None else None
            entry['ai_image'] = data_url(clean, 'image/jpeg') if clean else None
            self._window.evaluate_js('typeof receiveQuickTagEntry===\'function\'&&receiveQuickTagEntry(' + json.dumps(entry, ensure_ascii=False) + ')')
        try:
            self._window.restore()
            self._window.show()
        except Exception:
            pass
        return {'status': status, 'title': entry['title'], 'image_notice': entry['image_notice']}

    def artist_style_delete(self, sid):
        return self._artist_styles().delete(sid)

    def artist_style_move(self, sid, offset):
        return self._artist_styles().move(sid, offset)

    def precise_reference_thumbnails(self, ids):
        from precise_reference import ReferenceImages
        return ReferenceImages(self._store.root).thumbnails(ids)

    def append_precise_references(self, target, references, replace_type=False):
        from precise_reference import merge_references, validate_references
        if not isinstance(target, dict) or target.get('kind') not in ('image', 'draft', 'workflow'):
            raise ValueError('精确参考的目标工作区无效')
        validate_references(references)

        def merge(existing):
            # Only an explicit type shortcut overrides a previous mount of the same image.
            if replace_type:
                types = {item['id']: item['type'] for item in references}
                existing = [dict(item, type=types[item['id']]) if item['id'] in types else item for item in existing]
            return merge_references(existing, references)

        if target['kind'] == 'workflow':
            with self._store.lock:
                project = self._workflows.get(target['project_id'])
                scene = next((scene for scene in project['scenes'] if scene['id'] == target['scene_id']), None)
                if scene is None:
                    raise ValueError('精确参考对应的分镜已删除')
                current = scene['parameters']
                current['precise_references'] = merge(current['precise_references'])
                self._workflows.write(project)
        else:
            with self._store.draft_transaction() as store:
                if target['kind'] == 'image':
                    from image_prompt_versions import current as current_image
                    current = current_image(store, target['image_id'])
                    key = 'image_draft:' + target['image_id']
                    active = store.get('draft_image_id', None) == target['image_id']
                else:
                    key = 'ordinary_draft'
                    active = store.get('draft_image_id', None) is None
                    current = store.get(key, store.get('draft', DEFAULT) if active else DEFAULT)
                current = dict(current, precise_references=merge(current.get('precise_references', [])))
                store.put(key, current)
                if active:
                    store.put('draft', current)
        merged = current['precise_references']
        added_ids = {reference['id'] for reference in references}
        self._remember_precise_references(item for item in merged if item['id'] in added_ids)
        return copy.deepcopy(merged)

    def import_images(self):
        import webview
        paths = self._window.create_file_dialog(webview.FileDialog.OPEN, allow_multiple=True,
                                               file_types=('图片 (*.png;*.webp;*.jpg;*.jpeg)',))
        if not paths:
            return []
        folder = self._store.get('archive_folder', None)
        ids = []
        total = len(paths)
        from gallery_folders import is_link
        for index, path in enumerate(map(Path, paths), 1):
            try:
                if total > 1:
                    self._window.evaluate_js(f'showImageImportProgress({index}, {total})')
                sidecar = path.with_suffix('.json')
                raw = sidecar.read_bytes() if sidecar.exists() and not is_link(sidecar) and sidecar.is_file() else None
                ids.append(self._store.archive(path.read_bytes(), path.stem, folder=folder, sidecar=raw))
            except Exception as error:
                if total == 1:
                    raise
                raise ValueError(f'已导入 {len(ids)} 张，文件「{path.name}」导入失败：{error}，未处理 {total - index} 张') from error
        return ids

    def import_bytes(self, filename, encoded, sidecar_encoded=None):
        data = base64.b64decode(encoded, validate=True)
        if len(data) > 50 * 1024 * 1024:
            raise ValueError('单张图片限 50 MB')
        sidecar = base64.b64decode(sidecar_encoded, validate=True) if sidecar_encoded is not None else None
        return self._store.archive(data, Path(filename).stem, folder=self._store.get('archive_folder', None), sidecar=sidecar)

    def save_composed_image(self, image_data, title='漫画拼页', folder=''):
        from gallery_folders import archive_destination
        from PIL import ImageOps
        if not isinstance(title, str) or not title.strip() or len(title) > 160:
            raise ValueError('拼页标题须为 1–160 个字符')
        self._store.folder_path(folder)
        if not isinstance(image_data, str) or not image_data or len(image_data) > 220_000_000:
            raise ValueError('拼页图片数据无效或过大')
        formats = ('PNG', 'JPEG', 'WEBP')
        if image_data.startswith('data:'):
            header, _, image_data = image_data.partition(',')
            match = re.fullmatch(r'data:image/(png|jpeg|webp);base64', header, re.I)
            if not match:
                raise ValueError('拼页仅支持 PNG、JPEG 或 WebP')
            formats = (match[1].upper(),)
        raw = base64.b64decode(image_data, validate=True)
        png = io.BytesIO()
        try:
            with Image.open(io.BytesIO(raw), formats=formats) as source:
                if source.width * source.height > 40_000_000:
                    raise ValueError('漫画拼页不能超过 4000 万像素')
                ImageOps.exif_transpose(source, in_place=True)
                width, height = source.size
                if source.mode not in ('RGB', 'RGBA') or 'transparency' in source.info:
                    source = source.convert('RGBA')
                source.info.clear()
                source.save(png, format='PNG')
        except (OSError, Image.DecompressionBombError) as error:
            raise ValueError('拼页图片损坏或尺寸过大') from error
        snapshot = dict(DEFAULT, title=title, composed_manga=True, width=width, height=height)
        with self._store.lock:
            folder = archive_destination(self._store, folder)
            image_id = self._store.archive(png.getvalue(), title, snapshot, folder=folder)
        return {'id': image_id, 'title': title, 'folder': folder}

    def export_image(self, iid):
        import webview
        from image_naming import naming_rows
        with self._store.lock:
            row, = naming_rows(self._store, [iid])
            paths = self._store.image_paths(row)
            source = paths['image.png']
            desk = _png_record(row)
            data = source.read_bytes()
            if paths['parameters.json'].exists():
                _validate_legacy(data, paths['parameters.json'].read_bytes(), desk)
        chosen = self._window.create_file_dialog(webview.FileDialog.SAVE, save_filename=source.name,
                                                file_types=('PNG (*.png)',))
        if not chosen:
            return False
        dest = Path(chosen[0] if isinstance(chosen, (list, tuple)) else chosen).with_suffix('.png')
        if dest.resolve().is_relative_to(self._store.folder_path('')) and (dest.exists() or dest.with_suffix('.json').exists()):
            raise FileExistsError('图库内已有同名图片或参数文件，请选择其他导出位置')
        with gallery_png.staged(dest, _encode_record(data, desk)) as temp:
            gallery_png.check_png(temp.read_bytes(), desk, DEFAULT, original=data)
            os.replace(temp, dest)
        return True

    def open_folder(self, folder=None):
        path = self._store.folder_path('' if folder is None else folder)
        if not path.is_dir():
            raise FileNotFoundError('文件夹不存在，可能尚未创建或已被清理，请刷新图库')
        os.startfile(path)

    def token_page(self):
        webbrowser.open('https://novelai.net/stories')

    def save_token(self, token):
        token = token.strip()
        if not token or any(ch.isspace() for ch in token):
            raise ValueError('请填写完整 Token')
        (self._store.root / 'account.bin').write_bytes(crypt(token.encode('utf-8')))
        return True

    def _token(self):
        token_file = self._store.root / 'account.bin'
        if not token_file.exists():
            raise ValueError('请先连接账号')
        return crypt(token_file.read_bytes(), decrypt=True).decode('utf-8')

    def _request(self, url, payload=None, token=None):
        if token is None:
            token = self._token()
        image_request = url in ('https://image.novelai.net/ai/generate-image',
                                image_edit.UPSCALE_URL, image_edit.DIRECTOR_URL)
        request = urllib.request.Request(url, data=None if payload is None else dumps(payload).encode('utf-8'),
                                         headers={'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json',
                                                  'Accept': 'application/zip' if payload is not None else 'application/json',
                                                  'User-Agent': 'NovelAI-Shang/' + PUBLIC_VERSION})
        try:
            with open_response(request, timeout=180) as response:
                if image_request:
                    from network_transport import read_generation_response
                    return read_generation_response(response)
                return response.read()
        except urllib.error.HTTPError as error:
            detail = error.read(16384).decode('utf-8', errors='replace').replace(token, '[Token]')
            if image_request:
                from generation_queue import generation_lock_error
                locked = generation_lock_error(error.code, detail, error.headers)
                if locked is not None:
                    raise locked from None
            hint = {
                400: '参数未被接受，请核对模型和图片尺寸',
                401: '账号授权无效或已过期，请重新连接 NovelAI',
                402: '点数不足，请刷新余额后再试',
                403: '当前账号没有使用权限，请检查订阅',
                404: '未找到接口，请检查工作台版本和网络代理',
                429: '请求过于频繁，请稍后再试',
            }.get(error.code)
            try:
                body = json.loads(detail)
            except json.JSONDecodeError:
                body = None
            if isinstance(body, dict) and isinstance(body.get('message'), str):
                detail = body['message'].replace(token, '[Token]')
            message = ' · '.join(part for part in (hint, detail[:400]) if part)
            raise RuntimeError(f'NovelAI {error.code}: {message}') from None

    def account(self, token=None):
        raw = self._request('https://image.novelai.net/user/subscription', token=token)
        try:
            account = json.loads(raw)
        except (json.JSONDecodeError, UnicodeDecodeError):
            raise ValueError('NovelAI 余额响应不是有效的 JSON，请稍后刷新') from None
        if (not isinstance(account, dict) or type(account.get('tier')) is not int
                or type(account.get('active')) is not bool):
            raise ValueError('NovelAI 订阅信息不完整，请刷新余额')
        balance = account.get('trainingStepsLeft')
        if (not isinstance(balance, dict) or type(balance.get('fixedTrainingStepsLeft')) is not int
                or type(balance.get('purchasedTrainingSteps')) is not int):
            raise ValueError('NovelAI 余额信息不完整，请稍后刷新')
        usage = account.get('usage')
        if usage is not None and (not isinstance(usage, dict) or type(usage.get('isNegative')) is not bool):
            raise ValueError('NovelAI V5 额度信息不完整，请刷新余额')
        result = {'tier': account['tier'], 'active': account['active'],
                'anlas': balance['fixedTrainingStepsLeft'] + balance['purchasedTrainingSteps'],
                'usage': usage}
        self._account = result
        return result

    def quote_cost(self, draft, refresh=False, token=None):
        account = self.account(token) if refresh else self._account
        if refresh:
            self._account = account
        return estimate_cost(draft, account)

    def cost_steps(self, draft):
        return [dict(estimate_cost(dict(draft, steps=step), self._account), steps=step)
                for step in range(1, 51)]

    def generation_status(self, request_ids):
        return self._generation_queue.status(request_ids)

    def cancel_generation(self, request_ids):
        return self._generation_queue.cancel(request_ids)

    def image_edit_source(self, image_id):
        with self._store.lock:
            data = self._gallery_image_path(image_id).read_bytes()
        with Image.open(io.BytesIO(data)) as source:
            width, height = _oriented_size(source)
        w, h = image_edit.align_size(width, height)
        return dict(src=data_url(data), width=width, height=height, output_width=w, output_height=h)

    def _director_source(self, image_id, image_data):
        if image_id:
            with self._store.lock:
                return self._gallery_image_path(image_id).read_bytes()
        if not isinstance(image_data, str) or not image_data:
            raise ValueError('请先选择导演工具底图')
        return image_edit.decode(image_data)

    def _gallery_tool_size(self, image_id):
        with self._store.lock, Image.open(self._gallery_image_path(image_id)) as source:
            return _oriented_size(source)

    def save_director_budget_mode(self, budget_mode):
        if budget_mode not in image_edit.DIRECTOR_BUDGET_MODES:
            raise ValueError('请选择有效的导演工具档位')
        self._store.put('director_budget_mode', budget_mode)
        return budget_mode

    def quote_director_tool(self, image_id, req_type, refresh=False, image_data=None, budget_mode='original'):
        if image_id:
            size = self._gallery_tool_size(image_id)
        else:
            with Image.open(io.BytesIO(self._director_source(image_id, image_data))) as source:
                size = _oriented_size(source)
        account = self.account() if refresh else self._account
        return image_edit.director_quote(*size, req_type, account, budget_mode)

    def run_director_tool(self, image_id, req_type, prompt='', emotion='', defry=0, max_cost=0,
                          folder=None, image_data=None, request_id=None, budget_mode='original', keep_all_outputs=False):
        if type(max_cost) not in (int, float) or not 0 <= max_cost < math.inf:
            raise ValueError('确认点数须为非负数')
        if type(keep_all_outputs) is not bool:
            raise ValueError('请确认是否同时保存遮罩与辅助层')
        if folder is not None:
            self._store.folder_path(folder)
        token = self._token()
        request_id = request_id or 'director:' + (image_id or 'external')

        def execute():
            # Read the source and recheck the price on every turn, including 429 retries.
            if image_id:
                with self._store.lock:
                    data = self._director_source(image_id, image_data)
                    row, = self._store.run('SELECT title,snapshot FROM images WHERE id=?', (image_id,))
                    title, snapshot = row['title'], json.loads(row['snapshot'])
                    destination = self.image_folder(image_id) if folder is None else folder
            else:
                data = self._director_source(image_id, image_data)
                meta, size, _ = read_metadata(data)
                snapshot = draft_from_metadata(meta, size)
                title = meta.get('Title') or '本地图片'
                destination = self._store.get('archive_folder', None) if folder is None else folder
            image_edit.strip_input_pixels(snapshot)
            with Image.open(io.BytesIO(data)) as source:
                size = _oriented_size(source)
            quote = image_edit.director_quote(*size, req_type, self.account(token), budget_mode)
            if not quote['affordable']:
                return {'status': 'insufficient', 'quote': quote}
            if quote['total'] > max_cost:
                return {'status': 'approval_required', 'quote': quote}
            if self._generation_queue.cancel_requested(request_id):
                return {'status': 'cancelled'}
            # Only encode a fitted PNG after rechecking the approved cost.
            payload = image_edit.director_payload(data, req_type, prompt=prompt, emotion=emotion, defry=defry,
                                                  budget_mode=budget_mode)
            if self._generation_queue.cancel_requested(request_id):
                return {'status': 'cancelled'}
            raw = self._request(image_edit.DIRECTOR_URL, payload, token)
            ids = []
            with zipfile.ZipFile(io.BytesIO(raw)) as archive:
                images = [(member.filename, archive.read(member)) for member in archive.infolist()
                          if not member.is_dir() and Path(member.filename).suffix.lower() in ('.png', '.webp')]
            if not images:
                raise ValueError('导演工具结果中没有图片')
            label = image_edit.DIRECTOR_TOOLS[req_type]
            if req_type == 'bg-removal' and not keep_all_outputs:
                label = '一键去背景'
                if len(images) > 1:
                    images = [image_edit.pick_bg_removal_primary(images)]
            with self._store.lock:
                for index, (_, pixels) in enumerate(images, 1):
                    suffix = ' · ' + label
                    if len(images) > 1:
                        suffix += f' {index}/{len(images)}'
                    name = title[:120 - len(suffix)].rstrip() + suffix
                    result = dict(snapshot, title=name, director_tool=req_type)
                    ids.append(self._store.archive(pixels, name, result,
                                                   folder=destination, parent_id=image_id or None))
                if image_id:
                    inherit_workspace_send_filters(self._store, 'image:' + image_id, ids)
            return {'status': 'generated', 'ids': ids, 'folder': destination}

        return self._run_image_tool(token, request_id, execute)

    def quote_upscale(self, image_id, scale=2, refresh=False):
        size = self._gallery_tool_size(image_id)
        account = self.account() if refresh else self._account
        return image_edit.upscale_quote(*size, scale, account)

    def upscale_image(self, image_id, scale=2, max_cost=0, folder=None, fit_limit=False, request_id=None):
        if type(max_cost) not in (int, float) or not 0 <= max_cost < math.inf:
            raise ValueError('确认点数须为非负数')
        if type(fit_limit) is not bool:
            raise ValueError('请确认是否等比适配放大尺寸')
        if folder is not None:
            self._store.folder_path(folder)
        token = self._token()
        request_id = request_id or 'upscale:' + image_id

        def execute():
            # Recheck prices and input after queue waits, including a 429 retry.
            with self._store.lock:
                data = self._gallery_image_path(image_id).read_bytes()
                row, = self._store.run('SELECT title,snapshot FROM images WHERE id=?', (image_id,))
                destination = self.image_folder(image_id) if folder is None else folder
            with Image.open(io.BytesIO(data)) as source:
                size = _oriented_size(source)
            quote = image_edit.upscale_quote(*size, scale, self.account(token))
            if quote['exceeds_limit'] and not fit_limit:
                return {'status': 'fit_required', 'quote': quote}
            if not quote['affordable']:
                return {'status': 'insufficient', 'quote': quote}
            if quote['total'] > max_cost:
                return {'status': 'approval_required', 'quote': quote}
            if self._generation_queue.cancel_requested(request_id):
                return {'status': 'cancelled'}
            snapshot = json.loads(row['snapshot'])
            image_edit.strip_input_pixels(snapshot)
            width, height = quote['input_width'], quote['input_height']
            payload = dict(image=image_edit.image_png(data, (width, height)),
                           model='nai-diffusion-5-curated', declared_blur_sigma=0)
            if self._generation_queue.cancel_requested(request_id):
                return {'status': 'cancelled'}
            raw = self._request(image_edit.UPSCALE_URL, payload, token)
            suffix = f' · {scale}×放大'
            title = row['title'][:120 - len(suffix)].rstrip() + suffix
            snapshot.update(title=title, upscaled_from=image_id, upscale_scale=scale)
            ids = []
            with zipfile.ZipFile(io.BytesIO(raw)) as archive, self._store.lock:
                for name in archive.namelist():
                    if Path(name).suffix.lower() in ('.png', '.webp'):
                        ids.append(self._store.archive(archive.read(name), title, snapshot,
                                                       folder=destination, parent_id=image_id))
                if not ids:
                    raise ValueError('放大结果中没有图片')
                inherit_workspace_send_filters(self._store, 'image:' + image_id, ids)
            return {'status': 'generated', 'ids': ids, 'folder': destination}

        return self._run_image_tool(token, request_id, execute)

    def _run_image_tool(self, token, request_id, execute):
        result = self._generation_queue.run(token, request_id, execute)
        if result['status'] == 'generated':
            # A balance read failure must not turn a completed charge into a retry.
            try:
                result['account'] = self.account(token)
            except (OSError, RuntimeError, ValueError) as error:
                result['balance_error'] = str(error)
        return result

    def generated_character_sort_options(self, state=None, settings=None, options_ready=True, cleanup_empty=None, auto_organize=None):
        settings = self.character_sort_settings() if settings is None else settings
        from image_naming import validate_character_sort_settings
        settings = validate_character_sort_settings(settings)
        if auto_organize is None:
            auto_organize = self._store.get('generated_auto_organize', False)
        if type(auto_organize) is not bool:
            raise ValueError('生图自动命名整理选项须为布尔值')
        if not settings['auto_generate']:
            return None
        if state is None:
            state = self._ai.workspace_state('image-naming', inherit_preset=False)
            options_ready = True
        if not isinstance(state, dict) or not isinstance(state.get('profiles'), dict):
            raise ValueError('请在 AI 命名 / 角色归档中选择模型')
        pid = state.get('active')
        profile = state['profiles'].get(pid)
        if (not isinstance(pid, str) or not pid or not isinstance(profile, dict)
                or not isinstance(profile.get('model'), str) or not profile['model'].strip()):
            raise ValueError('请在 AI 命名 / 角色归档中选择模型')
        profile_id = profile.get('profile_id') if pid == 'chatgpt' else None
        if pid == 'chatgpt' and (not isinstance(profile_id, str) or not profile_id):
            raise ValueError('请选择命名归档使用的 ChatGPT 账号')
        reasoning = profile['options'] if options_ready else self._ai.model_options(pid, profile['model'], profile_id)['selected']
        return {'selection': {'pid': pid, 'model': profile['model'], 'reasoning': copy.deepcopy(reasoning),
                              'workspace_id': 'image-naming'}, 'mode': settings['mode'], 'profileId': profile_id,
                'autoRenameFolderRole': settings['auto_rename_folder_role'],
                'cleanupEmpty': self._store.cleanup_enabled(cleanup_empty),
                'autoOrganize': auto_organize}

    def _queue_generated_character_sort(self, ids, options):
        from concurrent.futures import Future
        if options is None:
            return []
        submitted = []
        for image_id in dict.fromkeys(ids):
            with self._store.lock:
                job = self._generated_character_sorts.get(image_id)
                if job is None:
                    job = {'image_id': image_id, 'request_id': secrets.token_hex(16),
                           'options': copy.deepcopy(options), 'future': Future(), 'thread': None}
                    self._generated_character_sorts[image_id] = job
                    job['thread'] = threading.Thread(target=self._run_generated_character_sort, args=(job,),
                                                     name='generated-character-sort-' + image_id)
                    job['thread'].start()
                submitted.append({key: copy.deepcopy(job[key]) for key in ('image_id', 'request_id', 'options')})
        return submitted

    def _run_generated_character_sort(self, job):
        from image_processing import ImageActionBusy
        options = job['options']
        try:
            if 'error' in options:
                raise ValueError(options['error'])
            selection = options['selection']
            action = self.ai_organize_image if options.get('autoOrganize') else self.ai_sort_image_by_character
            result = action(selection['pid'], job['image_id'], selection['model'],
                selection['reasoning'], job['request_id'], options['mode'], options['profileId'], 'image:' + job['image_id'], options.get('autoRenameFolderRole', False), options.get('cleanupEmpty', None))
        except Exception as error:
            # The traceback can hold the full image and encoded provider request.
            error.__context__ = error.__cause__ = None
            job['future'].set_exception(error.with_traceback(None))
            if not isinstance(error, ImageActionBusy):
                self._record_character_sort(job['image_id'], {'status': 'error', 'message': str(error),
                    'source_mode': options.get('mode', 'auto'), 'model': options.get('selection', {}).get('model', ''),
                    'request_id': job['request_id']})
        else:
            job['future'].set_result(result)

    def generated_character_sort_result(self, image_id, request_id):
        with self._store.lock:
            job = self._generated_character_sorts[image_id]
            if job['request_id'] != request_id:
                raise ValueError('归档请求不属于这张生成图片')
        return job['future'].result()

    def _wait_generated_character_sorts(self):
        with self._store.lock:
            threads = [job['thread'] for job in self._generated_character_sorts.values()]
        for thread in threads:
            thread.join()

    def generate(self, draft, max_cost=0, send_filter=None, destination=None, request_id=None, source_image_id=None, character_sort=None):
        return self._generate(draft, max_cost, send_filter, destination, request_id, source_image_id, character_sort)

    def _generate(self, draft, max_cost, send_filter, destination, request_id, source_image_id, character_sort, expected_token=None, *, research=False, before_send=None, check_job=None):
        from image_lineage import capture_parent
        edit = image_edit.settings(draft)
        if edit:
            source_image_id = draft['image_edit'].get('source_image_id', source_image_id)
            edit['source_image_id'] = source_image_id
        try:
            parent_id = capture_parent(self._store, source_image_id)
        except ValueError as error:
            from continuous_generation import SourceImageUnavailable
            raise SourceImageUnavailable(str(error)) from error
        character_sort = copy.deepcopy(character_sort)
        draft = copy.deepcopy(draft)
        draft.setdefault('use_coords', False)
        draft.setdefault('precise_references', [])
        if edit and source_image_id and not draft['image_edit'].get('image'):
            with self._store.lock:
                pixels = self._gallery_image_path(source_image_id).read_bytes()
            draft['image_edit']['image'] = base64.b64encode(pixels).decode('ascii')
        send_filter = copy.deepcopy(send_filter)
        if destination is not None and (not isinstance(destination, dict) or set(destination) != {'folder'}
                or destination['folder'] is not None and not isinstance(destination['folder'], str)):
            raise ValueError('生成目标文件夹格式无效')
        folder = (self._workflows.generation_folder(draft) if 'workflow' in draft else
                  destination['folder'] if destination is not None else self._store.get('archive_folder', None))
        if folder is not None:
            self._store.folder_path(folder)
        if research and self._research_closing:
            raise ValueError('软件正在退出，未提交生图')
        request = build_request(draft, send_filter, reference_root=self._store.root)
        if edit:
            draft['image_edit'] = edit
        else:
            draft.pop('image_edit', None)
        if type(max_cost) not in (int, float) or not 0 <= max_cost < math.inf:
            raise ValueError('确认点数须为非负数')
        if 'workflow' in draft and draft.get('advanced_prompts_enabled', True) and draft['workflow']['scene']['locked']:
            context = draft['workflow']
            expected = compose_workflow({'id':context['project_id'], 'name':context['project_name'],
                                         'scenes':[context['scene']]}, context['scene_id'])
            if any(draft[key] != expected[key] for key in ('positive', 'negative', 'characters')):
                raise ValueError('工作流提交内容已变化，请重新载入当前分镜')
        token = self._token()
        if expected_token is not None and token != expected_token:
            raise ValueError('NovelAI 账号已改变，自动研究已停止，请重新确认')
        request_id = request_id or secrets.token_hex(16)

        def check_research():
            if check_job is not None:
                check_job()
            elif self._research_closing:
                raise ValueError('软件正在退出，未提交生图')
            elif self._token() != token:
                raise ValueError('NovelAI 账号已改变，未提交试生成，请重新确认')

        def execute():
            # Re-entered after every queue wait, including a generation-lock retry.
            if research:
                check_research()
            quote = self.quote_cost(dict(draft, count=1), True, token)
            if research:
                check_research()
            if not quote['affordable']:
                return {'status': 'insufficient', 'quote': quote}
            if quote['per_image'] > max_cost:
                return {'status': 'approval_required', 'quote': quote}
            if self._generation_queue.cancel_requested(request_id):
                return {'status': 'cancelled'}
            if before_send is None:
                self.checkpoint(draft, '生成前')
            else:
                before_send(draft)
            if self._generation_queue.cancel_requested(request_id):
                return {'status': 'cancelled'}
            if research:
                check_research()
            raw = self._request('https://image.novelai.net/ai/generate-image', request, token)
            snapshot = copy.deepcopy(draft)
            snapshot['core_layout_version'] = 1
            snapshot['seed'] = request['parameters']['seed']
            snapshot['request'] = copy.deepcopy(request)
            snapshot['request']['parameters'].pop('director_reference_images', None)
            snapshot['request']['parameters'].pop('image', None)
            snapshot['request']['parameters'].pop('mask', None)
            if 'workflow' in snapshot:
                snapshot['workflow']['scene']['parameters'] = {key: copy.deepcopy(snapshot[key]) for key in WORKFLOW_PARAMETERS}
            ids = []
            with self._store.lock:
                # Resolve again at commit, not before waiting for the account queue or network.
                # An in-flight image is archived exactly once, even if its category changed.
                destination_folder = folder
                if research:
                    from image_prompt_reverse import research_folder
                    destination_folder = research_folder(self._store, folder)
                with zipfile.ZipFile(io.BytesIO(raw)) as archive:
                    for name in archive.namelist():
                        if Path(name).suffix.lower() in ('.png', '.webp'):
                            title = draft['title'].strip() or ' · '.join(c['name'] for c in draft['characters']) or time.strftime('%m-%d %H:%M')
                            data = archive.read(name)
                            if research and self._store.run('SELECT id FROM images WHERE id=?', (hashlib.sha256(data).hexdigest(),)):
                                # A fixed seed can reproduce an existing file. Do not let normal import dedup move it.
                                unique = dict(snapshot, research_trial_id=secrets.token_hex(16))
                                data = image_with_snapshot(data, unique, read_metadata(data)[0], title)
                            ids.append(self._store.archive(data, title, snapshot, folder=destination_folder, parent_id=parent_id))
                if not ids:
                    raise ValueError('返回结果中没有图片')
                if source_image_id:
                    inherit_workspace_send_filters(self._store, 'image:' + source_image_id, ids)
                if 'workflow' in draft:
                    self._workflows.attach(draft['workflow']['project_id'], draft['workflow']['scene_id'], ids)
            if research:
                return {'status': 'generated', 'ids': ids, 'folder': destination_folder, 'character_sorts': []}
            try:
                sorts = self._queue_generated_character_sort(ids, character_sort)
            except Exception as error:
                return {'status': 'generated', 'ids': ids, 'character_sorts': [], 'character_sort_error': str(error)}
            return {'status': 'generated', 'ids': ids, 'character_sorts': sorts}
        return self._generation_queue.run(token, request_id, execute)




class QuickTagBridge:
    """法典窗口仅暴露导入、收藏、来源、词条读取、送到画稿或追加到助手草稿，不允许自动发送。"""

    def __init__(self, api):
        self._api = api

    def save_artist(self, image_url):
        return self._api._quicktag_save(image_url)

    def import_entry(self, image_url):
        return self._api._quicktag_import(image_url)

    def entry_data(self, image_url):
        return self._api._quicktag_entry(image_url)

    def saved_sources(self):
        return self._api._artist_styles().sources()

    def send_ai(self, image_url):
        return self._api._quicktag_send(image_url, to_ai=True)

    def send_entry(self, image_url):
        return self._api._quicktag_send(image_url)


def live_ui_dir():
    """使用当前源码或已打包程序随附的 ui 目录，避免误读外层旧版 source\\ui。"""
    return Path(__file__).parent / 'ui'


def render_ui_html(ui: Path | None = None) -> str:
    """按 ui-manifest.json 组装单页 UI HTML。"""
    ui_dir = ui or live_ui_dir()
    order = json.loads((ui_dir / 'ui-manifest.json').read_text(encoding='utf-8'))
    html = (ui_dir / 'index.html').read_text(encoding='utf-8')
    html = html.replace('/* APP_CSS */', '\n'.join((ui_dir / name).read_text(encoding='utf-8') for name in order['styles']))
    for marker, name in order['scripts']:
        html = html.replace('// ' + marker, (ui_dir / name).read_text(encoding='utf-8'))
    return html


def _mobile_icons():
    """Render a desk-and-picture glyph without bundling a desktop icon or local artwork."""
    from PIL import ImageDraw

    icon = Image.new('RGBA', (512, 512))
    draw = ImageDraw.Draw(icon)
    draw.rounded_rectangle((0, 0, 511, 511), radius=112, fill='#24201b')
    draw.rounded_rectangle((78, 98, 434, 360), radius=36, outline='#edca91', width=22)
    draw.ellipse((288, 156, 350, 218), fill='#edca91')
    draw.polygon([(132, 304), (213, 188), (286, 272), (330, 245), (380, 304)], fill='#edca91')
    draw.rounded_rectangle((150, 390, 362, 414), radius=12, fill='#edca91')
    icons = {}
    for size in (192, 512):
        output = io.BytesIO()
        icon.resize((size, size), Image.Resampling.LANCZOS).save(output, 'PNG')
        icons[size] = output.getvalue()
    return icons


def _start_ui_server(payload: bytes, api=None):
    """通过本机回环 HTTP 提供组装后的 UI，规避 WebView2 NavigateToString 体积上限导致白屏卡死。"""
    drag_token = secrets.token_urlsafe(16)
    gzip_payload = gzip.compress(payload, compresslevel=6)

    class UiHandler(BaseHTTPRequestHandler):
        def _send_meta(self, status: int, content_type: str = '', length: int = 0, filename='', *, compressed=None):
            self.send_response(status)
            if content_type:
                self.send_header('Content-Type', content_type)
            self.send_header('Content-Length', str(length))
            self.send_header('Cache-Control', 'no-store')
            if compressed is not None:
                self.send_header('Vary', 'Accept-Encoding')
                if compressed:
                    self.send_header('Content-Encoding', 'gzip')
            if filename:
                fallback = filename if filename.isascii() else 'image.png'
                self.send_header('Content-Disposition',
                                 f'attachment; filename="{fallback}"; filename*=UTF-8\'\'{urllib.parse.quote(filename)}')
            self.send_header('Connection', 'close')
            self.end_headers()

        def _export_drag(self, path):
            parts = path.split('/')
            if not secrets.compare_digest(parts[2].encode(), drag_token.encode()):
                return self._send_meta(403)
            if len(parts) != 5:
                return self._send_meta(400)
            name = urllib.parse.unquote(parts[4])
            if (not re.fullmatch(r'[^\\/:*?"<>|\x00-\x1f\x7f]{1,160}\.png', name, re.I)
                    or name.startswith('.') or RESERVED_FOLDER.fullmatch(name)):
                return self._send_meta(400)
            try:
                # The name is a download hint only; resolve the ID via the live library.
                with api._store.lock:
                    data = api._export_png_path(parts[3]).read_bytes()
            except (ValueError, OSError):
                return self._send_meta(404)
            self._send_meta(200, 'image/png', len(data), name)
            self.wfile.write(data)

        def _dispatch(self, send_body: bool):
            path = self.path.split('?', 1)[0]
            if path in ('/', '/index.html'):
                accepted = self.headers.get('Accept-Encoding', '')
                compressed = any(re.fullmatch(r'gzip(?:\s*;\s*q\s*=\s*(?:1(?:\.0*)?|0\.\d*[1-9]\d*))?',
                                              item.strip(), re.I) for item in accepted.split(','))
                body = gzip_payload if compressed else payload
                self._send_meta(200, 'text/html; charset=utf-8', len(body), compressed=compressed)
                if send_body:
                    self.wfile.write(body)
            elif send_body and api is not None and path.startswith('/export-drag/'):
                self._export_drag(path)
            else:
                self._send_meta(404)

        def do_HEAD(self):
            self._dispatch(False)

        def do_GET(self):
            self._dispatch(True)

        def log_message(self, format, *args):
            return

    server = ThreadingHTTPServer(('127.0.0.1', 0), UiHandler)
    server.daemon_threads = True
    if api is not None:
        api._drag_export_base = f'http://127.0.0.1:{server.server_address[1]}/export-drag/{drag_token}'
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server, f'http://127.0.0.1:{server.server_address[1]}/'


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--data-dir', type=Path)
    parser.add_argument('--debug', action='store_true')
    args = parser.parse_args()
    data = args.data_dir or DEFAULT_DATA_DIR
    api = Api(data)
    import webview
    payload = render_ui_html().encode('utf-8')
    ui_server, ui_url = _start_ui_server(payload, api)
    title = APP_TITLES[api._store.get('ui_language', 'zh-CN')]
    api._window = webview.create_window(title, url=ui_url, js_api=api,
                                        width=1440, height=900, min_size=(1080, 720),
                                        background_color='#f3f1ec', text_select=True)
    closing = False
    def finish_close():
        nonlocal closing
        from ai_providers import wait_for_codex
        api._research_closing = True
        # Do not permanently close the generation queue on a failed final save.
        try:
            saved = api._window.evaluate_js("""
                typeof draft === 'undefined' ? true : Promise.all([flush(), promptPreferenceWrite]).then(([result]) => {
                    if (result === false) throw Error('画稿尚未保存');
                    return true;
                }).catch(error => {reportSaveFailure(error); return false;})
            """)
        except Exception:
            api._research_closing = closing = False
            raise
        if saved is False:
            api._research_closing = closing = False
            return
        api.stop_mobile_server()
        for job in tuple(api._research_jobs.values()):
            job.stopped = True
        api._generation_queue.close()
        api._generation_queue.wait_idle()
        api._wait_generated_character_sorts()
        wait_for_codex()
        api._window.events.closing -= save_on_close
        api.close()
        api._window.destroy()
    def save_on_close():
        nonlocal closing
        if not closing:
            closing = True
            threading.Thread(target=finish_close).start()
        return False
    api._window.events.closing += save_on_close
    try:
        webview.start(gui='edgechromium', debug=args.debug, private_mode=True)
    finally:
        ui_server.shutdown()
        ui_server.server_close()


if __name__ == '__main__':
    main()
