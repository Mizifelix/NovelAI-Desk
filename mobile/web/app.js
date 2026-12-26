import { t, translate } from './i18n.js'
import { icon } from './icons.js'
import { mountTags } from './tag-chips.js'
import { installBrush } from './paint.js'
import { base64 } from './http.js'
import { readPngMeta } from './png-meta.js'
import { addImage, deleteImage, listImages, saveImage } from './gallery-store.js'
import { askAI, nameImage, PRESETS, PROTOCOLS, buildAIRequest } from './ai-client.js'
import {
  MODELS, SAMPLERS, EMOTIONS, subscription, generate, estimate,
  director, directorQuote, upscale, upscaleQuote
} from './novelai-client.js'

const $ = id => document.getElementById(id)
const all = selector => [...document.querySelectorAll(selector)]
const el = (tag, text) => {
  const node = document.createElement(tag)
  if (text !== undefined) node.textContent = text
  return node
}
const active = (selector, target) => {
  for (const item of all(selector)) item.classList.toggle('active', item === target)
}
const options = (id, items) => {
  for (const [value, label] of Object.entries(items)) $(id).add(new Option(label, value))
}

let timer
function notify(message) {
  clearTimeout(timer)
  const node = $('toast')
  ;(document.querySelector('dialog[open]') || document.body).append(node)
  node.textContent = message
  node.hidden = false
  timer = setTimeout(() => node.hidden = true, 3200)
}

// Report errors at the UI boundary. Only one paid operation can run at a time.
let task
async function work(fn) {
  if (task) return notify(t('working'))
  task = new AbortController()
  const cancel = $('cancel')
  ;(document.querySelector('dialog[open]') || document.body).append(cancel)
  cancel.textContent = t('working') + ' · ' + t('cancel')
  cancel.hidden = false
  $('run').disabled = true
  try {
    await fn(task.signal)
  } catch (error) {
    if (error.name !== 'AbortError') notify(error.message === 'Empty mask' ? t('drawFirst') : error.message)
  } finally {
    task = null
    cancel.hidden = true
    $('run').disabled = false
  }
}
$('cancel').onclick = () => task.abort()

let token = localStorage.getItem('nai') || ''
let provider = JSON.parse(localStorage.getItem('provider'))
let opus = false
let page = 'write'
let tool = 'inpaint'
let characters = []
let current = null
let detail
let answer
let chips = false
const editors = all('.editor-area').map(node => mountTags(node, t))
const resetMask = installBrush($('mask'))
const sample = { width:1200, height:620 }
const sizes = [[832,1216], [1024,1024], [1216,832]]

function setTheme(theme) {
  document.documentElement.dataset.theme = theme
  localStorage.setItem('theme', theme)
  const dark = theme === 'dark'
  icon($('theme').firstElementChild, dark ? 'sun' : 'moon')
  document.querySelector('meta[name=theme-color]').content = dark ? '#12141d' : '#f8f6f1'
  window.ShangAndroid?.setSystemBars(dark)
}
$('theme').onclick = () => setTheme(localStorage.theme === 'dark' ? 'light' : 'dark')
function setLanguage(lang) {
  localStorage.setItem('language', lang)
  document.documentElement.lang = $('language').value = lang
  document.querySelector('.lang span').textContent = { 'zh-CN':'中', en:'EN', ja:'日' }[lang]
  translate()
  showProvider()
  for (const opt of $('emotion').options) opt.textContent = t('emotion_' + opt.value)
  renderCast()
  editors.forEach(show => show(chips))
  refreshPrice()
  if (page === 'gallery' && $('folder').options.length) renderGallery()
}
$('language').onchange = e => setLanguage(e.target.value)

function background(bg) {
  $('preview').dataset.bg = bg
  localStorage.setItem('background', bg)
  active('#backgrounds button', document.querySelector('#backgrounds [data-bg="' + bg + '"]'))
}
for (const button of all('#backgrounds button')) button.onclick = () => background(button.dataset.bg)
for (const button of all('[data-close]')) button.onclick = () => button.closest('dialog').close()
window.__shangHandleBack = () => {
  const modal = document.querySelector('dialog[open]')
  if (modal) modal.close()
  else if (page !== 'write') showPage('write')
  else return false
  return true
}

