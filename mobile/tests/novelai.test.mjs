import assert from 'node:assert/strict'
import test from 'node:test'
import { crc32, deflateRawSync, deflateSync } from 'node:zlib'
import {
  MODELS, SAMPLERS, generationPayload, subscription, estimate,
  directorQuote, upscaleQuote, unzipImages
} from '../web/novelai-client.js'
import { readPngMeta } from '../web/png-meta.js'

const draft = {
  model: 'nai-diffusion-4-5-full', prompt: 'garden', negative: 'fog',
  width: 832, height: 1216, steps: 28, scale: 5, sampler: 'k_euler_ancestral', seed: 0,
  characters: [
    { prompt: 'red coat', negative: 'hat', x: 0, y: 1 },
    { prompt: 'blue coat', negative: 'glasses', x: 0.74, y: 0.4 }
  ]
}

test('NovelAI: V4.5 Full / Curated, V4, V3, samplers and mirrored character positions', () => {
  assert.deepEqual(Object.keys(MODELS), [
    'nai-diffusion-4-5-full', 'nai-diffusion-4-5-curated', 'nai-diffusion-4-full', 'nai-diffusion-3'
  ])
  for (const model of Object.keys(MODELS)) {
    for (const sampler of Object.keys(SAMPLERS)) {
      const { action, input, parameters: p } = generationPayload({ ...draft, model, sampler })
      assert.equal(action, 'generate')
      assert.equal(p.sampler, sampler)
      assert.equal(p.seed, 0)
      assert.equal(p.n_samples, 1)
      if (model === 'nai-diffusion-3') {
        assert.equal(input, 'garden, red coat, blue coat')
        assert.equal(p.negative_prompt, 'fog, hat, glasses')
        assert.ok(!('v4_prompt' in p) && !('v4_negative_prompt' in p))
      } else {
        assert.equal(p.v4_prompt.use_coords, true)
        for (const [caption, key] of [[p.v4_prompt.caption, 'prompt'], [p.v4_negative_prompt.caption, 'negative']]) {
          assert.equal(caption.base_caption, draft[key])
          assert.deepEqual(caption.char_captions, draft.characters.map(c => ({
            char_caption: c[key], centers: [{ x: c.x, y: c.y }]
          })))
        }
      }
    }
  }
  assert.throws(() => generationPayload({ ...draft, seed: 2 ** 32 }), RangeError)
  assert.throws(() => generationPayload({ ...draft, characters: [{ x: -1, y: 1 }] }), RangeError)
  const seed = generationPayload({ ...draft, seed: '' }).parameters.seed
  assert.ok(Number.isInteger(seed) && seed >= 0 && seed < 2 ** 32)
})

test('NovelAI: img2img, full & partial inpaint and cost boundaries', () => {
  const edit = { ...draft, image: 'AQ==', strength: 0.5 }
  const img = generationPayload(edit)
  assert.equal(img.action, 'img2img')
  assert.equal(img.parameters.extra_noise_seed, 0)
  assert.equal(img.parameters.strength, 0.5)
  assert.ok(!('mask' in img.parameters))
  const painted = generationPayload({ ...edit, mask: 'Ag==' })
  assert.equal(painted.action, 'infill')
  assert.equal(painted.model, draft.model + '-inpainting')
  assert.equal(painted.parameters.mask, 'Ag==')
  assert.equal(painted.parameters.inpaintImg2ImgStrength, 0.5)
  assert.deepEqual(painted.parameters.img2img, { strength: 0.5, color_correct: true })
  const full = generationPayload({ ...edit, mask: 'Ag==', strength: 1 })
  assert.equal(full.parameters.add_original_image, true)
  assert.ok(!('img2img' in full.parameters))
  assert.equal(estimate(draft), 20)
  assert.equal(estimate(draft, true), 0)
  assert.equal(estimate({ ...draft, steps: 50 }, true), 33)
  assert.equal(estimate({ ...draft, width: 1024, height: 1536 }, true), 30)
  assert.equal(estimate(edit, true), 10)
})

test('NovelAI: subscription sums fixed and purchased Anlas, checks Opus without network', async t => {
  let active = true
  const mock = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://api.novelai.net/user/subscription')
    assert.equal(options.method, 'GET')
    assert.equal(options.headers.Authorization, 'Bearer offline')
    return Response.json({
      tier: 3, active, trainingStepsLeft: { fixedTrainingStepsLeft: 41, purchasedTrainingSteps: 2 }
    })
  })
  assert.deepEqual(await subscription('offline'), { anlas: 43, opus: true })
  active = false
  assert.deepEqual(await subscription('Bearer offline'), { anlas: 43, opus: false })
  assert.equal(mock.mock.callCount(), 2)
})

