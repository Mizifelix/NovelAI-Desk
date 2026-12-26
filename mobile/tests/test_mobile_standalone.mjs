import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { deflateSync } from 'node:zlib'
import { checkImagePipeline, chunk, zip } from './novelai.test.mjs'
import './ai.test.mjs'
import { withChrome } from './chrome.mjs'
import { adjust } from '../web/tag-chips.js'

test('Tag weights: standard and numeric syntax', () => {
  assert.equal(adjust('bloom', 1), '{bloom}')
  assert.equal(adjust('[bloom]', 1), 'bloom')
  assert.equal(adjust('{bloom}', -1), 'bloom')
  assert.equal(adjust('1.2::bloom::', -1), '1.1::bloom::')
})

// Real decodable, compressible portrait with a transparent margin and NovelAI metadata.
function portrait() {
  const width = 832, height = 1216
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width)
  header.writeUInt32BE(height, 4)
  header.set([8,6],8)
  const pixels = Buffer.alloc(height * (1 + width * 4))
  for (let y = 0; y < height; y++) {
    const start = y * (width * 4 + 1) + 1
    pixels.fill(Buffer.from([85,126,223,255]),start + 256,start + width * 4 - 256)
  }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),
    chunk('tEXt',Buffer.from('Comment\0{"prompt":"lake, masterpiece","uc":"fog","seed":42}')),
    chunk('IDAT',deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))
  ])
}

function installMock(png,archive) {
  const $ = selector => document.querySelector(selector)
  const click = selector => $(selector).click()
  const check = (condition,why) => {
    if (!condition) throw new Error(why + ' · ' + ($('#toast')?.textContent || ''))
  }
  function fit(label) {
    const root = document.documentElement
    const dialog = $('dialog[open]')
    const overflow = root.scrollWidth - innerWidth
    check(overflow <= 0, label + ' overflow: ' + overflow)
    if (dialog) check(dialog.scrollWidth <= dialog.clientWidth,label + ' dialog overflow')
    for (const item of document.querySelectorAll('button,select,summary')) {
      const r = item.getBoundingClientRect()
      if (!r.width) continue
      check(r.left >= -1 && r.right <= innerWidth + 1,label + ' clipped: ' + item.outerHTML.slice(0,100))
      check(r.height >= 39.9 && r.width >= 39.9,label + ' touch size: ' + item.outerHTML.slice(0,100))
      check(r.height >= 43.9 && r.width >= 43.9,label + ' HIG touch target: ' + item.outerHTML.slice(0,100))
    }
  }
  const input = (selector,value,kind='input') => {
    $(selector).value = value
    $(selector).dispatchEvent(new Event(kind,{bubbles:true}))
  }
  async function until(predicate,why) {
    for (let i = 0; i < 300; i++) {
      if (predicate()) return
      await new Promise(resolve => setTimeout(resolve,10))
    }
    check(false,why)
  }
  const idle = () => until(() => $('#cancel').hidden,'Task timeout')
  function attach(selector) {
    const list = new DataTransfer()
    list.items.add(new File([Uint8Array.from(atob(png),c => c.charCodeAt(0))],'test.png',{type:'image/png'}))
    $(selector).files = list.files
    $(selector).dispatchEvent(new Event('change'))
  }
  const calls = { save:0, share:0, cancel:0 }
  const out = key => (file,data) => {
    check(file.endsWith('.png') && data === png,'Preserve exact original PNG')
    calls[key]++
    return JSON.stringify({ok:true})
  }
  window.ShangAndroid = {
    setSystemBars(dark) { calls.dark = dark },
    saveToGallery:out('save'), shareImage:out('share'),
    cancelRequest() { calls.cancel++ },
    httpRequest(id,payload) {
      const {url,body} = JSON.parse(payload)
      const reply = result => queueMicrotask(() => window.__shangHttpCallback(id,JSON.stringify({
        status:200, body:typeof result === 'string' ? result : JSON.stringify(result)
      })))
      if (url.endsWith('/subscription')) return reply({
        tier:3,active:true,trainingStepsLeft:{fixedTrainingStepsLeft:120,purchasedTrainingSteps:3}
      })
      if (url.endsWith('/generate-image')) {
        calls.last = JSON.parse(body)
        return reply(archive)
      }
      if (url === 'https://example.invalid/cancel') return
      check(url === 'https://api.openai.com/v1/chat/completions','Unexpected bridge URL')
      const request = JSON.parse(body)
      const naming = request.max_tokens === 64
      if (naming) calls.naming = request.messages[1].content
      const content = naming ? 'Blue Lake' : JSON.stringify({
        prompt:'coast',negative:'rain',characters:[{prompt:'red scarf',negative:'hood'}]
      })
      reply({choices:[{message:{content}}]})
    }
  }
  Object.assign(window, { $,click,check,input,until,idle,attach,calls,fit })
}

