// Only read the generation fields we use. Imported PNGs can contain unrelated
// application data, old image bytes, free-form comments, or no NovelAI data at all.
const utf8 = new TextDecoder()
const signature = [137, 80, 78, 71, 13, 10, 26, 10]
const textLimit = 4 * 1024 * 1024

function plainText(bytes) {
  // tEXt is officially Latin-1, but some image editors put UTF-8 here.
  const value = utf8.decode(bytes)
  return value.includes('\uFFFD') ? new TextDecoder('iso-8859-1').decode(bytes) : value
}

async function internationalText(bytes) {
  const langEnd = bytes.indexOf(0, 2)
  const translatedEnd = bytes.indexOf(0, langEnd + 1)
  if (langEnd < 0 || translatedEnd < 0 || bytes[0] > 1 || bytes[1] !== 0) {
    throw new Error('Invalid PNG iTXt')
  }
  const data = bytes.subarray(translatedEnd + 1)
  if (!bytes[0]) return utf8.decode(data)
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate'))
  const reader = stream.getReader()
  const chunks = []
  let length = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    length += value.length
    if (length > textLimit) {
      await reader.cancel()
      throw new Error('PNG iTXt > 4 MiB')
    }
    chunks.push(value)
  }
  return new Blob(chunks).text()
}

export async function readPngMeta(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  if (!signature.every((v, i) => bytes[i] === v)) return {}
  const view = new DataView(bytes.buffer)
  const fields = new Map()
  for (let cursor = 8; cursor + 12 <= bytes.length;) {
    const size = view.getUint32(cursor)
    const kind = utf8.decode(bytes.subarray(cursor + 4, cursor + 8))
    const start = cursor + 8
    cursor += 12 + size
    if (cursor > bytes.length) throw new Error('Truncated PNG chunk')
    if (kind === 'IEND') break
    if (kind !== 'tEXt' && kind !== 'iTXt') continue
    const chunk = bytes.subarray(start, start + size)
    const split = chunk.indexOf(0)
    if (split < 1 || split > 79) continue
    const key = utf8.decode(chunk.subarray(0, split))
    if (!['Comment', 'Description', 'Source'].includes(key)) continue
    if (size > textLimit) throw new Error('PNG text > 4 MiB')
    const data = chunk.subarray(split + 1)
    fields.set(key, kind === 'tEXt' ? plainText(data) : await internationalText(data))
  }
  const comment = fields.get('Comment')?.trim()
  const meta = comment?.startsWith('{') ? JSON.parse(comment) : {}
  const pos = meta.v4_prompt?.caption, neg = meta.v4_negative_prompt?.caption
  const draft = {}
  const prompt = pos?.base_caption ?? meta.prompt ?? fields.get('Description')
  const negative = neg?.base_caption ?? meta.uc ?? meta.negative_prompt
  if (typeof prompt === 'string') draft.prompt = prompt
  if (typeof negative === 'string') draft.negative = negative
  for (const key of ['seed', 'steps', 'scale', 'width', 'height']) {
    if (Number.isFinite(meta[key])) draft[key] = meta[key]
  }
  if (typeof meta.sampler === 'string') draft.sampler = meta.sampler
  const model = meta.model ?? meta.model_name
  if (typeof model === 'string') draft.model = model.replace(/-inpainting$/, '')
  else {
    const source = fields.get('Source') ?? ''
    if (/V4\.5/i.test(source)) draft.model = 'nai-diffusion-4-5-' + (/curated/i.test(source) ? 'curated' : 'full')
    else if (/V4\b/i.test(source)) draft.model = 'nai-diffusion-4-full'
    else if (/V3\b/i.test(source)) draft.model = 'nai-diffusion-3'
  }
  if (pos || neg) {
    const positive = pos?.char_captions ?? [], negative = neg?.char_captions ?? []
    if (!Array.isArray(positive) || !Array.isArray(negative)) throw new Error('Invalid PNG captions')
    draft.characters = Array.from({ length: Math.max(positive.length, negative.length) }, (_, i) => {
      const a = positive[i], b = negative[i]
      const center = a?.centers?.[0] ?? b?.centers?.[0]
      if (center && ![center.x,center.y].every(n => Number.isFinite(n) && n >= 0 && n <= 1)) {
        throw new Error('Invalid PNG character coordinates')
      }
      return {
        prompt: a?.char_caption ?? '', negative: b?.char_caption ?? '',
        x: center?.x ?? 0.5, y: center?.y ?? 0.5
      }
    })
  }
  return draft
}