test('NovelAI: Director saver fits ≤1 MP; background removal stays paid; 4× quotes all tiles', () => {
  for (const [w, h] of [[832, 1216], [4000, 3000], [1344, 768], [203, 99], [1024, 1024]]) {
    const { width, height, cost } = directorQuote(w, h, 'sketch', true, true)
    assert.ok(width * height <= 1048576)
    assert.ok(Math.abs(width / height - w / h) < 0.005)
    assert.equal(cost, 0)
  }
  assert.deepEqual(directorQuote(2048, 2048, 'bg-removal', true, true), { width: 1024, height: 1024, cost: 65 })
  assert.deepEqual(directorQuote(2048, 2048, 'line-art', false, true), { width: 1773, height: 1773, cost: 60 })
  assert.equal(directorQuote(832, 1216, 'emotion').cost, 20)
  assert.deepEqual(upscaleQuote(2048, 2048, 2), { width: 4096, height: 4096, cost: 6 })
  assert.deepEqual(upscaleQuote(256, 256, 4), { width: 1024, height: 1024, cost: 2 })
  assert.deepEqual(upscaleQuote(832, 1216, 4), { width: 3328, height: 4864, cost: 5 })
  assert.deepEqual(upscaleQuote(1024, 1024, 4), { width: 4096, height: 4096, cost: 7 })
})

export function chunk(kind, data) {
  const body = Buffer.concat([Buffer.from(kind), data])
  const prefix = Buffer.alloc(4), checksum = Buffer.alloc(4)
  prefix.writeUInt32BE(data.length)
  checksum.writeUInt32BE(crc32(body))
  return Buffer.concat([prefix, body, checksum])
}

function png(...text) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(1, 0)
  header.writeUInt32BE(1, 4)
  header[8] = 8
  header[9] = 6
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), ...text,
    chunk('IDAT', deflateSync(Buffer.from([0, 15, 40, 90, 255]))), chunk('IEND', Buffer.alloc(0))
  ])
}

test('PNG: tEXt, uncompressed & zlib iTXt, JSON captions and zero-valued seeds', async () => {
  const simple = png(
    chunk('tEXt', Buffer.from('Description\0café', 'latin1')),
    chunk('tEXt', Buffer.from('Comment\0{"uc":"rain","seed":0,"steps":28}'))
  )
  assert.deepEqual(await readPngMeta(new Blob([simple])), { prompt: 'café', negative: 'rain', steps: 28, seed: 0 })
  const comment = Buffer.from(JSON.stringify({
    ...generationPayload(draft).parameters, image: 'must-not-propagate', v4_prompt: {
      caption: { base_caption: '山と街', char_captions: [{ char_caption: '青い服' }] }
    }
  }))
  for (const flag of [0, 1]) {
    const text = Buffer.concat([
      Buffer.from('Comment\0'), Buffer.from([flag, 0]), Buffer.from('ja\0説明\0'),
      flag ? deflateSync(comment) : comment
    ])
    const bytes = png(chunk('iTXt', text), chunk('tEXt', Buffer.from('Source\0NovelAI Diffusion V4.5 Full')))
    const parsed = await readPngMeta(new Blob([bytes]))
    assert.equal(parsed.prompt, '山と街')
    assert.equal(parsed.negative, 'fog')
    assert.equal(parsed.model, draft.model)
    assert.equal(parsed.sampler, draft.sampler)
    assert.equal(parsed.seed, 0)
    assert.deepEqual(parsed.characters[0], { prompt: '青い服', negative: 'hat', x: 0, y: 1 })
    assert.deepEqual(parsed.characters[1], { prompt: '', negative: 'glasses', x: 0.74, y: 0.4 })
    assert.ok(!('image' in parsed))
  }
  assert.deepEqual(await readPngMeta(new Blob([png()])), {})
  assert.deepEqual(await readPngMeta(new Blob(['not PNG'])), {})
  await assert.rejects(readPngMeta(new Blob([simple.subarray(0, 24)])), /Truncated/)
})

