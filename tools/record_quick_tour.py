"""Record the public Desk in an isolated offline browser. Requires Pillow and Chrome/Edge.

    python -B tools/record_quick_tour.py [--save-frames DIRECTORY]

Only the renderer in app.py runs. No user library, webview bridge, tokenizers,
AI clients, account, or network images are used. CDP talks only to loopback.
"""
import argparse
import ast
import base64
from contextlib import contextmanager
import http.client
import io
import json
from math import cos, sin
import os
from pathlib import Path
from random import Random
import re
import shutil
import socket
import struct
import subprocess
import tempfile
import time

from PIL import Image, ImageColor, ImageDraw, ImageFilter, ImageStat

ROOT = Path(__file__).resolve().parents[1]
SIZE = 1480, 880
EXCLUDE = re.compile(r'loli|萝莉|shota|正太|幼女|做爱|R[- ]?18|NSFW|underage|未成年|18岁以下|\b(?:minor|child)(?:s|ren)?\b', re.I)


def artwork(index):
    """Four paper-cut landscapes, with a ginger tabby watching the lake."""
    rng = Random(815 + index)
    w, h = 1152, 960
    art = Image.new('RGB', (w, h))
    pen = ImageDraw.Draw(art)
    sky, horizon, water, ridge, near, bank, light = [
        ('#61b5d4', '#ffe3ac', '#4897ac', '#98b8ac', '#4f8e8c', '#184c54', '#fff5c7'),
        ('#19234c', '#ed94a5', '#344b87', '#7a6696', '#47406d', '#141f43', '#ffe6bf'),
        ('#ee9d71', '#fff6cc', '#da9276', '#dbab7d', '#a06856', '#462f3e', '#fffade'),
        ('#373163', '#7fdbcf', '#406899', '#518b9e', '#26576b', '#11284b', '#e0fff3')
    ][index]

    def wash(y0, y1, a, b):
        a, b = ImageColor.getrgb(a), ImageColor.getrgb(b)
        for y in range(y0, y1):
            pen.line((0, y, w, y), tuple(round(i+(j-i)*(y-y0)/(y1-y0)) for i, j in zip(a, b)))

    def oval(x, y, rx, ry, color):
        pen.ellipse((x-rx, y-ry, x+rx, y+ry), color)

    wash(0, 510, sky, horizon)
    wash(510, h, horizon, water)
    sx, sy = [(758, 264), (352, 221), (675, 336), (842, 220)][index]
    glow = Image.new('L', art.size)
    ImageDraw.Draw(glow).ellipse((sx-175, sy-175, sx+175, sy+175), 115)
    art.paste(light, (0, 0, w, h), glow.filter(ImageFilter.GaussianBlur(104)))
    if index % 2:
        for _ in range(175):
            x, y = rng.randrange(w), rng.randrange(340)
            r = rng.choice([1, 1, 2, 3])
            oval(x, y, r, r, light)
            if r == 3:
                pen.line((x-7, y, x+7, y), light)
                pen.line((x, y-7, x, y+7), light)
    else:
        for _ in range(12):
            x, y = rng.randrange(w), rng.randrange(100, 350)
            for i in range(7):
                oval(x+24*i, y-rng.randrange(8), 28+i*6, 4+rng.randrange(12), light)
    oval(sx, sy, 90, 90, light)
    for n, color in enumerate((ridge, near, bank)):
        points = []
        for x in range(0, w+16, 8):
            y = 375+52*n+63*sin(x/127+2*n+index)+24*cos(x/38+n)+rng.randrange(-9, 10)
            if n == 2:
                y = min(508, y+68*sin(x/w*3.14))
                for j in range(3):
                    pen.polygon([(x-8, y+6), (x, y-rng.randrange(4, 37)), (x+6, y+6)], color)
            points.append((x, min(511, y)))
        pen.polygon([(0, 513), *points, (w, 513)], color)
    for _ in range(1250):
        x, y = rng.randrange(w), rng.randrange(514, h)
        length = rng.randrange(6, 50)
        color = light if abs(x-sx) < rng.randrange(20, 200) else rng.choice([water, horizon, ridge])
        pen.line((x, y, x+length, y), color, rng.randrange(1, 5))
    if index in (1, 2):
        # Three tiers, curved eaves and lit windows.
        x = 797 if index == 1 else 327
        for i in range(3):
            y, r = 465-i*84, 137-i*23
            pen.rectangle((x-r//2, y-52, x+r//2, y+42), bank)
            for j in range(-2, 3):
                oval(x+j*14, y+8, 4, 12, light)
            pen.polygon([(x-r, y-38), (x-r+30, y-33), (x, y-100),
                         (x+r-30, y-33), (x+r, y-38), (x+r-22, y-13), (x-r+22, y-13)], bank)
        pen.line((x, y-142, x, y), bank, 5)
    for x, y, scale in [(803, 608, 85), (654, 548, 42)]:
        pen.polygon([(x-scale//2, y), (x+scale//2, y), (x+scale//3, y+12), (x-scale//3, y+12)], bank)
        pen.polygon([(x-4, y-scale), (x-4, y-5), (x-scale//2, y-5)], '#fff9e3')
        pen.polygon([(x+2, y-scale*0.8), (x+2, y-5), (x+scale//3, y-5)], '#f58452')
    for _ in range(6):
        x, y = rng.randrange(265, 624), rng.randrange(133, 302)
        pen.line([(x-13, y-6), (x, y), (x+11, y-9)], bank, 4)
    pen.polygon([(0, 707), (396, 778), (814, 860), (w, 746), (w, h), (0, h)], bank)
    for _ in range(520):
        x = rng.randrange(w)
        y = rng.randint(680+int(160*sin(x/w*3.14)), 978)
        pen.line((x, y+95, x+rng.randint(-33, 33), y), rng.choice([near, ridge, bank]), 4)
        if rng.random() < .55:
            r = rng.randrange(3, 11)
            oval(x, y, r, r, rng.choice([light, '#ffab59', '#ffa691', '#fff5e7']))
    if index == 0:
        # Tabby in profile: curved tail, ears, muzzle and whiskers.
        fur, amber, shade = '#ed8433', '#ffb64d', '#bf522a'
        for i in range(155):
            x, y = 385-i*1.65, 819+32*sin(i/39)
            oval(x, y, 22, 22, shade if i % 32 < 9 else fur)
        oval(390, 711, 100, 142, fur)
        oval(414, 710, 79, 134, amber)
        oval(468, 740, 28, 101, light)
        oval(481, 829, 39, 17, light)
        for y in (676, 725, 770):
            pen.polygon([(301, y), (371, y+19), (303, y+25)], shade)
        for x in (337, 451):
            pen.polygon([(x, 531), (x+5, 414), (x+71, 503)], fur)
            pen.polygon([(x+15, 481), (x+17, 443), (x+49, 483)], shade)
        oval(422, 545, 105, 88, amber)
        oval(484, 581, 53, 32, light)
        for i in range(3):
            pen.polygon([(321, 512+i*27), (384, 525+i*23), (325, 537+i*23)], shade)
        oval(487, 537, 8, 14, bank)
        oval(489, 531, 3, 4, '#ffffff')
        oval(530, 565, 9, 6, bank)
        for i in range(-1, 2):
            pen.line((483, 579+i*5, 567, 581+i*18), '#89442c', 2)
        pen.line((365, 625, 475, 621), '#256986', 15)
        oval(469, 635, 11, 11, light)
    return art.resize((768, 640), Image.Resampling.LANCZOS)


def renderer():
    # Isolate the real renderer and literal defaults, without importing any of
    # the app's account, storage, webview, or third-party tokenizer modules.
    path = ROOT / 'source/app.py'
    tree = ast.parse(path.read_text(encoding='utf-8'))
    values = {n.targets[0].id: ast.literal_eval(n.value) for n in tree.body
              if isinstance(n, ast.Assign) and isinstance(n.targets[0], ast.Name)
              and n.targets[0].id in ('DEFAULT', 'VERSION', 'MODELS')}
    render = next(n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == 'render_ui_html')
    scope = {'json': json, 'Path': Path}
    exec(compile(ast.Module([render], type_ignores=[]), str(path), 'exec'), scope)
    return scope['render_ui_html'](path.parent / 'ui'), values


def data_url(img):
    buf = io.BytesIO()
    img.save(buf, format='PNG')
    return 'data:image/png;base64,' + base64.b64encode(buf.getvalue()).decode('ascii')


# Minimal, synchronous Chrome DevTools client. The port belongs to our fresh
# profile; do not discover or attach to an existing browser.
class Page:
    def __init__(self, port, target):
        self.sock = socket.create_connection(('127.0.0.1', port), timeout=25)
        key = base64.b64encode(os.urandom(16)).decode()
        self.sock.sendall((f'GET /devtools/page/{target} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n'
                           'Upgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\n'
                           f'Sec-WebSocket-Key: {key}\r\n\r\n').encode())
        self.stream = self.sock.makefile('rb')
        if b' 101 ' not in self.stream.readline():
            raise RuntimeError('DevTools connection rejected')
        while self.stream.readline().strip():
            pass
        self.seq = 0

    def call(self, method, **params):
        self.seq += 1
        body = json.dumps(dict(id=self.seq, method=method, params=params)).encode()
        mask = os.urandom(4)
        n = len(body)
        size = bytes([128+n]) if n < 126 else b'\xfe'+struct.pack('!H', n)
        self.sock.sendall(b'\x81'+size+mask+bytes(v ^ mask[i % 4] for i, v in enumerate(body)))
        fragments = []
        while True:
            op, n = self.stream.read(2)
            if op & 15 == 8:
                raise RuntimeError('Browser closed the connection')
            n &= 127
            if n >= 126:
                n = int.from_bytes(self.stream.read(2 if n == 126 else 8), 'big')
            fragments.append(self.stream.read(n))
            if op & 128:
                answer = json.loads(b''.join(fragments))
                fragments.clear()
                if answer.get('id') == self.seq:
                    if 'error' in answer:
                        raise RuntimeError(answer['error'])
                    return answer['result']

    def js(self, expression):
        reply = self.call('Runtime.evaluate', expression=expression, awaitPromise=True, returnByValue=True)
        if 'exceptionDetails' in reply:
            raise RuntimeError(reply['exceptionDetails'])
        return reply['result'].get('value')


@contextmanager
def browser(folder):
    candidates = [Path(os.environ[env]) / exe for env in ('PROGRAMFILES', 'PROGRAMFILES(X86)') if env in os.environ
                  for exe in ('Google/Chrome/Application/chrome.exe', 'Microsoft/Edge/Application/msedge.exe')]
    exe = next((p for p in candidates if p.is_file()), None) or shutil.which('google-chrome') or shutil.which('chromium')
    if not exe:
        raise FileNotFoundError('Install Chrome or Edge')
    flags = ['--headless=new', '--disable-gpu', '--in-process-gpu', '--no-first-run',
             '--disable-extensions', '--disable-sync', '--no-default-browser-check', '--disable-background-networking',
             '--disable-component-update', '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND',
             '--remote-debugging-port=0', '--user-data-dir='+str(folder/'profile')]
    if os.name == 'nt':  # Match the project's Windows offline DOM harness.
        flags.append('--no-sandbox')
    env = dict(os.environ, TEMP=str(folder), TMP=str(folder), LOCALAPPDATA=str(folder))
    with (folder.joinpath('chrome.log').open('wb') as log,
          subprocess.Popen([exe, *flags, 'about:blank'], cwd=folder, env=env,
                           stdout=subprocess.DEVNULL, stderr=log) as proc):
        try:
            marker = folder / 'profile/DevToolsActivePort'
            deadline = time.monotonic()+20
            while not marker.exists():
                if proc.poll() is not None or time.monotonic() > deadline:
                    raise RuntimeError('Chrome failed to start: '+(folder/'chrome.log').read_text('utf8')[-800:])
                time.sleep(.1)
            port = int(marker.read_text().splitlines()[0])
            conn = http.client.HTTPConnection('127.0.0.1', port, timeout=10)
            conn.request('GET', '/json/list')
            target = next(t for t in json.load(conn.getresponse()) if t['type']=='page' and t['url']=='about:blank')
            conn.close()
            page = Page(port, target['id'])
            page.call('Emulation.setDeviceMetricsOverride', width=SIZE[0], height=SIZE[1], deviceScaleFactor=1, mobile=False)
            page.call('Network.enable')
            page.call('Network.setBlockedURLs', urls=['http://*', 'https://*', 'ws://*', 'wss://*'])
            yield page
            page.call('Browser.close')
            page.stream.close()
            page.sock.close()
            proc.wait(timeout=10)
        finally:
            if proc.poll() is None:
                proc.kill()

# The page receives only these in-memory responses. No production API object
# is created. Real controls, event handlers and CSS drive all scene changes.
SETUP = r"""
const pause = ms => new Promise(resolve => setTimeout(resolve,ms));
const click = id => $(id).click();
async function prepare() {
  const names=['Lake · 01','Moonrise · 02','Amber · 03','Aurora · 04'];
  draft=ensurePromptCores({...demo.DEFAULT,model:'nai-diffusion-5-full',width:768,height:640,
    title:'Lake • Dawn',seed:'48216',
    positive:'1.2::watercolor::, alpine lake, mountains, sailboats, wildflowers, 0.9::soft light::, clouds, flying birds, golden hour',
    negative:'blurry, lowres, watermark',
    characters:[{name:'Mikan',positive:'orange tabby cat, sitting, side view, striped tail',negative:'blurred whiskers'}]});
  images=pictures.map((src,i)=>({id:String(i),folder:'Art',path:names[i]+'.png',title:names[i],image:src,
    thumb:src,favorite:true,character_names:[],missing:false,snapshot:clone(draft)}));
  folders=[{name:'Art',count:images.length,empty:false}];
  const refs=images.map((im,i)=>({id:im.id,name:im.title,type:i?'style':'character',
    strength:i ? .8 : 1,fidelity:1,enabled:true}));
  const thumbs=Object.fromEntries(images.map(im=>[im.id,im.thumb]));
  api={
    image:async id=>images[Number(id)],image_reverse_state:async()=>null,
    image_lineage_thumbnails:async()=>thumbs, workspace_ui:async()=>({left:.235,right:.37,core_open:false}),
    gallery_view:async()=>({height:.275,width:.46,thumb_size:104,dock:'bottom'}),
    gallery_snapshot:async()=>({images,hasMore:false}),gallery_previews:async()=>thumbs,
    favorite_precise_references:async()=>refs,recent_precise_references:async()=>refs.slice(0,2),
    precise_reference_thumbnails:async()=>thumbs,
    image_edit_source:async id=>({src:pictures[id],width:768,height:640,output_width:768,output_height:640}),
    quote_cost:async()=>({known:false}),quote_director_tool:async()=>({known:false,input_width:768,input_height:640}),
    save_draft:async()=>({saved:true,image_id:null}),save_ui_language:async code=>code,
    prompt_tag_index:async()=>[
      ['watercolor','水彩','画风'],['alpine lake','山湖','风景'],['mountains','群山','风景'],
      ['sailboats','帆船','风景'],['wildflowers','野花','风景'],['soft light','柔光','光线'],
      ['clouds','云朵','风景'],['flying birds','飞鸟','风景'],
      ['golden hour','黄金时刻','光线'],['backlight','逆光','光线'],['moonlight','月光','光线'],
      ['blurry','模糊','画质'],['lowres','低清','画质'],['watermark','水印','画质']
    ].map(([tag,zh,cat])=>({tag,zh,cat})),
    continuous_last:async()=>null,post_gen_review_settings:async()=>({enabled:false,mode:'suggest',max_retries:1,compare_previous:true}),
    prompt_tokens:async(model,texts)=>({counts:Object.fromEntries(Object.entries(texts).map(([id,t])=>[id,t.split(/\W+/).filter(Boolean).length]))})
  };
  DeskI18n.init('zh-CN',api);
  for(const [key,label] of Object.entries(demo.MODELS))$('model').add(new Option(label,key));
  bindV2InputComposition();bindChatDraftInput();bindAdvancedPrompts(false);bindConciseMode(false);
  bindAIAutoGeneration(false);bindV2ReplaceClean(true);
  renderDraft();renderPresets();renderFolders();renderGallery();bind();
  bindImageLineage();bindV2ParameterDiff();bindPromptImport();bindWorkbench();bindV2EditorFocus();bindAIStatus();bindV2AIComposer();
  bindAppGuide();bindArtistStyles();bindPromptInspector();bindPromptCompare();bindReversePrompt();bindPromptTags();
  await bindGalleryLayout();await bindWorkspaceLayout();
  await bindContinuousGeneration();bindUITidy();await bindPostGenReview();arrangeConciseTools();
  showLeftPanel('chat');await selectImage('0');
  $('saveStatus').textContent=demo.VERSION;
}
async function checkScene(selector) {
  await document.fonts.ready;
  await Promise.all([...document.images].filter(img=>img.checkVisibility() && img.src).map(img=>img.decode()));
  await pause(500);
  const target=document.querySelector(selector);
  const visible=el=>el.checkVisibility({opacityProperty:true,visibilityProperty:true}) &&
    el.getBoundingClientRect().bottom>0 && el.getBoundingClientRect().top<innerHeight;
  if(!target || !visible(target)) throw Error('Missing scene: '+selector);
  if(target.classList.contains('prompt-tag-actionbar') || selector==='#promptAutocomplete'){
    const view=promptTagViews.get('positive'),zoomed=selector==='#promptAutocomplete';
    const inside=el=>{
      const r=el.getBoundingClientRect();
      return visible(el) && r.left>=0 && r.top>=0 && r.bottom<=innerHeight && r.right<=innerWidth;
    };
    const badge=view.list.querySelector('.prompt-tag-weight');
    const pane=document.querySelector('.editor-scroll').getBoundingClientRect();
    const labels=document.querySelectorAll('.prompt-tag-body,.prompt-tag-zh,.prompt-tag-weight');
    if(!badge || badge.textContent!=='1.2×' || view.list.querySelector('.prompt-tag-zh').textContent!=='水彩' ||
       [...labels].some(el=>visible(el) && el.scrollWidth>el.clientWidth) ||
       $('promptViewBar').getBoundingClientRect().top<pane.top || view.actionbar.getBoundingClientRect().bottom>pane.bottom ||
       target.getBoundingClientRect().right>pane.right ||
       ![badge,view.actionbar,view.actions.suggest,target,$('promptViewBar'),$('chatInput'),$('mainImage'),$('gallery')].every(inside))
      throw Error('Incomplete prompt cards or workspace');
    if(zoomed && (getPromptLayout().zoom!=='positive' || getPromptLayout().mode!=='stack' ||
        !$('negative').closest('.prompt-parts').classList.contains('prompt-zoom-folded') ||
        !target.matches(':popover-open') || !target.innerText.includes('月光')))
      throw Error('Missing in-place zoom or bilingual suggestions');
  }
  if(selector==='#uiLanguage' && /\p{Script=Han}/u.test($('promptViewBar').innerText))
    throw Error('Untranslated prompt controls');
  if(selector==='#characterCoordsGrid' && document.querySelectorAll('#characterCoordsGrid [data-cell]').length!==25)
    throw Error('Incomplete coordinate grid');
  if(selector==='#inpaintMaskCanvas' && $('inpaintDone').disabled)throw Error('Empty mask');
  if(selector==='#continuousPanel' && ($('continuousStop').disabled||!['PreciseToggle','Review','Stop'].every(key=>visible(key==='Stop'?$('continuousStop'):$('continuous'+key).parentElement))))
    throw Error('Missing sequence controls');
  const boxes=['uiLanguage','accountBtn','lineageEditorTab'].map(id=>$(id).getBoundingClientRect());
  if(boxes.some(b=>!b.width||b.right>innerWidth||Math.abs(b.top-boxes[0].top)>8)||boxes[0].right>boxes[1].left)
    throw Error('Top bar: '+JSON.stringify(boxes));
  if(selector==='#directorTools' && ($('directorTools').children.length!==6 || $('directorEmotions').children.length!==23))
    throw Error('Incomplete director tools');
  if(selector==='#preciseReferenceFavoriteGrid img' && $('preciseReferenceTabs').children.length!==5)
    throw Error('Incomplete reference tabs');
  const fields=[...document.querySelectorAll('input,textarea,select,[title],[aria-label]')].filter(visible);
  return {size:[innerWidth,innerHeight],errors:window.tourErrors,
    toast:$('toast').hidden?'':$('toast').innerText,
    text:[document.body.innerText,...fields.flatMap(el=>[el.value,el.placeholder,el.title,el.ariaLabel])].join('\n'),
    dialogs:[...document.querySelectorAll('dialog[open]')].map(el=>el.id)};
}
"""

SCENES = [
    ('studio', 1500, '#mainImage', "await prepare()"),
    ('blocks', 2450, '#positive + .prompt-tags-view .prompt-tag-actionbar', """
        click('promptQuickBlocksMode');click('promptSizeTallBtn');
        await new Promise(requestAnimationFrame);
        promptTagViews.get('positive').chips.get(0).button.click()
    """),
    ('zoom', 2400, '#promptAutocomplete', """
        click('promptLayoutStackBtn');document.querySelector('button[data-prompt-zoom=positive]').click();
        $('promptViewBar').scrollIntoView({block:'start'});document.querySelector('.editor-scroll').scrollTop-=12;
        const view=promptTagViews.get('positive');
        view.chips.get(8).button.click();view.actions.suggest.click()
    """),
    ('references', 1500, '#preciseReferenceFavoriteGrid img', """
        click('promptQuickTextMode');click('promptLayoutSideBtn');click('promptSizeCompactBtn');
        click('preciseReferenceQuickBtn');document.querySelector('[data-reference-tab=favorites]').click()
    """),
    ('coordinates', 1350, '#characterCoordsGrid', """
        click('preciseReferenceBack');click('characterCoordsToggle');
        document.querySelector('[data-cell=B4]').click();
        $('characterCoordsPanel').scrollIntoView({block:'center'});
        $('characterCoordsPanel').scrollTop=$('characterCoordsPanel').scrollHeight
    """),
    ('director', 1650, '#directorTools', """
        click('characterCoordsToggle');await openImageEdit('0','director');
        document.querySelector('[data-director-tool=emotion]').click();
        $('directorEmotions').scrollIntoView({block:'nearest'})
    """),
    ('mask', 1500, '#inpaintMaskCanvas', """
        void openImageEdit('0','infill');await pause(400);
        const canvas=$('inpaintMaskCanvas'),r=canvas.getBoundingClientRect();
        for(let i=0;i<=20;++i)canvas.dispatchEvent(new PointerEvent(i===0?'pointerdown':i===20?'pointerup':'pointermove',
          {bubbles:true,button:0,buttons:i===20?0:1,pointerId:1,clientX:r.x+r.width*(.63+i*.006),
           clientY:r.y+r.height*(.61+.025*Math.sin(i))}))
    """),
    ('sequence', 1800, '#continuousPanel', r"""
        click('inpaintCancel');await pause(80);document.querySelector('[data-edit-mode=generate]').click();
        click('continuousOpen');await pause(100);
        $('continuousOpening').value='一只橘猫在湖边看帆船出发。';
        $('continuousEnding').value='\n月亮升起，湖面映出远处的灯火。';
        $('continuousPreciseToggle').click();await pause(120);
        const view=sequenceActiveView('continuous');
        view.busy=true;sequenceControls(view);
        $('continuousPanel').scrollTop=$('continuousPanel').scrollHeight
    """),
    ('guide', 1550, '#starterTask', """
        const view=sequenceActiveView('continuous');
        view.busy=false;sequenceControls(view);
        click('continuousClose');document.querySelector('.editor-scroll').scrollTop=0;
        click('appGuideBtn');click('appGuideStart');
        document.querySelector('[data-start-route=first]').click()
    """),
    ('english', 1800, '#uiLanguage', """
        click('appGuideClose');click('toggleAI');$('uiLanguage').value='en';await $('uiLanguage').onchange();
        if(document.documentElement.lang!=='en')throw Error('Language switch failed')
    """),
]


def check_pixels(im):
    if im.size != SIZE or ImageStat.Stat(im.convert('L')).stddev[0] < 18:
        raise ValueError('Wrong dimensions or blank frame')


def record(page, folder, save_frames):
    template, demo = renderer()
    pictures = [data_url(artwork(i)) for i in range(4)]
    script = ('window.tourErrors=[];window.addEventListener("error",e=>tourErrors.push(e.message));'
              'window.addEventListener("unhandledrejection",e=>tourErrors.push(String(e.reason)));')
    html = template.replace('<head>', '<head><script>'+script+'</script>', 1)
    setup = 'const demo='+json.dumps(demo)+',pictures='+json.dumps(pictures)+';\n'+SETUP
    path = folder/'tour.html'
    path.write_text(html.replace('</body>', '<script>'+setup+'</script></body>'), encoding='utf-8')
    page.call('Page.navigate', url=path.as_uri())
    for _ in range(100):
        if page.js("typeof prepare==='function' && document.readyState==='complete'"):
            break
        time.sleep(.05)
    frames = []
    for i, (scene, _, selector, action) in enumerate(SCENES, 1):
        state = page.js(f'(async()=>{{{action};return checkScene("{selector}")}})()')
        report = state.pop('text')
        print(scene, state, flush=True)
        expected = {'mask': ['inpaintMaskDialog']}
        if (tuple(state['size']) != SIZE or state['errors'] or state['toast']
                or state['dialogs'] != expected.get(scene, []) or EXCLUDE.search(report)
                or re.search(r'初始化异常|计数失败|Uncaught|TypeError|ReferenceError|ERR_[A-Z_]+', report)):
            raise RuntimeError('Unsafe or broken scene: '+scene)
        raw = base64.b64decode(page.call('Page.captureScreenshot', format='png')['data'])
        im = Image.open(io.BytesIO(raw)).convert('RGB')
        check_pixels(im)
        if save_frames:
            save_frames.mkdir(parents=True, exist_ok=True)
            (save_frames/f'{i:02d}-{scene}.png').write_bytes(raw)
        frames.append(im.quantize(256, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE))
    return frames


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--save-frames', type=Path, metavar='DIRECTORY')
    args = parser.parse_args()
    output = ROOT/'docs/quick-tour.gif'
    with tempfile.TemporaryDirectory(dir=ROOT, prefix='.tour-') as work:
        folder = Path(work)
        with browser(folder) as page:
            frames = record(page, folder, args.save_frames)
        gif_path = folder/output.name
        frames[0].save(gif_path, save_all=True, append_images=frames[1:], loop=0, disposal=1,
                       duration=[s[1] for s in SCENES], optimize=True)
        with Image.open(gif_path) as gif:
            if gif.n_frames != len(SCENES) or not 9 <= gif.n_frames <= 10 or gif.info['loop'] != 0:
                raise ValueError('Invalid GIF timeline')
            if gif_path.stat().st_size > 2_500_000 or not 16_000 <= sum(s[1] for s in SCENES) <= 18_000:
                raise ValueError('Exceeded quick tour size or timing budget')
            for i, (_, duration, *_) in enumerate(SCENES):
                gif.seek(i)
                check_pixels(gif)
                if gif.info['duration'] != duration:
                    raise ValueError('Incorrect frame duration')
        gif_path.replace(output)
    print(output, output.stat().st_size, 'bytes;', len(frames), 'frames;', sum(s[1] for s in SCENES), 'ms')


if __name__ == '__main__':
    main()