async function setup(lang,theme) {
  await $('#photo').decode()
  if (theme !== document.documentElement.dataset.theme) click('#theme')
  input('#language',lang,'change')
  check(calls.dark === (theme === 'dark') && document.documentElement.lang === lang,'Theme / language')
  const brand = { 'zh-CN':'NovelAI-Shang 工作台',en:'NovelAI-Shang Studio',ja:'NovelAI-Shang スタジオ' }[lang]
  check(document.title === brand && $('.brand span').textContent === brand,'Studio name')
  check($('nav span').textContent === {'zh-CN':'写词',en:'Prompt',ja:'プロンプト'}[lang],'Translation')
  check($('nav').children.length === 4,'Four tabs')
  for (const tab of ['ai','gallery','edit','write']) {
    click('nav [data-page=' + tab + ']')
    check(document.body.dataset.page === tab && $('#' + tab).offsetWidth,'Tab ' + tab)
    fit(tab)
  }
  click('#settings')
  fit('settings')
  input('#token','offline')
  $('#credentials').requestSubmit()
  await idle()
  check($('#balance span').textContent === '123' && $('#price').textContent.includes(' 0 '),'Opus balance')
  check($('.brand span').scrollWidth <= $('.brand span').clientWidth,'Studio name overflow')
  check(!localStorage.nai,'Do not remember by default')

  click('[data-mode=chips]')
  const entry = '#positive .chip-box input'
  input(entry,'artist:demo,')
  input(entry,'close-up，')
  input(entry,'lake')
  $(entry).dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))
  check(document.querySelectorAll('#positive .chip').length === 3,'Immediate chips')
  check($('.chip.artist') && $('.chip.camera'),'Semantic classes')
  const tint = kind => getComputedStyle($('.chip.' + kind)).borderColor
  const tints = ['artist','camera','normal'].map(tint)
  click('.chip.artist button:nth-child(3)')
  tints.push(tint('weight'))
  check($('#prompt').value.startsWith('{artist:demo}'),'Weight + text sync')
  click('.chip.weight button')
  click('.chip.camera button:nth-child(2)')
  input(entry,'wide shot,')
  click('.chip.normal button:last-child')
  check($('#prompt').value === 'artist:demo, wide shot','Edit / delete / weight')
  click('[data-for=negative]')
  input('#negative .chip-box input','haze,')
  check($('.chip.negative') && $('#undesired').value === 'haze','Negative tags')
  check(new Set([...tints,tint('negative')]).size === 5,'Five distinct glass chip rims')
  click('[data-for=positive]')
  fit('chips')
  click('[data-mode=text]')
  click('#addChar')
  input('#people input','scarf')
  $('#advanced').open = true
  fit('cast')
  const b = $('#positions').getBoundingClientRect()
  check(Math.abs(b.width / b.height - 832 / 1216) < .001,'Real canvas ratio')
}

