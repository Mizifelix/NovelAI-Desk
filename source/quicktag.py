"""法典图鉴（novelai.quicktagcloud.com）对接：按例图地址查出画师串并下载例图。

只读取站点公开发布的数据与图片；数据按发布版本缓存在 data/quicktag-cache。
"""
import json
import re
import threading
import time
import urllib.request
from pathlib import PurePosixPath
from urllib.parse import urljoin, urlsplit
from prompt_bundle import artist_tags, prompt_bundle

from network_transport import open_response
from artist_sections import classify_entry, V5_CODEXES

SITE_URL = 'https://novelai.quicktagcloud.com/?c=artist_nai5_personal'
ASSET_BASE = 'https://assets.quicktagcloud.com'
IMAGE_RE = re.compile(r'^https://assets\.quicktagcloud\.com/(?P<kind>images|cards|originals)/(?P<codex>[A-Za-z0-9_-]{1,80})/(?P<filename>[A-Za-z0-9_.-]{1,160}\.(?:jpe?g|png|webp))(?:\?[^#\s]*)?$')
COMMUNITY_RE = re.compile(r'^https://(?:(?:novelai-strings\.quicktagcloud\.com/community/(?:img|protected-img)|novelai\.quicktagcloud\.com/r2/community/(?:img|protected-img))/[A-Za-z0-9_-]+/[A-Za-z0-9_.-]+\.(?:jpe?g|png|webp)|pub-a66b6b5ffa0d44a89eb7dd6fa1070b58\.r2\.dev/images/strings/[A-Za-z0-9_.-]+\.(?:jpe?g|png|webp))(?:\?[^#\s]*)?$')
EXTERNAL_BASE = 'https://prompt-vault-gallery.pages.dev'
EXTERNAL_RE = re.compile(r'^https://prompt-vault-gallery\.pages\.dev/images/[A-Za-z0-9_-]{1,160}\.(?:jpe?g|png|webp)(?:\?[^#\s]*)?$')
# These image directories now contain entries split across the published catalogs.
MOVED_ASSET_CATALOGS = {
    'mengshen_pack': ('artist_nai45_personal',),
    'nai5_community_pack': ('nai45_community_pack',),
}
POINTER_TTL = 1800
MAX_JSON = 120 * 1024 * 1024
MAX_IMAGE = 40 * 1024 * 1024


def _get(url, limit, timeout=60):
    request = urllib.request.Request(url, headers={'User-Agent': 'NovelAI-Desk/2', 'Accept': '*/*'})
    with open_response(request, timeout) as response:
        data = response.read(limit + 1)
    if len(data) > limit:
        raise ValueError('法典图鉴返回的数据过大')
    return data


_V45 = re.compile(r'(?:novelai|nai|version|v)[\s_-]*(?:diffusion[\s_-]*)?4[._\s-]*5(?!\d)|(?<![\d.])4[._-]5(?!\d)', re.I)


def is_v45(*values):
    return any(_V45.search(str(value)) for value in values if value)


def fit_study_thumbnail(sample, budget):
    """Fit a copy of a website preview into this round's share. Never modify the cached original."""
    if sample['size'] <= budget:
        return sample
    import base64
    import io
    from PIL import Image
    from ai_attachments import decode_attachment
    with Image.open(io.BytesIO(base64.b64decode(sample['data'], validate=True))) as source:
        preview = source.convert('RGB')
        while True:
            out = io.BytesIO()
            preview.save(out, format='JPEG', quality=88, optimize=True)
            size = out.tell()
            edge = max(preview.size)
            if size <= budget or edge <= 128:
                break
            side = max(128, int(edge * (budget / size) ** .5 * .96))
            preview.thumbnail((side, side), Image.Resampling.LANCZOS)
    return decode_attachment('style.jpg', out.getvalue()) if size < sample['size'] else sample


def parse_image_url(url):
    if isinstance(url, str) and EXTERNAL_RE.fullmatch(url):
        return 'external', url.split('?', 1)[0]
    if isinstance(url, str) and COMMUNITY_RE.fullmatch(url):
        return 'community', url.split('?', 1)[0]
    match = IMAGE_RE.match(url if isinstance(url, str) else '')
    if not match:
        raise ValueError('不是法典图鉴的例图地址')
    key = (match['kind'] + '/' if match['kind'] != 'images' else '') + match['filename']
    return match['codex'], key


