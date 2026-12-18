"""Verified request boundaries shared by the desktop API clients."""
from contextlib import contextmanager
import copy
import http.client
import io
import json
import socket
import ssl
import struct
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile
import zlib

import certifi
from PIL import Image


class SameOriginRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        def origin(parsed):
            port = parsed.port if parsed.port is not None else (443 if parsed.scheme == 'https' else 80)
            return parsed.scheme, parsed.hostname, port

        original, redirected = urllib.parse.urlsplit(req.full_url), urllib.parse.urlsplit(newurl)
        if (req.get_method() not in ('GET', 'HEAD') or redirected.username is not None
                or redirected.password is not None or origin(original) != origin(redirected)):
            host = original.hostname
            raise RuntimeError('请求发生不安全的重定向，已停止发送；请检查服务地址（' + host + '）')
        return super().redirect_request(req, fp, code, msg, headers, newurl)


class ConnectingHTTPSConnection(http.client.HTTPSConnection):
    def connect(self):
        # Origin headers/body are sent only after connect() returns successfully.
        # A long SSE idle timeout must not also be paid on every failed TLS setup.
        idle_timeout = self.timeout
        deadline = time.monotonic() + min(30, idle_timeout)
        for attempt in range(3):
            try:
                self.timeout = min(15, deadline - time.monotonic())
                if self.timeout <= 0:
                    raise TimeoutError
                super().connect()
                self.sock.settimeout(idle_timeout)
                return
            except (OSError, http.client.HTTPException) as error:
                # close() would reset the in-flight HTTP request state to IDLE.
                sock, self.sock = self.sock, None
                if sock is not None:
                    sock.close()
                backoff = 0.5 * (attempt + 1)
                if attempt < 2 and _transient(error) and time.monotonic() + backoff < deadline:
                    time.sleep(backoff)
                    continue
                error._connection_setup_attempts = attempt + 1
                raise
            finally:
                self.timeout = idle_timeout


class ConnectingHTTPSHandler(urllib.request.HTTPSHandler):
    def https_open(self, request):
        return self.do_open(ConnectingHTTPSConnection, request, context=self._context)


def _opener(redirect_handler):
    context = ssl.create_default_context()
    context.load_verify_locations(cafile=certifi.where())
    context.set_alpn_protocols(['http/1.1'])
    return urllib.request.build_opener(
        urllib.request.ProxyHandler(), ConnectingHTTPSHandler(context=context),
        redirect_handler if redirect_handler is not None else SameOriginRedirect())


def _cause(error):
    return error.reason if isinstance(error, urllib.error.URLError) else error


def _transient(error):
    cause = _cause(error)
    if isinstance(cause, ssl.SSLCertVerificationError):
        return False
    return (isinstance(cause, (ssl.SSLEOFError, ConnectionResetError, ConnectionAbortedError, TimeoutError))
            or isinstance(cause, ssl.SSLError) and getattr(cause, 'reason', None) == 'UNEXPECTED_EOF_WHILE_READING')


class UnsentConnectionError(RuntimeError):
    """Transient failure before the origin request could be sent."""


def _network_error(error, request, reading):
    cause = _cause(error)
    host = urllib.parse.urlsplit(request.full_url).hostname
    if isinstance(cause, json.JSONDecodeError):
        detail = host + ' 返回的内容不是有效 JSON，请检查服务地址或代理响应。'
    elif isinstance(cause, UnicodeDecodeError):
        detail = host + ' 返回的数据编码无效，无法读取完整响应。'
    elif isinstance(cause, ssl.SSLCertVerificationError):
        detail = '与 ' + host + ' 的证书校验失败，请检查系统时间和代理证书；安全校验保持开启。'
    elif isinstance(cause, TimeoutError):
        detail = ('接收 ' if reading else '连接 ') + host + ' 超时，请检查网络或系统代理。'
    elif isinstance(cause, socket.gaierror):
        detail = '无法解析 ' + host + '，请检查 DNS、网络或系统代理。'
    elif isinstance(cause, (ssl.SSLError, ConnectionResetError, ConnectionAbortedError, http.client.RemoteDisconnected)):
        detail = '与 ' + host + ' 的安全连接被中断，请检查网络或系统代理后重试。'
    elif isinstance(cause, ConnectionRefusedError):
        detail = '无法连接 ' + host + '，请检查系统代理是否已启动及地址是否正确。'
    elif isinstance(cause, http.client.IncompleteRead):
        detail = host + ' 的响应未完整接收，请检查网络或系统代理后重试。'
    else:
        detail = '无法完成与 ' + host + ' 的网络通信，请检查网络或系统代理。'
    if reading:
        detail += '本次未获得完整结果。'
    setup_attempts = getattr(cause, '_connection_setup_attempts', 0)
    if setup_attempts:
        detail += '已尝试建立连接 ' + str(setup_attempts) + ' 次；请求尚未发送。'
        if not reading and _transient(cause):
            return UnsentConnectionError(detail)
    elif request.get_method() not in ('GET', 'HEAD'):
        detail += '请求可能已送达，未自动重复提交，避免重复计费。'
    return RuntimeError(detail)


