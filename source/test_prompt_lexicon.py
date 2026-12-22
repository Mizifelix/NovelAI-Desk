"""Offline checks against the real bridge, using disposable SQLite libraries."""
from contextlib import closing
from pathlib import Path
import sqlite3
from unittest.mock import patch

from app import Api, dumps
from prompt_lexicon import BUILTIN_TAGS, MAX_LOCAL
from test_app import OfflinePromptTests
from test_storage_support import TemporaryLibrary


class PromptLexiconTests(OfflinePromptTests):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryLibrary()))
        self.api = Api(self.root)
        self.store = self.api._store

    def test_builtin_integrity_and_bilingual_lookup(self):
        rows = self.api.prompt_tag_index()
        self.assertEqual(rows, list(BUILTIN_TAGS))
        self.assertGreaterEqual(len(rows), 600)
        self.assertTrue({'画质', '镜头', '构图', '光影', '表情', '眼神', '动作', '发型', '发色',
                         '瞳色', '外貌', '服饰', '鞋袜', '背景', '场景', '画风', '风格', '负面'}
                        <= {row['cat'] for row in rows})
        for row in rows:
            self.assertEqual(set(row), {'tag', 'zh', 'cat'})
            self.assertRegex(row['zh'], r'[\u4e00-\u9fff]')
            self.assertTrue(row['tag'].isascii() and row['tag'].strip())
            self.assertTrue(row['cat'].strip())

        def key(tag):
            return tag.lower().replace(' ', '').replace('_', '')

        by_key = {key(row['tag']): row for row in rows}
        self.assertEqual(len(by_key), len(rows))
        for zh, tag in (('白丝', 'white thighhighs'), ('俯视', 'from above'), ('逆光', 'backlighting'),
                        ('负权融合', 'artist collaboration')):
            self.assertEqual(next(row['tag'] for row in rows if zh in row['zh']), tag)
            self.assertIn(zh, by_key[key(tag.upper().replace(' ', '_'))]['zh'])

    def test_collects_only_sqlite_prompt_fields_without_writes(self):
        self.api.artist_style_save({'name': '晨光', 'text': '1.2::artist:my_alias2, dawn wash::, highres'})
        snapshot = {
            'positive': 'artist: my alias2, DAWN_WASH, {mist ink}, high_res',
            'negative': 'custom blemish',
            'characters': [{'positive': 'opal braid', 'negative': 'wrong braid', 'core': None}],
            'core': {'positive': 'core ink'},
            'prompt_chunks': {'positive': [{'enabled': True, 'text': 'chunk ink'},
                                           {'enabled': False, 'text': 'off ink'}]},
        }
        self.store.run('INSERT INTO images(id,filename,title,snapshot,metadata) VALUES (?,?,?,?,?)',
                       ('i', 'nonexistent.png', 'not a tag', dumps(snapshot), dumps({'positive': 'not a tag'})))
        self.assertIsNone(self.store._prompt_tag_cache)
        self.store.run('PRAGMA query_only=ON')
        with patch.object(Path, 'read_bytes', side_effect=AssertionError('read PNG')), \
                patch.object(Path, 'glob', side_effect=AssertionError('scanned directory')):
            result = self.api.prompt_tag_index()
            local = {row['tag']: row for row in result if row['cat'].startswith('本地')}
            self.assertEqual(set(local), {'artist:my_alias2', 'dawn wash', 'mist ink', 'custom blemish',
                                          'opal braid', 'wrong braid', 'core ink', 'chunk ink'})
            self.assertEqual(local['artist:my_alias2']['zh'], '晨光')
            self.assertEqual(local['artist:my_alias2']['cat'], '本地收藏')
            self.assertEqual(local['opal braid']['cat'], '本地图库')

    def test_full_card_fields_and_placeholder(self):
        bundle = {'positive': '', 'negative': 'off ratio', 'characters': [
            {'name': '角色', 'positive': 'amber braid', 'negative': 'ragged hem'}]}
        self.api.artist_style_save({'name': '琥珀', 'text': '（完整提示词）', 'prompt_data': bundle})
        local = self.api.prompt_tag_index()[len(BUILTIN_TAGS):]
        self.assertEqual({row['tag'] for row in local}, {'off ratio', 'amber braid', 'ragged hem'})
        self.assertTrue(all(row['zh'] == '琥珀' and row['cat'] == '本地收藏' for row in local))

    def test_cache_isolation_and_refresh_on_writes(self):
        first = self.api.prompt_tag_index()
        first[0]['zh'] = '改动返回值'
        with patch.object(self.store, 'run', side_effect=AssertionError('reloaded prompts')):
            self.assertNotEqual(self.api.prompt_tag_index()[0]['zh'], first[0]['zh'])
        self.api.artist_style_save({'name': '测试', 'text': 'artist:new_artist'})
        self.assertEqual(self.api.prompt_tag_index()[-1]['tag'], 'artist:new_artist')
        with closing(sqlite3.connect(self.store.db)) as other, other:
            other.execute('INSERT INTO images(id,snapshot) VALUES (?,?)',
                          ('new', dumps({'positive': 'new custom tag'})))
        self.assertEqual(self.api.prompt_tag_index()[-1]['tag'], 'new custom tag')

    def test_high_frequency_tags_win_when_index_is_full(self):
        tags = [f'custom term {i}' for i in range(MAX_LOCAL + 10)]
        self.store.run('INSERT INTO images(id,snapshot) VALUES (?,?)',
                       ('i', dumps({'positive': ', '.join(tags + [tags[-1]] * 3)})))
        local = self.api.prompt_tag_index()[len(BUILTIN_TAGS):]
        self.assertEqual(len(local), MAX_LOCAL)
        self.assertLessEqual(len(local), 1500)
        self.assertEqual(local[0]['tag'], tags[-1])

    def test_switch_persists_without_loading_index(self):
        self.assertIs(self.api.bootstrap()['prompt_autocomplete'], True)
        with self.assertRaises(ValueError):
            self.api.set_prompt_autocomplete(1)
        self.api.set_prompt_autocomplete(False)
        self.assertIsNone(self.store._prompt_tag_cache)
        self.api.close()
        with closing(Api(self.root)) as reopened:
            self.assertIs(reopened.bootstrap()['prompt_autocomplete'], False)