def _source_key(entry, image, codex, url=''):
    path = image.get('saved_path', image['path']).split('?', 1)[0]
    if codex == 'community':
        # The two community hosts, protected/public endpoints and original/preview
        # suffixes identify the same upload. Keep the containing album, not just the stem.
        album = re.sub(r'^/(?:r2/)?community/(?:protected-)?img/|^/images/', '', urlsplit(path).path)
        return 'community:' + re.sub(r'(?:\.(?:preview-q80|orig))?\.(?:webp|png|jpe?g)$', '', album, flags=re.I)
    if codex == 'external' or EXTERNAL_RE.fullmatch(url):
        return 'external:' + urlsplit(urljoin(EXTERNAL_BASE + '/', path)).path.lstrip('/')
    return 'codex:' + (entry.get('assetCodexId') or codex) + '/' + path


def _source_restricted(entry, image, codex, section):
    return (section['category'] in ('v5_adult', 'v5_r18g')
            or codex == 'external' or 'r18' in codex.lower() or 'r18' in (entry.get('assetCodexId') or '').lower()
            or '/protected-img/' in image['path'] or '/protected-img/' in (image.get('original') or '')
            or any(record.get('nsfw') or any(str(record.get(k, '')).casefold() in
                   ('r18', 'r18g', 'nsfw', 'restricted', 'adult') for k in ('rating', 'level'))
                   for record in (entry, image)))


def _image_positive(entry, image):
    # An explicit empty field belongs to this image. Only absent keys inherit the cover.
    value = image.get('rawTag', image.get('prompt', entry.get('tags', entry.get('prompt'))))
    return '' if value is None else str(value)


def ai_example_copy(data):
    """Decode a site download once, then encode only oriented pixels, never the original metadata."""
    import io
    from PIL import Image, ImageOps
    from ai_attachments import MAX_BYTES
    with Image.open(io.BytesIO(data)) as source:
        if source.width * source.height > 40_000_000:
            raise ValueError('法典例图超过 4000 万像素')
        source.thumbnail((2048, 2048), Image.Resampling.LANCZOS)
        rgba = ImageOps.exif_transpose(source).convert('RGBA')
        clean = Image.new('RGB', rgba.size, 'white')
        clean.paste(rgba, mask=rgba.getchannel('A'))
        output = io.BytesIO()
        clean.save(output, format='JPEG', quality=90)
    if output.tell() > MAX_BYTES:
        raise ValueError('压缩后的例图超过 20 MB')
    return output.getvalue()


