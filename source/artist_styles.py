"""画师串库：保存画师串文本及其例图，供生图时快速查看、复制和插入。"""
import base64
import io
import os
import re
from pathlib import Path
import secrets
import threading
import time

from PIL import Image, ImageOps
from artist_sections import CATEGORY_IDS, SECTIONS_KEY, classify_entry
from prompt_bundle import BUNDLES_KEY, MAX_BUNDLE, prompt_bundle

KEY = 'artist_styles_v1'
MAX_TEXT = 4000
MAX_NAME = 80
EXAMPLE_SIZE = 1024
THUMB_SIZE = 360
MAX_UPLOAD = 40 * 1024 * 1024


def _data_url(data, mime):
    return 'data:' + mime + ';base64,' + base64.b64encode(data).decode('ascii')


class ArtistStyles:
    def __init__(self, store):
        self.store = store
        self.root = store.root / 'artist-examples'
        self.lock = threading.RLock()

    def _items(self):
        items = self.store.get(KEY, [])
        if not isinstance(items, list):
            raise ValueError('画师串数据格式不正确')
        return items

    def _paths(self, sid):
        if not isinstance(sid, str) or len(sid) != 24 or any(c not in '0123456789abcdef' for c in sid):
            raise ValueError('画师串编号无效')
        return self.root / (sid + '.webp'), self.root / (sid + '-thumb.jpg')

    def _public(self, item, sections=None, bundles=None):
        example, thumb = self._paths(item['id'])
        if sections is None:
            sections = self.store.get(SECTIONS_KEY, {})
        section = sections.get(item['id'], {})
        if bundles is None:
            bundles = self.store.get(BUNDLES_KEY, {})
        bundle = bundles.get(item['id'])
        return {**item, **section, 'prompt_data': bundle, 'category': section.get('category', 'pending'),
                'section_known': bool(section), 'thumb': _data_url(thumb.read_bytes(), 'image/jpeg') if thumb.is_file() else None,
                'has_example': example.is_file()}

    def list(self):
        with self.lock:
            sections = self.store.get(SECTIONS_KEY, {})
            bundles = self.store.get(BUNDLES_KEY, {})
            return [self._public(item, sections, bundles) for item in self._items()]

    def research_candidates(self, keywords, catalog=None, *, seen=(), keep=(), groups=None,
                            reference_count=0, candidate_count=None, include_restricted=True,
                            stats=None, check=None, take_reference=None):
        """Scan each index once. Only parsed artist tags can become generation prompts."""
        from itertools import islice
        from send_filter import _leaves, _render
        from quicktag import ASSET_BASE, COMMUNITY_RE, IMAGE_RE, is_v45

        def normalize(text):
            return re.sub(r'[\W_]+', ' ', text.casefold()).strip()

        def terms_for(words):
            terms = {normalize(re.sub(r'^artist\s*[:：]', '', word.strip(), flags=re.I)) for word in words}
            return terms - {'', 'artist', 'style', '画师', '画师串', '风格', '画风', 'v5'}

        queries = {domain: terms_for(words) for domain, words in (groups or {'style': keywords}).items()}
        terms = set().union(*queries.values())
        parts = {w for t in terms for w in t.split() if len(w) >= 4 and w not in ('with', 'style', 'artist')}
        patterns = {t: re.compile(re.escape(t) if re.search(r'[\u3040-\u9fff]', t)
                                  else r'\b' + re.escape(t) + r'\b') for t in terms | parts}
        artist = re.compile(r"artist[ \t]*[:：][ \t]*([\w.!~'+-]+(?: [\w.!~'+-]+){0,2}(?: ?\([\w.+-]+\))?)", re.I)
        ranked = {domain: {} for domain in queries}
        explore = {}
        scanned, eligible, matched = set(), set(), set()

        def consider(title, description, raw, source, asset=None, restricted=False):
            if restricted and not include_restricted:
                return
            if not isinstance(raw, str) or 'artist' not in raw.casefold():
                return
            heading, tags = normalize(title + ' ' + description), normalize(raw)
            hits = {}
            for term, pattern in patterns.items():
                if pattern.search(heading):
                    hits[term] = 2
                elif pattern.search(tags):
                    hits[term] = 1
            if not hits and not asset:
                return
            leaves = [leaf for leaf in _leaves(raw) if artist.fullmatch(leaf['raw'])]
            if not leaves:
                return
            text = ' '.join(_render(leaves).split())
            if len(text) > MAX_TEXT:
                return
            names = tuple(normalize(artist.fullmatch(leaf['raw'])[1]) for leaf in leaves)
            key = (source, names)
            domains = {}
            item = {'name': (title.strip() or text)[:MAX_NAME], 'text': text, 'source': source, 'domains': domains, 'restricted': restricted}
            if asset:
                item['source_url'] = asset[1] if asset[0] == 'community' else ASSET_BASE + '/images/' + '/'.join(asset)
                item['catalog'] = asset[0]
                if reference_count and not (IMAGE_RE.fullmatch(item['source_url']) or COMMUNITY_RE.fullmatch(item['source_url'])):
                    return
                eligible.add(names)
            for domain, words in queries.items():
                full = words.intersection(hits)
                partial = {w for term in words for w in term.split() if w in parts and w in hits}
                if not full and not partial:
                    continue
                domains[domain] = sorted(full or partial)
                score = (len(words.intersection(names)), sum(hits[t] for t in full), len(partial), not asset)
                pool = ranked[domain]
                if key not in pool or pool[key][0] < score:
                    pool[key] = (score, item)
            item['matched_terms'] = sorted({term for row in domains.values() for term in row})
            if asset:
                if domains:
                    matched.add(names)
                elif reference_count:
                    # Sample varied artist sets only when the indexed descriptions are insufficient.
                    explore.setdefault(names, item)

        with self.lock:
            items = self._items()
            sections = self.store.get(SECTIONS_KEY, {})
            bundles = self.store.get(BUNDLES_KEY, {})
        for item in items:
            section = sections.get(item['id'], {})
            if is_v45(section.get('source_codex'), section.get('source_path'), item.get('source'), item.get('name')):
                continue
            restricted = section.get('category') in ('v5_adult', 'v5_r18g') or section.get('source_codex') == 'suozhang_nai5_r18'
            raw = bundles.get(item['id'], {}).get('positive') or item['text']
            consider(item.get('name', ''), section.get('source_path', ''), raw, '收藏', restricted=restricted)

        unavailable, catalogs = [], []
        if catalog is not None:
            from urllib.error import HTTPError
            for codex in catalog.study_catalogs():
                if check:
                    check()
                try:
                    with catalog.lock:
                        index = catalog._index(codex)
                except HTTPError as error:
                    if error.code not in (401, 403, 404, 410, 451):
                        raise
                    unavailable.append(f'{codex}: HTTP {error.code}')
                    continue
                catalogs.append(codex)
                for entry, image in index.values():
                    key = ('community' if codex == 'community' else entry.get('assetCodexId') or codex, image['path'])
                    if key in scanned:
                        continue
                    scanned.add(key)
                    section = classify_entry(codex, entry)
                    if is_v45(key[0], section['source_path'], entry.get('title'), entry.get('styleArtistTitle'),
                              *(record.get(field) for record in (entry, image)
                                for field in ('model', 'modelName', 'modelVersion', 'version'))):
                        continue
                    restricted = (section['category'] in ('v5_adult', 'v5_r18g') or 'r18' in key[0].lower()
                                  or any(record.get('nsfw') or any(str(record.get(k, '')).casefold() in
                                         ('r18', 'r18g', 'nsfw', 'restricted', 'adult') for k in ('rating', 'level'))
                                         for record in (entry, image)))
                    raw = image['rawTag'] if isinstance(image.get('rawTag'), str) else entry.get('tags')
                    title = entry.get('styleArtistTitle') or entry.get('title') or ''
                    roles = image.get('characterPrompts', entry.get('characterPrompts')) or []
                    details = ' '.join(str(c.get('prompt', '')) for c in roles if isinstance(c, dict))
                    description = ' '.join((section['source_path'], entry.get('styleGroupName') or '',
                                            str(entry.get('note') or '')[:4000], details[:4000]))
                    consider(title, description, raw, '法典', key, restricted)

        # Give each visible material a turn. A weak area gets first choice next round.
        def order(pair):
            score, item = pair
            return item['text'] in keep, item['text'] not in seen, score

        lists = [sorted(pool.items(), key=lambda pair: order(pair[1]), reverse=True) for pool in ranked.values()]

        def interleave(site_only):
            streams = [iter(row) for row in lists]
            while streams:
                for stream in streams[:]:
                    for (source, names), (_, item) in stream:
                        if names not in selected and (not site_only or source == '法典'):
                            yield names, item
                            break
                    else:
                        streams.remove(stream)

        selected = {}

        def visual_pool():
            yield from interleave(True)
            if len(selected) >= reference_count:
                return
            # Sparse metadata: sample across the catalog, then keep alternate URLs in reserve.
            pool = [(names, row) for names, row in explore.items() if names not in matched]
            pool.sort(key=lambda pair: pair[1]['text'] in seen)
            count = min(reference_count - len(selected), len(pool))
            picks = {i * len(pool) // count for i in range(count)}
            for primary in (True, False):
                for i, (names, item) in enumerate(pool):
                    if (i in picks) == primary:
                        item['explore'] = True
                        yield names, item

        if reference_count:
            attempted = set()
            for names, item in visual_pool():
                if item['source_url'] in attempted:
                    continue
                attempted.add(item['source_url'])
                if take_reference is not None:
                    accepted = take_reference(item, min(reference_count, len(eligible)) - len(selected))
                    if accepted is None:
                        break
                    if not accepted:
                        continue
                selected[names] = item
                if len(selected) == reference_count:
                    break
        # Only the local, non-network picker retains its existing shortlist size.
        total = candidate_count if candidate_count is not None else max(6, len(selected) + (len(queries) if groups else 0))
        slots = min(max(total - len(selected), 0), sum(map(len, lists)))
        for names, item in islice(interleave(False), slots):
            selected[names] = item
        if stats is not None:
            stats.update(scanned=len(scanned), eligible=len(eligible), matched=len(matched), unavailable=unavailable, catalogs=catalogs)
        return list(selected.values())

    def example(self, sid):
        example, _ = self._paths(sid)
        if not example.is_file():
            raise ValueError('这个画师串没有例图')
        return _data_url(example.read_bytes(), 'image/webp')

    def export_record(self, sid):
        with self.lock, self.store.lock:
            item = next((entry for entry in self._items() if entry['id'] == sid), None)
            if item is None:
                raise ValueError('这个画师串已删除')
            example, _ = self._paths(sid)
            if not example.is_file():
                raise ValueError('这个画师串没有例图，无法拖入右侧图片')
            return self._public(item), example.read_bytes()

    def _write_images(self, sid, data):
        if not isinstance(data, (bytes, bytearray)) or not data or len(data) > MAX_UPLOAD:
            raise ValueError('例图为空或超过 40MB')
        try:
            with Image.open(io.BytesIO(data)) as opened:
                image = ImageOps.exif_transpose(opened).convert('RGB')
        except Exception as error:
            raise ValueError('无法读取例图：' + str(error)) from error
        self.root.mkdir(parents=True, exist_ok=True)
        example_path, thumb_path = self._paths(sid)
        example = image.copy()
        example.thumbnail((EXAMPLE_SIZE, EXAMPLE_SIZE), Image.LANCZOS)
        thumb = image.copy()
        thumb.thumbnail((THUMB_SIZE, THUMB_SIZE), Image.LANCZOS)
        for picture, path, fmt, options in ((example, example_path, 'WEBP', {'quality': 90}),
                                            (thumb, thumb_path, 'JPEG', {'quality': 86})):
            buffer = io.BytesIO()
            picture.save(buffer, fmt, **options)
            temporary = path.with_name(path.name + '.new')
            temporary.write_bytes(buffer.getvalue())
            os.replace(temporary, path)

    def save(self, value, image_bytes=None):
        if not isinstance(value, dict):
            raise ValueError('画师串设置不完整')
        bundle = prompt_bundle(value['prompt_data']) if 'prompt_data' in value else None
        text = value.get('text')
        name = value.get('name', '')
        if not isinstance(text, str) or not text.strip():
            raise ValueError('请填写画师串')
        if not isinstance(name, str):
            raise ValueError('名称须为文本')
        text, name = text.strip(), name.strip()
        if len(text) > (MAX_BUNDLE if bundle is not None else MAX_TEXT) or len(name) > MAX_NAME:
            raise ValueError('画师串或名称过长')
        category = value.get('category')
        if category is not None and category not in CATEGORY_IDS:
            raise ValueError('收藏分区无效')
        image_action = value.get('image', 'keep')
        if image_action not in ('keep', 'replace', 'remove'):
            raise ValueError('例图操作无效')
        with self.lock, self.store.lock:
            items = self._items()
            sid = value.get('id') or ''
            now = time.time()
            if sid:
                item = next((entry for entry in items if entry['id'] == sid), None)
                if item is None:
                    raise ValueError('这个画师串已删除')
            else:
                sid = secrets.token_hex(12)
                item = {'id': sid, 'created': now}
                items.insert(0, item)
            if image_action == 'replace':
                self._write_images(sid, image_bytes)
            elif image_action == 'remove':
                for path in self._paths(sid):
                    path.unlink(missing_ok=True)
            item.update({'name': name, 'text': text, 'updated': now})
            source = value.get('source')
            if isinstance(source, str) and source and len(source) <= 500:
                item['source'] = source
            self.store.put(KEY, items)
            if bundle is not None:
                bundles = self.store.get(BUNDLES_KEY, {})
                bundles[sid] = bundle
                self.store.put(BUNDLES_KEY, bundles)
            if category is not None:
                sections = self.store.get(SECTIONS_KEY, {})
                sections[sid] = {**sections.get(sid, {}), 'category': category, 'mode': 'manual'}
                self.store.put(SECTIONS_KEY, sections)
            return self._public(item)

    def set_section(self, sid, section):
        with self.lock, self.store.lock:
            sections = self.store.get(SECTIONS_KEY, {})
            if sections.get(sid, {}).get('mode') != 'manual':
                sections[sid] = section
                self.store.put(SECTIONS_KEY, sections)
            return sections[sid]

    def classify_saved(self, catalog):
        with self.lock, self.store.lock:
            sections = self.store.get(SECTIONS_KEY, {})
            snapshot = {item['id']: item for item in self._items()
                        if item['id'] not in sections or
                        (sections[item['id']]['category'] == 'pending' and sections[item['id']].get('mode') != 'manual')}
        resolved = catalog.classify_saved(list(snapshot.values())) if snapshot else {}
        changed = 0
        with self.lock, self.store.lock:
            current = {item['id']: item for item in self._items()}
            latest = self.store.get(SECTIONS_KEY, {})
            for sid, section in resolved.items():
                if current.get(sid) == snapshot[sid] and latest.get(sid) == sections.get(sid) and latest.get(sid) != section:
                    latest[sid] = section
                    changed += 1
            if changed:
                self.store.put(SECTIONS_KEY, latest)
            pending = sum(latest.get(sid, {}).get('category', 'pending') == 'pending' for sid in current)
        return {'changed': changed, 'pending': pending}

    def find_text(self, text, category=None, source=None):
        with self.lock:
            sections = self.store.get(SECTIONS_KEY, {})
            return next((dict(item) for item in self._items() if item.get('text') == text and
                         (category is None or (source and item.get('source') == source) or
                          sections.get(item['id'], {}).get('category', 'pending') in (category, 'pending'))), None)

    def find_source(self, source):
        with self.lock:
            return next((self._public(item) for item in self._items() if item.get('source') == source), None)

    def has_example(self, sid):
        return self._paths(sid)[0].is_file()

    def sources(self):
        with self.lock:
            return [item['source'] for item in self._items() if item.get('source')]

    def delete(self, sid):
        with self.lock, self.store.lock:
            items = self._items()
            remaining = [item for item in items if item['id'] != sid]
            if len(remaining) == len(items):
                raise ValueError('这个画师串已删除')
            self.store.put(KEY, remaining)
            bundles = self.store.get(BUNDLES_KEY, {})
            if sid in bundles:
                del bundles[sid]
                self.store.put(BUNDLES_KEY, bundles)
            sections = self.store.get(SECTIONS_KEY, {})
            if sid in sections:
                del sections[sid]
                self.store.put(SECTIONS_KEY, sections)
            for path in self._paths(sid):
                path.unlink(missing_ok=True)
            return True

    def move(self, sid, offset):
        if offset not in (-1, 1):
            raise ValueError('移动方向无效')
        with self.lock, self.store.lock:
            items = self._items()
            index = next((i for i, item in enumerate(items) if item['id'] == sid), None)
            if index is None:
                raise ValueError('这个画师串已删除')
            target = index + offset
            if 0 <= target < len(items):
                items[index], items[target] = items[target], items[index]
                self.store.put(KEY, items)
            return [item['id'] for item in items]
