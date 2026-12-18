"""Offline regression tests for the streaming, persistence and history hot paths."""
from concurrent.futures import ThreadPoolExecutor
import json
import threading
import unittest
from unittest.mock import Mock, patch
import urllib.request

import chat_sessions
from ai_providers import AIProviders
from ai_runtime import read_claude_stream
from app import Store
from chatgpt_client import ChatGPTClient
from network_transport import ConnectingHTTPSConnection, open_response
from test_storage_support import TemporaryLibrary


class RuntimeTests(unittest.TestCase):
    def setUp(self):
        self.store = Store(self.enterContext(TemporaryLibrary()))
        self.ai = AIProviders(self.store, None, ChatGPTClient(self.store, None))

    def test_live_status_never_waits_for_provider_or_sqlite(self):
        ai, store = self.ai, self.store
        trace = ai._begin('demo', 'r', 'model', 'prompt', workspace_id='draft')
        with (ThreadPoolExecutor(1) as pool, ai.lock, store.lock,
              patch.object(store, 'get', side_effect=AssertionError('disk read')),
              patch.object(store, 'run', side_effect=AssertionError('SQL')),
              patch.object(store, 'put', side_effect=AssertionError('disk write'))):
            trace.emit('summary', 'thinking')
            for _ in range(500):
                trace.emit('text', 'delta')
            trace.emit('usage', {'counts': {'input': 2}})
            latest = pool.submit(ai.request_status, 'demo', '', 'draft').result(2)
            self.assertEqual((latest['summary'], latest['raw_text']), ('thinking', 'delta' * 500))
            latest['usage']['counts']['input'] = 0
            latest['timeline'].clear()
            live = pool.submit(ai.request_status, 'demo', 'r', 'draft').result(2)
            self.assertEqual(live['usage']['counts']['input'], 2)
            self.assertEqual(live['timeline'][-1]['status'], 'receiving')
            self.assertIsNone(ai.request_status('demo', 'r', 'other'))
        self.assertEqual(store.get(trace.key, None)['status'], 'sending')
        trace.finish('ready')
        self.assertEqual(store.get(trace.key, None)['status'], 'ready')
        ai.applied('demo', 'r', True, 'done', 'draft')
        self.assertEqual(store.get(trace.key, None)['status'], 'applied')
        ai.set_generation_status('demo', 'r', dict(status='running', updated=200))
        with patch.object(store, 'get', side_effect=AssertionError('disk read')):
            self.assertEqual(ai.request_status('demo', 'r')['auto_generation']['status'], 'running')
        ai.set_generation_status('demo', 'r', dict(status='completed', updated=300))
        ai.clear_status('demo', 'r', 'draft')
        self.assertIsNone(ai.request_status('demo', '', 'draft'))

    def test_trim_only_expired_terminal_status_with_no_pending_work(self):
        store = self.store
        prefix, generation = 'ai_request_status:p:', 'ai_generation_status:p:'
        for status in ('ready', 'not_applied', 'waiting', 'receiving', 'validating'):
            store.put(prefix + status, dict(status=status, updated=0))
        store.put(generation + 'busy', dict(status='running'))
        store.put(generation + 'old', dict(status='completed'))
        for rid, updated in [('busy', 0), ('recent', 3), ('old', 1)]:
            store.put(prefix + rid, dict(status='applied', updated=updated))
        store.put(prefix + 'legacy', dict(status='applied', updated=0, operation='image_name',
                                          workspace_id='image:one'))
        store._prune_after = 0
        with patch('ai_runtime.STATUS_LIMIT', 2):
            store.put(prefix + 'new', dict(status='error', updated=4))
        self.assertIsNone(store.get(prefix + 'old', None))
        self.assertIsNone(store.get(generation + 'old', None))
        self.assertEqual(store.get(generation + 'busy', None)['status'], 'running')
        for rid in ('ready', 'not_applied', 'waiting', 'receiving', 'validating', 'busy', 'legacy', 'recent', 'new'):
            self.assertIsNotNone(store.get(prefix + rid, None))

    def test_single_turn_images_compact_without_losing_reusable_files(self):
        store = self.store
        raw = 'A' * (4 * 1024 ** 2)
        photo = dict(kind='image', name='photo.png', size=len(raw), preview='', data=raw)
        files = [dict(photo, id='current-image:a'), dict(photo, id='one', turn_only=True),
                 dict(photo, id='keep', data='persistent')]
        cid = chat_sessions.conversations(store, 'p')['active']
        chat_sessions.append_turn(store, 'p', cid, 'r', dict(role='user', content='ask', attachments=files),
                                  dict(role='assistant', content='answer'))
        key = chat_sessions._key('p')
        encoded = store.run('SELECT value FROM state WHERE key=?', (key,))[0]['value']
        self.assertLess(len(encoded), 2048)
        row = json.loads(encoded)
        attachments = row['items'][0]['messages'][0]['attachments']
        self.assertEqual([item.get('data') for item in attachments], [None, None, 'persistent'])
        self.assertIs(files[0]['data'], raw)
        # Simulate an old row: mutable shells are isolated, immutable bytes shared.
        attachments[0]['data'] = raw
        store.put(key, row)
        with patch('json.loads', side_effect=AssertionError('redundant JSON parse')):
            first = chat_sessions.request_snapshot(store, 'p')['history']
            self.assertIs(first[0]['attachments'][0]['data'], raw)
            first[0]['attachments'].clear()
            self.assertEqual(len(chat_sessions.conversations(store, 'p')['history'][0]['attachments']), 3)
        chat_sessions.rename_chat(store, 'p', cid, 'renamed')
        self.assertNotIn('data', store.get(key, None)['items'][0]['messages'][0]['attachments'][0])

    def test_provider_lock_is_free_during_migration_and_history_reads(self):
        for operation, method in (('migrate_workspace', self.ai.workspace_state),
                                  ('conversations', self.ai.conversations)):
            entered, release = threading.Event(), threading.Event()
            original = getattr(chat_sessions, operation)

            def slow(*args, **kwargs):
                entered.set()
                self.assertTrue(release.wait(5))
                return original(*args, **kwargs)

            with ThreadPoolExecutor(1) as pool, patch.object(chat_sessions, operation, slow):
                future = pool.submit(method, 'draft' if operation == 'migrate_workspace' else 'chatgpt')
                try:
                    self.assertTrue(entered.wait(2))
                    self.assertTrue(self.ai.lock.acquire(timeout=1))
                    self.ai.lock.release()
                finally:
                    release.set()
                future.result(2)

    def test_cold_decode_does_not_block_or_recache_over_a_newer_write(self):
        store = self.store
        key = chat_sessions._key('p')
        row = dict(active='c', items=[dict(id='c', title='old', named=True, messages=[])])
        store.put(key, row)
        store.close()
        entered, release = threading.Event(), threading.Event()
        loads = json.loads

        def slow_decode(data):
            entered.set()
            self.assertTrue(release.wait(5))
            return loads(data)

        with ThreadPoolExecutor(2) as pool, patch('json.loads', side_effect=slow_decode):
            reading = pool.submit(chat_sessions.conversations, store, 'p')
            try:
                self.assertTrue(entered.wait(2))
                row['items'][0]['title'] = 'new'
                pool.submit(store.put, key, row).result(2)
            finally:
                release.set()
            self.assertEqual(reading.result(2)['items'][0]['title'], 'old')
        self.assertEqual(chat_sessions.conversations(store, 'p')['items'][0]['title'], 'new')

    def test_transport_connect_budget_and_stream_end(self):
        conn = object.__new__(ConnectingHTTPSConnection)
        conn.timeout, conn.sock = 240, Mock()

        def connect():
            self.assertLessEqual(conn.timeout, 15)

        with patch('http.client.HTTPSConnection.connect', side_effect=connect):
            conn.connect()
        conn.sock.settimeout.assert_called_once_with(240)
        self.assertEqual(conn.timeout, 240)
        request = urllib.request.Request('https://offline.invalid/', data=b'{}')
        with patch('network_transport._opener') as opener, self.assertRaisesRegex(RuntimeError, '超时'):
            with open_response(request, timeout=240):
                raise TimeoutError
        self.assertEqual(opener.return_value.open.call_count, 1)

        def stream():
            for item in (dict(type='content_block_delta', delta=dict(type='text_delta', text='ok')),
                         dict(type='message_delta', delta=dict(stop_reason='end_turn')), dict(type='message_stop')):
                yield b'data: ' + json.dumps(item).encode() + b'\n'
                yield b'\n'
            raise AssertionError('waiting on a completed SSE response')

        self.assertEqual(read_claude_stream(stream(), Mock()), 'ok')