_NETWORK_ERRORS = (urllib.error.URLError, OSError, http.client.HTTPException)


def _validate_generation_zip(raw):
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        images = 0
        for member in archive.infolist():
            data = archive.read(member)
            if member.filename.lower().endswith(('.png', '.webp')):
                with Image.open(io.BytesIO(data)) as image:
                    image.verify()
                with Image.open(io.BytesIO(data)) as image:
                    image.load()
                images += 1
        if not images:
            raise ValueError('响应中没有完整图片')


def _restore_zip_directory(raw):
    # Recover only complete local records; never guess sizes or missing image bytes.
    position, members = 0, []
    while position < len(raw):
        if raw[position:position + 4] in (b'PK\x01\x02', b'PK\x05\x06'):
            break
        if len(raw) - position < 30:
            raise ValueError('ZIP 文件头未完整接收')
        header = struct.unpack_from('<4s5H3L2H', raw, position)
        signature, _, flags, method, _, _, crc, packed_size, size, name_size, extra_size = header
        if signature != b'PK\x03\x04' or flags & 9 or method not in (0, 8):
            raise ValueError('ZIP 布局无法安全恢复')
        if packed_size == 0xffffffff or size == 0xffffffff:
            raise ValueError('ZIP64 目录未完整接收')
        name_start = position + 30
        start = name_start + name_size + extra_size
        end = start + packed_size
        if end > len(raw):
            raise ValueError('图片数据未完整接收')
        name = raw[name_start:name_start + name_size].decode('utf-8' if flags & 0x800 else 'cp437')
        packed = raw[start:end]
        if method == 8:
            decoder = zlib.decompressobj(-15)
            data = decoder.decompress(packed) + decoder.flush()
            if not decoder.eof or decoder.unused_data or decoder.unconsumed_tail:
                raise ValueError('图片压缩数据不完整')
        else:
            data = packed
        if len(data) != size or zlib.crc32(data) != crc:
            raise ValueError('图片数据校验失败')
        members.append((name, data))
        position = end
    if not members:
        raise ValueError('没有可恢复的完整图片')
    restored = io.BytesIO()
    with zipfile.ZipFile(restored, 'w', compression=zipfile.ZIP_STORED) as archive:
        for name, data in members:
            archive.writestr(name, data)
    return restored.getvalue()


def read_generation_response(response):
    chunks, failure = [], None
    while True:
        try:
            chunk = response.read1(64 * 1024)
        except http.client.IncompleteRead as error:
            chunks.append(error.partial)
            failure = error
            break
        except _NETWORK_ERRORS as error:
            failure = error
            break
        if not chunk:
            break
        chunks.append(chunk)
    raw = b''.join(chunks)
    try:
        try:
            archive = zipfile.ZipFile(io.BytesIO(raw))
        except zipfile.BadZipFile:
            raw = _restore_zip_directory(raw)
        else:
            archive.close()
        _validate_generation_zip(raw)
    except (OSError, ValueError, EOFError, SyntaxError, zipfile.BadZipFile, zlib.error, struct.error) as error:
        raise RuntimeError('生图响应未获得完整、可校验的图片（已接收 ' + str(sum(map(len, chunks))) +
                           ' 字节）。服务端可能已扣点，未自动重发；可确认后重试失败图片。') from (failure or error)
    return raw


@contextmanager
def open_response(request, timeout, redirect_handler=None):
    for attempt in range(2):
        opener = _opener(redirect_handler)
        try:
            attempt_request = copy.deepcopy(request) if request.get_method() in ('GET', 'HEAD') else request
            response = opener.open(attempt_request, timeout=timeout)
            break
        except urllib.error.HTTPError:
            raise
        except _NETWORK_ERRORS as error:
            if (attempt == 0 and request.get_method() in ('GET', 'HEAD') and _transient(error)
                    and not getattr(_cause(error), '_connection_setup_attempts', 0)):
                continue
            raise _network_error(error, request, False) from error
    try:
        with response:
            yield response
    except urllib.error.HTTPError:
        raise
    except (_NETWORK_ERRORS + (json.JSONDecodeError, UnicodeDecodeError)) as error:
        raise _network_error(error, request, True) from error
