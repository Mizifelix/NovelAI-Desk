"""Per-account image-generation queue; other client tasks remain independent."""
from collections import deque
from datetime import timezone
from email.utils import parsedate_to_datetime
import hashlib
import json
import math
import threading
import time


def retry_after_seconds(value):
    if value is None:
        return None
    try:
        seconds = float(value)
    except ValueError:
        try:
            when = parsedate_to_datetime(value)
            if when.tzinfo is None:
                when = when.replace(tzinfo=timezone.utc)
            seconds = when.timestamp() - time.time()
        except (TypeError, ValueError, OverflowError):
            return None
    return max(0.0, seconds) if math.isfinite(seconds) else None


class GenerationLocked(RuntimeError):
    def __init__(self, detail, retry_after=None):
        super().__init__('NovelAI 429: ' + detail)
        self.retry_after = retry_after


def generation_lock_error(code, detail, headers):
    if code != 429:
        return None
    try:
        body = json.loads(detail)
    except json.JSONDecodeError:
        return None
    if not isinstance(body, dict) or not isinstance(body.get('message'), str):
        return None
    if body['message'].strip().rstrip('.').casefold() != 'concurrent generation is locked':
        return None
    return GenerationLocked(detail[:400], retry_after_seconds(headers.get('Retry-After')))


class GenerationQueue:
    def __init__(self):
        self.condition = threading.Condition()
        self.groups = {}
        self.tasks = {}
        self.cancelled_before_start = {}
        self.closed = False

    def _expire_cancelled(self):
        now = time.monotonic()
        for rid in [rid for rid, deadline in self.cancelled_before_start.items() if deadline <= now]:
            del self.cancelled_before_start[rid]

    @staticmethod
    def validate_ids(request_ids):
        if not isinstance(request_ids, list) or any(not isinstance(value, str) or not value for value in request_ids):
            raise ValueError('生成任务标识无效')

    def status(self, request_ids):
        self.validate_ids(request_ids)
        with self.condition:
            self._expire_cancelled()
            return {
                rid: {
                    'status': self.tasks[rid]['status'],
                    'position': self.groups[self.tasks[rid]['group']].index(rid) + 1,
                    'retry_at': self.tasks[rid]['retry_at'],
                    'message': self.tasks[rid]['message'],
                }
                for rid in request_ids if rid in self.tasks
            }

    def cancel(self, request_ids):
        self.validate_ids(request_ids)
        with self.condition:
            if self.closed:
                return request_ids
            self._expire_cancelled()
            for rid in request_ids:
                if rid in self.tasks:
                    self.tasks[rid]['cancelled'] = True
                else:
                    # The UI can stop a frame before its bridge call is dispatched.
                    self.cancelled_before_start[rid] = time.monotonic() + 300
            self.condition.notify_all()
        return request_ids

    def close(self):
        with self.condition:
            self.closed = True
            self.cancelled_before_start.clear()
            for task in self.tasks.values():
                task['cancelled'] = True
            self.condition.notify_all()

    def wait_idle(self):
        with self.condition:
            self.condition.wait_for(lambda: not self.tasks)

    def cancel_requested(self, request_id):
        with self.condition:
            return self.closed or self.tasks[request_id]['cancelled']

    def run(self, token, request_id, operation):
        if not isinstance(request_id, str) or not request_id:
            raise ValueError('生成任务标识无效')
        group = hashlib.sha256(token.encode('utf-8')).digest()
        with self.condition:
            if self.closed:
                return {'status': 'cancelled'}
            self._expire_cancelled()
            if request_id in self.tasks:
                raise ValueError('生成任务已在执行')
            if request_id in self.cancelled_before_start:
                del self.cancelled_before_start[request_id]
                return {'status': 'cancelled'}
            queue = self.groups.setdefault(group, deque())
            queue.append(request_id)
            task = {'group': group, 'status': 'queued', 'retry_at': None,
                    'message': '等待同账号的前序图片生成', 'cancelled': False}
            self.tasks[request_id] = task
        try:
            with self.condition:
                self.condition.wait_for(lambda: task['cancelled'] or queue[0] == request_id)
                if task['cancelled']:
                    return {'status': 'cancelled'}
            retries = 0
            while True:
                with self.condition:
                    if task['cancelled']:
                        return {'status': 'cancelled'}
                    task.update(status='running', retry_at=None, message='正在生成')
                try:
                    return operation()
                except GenerationLocked as error:
                    retries += 1
                    delay = max(0.25, error.retry_after if error.retry_after is not None else min(30, 2 ** min(retries, 5)))
                    with self.condition:
                        task.update(status='retrying', retry_at=time.time() + delay,
                                    message='服务端生成占用中，等待后自动重试')
                        self.condition.wait_for(lambda: task['cancelled'], timeout=delay)
                        if task['cancelled']:
                            return {'status': 'cancelled'}
        finally:
            with self.condition:
                queue.remove(request_id)
                if not queue:
                    del self.groups[group]
                del self.tasks[request_id]
                self.condition.notify_all()
