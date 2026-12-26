import { request } from './http.js'

export const MODELS = {
  'nai-diffusion-4-5-full': 'V4.5 Full',
  'nai-diffusion-4-5-curated': 'V4.5 Curated',
  'nai-diffusion-4-full': 'V4 Full',
  'nai-diffusion-3': 'V3'
}
export const SAMPLERS = {
  k_euler_ancestral: 'Euler Ancestral',
  k_euler: 'Euler',
  k_dpmpp_2m: 'DPM++ 2M',
  k_dpmpp_sde: 'DPM++ SDE',
  k_dpmpp_2s_ancestral: 'DPM++ 2S Ancestral'
}
export const EMOTIONS = [
  'happy', 'sad', 'angry', 'scared', 'surprised', 'tired', 'excited', 'nervous',
  'thinking', 'confused', 'shy', 'disgusted', 'smug', 'bored', 'laughing', 'irritated',
  'aroused', 'embarrassed', 'love', 'worried', 'playful', 'determined', 'neutral'
]
const MP = 1024 * 1024
const auth = token => 'Bearer ' + token.trim().replace(/^Bearer\s+/i, '')

export async function subscription(token, signal) {
  const { tier, active, trainingStepsLeft } = JSON.parse(await request({
    url: 'https://api.novelai.net/user/subscription', method: 'GET',
    headers: { Authorization: auth(token) }, responseType: 'text', signal
  }))
  const { fixedTrainingStepsLeft, purchasedTrainingSteps } = trainingStepsLeft
  if (![tier, fixedTrainingStepsLeft, purchasedTrainingSteps].every(Number.isInteger) ||
      typeof active !== 'boolean') throw new Error('Invalid NovelAI subscription')
  return { anlas: fixedTrainingStepsLeft + purchasedTrainingSteps, opus: active && tier >= 3 }
}

function basePrice(pixels, steps) {
  return Math.ceil(pixels * (2.951823174884865e-6 + 5.753298233447344e-7 * steps))
}

export function estimate({ width, height, steps, image, strength }, opus = false) {
  if (!image && opus && width * height <= MP && steps <= 28) return 0
  return Math.max(2, Math.ceil(basePrice(width * height, steps) * (image ? strength : 1)))
}

// Here image and mask, if present, are PNGs already encoded without the data: prefix.
export function generationPayload({ model, prompt, negative, characters, width, height,
  steps, scale, sampler, seed, image, mask, strength }) {
  if (!Object.hasOwn(MODELS, model) || !Object.hasOwn(SAMPLERS, sampler)) {
    throw new Error('Invalid model or sampler')
  }
  if (![width, height].every(n => n >= 64 && n <= 2048 && n % 64 === 0) ||
      !Number.isInteger(steps) || steps < 1 || steps > 50 || !(scale >= 0 && scale <= 10)) {
    throw new RangeError('Size: 64–2048 (×64), Steps: 1–50, Scale: 0–10')
  }
  seed = seed === '' ? crypto.getRandomValues(new Uint32Array(1))[0] : Number(seed)
  if (!Number.isInteger(seed) || seed < 0 || seed >= 2 ** 32) throw new RangeError('Seed: 0–4294967295')
  if (characters.length > 6 || characters.some(({ x, y }) => !(x >= 0 && x <= 1 && y >= 0 && y <= 1))) {
    throw new RangeError('Characters: 0–6, X/Y: 0–1')
  }
  const parameters = {
    params_version: 3, width, height, steps, scale, sampler, seed, n_samples: 1,
    noise_schedule: 'karras', cfg_rescale: 0, negative_prompt: negative,
    qualityToggle: false, ucPreset: 3, sm: false, sm_dyn: false, dynamic_thresholding: false,
    legacy: false, legacy_v3_extend: false, image_format: 'png'
  }
  const payload = { input: prompt, model, action: 'generate', parameters }
  if (model === 'nai-diffusion-3') {
    // V3 accepts only flat strings, not separate character captions.
    const join = (base, key) => [base, ...characters.map(c => c[key])].filter(Boolean).join(', ')
    payload.input = join(prompt, 'prompt')
    parameters.negative_prompt = join(negative, 'negative')
  } else {
    const caption = (base, key) => ({
      caption: {
        base_caption: base,
        char_captions: characters.map(c => ({ char_caption: c[key], centers: [{ x: c.x, y: c.y }] }))
      },
      use_coords: characters.length > 0, use_order: true
    })
    parameters.v4_prompt = caption(prompt, 'prompt')
    parameters.v4_negative_prompt = caption(negative, 'negative')
  }
  if (image) {
    const max = mask ? 1 : 0.99
    if (!(strength >= 0.01 && strength <= max)) throw new RangeError('Strength: 0.01–' + max)
    payload.action = mask ? 'infill' : 'img2img'
    Object.assign(parameters, { image, strength, noise: 0, extra_noise_seed: seed })
    if (mask) {
      payload.model += '-inpainting'
      Object.assign(parameters, { mask, add_original_image: true, inpaintImg2ImgStrength: strength })
      if (strength < 1) parameters.img2img = { strength, color_correct: true }
    }
  }
  return payload
}