class QuickTagCatalog:
    def __init__(self, data_root):
        self.cache = data_root / 'quicktag-cache'
        self.lock = threading.RLock()
        self.pointer = None
        self.pointer_time = 0
        self.indexes = {}
        self.study_thumbnails = {}
        self.community_index = None
        self.community_time = 0
        self.external_index = None
        self.external_time = 0

    def _community_index(self):
        if self.community_index is not None and time.time() - self.community_time < 30:
            return self.community_index
        data = json.loads(_get('https://novelai.quicktagcloud.com/api/community', MAX_JSON))
        if not isinstance(data, dict) or not isinstance(data.get('entries'), list):
            raise ValueError('社区绘集数据格式不正确')
        index = {}
        for source in data['entries']:
            if source.get('status') not in (None, 'approved'):
                continue
            rating = str(source.get('rating') or source.get('level') or '').lower()
            entry = {**source, 'tags': source.get('prompt', ''), 'note': source.get('comment', ''),
                     'path': source['category'] if isinstance(source.get('category'), list) else [source.get('category', '')],
                     'rating': 'r18g' if rating == 'r18g' else 'nsfw' if source.get('nsfw') or rating in ('r18', 'nsfw', 'restricted', 'adult') else 'safe'}
            for value in source.get('images', []):
                item = {'file': value} if isinstance(value, str) else value
                raw = item.get('file', '')
                path = urljoin('https://novelai.quicktagcloud.com/', raw) if raw.startswith(('/', 'https://')) else 'https://pub-a66b6b5ffa0d44a89eb7dd6fa1070b58.r2.dev/images/strings/' + raw
                if not COMMUNITY_RE.fullmatch(path):
                    continue
                image = {**item, 'path': path.split('?', 1)[0]}
                index[image['path']] = (entry, image)
                original = urljoin('https://novelai.quicktagcloud.com/', item.get('original') or '')
                if COMMUNITY_RE.fullmatch(original):
                    index[original.split('?', 1)[0]] = (entry, image)
        self.community_index = index
        self.community_time = time.time()
        return index

    def _external_index(self):
        if self.external_index is not None and time.time() - self.external_time < 30:
            return self.external_index
        data = json.loads(_get(EXTERNAL_BASE + '/data/prompt-vault.json', MAX_JSON))
        if not isinstance(data, dict) or not isinstance(data.get('entries'), list):
            raise ValueError('外部法典词条格式不正确')
        index = {}
        for entry in data['entries']:
            images = entry.get('images') or ([{'path': entry['image']}] if entry.get('image') else [])
            for image in images:
                url = urljoin(EXTERNAL_BASE + '/', image['path'])
                if not EXTERNAL_RE.fullmatch(url):
                    raise ValueError('外部法典返回了未授权的例图地址')
                index[url.split('?', 1)[0]] = (entry, image)
        self.external_index = index
        self.external_time = time.time()
        return index

    def _release(self):
        if self.pointer is None or time.time() - self.pointer_time > POINTER_TTL:
            pointer = json.loads(_get(ASSET_BASE + '/data/v2/current.json', 1024 * 1024))
            manifest = pointer.get('manifest')
            if not isinstance(manifest, str) or not re.fullmatch(r'data/v2/releases/[A-Za-z0-9_-]+/manifest\.json', manifest):
                raise ValueError('法典图鉴数据版本格式不正确')
            root = ASSET_BASE + '/' + str(PurePosixPath(manifest).parent)
            codexes = json.loads(_get(root + '/codexes.json', 1024 * 1024))
            if not isinstance(codexes, list):
                raise ValueError('法典图鉴目录格式不正确')
            aliases = {}
            for codex in codexes:
                ids = [codex['id'], *codex.get('aliases', [])]
                if any(not isinstance(value, str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,80}', value) for value in ids):
                    raise ValueError('法典图鉴目录编号格式不正确')
                aliases.update({value: codex['id'] for value in ids})
            self.indexes.clear()
            self.study_thumbnails.clear()
            self.pointer = {'release': pointer['release'], 'root': root, 'aliases': aliases, 'catalogs': codexes}
            self.pointer_time = time.time()
        return self.pointer

    def study_catalogs(self):
        # The release contains canonical IDs and aliases for moved packs. Load each real index once.
        with self.lock:
            rows = self._release()['catalogs']
            ids = dict.fromkeys(c['id'] for c in rows if not is_v45(
                c['id'], c.get('name'), c.get('label'), c.get('title'), c.get('model'), c.get('version')))
            ids['community'] = None
            return tuple(ids)

    def _index(self, codex):
        if codex == 'community':
            return self._community_index()
        release = self._release()
        data_codex = release['aliases'].get(codex, codex)
        key = (release['release'], codex)
        if key in self.indexes:
            return self.indexes[key]
        folder = self.cache / release['release']
        path = folder / (data_codex + '.json')
        if path.is_file():
            raw = path.read_bytes()
        else:
            raw = _get(release['root'] + '/' + data_codex + '.json', MAX_JSON, timeout=180)
            folder.mkdir(parents=True, exist_ok=True)
            temporary = path.with_name(path.name + '.new')
            temporary.write_bytes(raw)
            temporary.replace(path)
            for old in self.cache.iterdir():
                if old.is_dir() and old.name != release['release']:
                    for item in old.iterdir():
                        item.unlink(missing_ok=True)
                    old.rmdir()
        data = json.loads(raw)
        entries = data.get('entries') if isinstance(data, dict) else None
        if not isinstance(entries, list):
            raise ValueError('法典图鉴词条格式不正确')
        index = {}
        catalog_paths, ambiguous = {}, set()
        for entry in entries:
            if not isinstance(entry, dict):
                continue
            if codex != data_codex and (entry.get('assetCodexId') or data_codex) != codex:
                continue
            images = entry.get('images') or ([{'path': entry['image']}] if entry.get('image') else [])
            for image in images:
                if isinstance(image, dict) and isinstance(image.get('path'), str):
                    asset = entry.get('assetCodexId') or data_codex
                    index[asset + '/' + image['path']] = (entry, image)
                    index['cards/' + asset + '/' + str(PurePosixPath(image['path']).with_suffix('.webp'))] = (entry, image)
                    original = image.get('original') or (entry.get('original') if image['path'] == entry.get('image') else None)
                    if original:
                        index['originals/' + asset + '/' + original] = (entry, image)
                    if codex == data_codex and asset != data_codex:
                        for prefix, name in (('', image['path']), ('cards/', str(PurePosixPath(image['path']).with_suffix('.webp'))), ('originals/', original)):
                            if not name:
                                continue
                            catalog_path = prefix + data_codex + '/' + name
                            if catalog_path in catalog_paths:
                                ambiguous.add(catalog_path)
                            catalog_paths[catalog_path] = (entry, image)
        for catalog_path, value in catalog_paths.items():
            if catalog_path not in ambiguous:
                index.setdefault(catalog_path, value)
        self.indexes[key] = index
        return index

    def _find(self, url):
        asset, filename = parse_image_url(url)
        with self.lock:
            if asset in ('community', 'external'):
                index = self._community_index() if asset == 'community' else self._external_index()
                found = index.get(filename)
                if not found and asset == 'community':
                    # The gallery and API may use different public URL variants for one upload.
                    key = _source_key({}, {'path': filename}, asset)
                    candidates = {item[1]['path']: item for path, item in index.items()
                                  if _source_key({}, {'path': path}, asset) == key}
                    if len(candidates) == 1:
                        found = next(iter(candidates.values()))
                return (*found, 'community' if asset == 'community' else 'mengshen_r18') if found else None
            if filename.startswith(('cards/', 'originals/')):
                kind, name = filename.split('/', 1)
                key = kind + '/' + asset + '/' + name
            else:
                key = asset + '/' + filename
            for catalog in (asset, *MOVED_ASSET_CATALOGS.get(asset, ())):
                found = self._index(catalog).get(key)
                if found is not None:
                    return (*found, self._release()['aliases'].get(catalog, catalog))
        return None

    def lookup(self, url):
        found = self._find(url)
        if found is None:
            raise ValueError('在法典图鉴数据里找不到这张例图，可能是网站刚更新，请稍后再试')
        entry, image, codex = found
        text = self._entry_data(entry, image, codex, url)['positive'].strip()
        if not text:
            raise ValueError('这张例图没有画师串')
        name = str(entry.get('styleArtistTitle') or entry.get('title') or '').strip()
        return {'text': text, 'name': name[:80], 'group': str(entry.get('styleGroupName') or ''),
                'source_key': _source_key(entry, image, codex, url),
                'codex': codex, 'filename': image['path'], 'section': classify_entry(codex, entry)}

    def entry(self, url):
        found = self._find(url)
        if found is None:
            raise ValueError('在法典图鉴数据里找不到这张例图，可能已下架或网站刚更新，请刷新后再试')
        return self._entry_data(*found, url)

    def _entry_data(self, entry, image, codex, url):
        text = lambda value: '' if value is None else str(value)
        character_prompts = image.get('characterPrompts', entry.get('characterPrompts')) or []
        if not isinstance(character_prompts, list):
            raise ValueError('法典图鉴角色提示词须为列表')
        characters = []
        for index, item in enumerate(character_prompts):
            if not isinstance(item, dict):
                raise ValueError('法典图鉴角色提示词格式不正确')
            characters.append({'name': text(item.get('label') or item.get('name')) or '角色 ' + str(index + 1),
                               'positive': text(item.get('prompt', item.get('positive'))), 'negative': text(item.get('negative'))})
        path = entry.get('stylePath') or entry.get('path') or []
        section = classify_entry(codex, entry)
        if codex == 'community' and re.search(r'(?:nai|novelai)[ -]*(?:v5\b|diffusion-5\b)', text(image.get('model') or entry.get('model')), re.I):
            section = {**classify_entry('nai5_community_pack', entry), 'source_codex': 'community'}
        bundle = prompt_bundle({'positive': _image_positive(entry, image),
                                'negative': text(image.get('negative', entry.get('negative'))),
                                'characters': characters})
        return {**bundle, 'id': text(entry.get('id')), 'title': text(entry.get('styleArtistTitle') or entry.get('title')),
                'source_key': _source_key(entry, image, codex, url),
                'source_restricted': _source_restricted(entry, image, codex, section),
                'path': ' › '.join(str(part) for part in path if part) if isinstance(path, list) else '',
                'note': text(entry.get('note'))[:4000], 'codex': codex, 'filename': image['path'],
                'source_url': url, 'section': section}

    def _prompt_examples(self):
        # Use immutable release files without building image indexes or evicting other releases.
        with self.lock:
            release = self._release()
        folder = self.cache / PurePosixPath(release['root']).name
        for catalog in release['catalogs']:
            code = catalog['id']
            path = folder / (code + '.json')
            raw = path.read_bytes() if path.is_file() else _get(release['root'] + '/' + code + '.json', MAX_JSON, timeout=180)
            entries = json.loads(raw).get('entries')
            if not isinstance(entries, list):
                raise ValueError('法典图鉴词条格式不正确')
            for entry in entries:
                images = entry.get('images') or ([{'path': entry['image']}] if entry.get('image') else [])
                for image in images:
                    yield entry, image, code
        for code, read_index in [('community', self._community_index), ('external', self._external_index)]:
            with self.lock:
                index = read_index()
            for url, (entry, image) in index.items():
                yield entry, {**image, 'path': url, 'saved_path': image['path']}, code

    def match_saved_prompts(self, items, *, identities=None):
        sources, texts, matches = {}, {}, {}
        for item in items:
            source = (item.get('source_key') or item.get('source', '')).split('?', 1)[0]
            if COMMUNITY_RE.fullmatch(source):
                source = _source_key({}, {'path': source}, 'community')
            if source:
                sources.setdefault(source, []).append(item['id'])
            else:
                texts.setdefault(item['text'].strip(), []).append(item['id'])
        for entry, image, code in self._prompt_examples():
            path = image['path']
            key = _source_key(entry, image, code)
            aliases = {key, path, image.get('saved_path', path), PurePosixPath(path).name}
            if code == 'community':
                aliases.add(_source_key(entry, {'path': path}, code))
            elif code != 'external':
                asset = entry.get('assetCodexId') or code
                aliases.add(f'{ASSET_BASE}/images/{asset}/{path}')
                aliases.add(f'{ASSET_BASE}/cards/{asset}/{PurePosixPath(path).with_suffix(".webp")}')
                original = image.get('original') or (entry.get('original') if path == entry.get('image') else None)
                if original:
                    aliases.add(f'{ASSET_BASE}/originals/{asset}/{original}')
            targets = {sid: 3 for alias in aliases for sid in sources.get(alias, ())}
            if texts:
                positive = _image_positive(entry, image).strip()
                if 'artist' in positive.lower():
                    targets.update(dict.fromkeys(texts.get(artist_tags(positive), ()), 1))
                targets.update(dict.fromkeys(texts.get(positive, ()), 2))
            if not targets:
                continue
            data = self._entry_data(entry, image, code, '')
            bundle = prompt_bundle(data)
            for sid, rank in targets.items():
                best, previous, old_key, _ = matches.get(sid, (0, None, None, None))
                if rank > best:
                    matches[sid] = rank, bundle, key, data
                elif rank == best and (previous != bundle or rank == 3 and old_key != key):
                    # A bare filename is not an identity, even if both images share identical tags.
                    matches[sid] = rank, None, None, None
        if identities is not None:
            for sid, (rank, bundle, key, data) in matches.items():
                if rank == 3 and bundle:
                    identities[sid] = {field: data[field] for field in ('source_key', 'source_restricted', 'section')}
                elif bundle and data['source_restricted']:
                    identities[sid] = {'source_restricted': True}
        return {sid: (('artist', 'text', 'source')[rank - 1] if bundle else 'ambiguous', bundle)
                for sid, (rank, bundle, _, _) in matches.items()}

    def classify_saved(self, items):
        # Resolve old filenames against all packs, not just the four V5 sections.
        if not items:
            return {}
        identities, by_text = {}, {}
        linked = [i for i in items if i.get('source_key') or i.get('source')]
        resolved = self.match_saved_prompts(linked, identities=identities) if linked else {}
        wanted_text = {item['text'].strip() for item in items if not (item.get('source_key') or item.get('source'))}
        if wanted_text:
            for codex in V5_CODEXES:
                with self.lock:
                    index = self._index(codex)
                for entry, image in index.values():
                    section = classify_entry(codex, entry)
                    text = _image_positive(entry, image).strip()
                    if text in wanted_text:
                        by_text.setdefault(text, []).append(section)
        result = {}
        legacy_prefixes = ('artist_nai45_', 'artist_300_', 'suozhang-', 'suozhang_r18-',
                           'codex_6e699406-', 'kisegaeningyou-', 'nai45_community_', 'mengshen_pack-')
        for item in items:
            if item['id'] in identities:
                result[item['id']] = identities[item['id']]['section']
                continue
            source = PurePosixPath(item.get('source', '')).name.split('?')[0]
            matches = [] if source or item.get('source_key') else by_text.get(item['text'].strip(), [])
            if matches and len({m['category'] for m in matches}) == 1:
                result[item['id']] = matches[0]
            else:
                legacy = item['id'] not in resolved and source.startswith(legacy_prefixes)
                result[item['id']] = {'category': 'legacy' if legacy else 'pending', 'mode': 'auto'}
        return result

    def study_thumbnail(self, url):
        import io
        from PIL import Image, ImageOps
        from ai_attachments import decode_attachment

        with self.lock:
            if url in self.study_thumbnails:
                return self.study_thumbnails[url]
        data = self.fetch_image(url)
        with Image.open(io.BytesIO(data)) as source:
            if source.width * source.height > 40_000_000:
                raise ValueError('法典例图超过 4000 万像素')
            source.thumbnail((448, 448), Image.Resampling.LANCZOS)
            rgba = ImageOps.exif_transpose(source).convert('RGBA')
            clean = Image.new('RGB', rgba.size, 'white')
            clean.paste(rgba, mask=rgba.getchannel('A'))
            output = io.BytesIO()
            clean.save(output, format='PNG')
        sample = decode_attachment('style.png', output.getvalue())
        with self.lock:
            self.study_thumbnails[url] = sample
            if len(self.study_thumbnails) > 16:
                self.study_thumbnails.pop(next(iter(self.study_thumbnails)))
        return sample

    def fetch_image(self, url):
        found = self._find(url)
        if found is None:
            raise ValueError('例图已下架或没有公开来源，请刷新法典后再试')
        entry, image, codex = found
        if codex == 'community':
            url = image['path']
        elif EXTERNAL_RE.fullmatch(url):
            url = urljoin(EXTERNAL_BASE + '/', image['path'])
        else:
            url = ASSET_BASE + '/images/' + (entry.get('assetCodexId') or codex) + '/' + image['path']
        parse_image_url(url)
        return _get(url, MAX_IMAGE)


# 注入法典图鉴页面：完整导入 App / 完整填入 AI / 分区填入 / 仅复制文本；快捷键 S / D
INJECT_JS = r"""
(()=>{
if(window.__naiDeskArtist)return;window.__naiDeskArtist=true;
const RE=/^https:\/\/(?:assets\.quicktagcloud\.com\/(?:images|cards|originals)\/[A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+|(?:novelai-strings\.quicktagcloud\.com\/community\/(?:img|protected-img)|novelai\.quicktagcloud\.com\/r2\/community\/(?:img|protected-img))\/[A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+|prompt-vault-gallery\.pages\.dev\/images\/[A-Za-z0-9_-]+|pub-a66b6b5ffa0d44a89eb7dd6fa1070b58\.r2\.dev\/images\/strings\/[A-Za-z0-9_.-]+)\.(?:jpe?g|png|webp)(?:\?|$)/;
const css=document.createElement('style');css.textContent=`
#naiDeskBar{position:fixed;z-index:2147483646;display:none;gap:6px;max-width:calc(100vw - 12px);flex-wrap:wrap}
#naiDeskBar button{display:inline-flex;align-items:center;gap:4px;padding:7px 11px;border:0;border-radius:999px;background:#2c2822;color:#fbf6ec;font:600 12.5px/1 system-ui,'Microsoft YaHei UI',sans-serif;box-shadow:0 6px 18px rgba(0,0,0,.35);cursor:pointer;transition:background .15s,transform .1s;white-space:nowrap}
#naiDeskBar button:hover{background:#e04a23}#naiDeskBar button:active{transform:translateY(1px)}#naiDeskBar button.saved{background:#2f8a5f}#naiDeskBar button.busy{opacity:.75;cursor:progress}
#naiDeskBar kbd{font:600 10px/1 system-ui;opacity:.6;border:1px solid rgba(255,255,255,.35);border-radius:4px;padding:2px 4px}
#naiDeskToast{position:fixed;z-index:2147483647;left:50%;bottom:28px;transform:translateX(-50%);max-width:min(560px,90vw);padding:10px 16px;border-radius:10px;background:rgba(44,40,34,.96);color:#fbf6ec;font:500 13px/1.5 system-ui,'Microsoft YaHei UI',sans-serif;box-shadow:0 12px 30px rgba(0,0,0,.4);display:none;white-space:pre-line}
#naiDeskToast.error{background:rgba(143,47,31,.96)}`;
document.documentElement.append(css);
const bar=document.createElement('div');bar.id='naiDeskBar';
const artistBtn=document.createElement('button');artistBtn.type='button';artistBtn.id='naiDeskSave';
const sendBtn=document.createElement('button');sendBtn.type='button';sendBtn.id='naiDeskSend';
const copyBtn=document.createElement('button');copyBtn.type='button';copyBtn.id='naiDeskCopy';
artistBtn.title='完整保存提示词、全部角色和例图到 App，不切换窗口';
copyBtn.title='只复制完整提示词文本到剪贴板，不保存到 App';
const aiBtn=document.createElement('button');aiBtn.type='button';aiBtn.id='naiDeskAI';
aiBtn.title='添加画面正负面、全部角色正负面及可用例图到 AI 引用资料卡，不自动发送';
bar.append(aiBtn,artistBtn,sendBtn,copyBtn);document.documentElement.append(bar);
const toast=document.createElement('div');toast.id='naiDeskToast';document.documentElement.append(toast);
let current=null,saved=new Set(),timer=0,busy='';
const sourceKeys=new Map();
const imageUrl=()=>current&&(current.currentSrc||current.src);
const api=()=>window.pywebview&&window.pywebview.api;
const show=(text,error)=>{toast.textContent=text;toast.className=error?'error':'';toast.style.display='block';clearTimeout(timer);timer=setTimeout(()=>toast.style.display='none',error?5000:2600);};
const label=()=>{const has=current&&saved.has(sourceKeys.get(imageUrl()));
  aiBtn.textContent=busy==='ai'?'例图仍在读取…':'完整填入 AI';
  copyBtn.textContent=busy==='copy'?'复制中…':'仅复制文本';
  artistBtn.innerHTML=busy==='artist'?'保存中…':has?'✓ 已保存 <kbd>S</kbd>':'＋ 保存到 App <kbd>S</kbd>';artistBtn.classList.toggle('saved',!!has&&busy!=='artist');artistBtn.classList.toggle('busy',busy==='artist');
  sendBtn.innerHTML=busy==='send'?'发送中…':'→ 分区填入 App <kbd>D</kbd>';sendBtn.classList.toggle('busy',busy==='send');};
const identify=async()=>{
  const src=imageUrl(),a=api();
  if(!src||!a||!saved.size||sourceKeys.has(src))return;
  sourceKeys.set(src,null);
  try{sourceKeys.set(src,(await a.entry_data(src)).source_key);label();}
  catch(error){sourceKeys.delete(src);console.warn('无法核对法典收藏',error);}
};
const refresh=()=>{const a=api();if(a&&a.saved_sources)a.saved_sources().then(list=>{saved=new Set(list);label();identify();}).catch(error=>console.warn('无法刷新法典收藏',error));};
const place=()=>{if(!current||!current.isConnected){bar.style.display='none';return;}const r=current.getBoundingClientRect();if(r.width<60||r.height<60||r.bottom<0||r.top>innerHeight){bar.style.display='none';return;}bar.style.left=Math.max(6,r.left+8)+'px';bar.style.top=Math.max(6,r.top+8)+'px';bar.style.display='flex';label();bar.style.left=Math.max(6,Math.min(r.left+8,innerWidth-bar.offsetWidth-6))+'px';};
const imageAt=(x,y)=>{for(const el of document.elementsFromPoint(x,y)){if(bar.contains(el))return current;if(el.tagName==='IMG'&&RE.test(el.currentSrc||el.src))return el;}return null;};
let frame=0;
document.addEventListener('mousemove',e=>{if(frame)return;frame=requestAnimationFrame(()=>{frame=0;current=imageAt(e.clientX,e.clientY);place();identify();});},true);
addEventListener('scroll',()=>place(),true);addEventListener('resize',()=>place());
const run=async kind=>{
  if(!current||busy)return;const src=current.currentSrc||current.src,a=api();
  if(!(a&&a.import_entry&&a.send_entry&&a.entry_data)){show('NovelAI Desk 连接未就绪，请稍后再试',true);return;}
  busy=kind;label();
  try{
    if(kind==='copy'){
      const e=await a.entry_data(src);
      const text=JSON.stringify({positive:e.positive,negative:e.negative,characters:e.characters},null,2);
      const area=document.createElement('textarea');area.value=text;area.style.cssText='position:fixed;left:-9999px;top:0';
      document.documentElement.append(area);area.select();const copied=document.execCommand('copy');area.remove();
      if(!copied)throw new Error('剪贴板写入失败，请先送到画稿再复制完整');
      show('已复制完整提示词（正面、负面、全部角色）');
    }else if(kind==='ai'){
      show('例图仍在读取');
      const r=await a.send_ai(src);
      const receipt={with_image:'已填入文字和例图',text_only:'已填入文字，例图不可用',reading:'例图仍在读取',switched:'目标已切换，未填入'};
      show(receipt[r.status]+(r.image_notice?'\n'+r.image_notice:''),r.status==='switched'||r.status==='text_only');
    }else if(kind==='artist'){const r=await a.import_entry(src);sourceKeys.set(src,r.source_key);saved.add(r.source_key);
      show((r.text?'提示词已保存，例图不可用：':r.status==='exists'?'已保存，无需重复保存：':'已完整保存到 App：')+(r.category?'['+r.category+'] ':'')+(r.name?r.name+'\n':'')+r.text);}
    else{const r=await a.send_entry(src);show('已送到 NovelAI Desk'+(r.title?'：'+r.title:''));}
  }catch(err){show((kind==='copy'?'复制失败：':kind==='artist'?'导入提示：':'发送失败：')+(err&&err.message||err),true);}
  finally{busy='';label();}
};
aiBtn.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();run('ai');},true);
copyBtn.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();run('copy');},true);
artistBtn.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();run('artist');},true);
sendBtn.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();run('send');},true);
['mousedown','mouseup','pointerdown','pointerup','dblclick'].forEach(t=>bar.addEventListener(t,e=>e.stopPropagation(),true));
document.addEventListener('keydown',e=>{const k=e.key.toLowerCase();if((k==='s'||k==='d')&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&current&&!/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement&&document.activeElement.tagName||'')&&!(document.activeElement&&document.activeElement.isContentEditable)){e.preventDefault();e.stopPropagation();run(k==='s'?'artist':'send');}},true);
window.addEventListener('pywebviewready',refresh);setTimeout(refresh,800);setInterval(refresh,15000);
})();
"""