function showPage(name) {
  page = document.body.dataset.page = name
  active('nav button', document.querySelector('nav [data-page="' + name + '"]'))
  for (const section of all('main>section:not(#studio)')) section.hidden = section.id !== page
  $('run').hidden = $('studio').hidden = !['write','edit'].includes(name)
  if (name === 'edit') $('editPrompt').value = $('prompt').value
  if (name === 'gallery') refreshGallery().catch(error => notify(error.message))
  else { clearTiles(); records = [] }
  refreshTool()
  window.scrollTo(0,0)
}
for (const tab of all('nav button')) tab.onclick = () => showPage(tab.dataset.page)

function openSettings() {
  $('token').value = token
  $('remember').checked = !!localStorage.nai
  $('config').showModal()
}
$('settings').onclick = openSettings
async function balance(signal) {
  const status = await subscription(token, signal)
  opus = status.opus
  $('balance').lastElementChild.textContent = Intl.NumberFormat('en', { notation:'compact' }).format(status.anlas)
  $('balance').title = status.anlas + ' Anlas' + (opus ? ' · Opus' : '')
  refreshPrice()
}
$('balance').onclick = () => token ? work(balance) : openSettings()
function saveToken() {
  token = $('token').value.trim()
  if ($('remember').checked && token) localStorage.setItem('nai', token)
  else localStorage.removeItem('nai')
  $('config').close()
  opus = false
  $('balance').lastElementChild.textContent = '—'
  $('balance').title = 'Anlas'
  refreshPrice()
}
$('credentials').onsubmit = e => {
  e.preventDefault()
  saveToken()
  if (token) work(balance)
}
$('aiSettings').onclick = () => { saveToken(); openAPI() }

for (const button of all('#polarity button')) button.onclick = () => {
  active('#polarity button', button)
  for (const area of all('.editor-area')) area.hidden = area.id !== button.dataset.for
}
for (const button of all('#modes button')) button.onclick = () => {
  active('#modes button', button)
  chips = button.dataset.mode === 'chips'
  editors.forEach(show => show(chips))
}
$('editPrompt').oninput = () => {
  $('prompt').value = $('editPrompt').value
  editors[0](chips)
}

function layout() {
  const w = Number($('width').value), h = Number($('height').value)
  $('positions').style.aspectRatio = w + '/' + h
  $('positions').style.width = 'min(calc(100% - 36px),' + (300 * w / h) + 'px)'
  all('#sizes button').forEach((button, i) =>
    button.classList.toggle('active', w === sizes[i][0] && h === sizes[i][1]))
  refreshPrice()
}
for (const [width,height] of sizes) {
  const button = el('button')
  const shape = el('b')
  shape.style.width = width / 55 + 'px'
  shape.style.height = height / 55 + 'px'
  button.append(shape, width + ' × ' + height)
  button.onclick = () => {
    $('width').value = width
    $('height').value = height
    layout()
  }
  $('sizes').append(button)
}
options('model', MODELS)
options('sampler', SAMPLERS)
for (const id of EMOTIONS) $('emotion').add(new Option(id,id))
$('advanced').oninput = layout

function renderCast() {
  const board = $('positions')
  board.replaceChildren()
  $('people').replaceChildren()
  $('count').textContent = characters.length
  board.hidden = $('dragHint').hidden = !characters.length
  characters.forEach((character, i) => {
    const row = el('div')
    row.append(el('strong', i + 1))
    for (const field of ['prompt','negative']) {
      const input = el('input')
      input.placeholder = t(field === 'prompt' ? 'charPrompt' : 'charNegative')
      input.value = character[field]
      input.oninput = () => character[field] = input.value
      row.append(input)
    }
    const remove = el('button', '×')
    remove.title = t('remove')
    remove.onclick = () => { characters.splice(i,1); renderCast() }
    row.append(remove)
    $('people').append(row)

    const pin = el('button', i + 1)
    function place() {
      pin.style.left = character.x * 100 + '%'
      pin.style.top = character.y * 100 + '%'
      pin.title = character.x.toFixed(2) + ', ' + character.y.toFixed(2)
    }
    pin.onpointerdown = e => pin.setPointerCapture(e.pointerId)
    pin.onpointermove = e => {
      if (!pin.hasPointerCapture(e.pointerId)) return
      const rect = board.getBoundingClientRect()
      const pos = n => Math.max(.03, Math.min(.97, Math.round(n * 100) / 100))
      character.x = pos((e.clientX - rect.left) / rect.width)
      character.y = pos((e.clientY - rect.top) / rect.height)
      place()
    }
    place()
    board.append(pin)
  })
}
$('addChar').onclick = () => {
  if (characters.length >= 6) return notify(t('limit'))
  const slots = [[.5,.5],[.75,.5],[.25,.5],[.5,.25],[.75,.75],[.25,.75]]
  const [x,y] = slots.find(([x,y]) => !characters.some(c => c.x === x && c.y === y))
  characters.push({ prompt:'', negative:'', x, y })
  renderCast()
}

