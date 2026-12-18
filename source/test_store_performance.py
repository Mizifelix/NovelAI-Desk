"""Offline lock, commit and rollback checks; run this file directly for timings."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
import os
from pathlib import Path
import sqlite3
from threading import Event
import unittest
from unittest.mock import patch

import app
from app import Api, Store
from test_app import fixture
from test_storage_support import TemporaryLibrary


class StoreTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(TemporaryLibrary()))
        self.api = Api(self.root)
        self.store = self.api._store

    def test_connection_reuse_pragmas_and_release(self):
        store = self.store
        conn = store._conn
        for name, expected in (('journal_mode', 'wal'), ('synchronous', 1), ('cache_size', -65536),
                               ('temp_store', 2), ('busy_timeout', 10000)):
            self.assertEqual(list(store.run('PRAGMA ' + name)[0].values()), [expected], name)
        with patch('app.sqlite3.connect', side_effect=AssertionError('reopened')), ThreadPoolExecutor(4) as pool:
            def write(i):
                store.put(str(i), [i])
                self.assertEqual(store.get(str(i), None), [i])
            list(pool.map(write, range(100)))
        self.api.close()
        self.api.close()
        with self.assertRaises(sqlite3.ProgrammingError):
            conn.execute('SELECT 1')
        self.assertFalse(store.db.with_name('library.sqlite3-wal').exists())
        store.db.rename(self.root / 'released.sqlite3')

    def test_wal_unavailable(self):
        connect = sqlite3.connect

        class NoWal(sqlite3.Connection):
            def execute(self, sql, *args):
                if sql == 'PRAGMA journal_mode=WAL':
                    return super().execute('PRAGMA journal_mode=DELETE')
                return super().execute(sql, *args)

        with patch('app.sqlite3.connect', lambda *a, **kw: connect(*a, **kw, factory=NoWal)):
            with closing(Store(self.root / 'fallback')) as db:
                self.assertEqual(db.run('PRAGMA journal_mode')[0]['journal_mode'], 'truncate')
                db.put('test', [1])
                self.assertEqual(db.get('test', None), [1])

    def test_cache_isolation_raw_sql_and_abort(self):
        store = self.store
        raw = 'x' * (4 * 1024 ** 2)
        value = [{'data': raw, 'tags': []}]
        store.put('k', value)
        value.clear()
        with patch('app.json.loads', side_effect=AssertionError('decoded cache hit')):
            result = store.get('k', None)
            self.assertIs(result[0]['data'], raw)
            result[0]['tags'].append(1)
            self.assertEqual(store.get('k', None)[0]['tags'], [])
        store.run("UPDATE state SET value='1' WHERE key='k'")
        self.assertEqual(store.get('k', None), 1)
        with store.draft_transaction() as tx:
            tx.put('k', 2)
        self.assertEqual(store.get('k', None), 2)
        with store.draft_transaction() as tx:
            tx.conn.execute("UPDATE state SET value='3' WHERE key='k'")
        self.assertEqual(store.get('k', None), 3)
        with closing(sqlite3.connect(store.db)) as other, other:
            other.execute("UPDATE state SET value='4' WHERE key='k'")
        self.assertEqual(store.get('k', None), 4)
        with self.assertRaisesRegex(ValueError, 'abort'), store.draft_transaction() as tx:
            tx.conn.execute("UPDATE state SET value='5' WHERE key='k'")
            self.assertEqual(store.get('k', None), 5)
            store.put('k', 6)
            self.assertEqual(store.get('k', None), 6)
            raise ValueError('abort')
        self.assertEqual(store.get('k', None), 4)

    def target(self):
        iid = self.store.archive(fixture()[0], 'test')
        draft = self.api.activate_image_draft(iid, 'ai')
        return dict(kind='image', image_id=iid, draft=dict(draft, advanced_prompts_enabled=True))

    def test_transient_png_lock_fast_apply_and_skip_unchanged(self):
        target = self.target()
        iid = target['image_id']
        replace = os.replace
        calls = []

        def busy(src, dest):
            calls.append(dest)
            if len(calls) == 1:
                raise PermissionError('busy')
            replace(src, dest)

        plan = {'draft': {'positive': 'dawn'}}
        with patch('app.os.replace', busy):
            result = self.api.ai_apply_target(target, plan, True)
        self.assertEqual(len(calls), 2)
        self.assertEqual(result['positive'], 'dawn')
        self.assertEqual(result, self.api.image_prompt_version_state(iid))
        self.assertIs(self.api.ai_apply_target(target, plan), False)
        with patch('app._encode_record', side_effect=AssertionError('unchanged')):
            self.assertTrue(self.api.save_draft(result, iid)['saved'])
        self.assertEqual(app.read_metadata(calls[-1].read_bytes())[0]['Desk']['draft'], result)

    def test_png_staging_allows_unrelated_writes_but_never_overwrites_newer_branch(self):
        target = self.target()
        iid = target['image_id']
        revision = self.store.run('SELECT * FROM revisions')
        encode = app._encode_record
        entered, release = Event(), Event()

        def slow(data, record):
            if record['draft']['positive'] == 'slow':
                entered.set()
                self.assertTrue(release.wait(5))
            return encode(data, record)

        with ThreadPoolExecutor(2) as pool, patch('app._encode_record', slow):
            old = pool.submit(self.api.ai_apply_target, target, {'draft': {'positive': 'slow'}})
            try:
                self.assertTrue(entered.wait(2))
                pool.submit(self.store.put, 'parallel', True).result(2)
                updated = dict(target['draft'], positive='newer')
                self.assertTrue(pool.submit(self.api.save_draft, updated, iid).result(2)['saved'])
            finally:
                release.set()
            with self.assertRaisesRegex(ValueError, '已变化'):
                old.result(2)
        self.assertEqual(self.store.run('SELECT * FROM revisions'), revision)
        self.assertEqual(self.api.image_prompt_version_state(iid)['positive'], 'newer')
        path = Path(self.api.image(iid)['path'])
        self.assertEqual(app.read_metadata(path.read_bytes())[0]['Desk']['draft']['positive'], 'newer')
        self.assertFalse(list(path.parent.glob('*.tmp')))


if __name__ == '__main__':
    import time
    from chat_sessions import conversations, request_snapshot, append_turn, _key
    from ai_providers import AIProviders

    def measure(name, n, fn):
        start = time.perf_counter()
        for i in range(n):
            fn(i)
        print(f'{name} x{n}: {(time.perf_counter()-start)*1000:.3f} ms')

    with TemporaryLibrary() as root, closing(Store(root)) as s:
        print(app.VERSION, s.run('PRAGMA journal_mode'), s.run('PRAGMA synchronous'))
        measure('put', 100, lambda i: s.put(str(i), {'v': [i, 'test']}))
        measure('get', 100, lambda i: s.get(str(i), None))
        provider = AIProviders(s, None, None)
        trace = provider._begin('demo', 'r', 'model', 'prompt')
        measure('emit', 500, lambda i: trace.emit('text', 'abc'))
        measure('status', 500, lambda i: provider.request_status('demo', 'r'))
        trace.finish('ready')
        photo = dict(id='current-image:1', name='x', kind='image', size=3*1024**2, preview='', data='A'*(4*1024**2))
        cid = conversations(s, 'demo')['active']
        measure('append4MiB', 1, lambda i: append_turn(
            s, 'demo', cid, 'r', dict(role='user', content='abc', attachments=[photo]),
            dict(role='assistant', content='abc')))
        key = _key('demo')
        print('stored bytes', s.run('SELECT length(cast(value as blob)) AS n FROM state WHERE key=?', (key,))[0]['n'])

        def read(i):
            conversations(s, 'demo')
            request_snapshot(s, 'demo')

        measure('read4MiB', 10, read)
        photo['data'] *= 9
        legacy = s.get(key, None)
        legacy['items'][0]['messages'][0]['attachments'] = [photo]
        s.put(key, legacy)
        read(0)
        measure('legacy36MiB', 3, read)
        s.close()
        measure('cold36MiB', 1, read)
