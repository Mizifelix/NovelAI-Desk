"""法典图鉴（novelai.quicktagcloud.com）对接：按例图地址查出画师串并下载例图。

只读取站点公开发布的数据与图片；数据按发布版本缓存在 data/quicktag-cache。
"""
import json
import re
import threading
import time
import urllib.request
from pathlib import PurePosixPath

from network_transport import open_response

SITE_URL = 'https://novelai.quicktagcloud.com/?c=artist_nai5_personal'
ASSET_BASE = 'https://assets.quicktagcloud.com'
IMAGE_RE = re.compile(r'^https://assets\.quicktagcloud\.com/images/([A-Za-z0-9_-]{1,80})/([A-Za-z0-9_.-]{1,160}\.(?:jpe?g|png|webp))(?:\?[^#\s]*)?$')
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


def parse_image_url(url):
    match = IMAGE_RE.match(url if isinstance(url, str) else '')
    if not match:
        raise ValueError('不是法典图鉴的例图地址')
    return match.group(1), match.group(2)


class QuickTagCatalog:
    def __init__(self, data_root):
        self.cache = data_root / 'quicktag-cache'
        self.lock = threading.RLock()
        self.pointer = None
        self.pointer_time = 0
        self.indexes = {}

    def _release(self):
        if self.pointer is None or time.time() - self.pointer_time > POINTER_TTL:
            pointer = json.loads(_get(ASSET_BASE + '/data/v2/current.json', 1024 * 1024))
            manifest = pointer.get('manifest')
            if not isinstance(manifest, str) or not re.fullmatch(r'data/v2/releases/[A-Za-z0-9_-]+/manifest\.json', manifest):
                raise ValueError('法典图鉴数据版本格式不正确')
            self.pointer = {'release': pointer['release'], 'root': ASSET_BASE + '/' + str(PurePosixPath(manifest).parent)}
            self.pointer_time = time.time()
        return self.pointer

    def _index(self, codex):
        release = self._release()
        key = (release['release'], codex)
        if key in self.indexes:
            return self.indexes[key]
        folder = self.cache / release['release']
        path = folder / (codex + '.json')
        if path.is_file():
            raw = path.read_bytes()
        else:
            raw = _get(release['root'] + '/' + codex + '.json', MAX_JSON, timeout=180)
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
        for entry in entries:
            if not isinstance(entry, dict):
                continue
            images = entry.get('images') or ([{'path': entry.get('image'), 'rawTag': entry.get('tags')}] if entry.get('image') else [])
            for image in images:
                if isinstance(image, dict) and isinstance(image.get('path'), str):
                    index[image['path']] = (entry, image)
        self.indexes = {key: index}
        return index

    def lookup(self, url):
        codex, filename = parse_image_url(url)
        with self.lock:
            found = self._index(codex).get(filename)
        if found is None:
            raise ValueError('在法典图鉴数据里找不到这张例图，可能是网站刚更新，请稍后再试')
        entry, image = found
        text = str(image.get('rawTag') or entry.get('tags') or '').strip()
        if not text:
            raise ValueError('这张例图没有画师串')
        name = str(entry.get('styleArtistTitle') or entry.get('title') or '').strip()
        return {'text': text, 'name': name[:80], 'group': str(entry.get('styleGroupName') or ''),
                'codex': codex, 'filename': filename}

    def entry(self, url):
        codex, filename = parse_image_url(url)
        with self.lock:
            found = self._index(codex).get(filename)
        if found is None:
            raise ValueError('在法典图鉴数据里找不到这张例图，可能是网站刚更新，请稍后再试')
        entry, image = found
        text = lambda value: str(value or '').strip()
        characters = []
        for index, item in enumerate(entry.get('characterPrompts') or []):
            if isinstance(item, dict) and (text(item.get('prompt')) or text(item.get('negative'))):
                characters.append({'name': text(item.get('label')) or '角色 ' + str(index + 1),
                                   'positive': text(item.get('prompt')), 'negative': text(item.get('negative'))})
        path = entry.get('stylePath') or entry.get('path') or []
        return {'id': text(entry.get('id')), 'title': text(entry.get('styleArtistTitle') or entry.get('title')),
                'path': ' › '.join(str(part) for part in path if part) if isinstance(path, list) else '',
                'positive': text(image.get('rawTag') or entry.get('tags')), 'negative': text(entry.get('negative')),
                'characters': characters, 'note': text(entry.get('note'))[:4000], 'codex': codex, 'filename': filename}

    def fetch_image(self, url):
        parse_image_url(url)
        return _get(url, MAX_IMAGE)