function restore(params) {
  $('prompt').value = params.prompt ?? ''
  $('undesired').value = params.negative ?? ''
  characters = (params.characters ?? []).map((c,i,rows) => ({
    x:(i + 1) / (rows.length + 1), y:.5, ...c
  }))
  for (const id of ['steps','scale','width','height','seed']) {
    if (id in params) $(id).value = params[id]
  }
  if (Object.hasOwn(MODELS,params.model)) $('model').value = params.model
  if (Object.hasOwn(SAMPLERS,params.sampler)) $('sampler').value = params.sampler
  document.querySelector('[data-for=positive]').click()
  editors.forEach(show => show(chips))
  renderCast()
  layout()
  showPage('write')
}

function draft() {
  const params = {
    model:$('model').value, sampler:$('sampler').value, seed:$('seed').value,
    prompt:$('prompt').value.trim(), negative:$('undesired').value.trim(),
    characters:structuredClone(characters),
    steps:Number($('steps').value), scale:Number($('scale').value),
    width:Number($('width').value), height:Number($('height').value)
  }
  if (page === 'edit') {
    const {width,height} = current || sample
    const scale = Math.min(1, Math.sqrt(1048576 / (width * height)))
    const fit = n => Math.min(2048, Math.max(64, Math.round(n * scale / 64) * 64))
    params.width = fit(width)
    params.height = fit(height)
    params.strength = $('strength').value / 100
  }
  return params
}
function directorOptions() {
  return {
    tool:$('directorType').value, emotion:$('emotion').value, saver:$('saver').checked,
    saveAll:$('saveAll').checked, defry:Number($('defry').value), prompt:$('directorPrompt').value
  }
}
function refreshPrice() {
  const {width,height} = current || sample
  const d = draft()
  let q = { ...d, cost:estimate({ ...d, image:page === 'edit' },opus) }
  const edit = page === 'edit'
  if (edit && tool === 'director') q = directorQuote(width,height,$('directorType').value,$('saver').checked,opus)
  if (edit && tool === 'upscale') q = upscaleQuote(width,height,Number($('factor').value))
  $('quote').textContent = q.width + ' × ' + q.height + ' px' + (tool === 'upscale' ? ' · ' + q.cost + ' ' + t('calls') : '')
  $('price').textContent = '≈ ' + q.cost + ' Anlas'
  $('run').querySelector('span').textContent = edit && tool === 'director'
    ? $('directorType').selectedOptions[0].textContent : t(edit ? tool : 'generate')
}
function refreshTool() {
  const brush = tool === 'inpaint'
  $('strength').max = brush ? 100 : 99
  $('painting').hidden = !(brush || tool === 'image')
  $('paintingTools').hidden = !brush
  $('painting').querySelector('p').hidden = !brush
  $('director').hidden = tool !== 'director'
  $('upscale').hidden = tool !== 'upscale'
  $('mask').hidden = page !== 'edit' || !brush
  $('cover').hidden = page === 'edit'
  $('mediaBar').hidden = page !== 'edit' && !current
  $('cover').querySelector('[data-import]').hidden = !!current
  $('caption').hidden = !!current
  $('saveAllRow').hidden = $('directorType').value !== 'bg-removal'
  $('emotion').hidden = $('directorType').value !== 'emotion'
  $('directorExtra').hidden = !['colorize','emotion'].includes($('directorType').value)
  for (const range of all('[type=range]')) range.nextElementSibling.value = range.value
  refreshPrice()
}
for (const button of all('[data-tool]')) button.onclick = () => {
  tool = button.dataset.tool
  active('[data-tool]',button)
  refreshTool()
}
$('edit').oninput = refreshTool

