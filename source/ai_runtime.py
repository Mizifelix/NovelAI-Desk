"""Observable AI request/response state with user input and public API text."""
import copy
import json
import threading
import time

from chat_sessions import workspace_key


def latest_status_key(pid, workspace_id=None):
    return 'ai_last_status:'+pid if workspace_id is None else workspace_key('ai_workspace_last_status_v1:', workspace_id, pid)


STATUS_LIMIT = 512
# ready and not_applied can still be applied manually, even after switching tasks.
COMPLETED = ('applied', 'empty', 'refused', 'needs_input', 'incomplete', 'error')
RUNNING = ('sending', 'waiting', 'thinking', 'receiving', 'validating', 'retrying')


def prune_request_status(conn):
    """Called periodically in the status write transaction; use the state key index."""
    if not conn.execute("SELECT 1 FROM state WHERE key GLOB 'ai_request_status:*' LIMIT 1 OFFSET ?",
                        (STATUS_LIMIT,)).fetchone():
        return []
    # Legacy image action receipts may be the only evidence for "skip completed".
    old = conn.execute("""
        SELECT s.key, g.key FROM state AS s
        LEFT JOIN state AS g ON g.key = 'ai_generation_status:' || substr(s.key,length('ai_request_status:')+1)
        WHERE s.key GLOB 'ai_request_status:*'
          AND (s.value='null' OR json_extract(s.value,'$.status') IN (?,?,?,?,?,?))
          AND coalesce(json_extract(g.value,'$.status'),'') NOT IN ('submitted','running')
          AND (json_extract(s.value,'$.status') IS NOT 'applied' OR
               CASE json_extract(s.value,'$.operation')
                 WHEN 'character_sort' THEN EXISTS (SELECT 1 FROM state AS c
                     WHERE c.key='image_character_sort:' || substr(json_extract(s.value,'$.workspace_id'),7)
                       AND json_extract(c.value,'$.status')='classified')
                 WHEN 'image_name' THEN EXISTS (SELECT 1 FROM state AS a
                     WHERE a.key='image_processing:' || substr(json_extract(s.value,'$.workspace_id'),7)
                       AND json_type(a.value, CASE WHEN json_extract(s.value,'$.message')='图片名称已更新'
                                                   THEN '$.name' ELSE '$.organize' END)='object')
                 ELSE 1 END)
        ORDER BY json_extract(s.value,'$.updated') DESC, s.rowid DESC LIMIT -1 OFFSET ?
    """, (*COMPLETED, STATUS_LIMIT)).fetchall()
    keys = [key for row in old for key in row if key is not None]
    conn.executemany('DELETE FROM state WHERE key=?', ((key,) for key in keys))
    return keys


class AIReplyError(ValueError):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status

def ignore_progress(kind, value=None):
    pass


OUTPUT_LIMIT_REASONS = ('length', 'max_tokens', 'max_output_tokens', 'incomplete')


def normalize_finish_reason(reason):
    # Relay strings are an API boundary; retain the raw value in progress events.
    return reason.strip().lower() if isinstance(reason, str) else reason


class RequestTrace:
    def __init__(self, store, pid, rid, model, operation, conversation_id=None, workspace_id=None):
        self.store, self.pid = store, pid
        self.lock = threading.RLock()
        self._body, self._summary = [], []
        self.generation = None
        now = time.time()
        self.value = {'pid':pid,'request_id':rid,'conversation_id':conversation_id,'workspace_id':workspace_id,
                      'model':model,'operation':operation,'status':'sending',
                      'message':'','started':now,'updated':now,'elapsed':0,'received_chars':0,
                      'summary':'','preview':'','raw_text':'','finish_reason':'','usage':{},
                      'timeline':[{'status':'sending','time':now}]}
        self.key = 'ai_request_status:'+pid+':'+rid
        self.latest_key = latest_status_key(pid, workspace_id)
        with self.store.lock:
            initial = self.snapshot()
            self.store.put(self.key, initial)
            self.store.put(self.latest_key, initial)

    def _stage(self, status):
        if self.value['status'] != status:
            self.value['status'] = status
            self.value['timeline'].append({'status':status,'time':time.time()})

    def emit(self, kind, value=None):
        with self.lock:
            state = self.value
            state['updated'] = time.time()
            if kind == 'text':
                state['received_chars'] += len(value)
                self._body.append(value)
                self._stage('receiving')
            elif kind == 'text_done':
                self._body.clear()
                state['received_chars'] = len(value)
                state['raw_text'] = value
                state['preview'] = value[-16000:]
                if value:
                    self._stage('receiving')
            elif kind == 'summary':
                self._summary.append(value)
                if state['status'] != 'receiving':
                    self._stage('thinking')
            elif kind == 'summary_done':
                if not state['summary'] and not any(self._summary):
                    state['summary'] = value
            elif kind == 'retrying':
                self._body.clear()
                self._summary.clear()
                state['message'] = '回复未完整，正在重新获取完整内容'
                state['preview'] = state['raw_text'] = state['summary'] = state['finish_reason'] = ''
                state['received_chars'] = 0
                self._stage('retrying')
            elif kind == 'usage':
                state['usage'].update(value)
                if value.get('speed'):
                    state['speed'] = value['speed']
            elif kind in ('finish_reason', 'service_tier', 'speed', 'request_options', 'input_text', 'outbound'):
                state[kind] = copy.deepcopy(value)
            else:
                self._stage(kind)

    def snapshot(self):
        with self.lock:
            # Coalesce deltas once per observation rather than copying the whole reply per token.
            if self._body:
                self.value['raw_text'] += ''.join(self._body)
                self.value['preview'] = self.value['raw_text'][-16000:]
                self._body.clear()
            if self._summary:
                self.value['summary'] += ''.join(self._summary)
                self._summary.clear()
            result = self.value.copy()
            result['timeline'] = [entry.copy() for entry in result['timeline']]
            for key in ('usage', 'request_options', 'outbound'):
                if key in result:
                    result[key] = copy.deepcopy(result[key])
            stop = time.time() if result['status'] in RUNNING else result['updated']
            result['elapsed'] = max(0,round(stop-result['started'],1))
            return result

    def finish(self, status, message=''):
        with self.store.lock:
            with self.lock:
                self._stage(status)
                self.value['message'] = str(message)
                self.value['updated'] = time.time()
                result = self.snapshot()
            self.store.put(self.key,result)
            latest = self.store.get(self.latest_key,None)
            if latest and latest['request_id'] == result['request_id']:
                self.store.put(self.latest_key,result)
            return result