# 注入法典图鉴页面：悬停例图出现“＋ 画师串”“→ 送到画稿”，快捷键 S / D
INJECT_JS = r"""
(()=>{
if(window.__naiDeskArtist)return;window.__naiDeskArtist=true;
const RE=/^https:\/\/assets\.quicktagcloud\.com\/images\/[A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+\.(?:jpe?g|png|webp)(?:\?|$)/;
const css=document.createElement('style');css.textContent=`
#naiDeskBar{position:fixed;z-index:2147483646;display:none;gap:6px}
#naiDeskBar button{display:inline-flex;align-items:center;gap:4px;padding:7px 11px;border:0;border-radius:999px;background:#2c2822;color:#fbf6ec;font:600 12.5px/1 system-ui,'Microsoft YaHei UI',sans-serif;box-shadow:0 6px 18px rgba(0,0,0,.35);cursor:pointer;transition:background .15s,transform .1s;white-space:nowrap}
#naiDeskBar button:hover{background:#e04a23}#naiDeskBar button:active{transform:translateY(1px)}#naiDeskBar button.saved{background:#2f8a5f}#naiDeskBar button.busy{opacity:.75;cursor:progress}
#naiDeskBar kbd{font:600 10px/1 system-ui;opacity:.6;border:1px solid rgba(255,255,255,.35);border-radius:4px;padding:2px 4px}
#naiDeskToast{position:fixed;z-index:2147483647;left:50%;bottom:28px;transform:translateX(-50%);max-width:min(560px,90vw);padding:10px 16px;border-radius:10px;background:rgba(44,40,34,.96);color:#fbf6ec;font:500 13px/1.5 system-ui,'Microsoft YaHei UI',sans-serif;box-shadow:0 12px 30px rgba(0,0,0,.4);display:none;white-space:pre-line}
#naiDeskToast.error{background:rgba(143,47,31,.96)}`;
document.documentElement.append(css);
const bar=document.createElement('div');bar.id='naiDeskBar';
const artistBtn=document.createElement('button');artistBtn.type='button';artistBtn.id='naiDeskSave';
const sendBtn=document.createElement('button');sendBtn.type='button';sendBtn.id='naiDeskSend';
bar.append(artistBtn,sendBtn);document.documentElement.append(bar);
const toast=document.createElement('div');toast.id='naiDeskToast';document.documentElement.append(toast);
let current=null,saved=new Set(),timer=0,busy='';
const file=src=>src.split('?')[0].split('/').pop();
const api=()=>window.pywebview&&window.pywebview.api;
const show=(text,error)=>{toast.textContent=text;toast.className=error?'error':'';toast.style.display='block';clearTimeout(timer);timer=setTimeout(()=>toast.style.display='none',error?5000:2600);};
const label=()=>{const has=current&&saved.has(file(current.currentSrc||current.src));
  artistBtn.innerHTML=busy==='artist'?'保存中…':has?'✓ 已在画师串库':'＋ 画师串 <kbd>S</kbd>';artistBtn.classList.toggle('saved',!!has&&busy!=='artist');artistBtn.classList.toggle('busy',busy==='artist');
  sendBtn.innerHTML=busy==='send'?'发送中…':'→ 送到画稿 <kbd>D</kbd>';sendBtn.classList.toggle('busy',busy==='send');};
const refresh=()=>{const a=api();if(a&&a.saved_sources)a.saved_sources().then(list=>{saved=new Set(list);label();}).catch(()=>{});};
const place=()=>{if(!current||!current.isConnected){bar.style.display='none';return;}const r=current.getBoundingClientRect();if(r.width<60||r.height<60||r.bottom<0||r.top>innerHeight){bar.style.display='none';return;}bar.style.left=Math.max(6,r.left+8)+'px';bar.style.top=Math.max(6,r.top+8)+'px';bar.style.display='flex';label();};
const imageAt=(x,y)=>{for(const el of document.elementsFromPoint(x,y)){if(bar.contains(el))return current;if(el.tagName==='IMG'&&RE.test(el.currentSrc||el.src))return el;}return null;};
let frame=0;
document.addEventListener('mousemove',e=>{if(frame)return;frame=requestAnimationFrame(()=>{frame=0;current=imageAt(e.clientX,e.clientY);place();});},true);
addEventListener('scroll',()=>place(),true);addEventListener('resize',()=>place());
const run=async kind=>{
  if(!current||busy)return;const src=current.currentSrc||current.src,a=api();
  if(!(a&&a.save_artist&&a.send_entry)){show('NovelAI Desk 连接未就绪，请稍后再试',true);return;}
  busy=kind;label();
  try{
    if(kind==='artist'){const r=await a.save_artist(src);saved.add(file(src));
      show((r.status==='exists'?'画师串库里已有：':r.status==='updated'?'已补上例图：':'已存入画师串库：')+(r.name?r.name+'\n':'')+r.text);}
    else{const r=await a.send_entry(src);show('已送到 NovelAI Desk'+(r.title?'：'+r.title:''));}
  }catch(err){show((kind==='artist'?'保存失败：':'发送失败：')+(err&&err.message||err),true);}
  finally{busy='';label();}
};
artistBtn.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();run('artist');},true);
sendBtn.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();run('send');},true);
['mousedown','mouseup','pointerdown','pointerup','dblclick'].forEach(t=>bar.addEventListener(t,e=>e.stopPropagation(),true));
document.addEventListener('keydown',e=>{const k=e.key.toLowerCase();if((k==='s'||k==='d')&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&current&&!/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement&&document.activeElement.tagName||'')&&!(document.activeElement&&document.activeElement.isContentEditable)){e.preventDefault();e.stopPropagation();run(k==='s'?'artist':'send');}},true);
window.addEventListener('pywebviewready',refresh);setTimeout(refresh,800);setInterval(refresh,15000);
})();
"""