function setImage(record) {
  URL.revokeObjectURL($('photo').src)
  current = record
  $('photo').src = record ? URL.createObjectURL(record.blob) : 'twilight.svg'
  const {width,height} = record || sample
  $('surface').style.setProperty('--ratio',width / height)
  resetMask(width,height)
  refreshTool()
}
function rasterPNG(source, width, height) {
  const canvas = el('canvas')
  canvas.width = width
  canvas.height = height
  canvas.getContext('2d').drawImage(source, 0, 0, width, height)
  return new Promise((resolve,reject) => canvas.toBlob(
    blob => blob ? resolve(blob) : reject(new Error('PNG encoding failed')), 'image/png'))
}

$('run').onclick = () => {
  if (!token) return openSettings()
  const edit = page === 'edit'
  const params = draft()
  const action = edit ? tool : 'generate'
  if (['generate','image','inpaint'].includes(action) &&
    all('#advanced input').some(input => !input.validity.valid)) return notify(t('badSize'))
  if (!edit && !params.prompt && !characters.length) return notify(t('nothing'))
  if (action === 'upscale') {
    const {width,height} = current || sample
    const {cost} = upscaleQuote(width,height,Number($('factor').value))
    if (cost > 1 && !confirm(t('upConfirm') + '\n' + $('quote').textContent + ' · ' + $('price').textContent)) return
  }
  work(async signal => {
    const image = edit ? (current ? current.blob : await rasterPNG($('photo'),sample.width,sample.height)) : undefined
    let results
    if (action === 'director') {
      params.director = directorOptions()
      results = await director(token, image, params.director, signal)
    } else if (action === 'upscale') {
      params.upscale = Number($('factor').value)
      results = await upscale(token, image, params.upscale, signal)
    } else {
      if (params.seed === '') params.seed = crypto.getRandomValues(new Uint32Array(1))[0]
      const mask = action === 'inpaint' ? $('mask') : undefined
      results = await generate(token, { ...params, image, mask }, signal)
    }
    let first
    for (const blob of results) {
      const meta = await readPngMeta(blob)
      const snapshot = action === 'director' || action === 'upscale'
        ? { ...current?.params, [action]:params[action] }
        : { ...params, action }
      const record = await addImage(blob, t(action) + ' · ' + new Date().toLocaleTimeString(), { ...snapshot, ...meta })
      first ??= record
    }
    setImage(first)
    showPage(edit ? 'edit' : 'write')
    notify(t('saved'))
    await balance(signal)
  })
}

// AI requests use only the chosen provider's credentials, never the NovelAI token.
options('preset', Object.fromEntries(PRESETS.map(p => [p.id,p.label])))
options('protocol', Object.fromEntries(PROTOCOLS.map(id => [id,id.toUpperCase()])))
function showProvider() {
  $('providerLabel').textContent = provider?.label || PRESETS[0].label
  $('aiModel').textContent = provider?.model || t('keyFirst')
}
function showFields(p) {
  $('preset').value = p.id
  $('protocol').value = p.protocol
  $('modelName').value = p.model
  $('endpoint').value = p.baseUrl
  $('key').value = p.key || ''
  $('headers').value = p.headers || ''
}
function openAPI() {
  showFields(provider || PRESETS[0])
  $('rememberAI').checked = !!localStorage.provider
  $('api').showModal()
}
$('preset').onchange = () => showFields(PRESETS[$('preset').selectedIndex])
$('chooseAI').onclick = openAPI
$('providerForm').onsubmit = e => {
  e.preventDefault()
  const config = {
    ...PRESETS[$('preset').selectedIndex], protocol:$('protocol').value, model:$('modelName').value.trim(),
    baseUrl:$('endpoint').value.trim(), key:$('key').value.trim(), headers:$('headers').value.trim()
  }
  try {
    buildAIRequest(config,{system:'', text:''})
  } catch (error) {
    return notify(error.message)
  }
  provider = config
  if ($('rememberAI').checked) localStorage.setItem('provider', JSON.stringify(config))
  else localStorage.removeItem('provider')
  $('api').close()
  showProvider()
}