// Generate standard archives in memory, including streamed data descriptors.
export function zip(entries) {
  const files = [], directory = []
  let offset = 0
  for (const [name, method, data] of entries) {
    const file = Buffer.from(name)
    const compressed = method === 8 ? deflateRawSync(data) : data
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(8, 6)
    local.writeUInt16LE(method, 8)
    local.writeUInt16LE(file.length, 26)
    const descriptor = Buffer.alloc(16)
    descriptor.writeUInt32LE(0x08074b50)
    descriptor.writeUInt32LE(crc32(data), 4)
    descriptor.writeUInt32LE(compressed.length, 8)
    descriptor.writeUInt32LE(data.length, 12)
    const record = Buffer.alloc(46)
    record.writeUInt32LE(0x02014b50)
    record.writeUInt16LE(20, 4)
    local.copy(record, 6, 4, 30)
    descriptor.copy(record, 16, 4)
    record.writeUInt32LE(offset, 42)
    files.push(local, file, compressed, descriptor)
    directory.push(record, file)
    offset += local.length + file.length + compressed.length + descriptor.length
  }
  const central = Buffer.concat(directory)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(central.length, 12)
  end.writeUInt32LE(offset, 16)
  end.writeUInt16LE(4, 20)
  return Buffer.concat([...files, central, end, Buffer.from('test')])
}

test('ZIP: STORE + DEFLATE, descriptors, multiple PNGs, non-image files and invalid archives', async () => {
  const a = png(), b = png(chunk('tEXt', Buffer.from('Description\0sunrise')))
  const archive = zip([['0.png', 0, a], ['notes.txt', 0, Buffer.from('ignore')], ['folder/b.PNG', 8, b]])
  const images = await unzipImages(archive)
  assert.equal(images.length, 2)
  for (const [i, expected] of [a, b].entries()) {
    assert.equal(images[i].type, 'image/png')
    assert.deepEqual(Buffer.from(await images[i].arrayBuffer()), expected)
  }
  await assert.rejects(unzipImages(archive.subarray(0, -8)), /Invalid NovelAI ZIP/)
  await assert.rejects(unzipImages(zip([['x.png', 12, b]])), /Invalid NovelAI ZIP/)
})