def sse_events(stream):
    data = []
    for raw in stream:
        line = raw.decode('utf-8').rstrip('\r\n')
        if line.startswith('data:'):
            data.append(line[5:].lstrip())
        elif not line and data:
            payload = '\n'.join(data)
            data = []
            if payload == '[DONE]':
                yield {'type':'done'}
                return
            yield json.loads(payload)
    if data:
        payload = '\n'.join(data)
        if payload != '[DONE]':
            yield json.loads(payload)

def read_chat_stream(stream, emit):
    output, refusal, finish = [], [], None
    for event in sse_events(stream):
        if 'error' in event:
            detail = event['error']
            raise AIReplyError('error',str(detail.get('message',detail)) if isinstance(detail,dict) else str(detail))
        if event.get('usage'):
            emit('usage',event['usage'])
        if event.get('service_tier'):
            emit('service_tier',event['service_tier'])
        choices = event.get('choices',[])
        if not choices:
            continue
        choice = choices[0]
        delta = choice.get('delta',{})
        text = delta.get('content')
        if text:
            if not isinstance(text,str):
                raise AIReplyError('error','返回正文不是文本，未填入')
            output.append(text); emit('text',text)
        summary = delta.get('reasoning_content') or delta.get('reasoning_summary')
        if isinstance(summary,str) and summary:
            emit('summary',summary)
        declined = delta.get('refusal')
        if declined:
            refusal.append(str(declined))
        if choice.get('finish_reason') is not None:
            finish = choice['finish_reason']; emit('finish_reason',finish)
    finish = normalize_finish_reason(finish)
    if refusal or finish in ('content_filter','refusal'):
        raise AIReplyError('refused',''.join(refusal) or '接口标记为拒绝或内容受限；未填入')
    if finish not in ('stop', *OUTPUT_LIMIT_REASONS):
        raise AIReplyError('incomplete','回复未完整结束（'+str(finish or '连接中断')+'）；未填入')
    return ''.join(output)

def read_claude_stream(stream, emit):
    output, finish, completed, refused = [], None, False, False
    for event in sse_events(stream):
        kind = event.get('type')
        if kind == 'error':
            raise AIReplyError('error',str(event['error'].get('message',event['error'])))
        if kind == 'message_start':
            if event['message'].get('usage'):
                emit('usage',event['message']['usage'])
        elif kind == 'content_block_start':
            block = event['content_block']
            if block['type'] == 'refusal':
                refused = True
            if block.get('text'):
                output.append(block['text']);emit('text',block['text'])
        elif kind == 'content_block_delta':
            delta = event['delta']
            if delta['type'] == 'text_delta':
                output.append(delta['text']);emit('text',delta['text'])
            elif delta['type'] == 'thinking_delta':
                emit('summary',delta['thinking'])
        elif kind == 'message_delta':
            if event['delta'].get('stop_reason'):
                finish = event['delta']['stop_reason'];emit('finish_reason',finish)
            if event.get('usage'):
                emit('usage',event['usage'])
        elif kind == 'message_stop':
            completed = True
            break
    finish = normalize_finish_reason(finish)
    if refused or finish in ('refusal', 'content_filter'):
        raise AIReplyError('refused',''.join(output) or '接口标记为拒绝；未填入')
    if not completed or finish not in ('end_turn', 'stop', *OUTPUT_LIMIT_REASONS):
        raise AIReplyError('incomplete','回复未完整结束（'+str(finish or '连接中断')+'）；未填入')
    return ''.join(output)