function ask(action,image) {
  if (!provider) return openAPI()
  let text = $('instruction').value.trim()
  if (!['write','reverse'].includes(action)) {
    const {prompt,negative,characters} = draft()
    if (prompt || characters.length) text += '\n' + JSON.stringify({ prompt, negative, characters })
  }
  if (!image && !text) return notify(t('nothing'))
  work(async signal => {
    answer = await askAI(provider,{action,text,image,signal})
    $('aiText').textContent = [answer.prompt,answer.negative,
      ...answer.characters.map((c,i) => (i + 1) + ' · ' + c.prompt + '\n' + c.negative)].filter(Boolean).join('\n\n')
    $('answer').hidden = false
    $('answer').scrollIntoView({block:'center'})
  })
}
for (const button of all('[data-ai]')) button.onclick = () => ask(button.dataset.ai)
$('apply').onclick = () => restore(answer)
$('reverse').onclick = () => provider ? $('vision').click() : openAPI()
$('vision').onchange = e => {
  const [image] = e.target.files
  e.target.value = ''
  if (image) ask('reverse',image)
}

function autoName(record) {
  if (!record) return notify(t('noPhoto'))
  if (!provider) {
    $('detail').close()
    return openAPI()
  }
  work(async signal => {
    const title = await nameImage(provider, {
      image:record.blob, prompt:record.params.prompt || '', lang:document.documentElement.lang, signal
    })
    record.title = title
    await updateRecord(record)
    if ($('detail').open) $('title').value = title
    notify(title)
  })
}
$('nameMain').onclick = () => autoName(current)
$('rename').onclick = () => autoName(detail)