function canvas2d(width, height) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  ctx.imageSmoothingQuality = 'high'
  return ctx
}

function encode(ctx) {
  const data = ctx.canvas.toDataURL('image/png')
  ctx.canvas.width = 0
  if (data === 'data:,') throw new Error('PNG encoding failed')
  return data.split(',')[1]
}

function pngBlob(ctx) {
  return new Promise((resolve, reject) => ctx.canvas.toBlob(blob => {
    ctx.canvas.width = 0
    if (blob) resolve(blob)
    else reject(new Error('PNG encoding failed'))
  }, 'image/png'))
}

// Draw from decoded pixels, not original file bytes: do not upload old prompts or EXIF.
function render(bitmap, width, height) {
  const ctx = canvas2d(width, height)
  ctx.drawImage(bitmap, 0, 0, width, height)
  bitmap.close()
  return ctx
}

function maskPng(mask, width, height) {
  const ctx = canvas2d(width, height)
  ctx.drawImage(mask, 0, 0, width, height)
  const pixels = ctx.getImageData(0, 0, width, height)
  const data = pixels.data
  let painted = false
  for (let i = 0; i < data.length; i += 4) {
    const on = data[i + 3] > 0
    painted ||= on
    data[i] = data[i + 1] = data[i + 2] = on ? 255 : 0
    data[i + 3] = 255
  }
  if (!painted) throw new Error('Empty mask')
  ctx.putImageData(pixels, 0, 0)
  return encode(ctx)
}

export async function prepareGeneration(draft) {
  if (!draft.image) return generationPayload(draft)
  const { width, height, mask } = draft
  return generationPayload({
    ...draft,
    image: encode(render(await createImageBitmap(draft.image), width, height)),
    mask: mask && maskPng(mask, width, height)
  })
}

export async function generate(token, draft, signal) {
  return postImages('generate-image', token, await prepareGeneration(draft), signal)
}

function fit(width, height, area) {
  const ratio = Math.sqrt(area / (width * height))
  return { width: Math.floor(width * ratio), height: Math.floor(height * ratio) }
}

export function directorQuote(width, height, tool, saver = true, opus = false) {
  const limit = saver ? MP : 3 * MP - 2000
  const pixels = width * height
  if (pixels < 832 * 1216 || pixels > limit) {
    const target = fit(width, height, pixels < 832 * 1216 ? MP : limit)
    width = target.width
    height = target.height
  }
  const base = basePrice(width * height, 28)
  // Background removal is billed separately, even for active Opus subscribers.
  const cost = tool === 'bg-removal' ? 3 * base + 5 : opus && width * height <= MP ? 0 : base
  return { width, height, cost }
}

export async function prepareDirector(blob, { tool, saver, prompt = '', emotion = 'happy', defry = 0 }) {
  const bitmap = await createImageBitmap(blob)
  const { width, height } = directorQuote(bitmap.width, bitmap.height, tool, saver)
  const image = encode(render(bitmap, width, height))
  const payload = { width, height, image, req_type: tool === 'line-art' ? 'lineart' : tool }
  if (tool === 'emotion' || tool === 'colorize') {
    payload.defry = defry
    payload.prompt = (tool === 'emotion' ? emotion + ';;' : '') + prompt.trim()
  }
  return payload
}

// Prefer a cutout with real transparent regions and visible color over a grayscale matte.
// A fully opaque PNG may also have an alpha channel (including 254/255 watermark bits).
export async function foreground(images) {
  let grayscale
  for (const blob of images) {
    const bmp = await createImageBitmap(blob)
    const { width, height } = bmp
    const ctx = render(bmp, width, height)
    const { data } = ctx.getImageData(0, 0, width, height)
    ctx.canvas.width = 0
    let clear = false, visible = false, color = false
    for (let i = 0; i < data.length; i += 4) {
      clear ||= data[i + 3] < 250
      visible ||= data[i + 3] > 200
      color ||= data[i + 3] > 0 && (data[i] !== data[i + 1] || data[i] !== data[i + 2])
      if (clear && visible && color) return blob
    }
    if (clear && visible) grayscale ??= blob
  }
  if (grayscale) return grayscale
  throw new Error('No transparent foreground in NovelAI response')
}

export async function director(token, blob, options, signal) {
  const payload = await prepareDirector(blob, options)
  const images = await postImages('augment-image', token, payload, signal)
  return options.tool === 'bg-removal' && !options.saveAll ? [await foreground(images)] : images
}