// Serialized into the real Chrome page by test_mobile_standalone.mjs.
export async function checkImagePipeline() {
  const web = file => new URL(file, document.baseURI).href
  const { prepareGeneration, prepareDirector, foreground, director, upscale, upscaleQuote } =
    await import(web('novelai-client.js'))
  const { base64 } = await import(web('http.js'))
  const check = (ok, msg) => { if (!ok) throw new Error(msg) }
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  canvas.width = 1536
  canvas.height = 1024
  const take = () => new Promise(resolve => canvas.toBlob(resolve))
  const decode = async base64 => createImageBitmap(new Blob([Uint8Array.from(atob(base64), c => c.charCodeAt(0))]))
  ctx.fillStyle = '#88bbee'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  const opaque = await take()
  ctx.clearRect(0, 0, 768, 1024)
  const color = await take()
  ctx.fillStyle = 'white'
  ctx.fillRect(768, 0, 768, 1024)
  const grayscale = await take()
  check(await foreground([opaque, grayscale, color]) === color, 'Transparent color selection')
  check(await foreground([opaque, grayscale]) === grayscale, 'Monochrome selection')
  for (const tool of ['line-art', 'sketch', 'emotion', 'colorize', 'bg-removal', 'declutter']) {
    const payload = await prepareDirector(color, { tool, emotion: 'sad', prompt: ' coat ', defry: 2 })
    check(payload.req_type === (tool === 'line-art' ? 'lineart' : tool), tool)
    check(payload.width * payload.height <= 1048576, 'Saver size')
    if (tool === 'emotion') check(payload.prompt === 'sad;;coat' && payload.defry === 2, tool)
    if (tool === 'colorize') check(payload.prompt === 'coat', tool)
    const image = await decode(payload.image)
    check(image.width === payload.width && image.height === payload.height, 'Actual resized PNG dimensions')
    image.close()
  }
  const edit = {
    model: 'nai-diffusion-4-full', prompt: 'garden', negative: '', characters: [],
    width: 768, height: 512, sampler: 'k_euler', seed: 1, steps: 25, scale: 5,
    image: opaque, strength: 0.5, mask: canvas
  }
  const { parameters } = await prepareGeneration(edit)
  const mask = await decode(parameters.mask)
  check(mask.width === edit.width && mask.height === edit.height, 'Mask size')
  ctx.drawImage(mask, 0, 0)
  mask.close()
  const pixel = x => Array.from(ctx.getImageData(x, 100, 1, 1).data).join(',')
  check(pixel(100) === '0,0,0,255' && pixel(700) === '255,255,255,255', 'Binary mask')

  // Feed the native HTTP callback STORE archives with actual Chrome-generated PNGs.
  async function storeZip(images) {
    const files = [], directory = []
    let offset = 0, size = 0
    for (const [index, image] of images.entries()) {
      const name = new TextEncoder().encode(index + '.png')
      const local = new DataView(new ArrayBuffer(30)), central = new DataView(new ArrayBuffer(46))
      let crc = -1
      for (const byte of new Uint8Array(await image.arrayBuffer())) {
        crc ^= byte
        for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0)
      }
      local.setUint32(0, 0x04034b50, true)
      local.setUint16(4, 20, true)
      local.setUint32(14, ~crc, true)
      local.setUint32(18, image.size, true)
      local.setUint32(22, image.size, true)
      local.setUint16(26, name.length, true)
      central.setUint32(0, 0x02014b50, true)
      central.setUint16(4, 20, true)
      central.setUint32(42, offset, true)
      new Uint8Array(central.buffer).set(new Uint8Array(local.buffer, 4), 6)
      files.push(local, name, image)
      directory.push(central, name)
      offset += 30 + name.length + image.size
      size += 46 + name.length
    }
    const end = new DataView(new ArrayBuffer(22))
    end.setUint32(0, 0x06054b50, true)
    end.setUint16(8, images.length, true)
    end.setUint16(10, images.length, true)
    end.setUint32(12, size, true)
    end.setUint32(16, offset, true)
    return base64(new Blob([...files, ...directory, end]))
  }

  let calls = 0
  const cutouts = await storeZip([opaque, grayscale, color])
  async function simulate({ method, url, headers, responseType, body }) {
    check(method === 'POST' && responseType === 'base64', 'Image transport')
    check(headers.Authorization === 'Bearer offline' && headers.Accept === 'application/zip', 'Headers')
    const data = JSON.parse(body)
    if (url === 'https://image.novelai.net/ai/augment-image') {
      check(data.req_type === 'bg-removal', 'Cutout endpoint')
      return cutouts
    }
    check(url === 'https://image.novelai.net/ai/upscale', 'Upscale endpoint')
    calls++
    const source = await decode(data.image)
    check(source.width * source.height <= 1048576, 'Tile input ≤1 MP')
    canvas.width = 2 * source.width
    canvas.height = 2 * source.height
    ctx.imageSmoothingEnabled = false
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height)
    source.close()
    return storeZip([await take()])
  }
  const original = window.ShangAndroid.httpRequest
  try {
    window.ShangAndroid.httpRequest = (id, payload) => {
      const reply = result => window.__shangHttpCallback(id, JSON.stringify(result))
      simulate(JSON.parse(payload)).then(body => reply({ status: 200, body }), e => reply({ error: e.message }))
    }
    const cut = await director('offline', opaque, { tool: 'bg-removal' })
    check(cut.length === 1 && await base64(cut[0]) === await base64(color), 'Default cutout only')
    const all = await director('offline', opaque, { tool: 'bg-removal', saveAll: true })
    check(all.length === 3, 'Optional save all')
    const [double] = await upscale('offline',opaque,2)
    const big = await createImageBitmap(double)
    check(big.width === 3072 && big.height === 2048 && calls === 2,'2× without shrinking >1 MP input')
    big.close()
    calls = 0
    canvas.width = 641
    canvas.height = 455
    ctx.fillStyle = 'red'
    ctx.fillRect(0, 0, 321, 455)
    ctx.fillStyle = 'blue'
    ctx.fillRect(321, 0, 320, 455)
    const [scaled] = await upscale('offline', await take(), 4)
    const result = await createImageBitmap(scaled)
    check(calls === 3 && calls === upscaleQuote(641, 455, 4).cost, 'Tile count and quote')
    check(result.width === 2564 && result.height === 1820, 'Actual 4× output size')
    canvas.width = 2564
    ctx.drawImage(result, 0, 0)
    result.close()
    check(pixel(0) === '255,0,0,255' && pixel(1283) === '255,0,0,255' &&
      pixel(1284) === '0,0,255,255' && pixel(2563) === '0,0,255,255', 'Seam and edge coverage')
  } finally {
    window.ShangAndroid.httpRequest = original
  }
  return true
}