// Gallery blobs stay in IndexedDB; object URLs live only while their view needs them.
let records = []
let compare = false
let picked = []
const thumbs = []
function clearTiles() {
  $('tiles').replaceChildren()
  thumbs.splice(0).forEach(url => URL.revokeObjectURL(url))
}
async function refreshGallery() {
  const items = await listImages()
  if (page !== 'gallery') return
  records = items
  const folders = [...new Set(records.map(r => r.folder).filter(Boolean))]
  const folder = $('folder').value
  $('folder').replaceChildren(new Option(t('all'),''))
  $('folders').replaceChildren()
  for (const name of folders) {
    $('folder').add(new Option(name,name))
    $('folders').append(new Option(name,name))
  }
  if (folders.includes(folder)) $('folder').value = folder
  renderGallery()
}
function renderGallery() {
  clearTiles()
  $('folder').options[0].textContent = t('all')
  const query = $('query').value.toLowerCase()
  const group = $('folder').value
  for (const record of records) {
    if ($('favorites').classList.contains('active') && !record.favorite) continue
    if (group && record.folder !== group) continue
    const words = [record.title,record.params.prompt,record.params.negative,
      ...(record.params.characters || []).map(c => c.prompt)].join(' ')
    if (!words.toLowerCase().includes(query)) continue
    const tile = el('div')
    tile.className = 'tile glass'
    tile.classList.toggle('selected',picked.includes(record.id))
    const open = el('button')
    const thumb = el('img')
    thumb.loading = 'lazy'
    thumb.alt = ''
    thumb.src = URL.createObjectURL(record.thumb)
    thumbs.push(thumb.src)
    open.append(thumb,el('span',record.title))
    open.onclick = () => {
      if (!compare) return inspect(record)
      if (picked.includes(record.id)) picked = picked.filter(id => id !== record.id)
      else picked.push(record.id)
      tile.classList.toggle('selected',picked.includes(record.id))
      if (picked.length === 2) {
        lightbox('A / B',picked.map(id => URL.createObjectURL(records.find(r => r.id === id).blob)))
        picked = []
        renderGallery()
      }
    }
    const star = el('button')
    star.title = t('favorites')
    icon(star,'star')
    star.classList.toggle('starred',record.favorite)
    star.onclick = () => work(async () => {
      record.favorite = !record.favorite
      await updateRecord(record)
    })
    tile.append(open,star)
    $('tiles').append(tile)
  }
  $('empty').hidden = !!$('tiles').childElementCount
}
$('query').oninput = $('folder').onchange = renderGallery
$('favorites').onclick = () => { $('favorites').classList.toggle('active'); renderGallery() }
$('compare').onclick = () => {
  compare = $('compare').classList.toggle('active')
  picked = []
  $('pickTwo').hidden = !compare
  renderGallery()
}
function lightbox(title,urls) {
  $('lightTitle').textContent = title
  $('pictures').replaceChildren(...urls.map(url => {
    const img = el('img')
    img.src = url
    return img
  }))
  $('lightbox').showModal()
  $('lightbox').onclose = () => urls.forEach(url => URL.revokeObjectURL(url))
}
$('expand').onclick = () => lightbox(current?.title || t('sample'),[current ? URL.createObjectURL(current.blob) : 'twilight.svg'])
function inspect(record) {
  detail = record
  $('full').src = URL.createObjectURL(record.blob)
  $('title').value = record.title
  $('group').value = record.folder
  $('time').textContent = record.width + ' × ' + record.height + ' · ' + new Date(record.created).toLocaleString(document.documentElement.lang)
  $('detail').showModal()
  $('detail').scrollTop = 0
}
$('detail').onclose = () => URL.revokeObjectURL($('full').src)
async function updateRecord(record) {
  await saveImage(record)
  if (current?.id === record.id) current = record
  if (page === 'gallery') await refreshGallery()
}
$('update').onclick = () => work(async () => {
  detail.title = $('title').value.trim()
  detail.folder = $('group').value.trim()
  await updateRecord(detail)
  $('detail').close()
})
$('reuse').onclick = () => {
  if (!Object.keys(detail.params).length) return notify(t('noMeta'))
  $('detail').close()
  setImage(detail)
  restore(detail.params)
}
$('retouch').onclick = () => {
  $('detail').close()
  setImage(detail)
  if (detail.params.prompt !== undefined) restore(detail.params)
  showPage('edit')
}
$('delete').onclick = () => {
  if (!confirm(t('removeConfirm'))) return
  work(async () => {
    await deleteImage(detail.id)
    if (current?.id === detail.id) setImage(null)
    $('detail').close()
    picked = []
    await refreshGallery()
  })
}
for (const button of all('[data-import]')) button.onclick = () => $('upload').click()
$('upload').onchange = e => {
  const files = [...e.target.files]
  e.target.value = ''
  work(async signal => {
    for (const file of files) {
      signal.throwIfAborted()
      let blob = file
      if (file.type !== 'image/png') {
        const image = await createImageBitmap(file)
        blob = await rasterPNG(image,image.width,image.height)
        image.close()
      }
      const params = await readPngMeta(blob)
      setImage(await addImage(blob,file.name.replace(/\.[^.]+$/, ''),params))
    }
    if (page === 'gallery') await refreshGallery()
    notify(t('imported') + ' · ' + files.length)
  })
}
async function exportImage(record,share) {
  if (!record) return notify(t('noPhoto'))
  const filename = record.title + '.png'
  if (window.ShangAndroid) {
    const result = JSON.parse(window.ShangAndroid[share ? 'shareImage' : 'saveToGallery'](filename,await base64(record.blob)))
    if (!result.ok) throw new Error(result.error)
  } else if (share) {
    const files = [new File([record.blob],filename,{type:'image/png'})]
    if (!navigator.canShare?.({files})) return notify(t('unsupported'))
    await navigator.share({files})
  } else {
    const link = el('a')
    link.download = filename
    link.href = URL.createObjectURL(record.blob)
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href),1000)
  }
  notify(t(share ? 'shared' : 'saved'))
}
for (const button of all('[data-out]')) button.onclick = () =>
  work(() => exportImage($('detail').open ? detail : current,button.dataset.out === 'share'))

setTheme(localStorage.theme || 'light')
setLanguage(localStorage.language || 'zh-CN')
background(localStorage.background || 'grid')
resetMask(sample.width,sample.height)
layout()
refreshTool()
if (token) work(balance)
document.body.dataset.ready = 'true'