// The service performs one 2× pass per request, with ≤1 MP input. For larger inputs
// use overlapping tiles, cropping 16 px of context at interior edges before compositing.
function tiles(width, height) {
  const pad = 16
  let cols = 1, rows = 1
  const extent = (size, count) => Math.ceil(size / count) + Math.min(2, count - 1) * pad
  while (extent(width, cols) * extent(height, rows) > MP) {
    if (width / cols > height / rows) cols++
    else rows++
  }
  const result = []
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const x0 = Math.floor(x * width / cols), x1 = Math.floor((x + 1) * width / cols)
      const y0 = Math.floor(y * height / rows), y1 = Math.floor((y + 1) * height / rows)
      const left = Math.max(0, x0 - pad), top = Math.max(0, y0 - pad)
      const w = Math.min(width, x1 + pad) - left, h = Math.min(height, y1 + pad) - top
      result.push({ x0, y0, x1, y1, left, top, w, h })
    }
  }
  return result
}

export function upscaleQuote(width, height, scale) {
  if (![2, 4].includes(scale)) throw new RangeError('Upscale: 2× / 4×')
  const cost = tiles(width,height).length + (scale === 4 ? tiles(width * 2,height * 2).length : 0)
  return { width: width * scale, height: height * scale, cost }
}

export async function upscale(token, blob, scale, signal) {
  const source = await createImageBitmap(blob)
  const { width, height } = upscaleQuote(source.width, source.height, scale)
  const twice = ctx => postImages('upscale', token, {
    image: encode(ctx), model: 'nai-diffusion-5-curated', declared_blur_sigma: 0
  }, signal)
  // Reject an oversized final canvas before billing for the first tile.
  if (width * height > 64 * MP || Math.max(width,height) > 16384) {
    source.close()
    throw new RangeError('Upscale output: ≤64 MP, ≤16384 px per side')
  }
  async function pass(input) {
    const {width,height} = input
    if (width * height <= MP) return twice(render(input,width,height))
    const out = canvas2d(width * 2,height * 2)
    try {
      for (const { x0, y0, x1, y1, left, top, w, h } of tiles(width,height)) {
        signal?.throwIfAborted()
        const ctx = canvas2d(w,h)
        ctx.drawImage(input,left,top,w,h,0,0,w,h)
        const [result] = await twice(ctx)
        const tile = await createImageBitmap(result)
        const dw = 2 * (x1 - x0), dh = 2 * (y1 - y0)
        out.drawImage(tile, 2 * (x0 - left), 2 * (y0 - top), dw, dh, 2 * x0, 2 * y0, dw, dh)
        tile.close()
      }
      return [await pngBlob(out)]
    } finally {
      input.close()
      out.canvas.width = 0
    }
  }
  const first = await pass(source)
  if (scale === 2) return first
  return pass(await createImageBitmap(first[0]))
}

async function postImages(endpoint, token, payload, signal) {
  const encoded = await request({
    url: 'https://image.novelai.net/ai/' + endpoint, method: 'POST',
    headers: { Authorization: auth(token), 'Content-Type': 'application/json', Accept: 'application/zip' },
    body: JSON.stringify(payload), responseType: 'base64', signal
  })
  const binary = atob(encoded)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return unzipImages(bytes)
}

// Use central directory lengths: streamed ZIPs can leave local sizes blank and
// append a data descriptor. No filenames are ever used as filesystem paths.
export async function unzipImages(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const u32 = at => view.getUint32(at, true)
  const u16 = at => view.getUint16(at, true)
  const invalid = () => new Error('Invalid NovelAI ZIP')
  const images = []
  let end = bytes.length - 22
  const lower = Math.max(0, end - 65535)
  while (end >= lower && (u32(end) !== 0x06054b50 || end + 22 + u16(end + 20) !== bytes.length)) end--
  if (end < lower) throw invalid()
  const count = u16(end + 10)
  let cursor = u32(end + 16)
  const decoder = new TextDecoder()
  for (let i = 0; i < count; i++) {
    if (u32(cursor) !== 0x02014b50) throw invalid()
    const method = u16(cursor + 10), size = u32(cursor + 20), plain = u32(cursor + 24)
    const local = u32(cursor + 42), nameSize = u16(cursor + 28)
    const name = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameSize))
    cursor += 46 + nameSize + u16(cursor + 30) + u16(cursor + 32)
    if (!/\.(png|webp)$/i.test(name)) continue
    if (u32(local) !== 0x04034b50 || u16(local + 8) !== method) throw invalid()
    const start = local + 30 + u16(local + 26) + u16(local + 28)
    if (start + size > end || ![0, 8].includes(method)) throw invalid()
    const webp = /\.webp$/i.test(name)
    const type = webp ? 'image/webp' : 'image/png'
    let file = new Blob([bytes.subarray(start, start + size)], { type })
    if (method === 8) {
      const stream = file.stream().pipeThrough(new DecompressionStream('deflate-raw'))
      file = await new Response(stream, { headers: { 'Content-Type': type } }).blob()
    }
    if (file.size !== plain) throw invalid()
    if (webp) {
      const bitmap = await createImageBitmap(file)
      file = await pngBlob(render(bitmap, bitmap.width, bitmap.height))
    }
    images.push(file)
  }
  if (!images.length) throw invalid()
  return images
}