function checkMaterials(theme,solid) {
  const css = selector => getComputedStyle($(selector))
  const filter = solid ? 'none' : 'blur(22px) saturate(1.85)'
  for (const s of ['header','.bottom-nav','#run','#expand','#mediaBar','#brushes','dialog','#toast','.chip']) {
    const style = css(s)
    check(style.backdropFilter === filter,s + ' backdrop ' + filter)
    if (solid) {
      check(!style.backgroundImage.includes('gradient') && !/rgba|\//.test(style.backgroundColor),s + ' opaque')
      check(style.transitionDuration === '0s',s + ' reduced motion')
    }
  }
  if (solid) {
    check(css('.editor').backgroundColor.startsWith('rgb('),'Opaque grouped material')
    return
  }
  const dark = theme === 'dark'
  check(css('body').backgroundColor === (dark ? 'rgb(12, 13, 17)' : 'rgb(242, 242, 245)'),'Ambient canvas')
  const group = dark ? 'rgba(28, 30, 38, 0.8)' : 'rgba(255, 255, 255, 0.84)'
  for (const s of ['.editor','#people>div','.filters']) {
    check(css(s).backgroundColor === group && css(s).backdropFilter === 'none',s + ' grouped material')
  }
  for (const s of ['#price','#balance','#steps','#seed']) check(css(s).fontVariantNumeric === 'tabular-nums',s + ' digits')
  check(css('.bottom-nav').borderRadius === '999px' && css('#modes .active').boxShadow !== 'none','Floating controls')
}

async function generateAndEdit() {
  click('#run')
  await idle()
  await $('#photo').decode()
  check(calls.last?.action === 'generate' && $('#photo').naturalHeight === 1216,'Generated PNG shown')
  const center = calls.last.parameters.v4_prompt.caption.char_captions[0].centers[0]
  check(Math.abs(center.x - .72) < .02 && Math.abs(center.y - .34) < .02,'Dragged position sent')
  for (const [bg,color] of Object.entries({grid:null,white:'rgb(255, 255, 255)',black:'rgb(0, 0, 0)',gray:'rgb(178, 181, 188)'})) {
    click('#backgrounds [data-bg=' + bg + ']')
    const style = getComputedStyle($('#preview'))
    check(localStorage.background === bg,'Persist background')
    check(color ? style.backgroundColor === color : style.backgroundImage.includes('gradient'),'Background ' + bg)
  }
  click('nav [data-page=edit]')
  for (const mode of ['director','upscale','image','inpaint']) {
    click('[data-tool=' + mode + ']')
    fit(mode)
  }
  const a = $('#mask').getBoundingClientRect(), b = $('#photo').getBoundingClientRect()
  check(a.width === b.width && a.height === b.height && a.left === b.left,'Brush aligned')
}

function checkErase() {
  const canvas = $('#mask')
  const center = () => canvas.getContext('2d').getImageData(canvas.width/2,canvas.height/2,1,1).data[3]
  check(!center(),'Touch eraser')
  click('#undo')
  check(center() > 0,'Undo eraser')
  click('#brush')
}

async function afterPaint() {
  const canvas = $('#mask')
  const center = () => canvas.getContext('2d').getImageData(canvas.width/2,canvas.height/2,1,1).data[3]
  check(center() > 0,'Touch paint')
  click('#undo')
  check(!center(),'Undo mask')
  click('#redo')
  check(center() > 0,'Redo mask')
  click('#run')
  await idle()
  check(calls.last.action === 'infill' && calls.last.parameters.mask,'Inpaint submitted')
  click('[data-tool=image]')
  click('#run')
  await idle()
  check(calls.last.action === 'img2img' && !calls.last.parameters.mask,'Img2img submitted')
  click('[data-tool=inpaint]')
  for (let i = 0; i < 31; i++) click('#clear')
  for (const button of ['#undo','#redo']) {
    for (let i = 0; i < 30; i++) {
      check(!$(button).disabled,'History step ' + i)
      click(button)
    }
    check($(button).disabled,'History limited to 30')
  }
  click('nav [data-page=ai]')
  click('#chooseAI')
  check($('#api').open && $('#preset').length === 21 && $('#protocol').length === 6,'21 presets / 6 protocols')
  fit('provider')
  input('#key','offline')
  input('#preset','claude','change')
  check(!$('#key').value,'Clear cross-provider key')
  input('#preset','openai','change')
  input('#key','offline')
  $('#providerForm').requestSubmit()
  check(!localStorage.provider,'Key not saved by default')
  input('#instruction','海边的少年')
  click('[data-ai=write]')
  await idle()
  check(!$('#answer').hidden,'AI output')
  click('#apply')
  check($('#prompt').value === 'coast' && $('#undesired').value === 'rain' &&
    $('#people input').value === 'red scarf','Apply positive / negative / character')
  click('nav [data-page=ai]')
  attach('#vision')
  await idle()
  click('nav [data-page=gallery]')
  attach('#upload')
  await idle()
  await until(() => $('.tile span')?.textContent === 'test','PNG import')
  fit('library')
  check([...document.querySelectorAll('#tiles *')].every(el => getComputedStyle(el).backdropFilter === 'none'),
    'No backdrop sampling on gallery cards or controls')
  click('.tile button')
  fit('detail')
  click('#rename')
  await idle()
  check($('#title').value === 'Blue Lake','AI title')
  const [hint,image] = calls.naming
  check(hint.text === 'lake','No quality/negative data')
  const preview = new Image()
  preview.src = image.image_url.url
  await preview.decode()
  check(preview.src.startsWith('data:image/jpeg;') && Math.max(preview.width,preview.height) === 448,'448 px JPEG')
  click('#detail [data-out=save]')
  await idle()
  click('#detail [data-out=share]')
  await idle()
  check(calls.save === 1 && calls.share === 1,'Gallery save + share')
  input('#group','demo')
  click('#update')
  await idle()
  click('.tile button:last-child')
  await idle()
  click('#favorites')
  input('#folder','demo','change')
  input('#query','Blue Lake')
  check($('.tile button.starred'),'Folder / favorites / search')
  input('#query','')
  input('#folder','','change')
  click('#favorites')
  click('#compare')
  click('.tile button')
  click('.tile:nth-child(2) button')
  check($('#lightbox').open && $('#pictures').childElementCount === 2,'A/B')
  fit('A/B')
  check(window.__shangHandleBack() && !$('#lightbox').open,'Back closes dialog')
  click('#compare')
  click('.tile button')
  click('#reuse')
  check($('#seed').value === '42' && $('#prompt').value === 'lake, masterpiece' && $('#undesired').value === 'fog','Reuse PNG metadata')
  fit('restored')
}

test('Chrome: Android bridge, image processing, touch UI and IndexedDB', async t => {
  const png = portrait()
  const archive = zip([['output.png',8,png]])
  await withChrome(async ({ evalJS,send,errors,url }) => {
    const call = (fn,...args) => evalJS('(' + fn + ')(...' + JSON.stringify(args) + ')')
    await send('Page.addScriptToEvaluateOnNewDocument', {
      source: '(' + installMock + ')("' + png.toString('base64') + '","' + archive.toString('base64') + '")'
    })
    await send('Emulation.setTouchEmulationEnabled',{ enabled:true })
    async function navigate(id) {
      const address = url + '?case=' + id
      await send('Page.navigate',{url:address})
      for (let i = 0; i < 150; i++) {
        await sleep(20)
        if (await evalJS('location.href === "' + address + '" && document.body?.dataset.ready')) return
        assert.deepEqual(errors,[])
      }
      assert.fail('Studio did not start')
    }
    async function drag(selector,from,to) {
      const rect = await call(selector => {
        const target = $(selector)
        target.scrollIntoView({ block:'center' })
        return target.getBoundingClientRect().toJSON()
      },selector)
      const point = ([x,y]) => ({ x:rect.x + rect.width * x, y:rect.y + rect.height * y })
      const dispatch = (type,touchPoints) => send('Input.dispatchTouchEvent',{type,touchPoints})
      await dispatch('touchStart',[point(from)])
      await dispatch('touchMove',[point(to)])
      await dispatch('touchEnd',[])
      await evalJS('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))')
    }
    let total = 0
    for (const [width,height] of [[390,844],[360,720]]) {
      await send('Emulation.setDeviceMetricsOverride',{width,height,mobile:true,deviceScaleFactor:1})
      for (const theme of ['light','dark']) {
        for (const lang of ['zh-CN','en','ja']) {
          const label = [width + '×' + height,theme,lang].join(' · ')
          await navigate(++total)
          assert.deepEqual(await evalJS('[innerWidth,innerHeight]'),[width,height])
          if (total > 1) assert.equal(await evalJS('$("#preview").dataset.bg'),'gray')
          await call(setup,lang,theme)
          await call(checkMaterials,theme,false)
          if (lang === 'zh-CN') {
            await send('Emulation.setSafeAreaInsetsOverride',{insets:{top:24,bottom:32}})
            for (const [name,value] of [['prefers-reduced-transparency','reduce'],['prefers-contrast','more']]) {
              await send('Emulation.setEmulatedMedia',{features:[{name,value},{name:'prefers-reduced-motion',value:'reduce'}]})
              await call(checkMaterials,theme,true)
            }
            await send('Emulation.setEmulatedMedia',{features:[]})
            await call(() => {
              window.scrollTo(0,document.documentElement.scrollHeight)
              const rect = selector => $(selector).getBoundingClientRect()
              check(rect('.bar').top >= 24 && rect('nav').bottom <= innerHeight - 32,'System insets')
              check(rect('#seed').bottom < rect('#run').top,'Last field clears the generation dock')
            })
            await send('Emulation.setSafeAreaInsetsOverride',{insets:{}})
          }
          await drag('#positions',[.5,.5],[.72,.34])
          await call(generateAndEdit)
          await drag('#mask',[.35,.5],[.65,.5])
          if (total === 1) {
            await evalJS("click('#eraser')")
            await drag('#mask',[.35,.5],[.65,.5])
            await call(checkErase)
          }
          await call(afterPaint)
          assert.deepEqual(errors,[],label)
          t.diagnostic(label + ': 0 JS errors, 0 horizontal overflow')
        }
      }
    }
    assert.equal(total,12)
    assert.equal(await call(checkImagePipeline),true)
    await call(async () => {
      const {request} = await import('./http.js')
      const controller = new AbortController()
      const pending = request({url:'https://example.invalid/cancel',method:'GET',signal:controller.signal})
      controller.abort()
      const result = await Promise.allSettled([pending])
      check(result[0].reason.name === 'AbortError' && calls.cancel === 1,'Bridge cancellation')
      const {listImages} = await import('./gallery-store.js')
      const list = await listImages()
      check(list.length === 48 && list.filter(r => r.favorite).length === 12,'IndexedDB reload persistence')
    })
    assert.deepEqual(errors,[])
  })
})
