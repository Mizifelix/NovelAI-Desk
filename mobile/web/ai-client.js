import { request } from './http.js';

export const PROTOCOLS = ['openai', 'responses', 'claude', 'gemini', 'azure', 'auto'];

export const PRESETS = [
  ['openai', 'OpenAI', 'openai', 'https://api.openai.com/v1', 'gpt-4o-mini'],
  ['responses', 'OpenAI Responses', 'responses', 'https://api.openai.com/v1', 'gpt-4o-mini'],
  ['gemini', 'Google Gemini', 'gemini', 'https://generativelanguage.googleapis.com/v1beta', 'gemini-2.5-flash'],
  ['claude', 'Anthropic Claude', 'claude', 'https://api.anthropic.com/v1', 'claude-sonnet-4-5'],
  ['grok', 'xAI Grok', 'openai', 'https://api.x.ai/v1', 'grok-4'],
  ['openrouter', 'OpenRouter', 'openai', 'https://openrouter.ai/api/v1', 'openai/gpt-4o-mini'],
  ['groq', 'Groq', 'openai', 'https://api.groq.com/openai/v1', 'llama-3.3-70b-versatile'],
  ['mistral', 'Mistral', 'openai', 'https://api.mistral.ai/v1', 'mistral-small-latest'],
  ['together', 'Together', 'openai', 'https://api.together.xyz/v1', 'meta-llama/Llama-3.3-70B-Instruct-Turbo'],
  ['fireworks', 'Fireworks', 'openai', 'https://api.fireworks.ai/inference/v1', 'accounts/fireworks/models/llama-v3p3-70b-instruct'],
  ['cohere', 'Cohere', 'openai', 'https://api.cohere.ai/compatibility/v1', 'command-a-03-2025'],
  ['deepseek', 'DeepSeek', 'openai', 'https://api.deepseek.com/v1', 'deepseek-chat'],
  ['siliconflow', 'SiliconFlow · 硅基流动', 'openai', 'https://api.siliconflow.cn/v1', 'Qwen/Qwen2.5-VL-72B-Instruct'],
  ['dashscope', 'Qwen · 阿里云百炼', 'openai', 'https://dashscope.aliyuncs.com/compatible-mode/v1', 'qwen-vl-plus'],
  ['ark', 'Volcengine · 火山方舟', 'openai', 'https://ark.cn-beijing.volces.com/api/v3', 'doubao-seed-1-6-250615'],
  ['glm', 'Zhipu · 智谱 GLM', 'openai', 'https://open.bigmodel.cn/api/paas/v4', 'glm-4v-plus'],
  ['kimi', 'Kimi', 'openai', 'https://api.moonshot.cn/v1', 'moonshot-v1-8k'],
  ['minimax', 'MiniMax', 'openai', 'https://api.minimax.chat/v1', 'MiniMax-M2'],
  ['azure', 'Azure OpenAI', 'azure', '', ''],
  ['auto', 'Auto · 自动协议中转站', 'auto', '', ''],
  ['compatible', 'OpenAI · 兼容自定义', 'openai', '', ''],
].map(([id, label, protocol, baseUrl, model]) => ({ id, label, protocol, baseUrl, model }));

// Explicit endpoint paths beat model hints. Never probe a relay with multiple billable requests.
function detectProtocol({ hostname, pathname }, model) {
  if (hostname.endsWith('.openai.azure.com') || pathname.includes('/openai/deployments/')) return 'azure';
  if (pathname.endsWith('/chat/completions') || pathname.endsWith('/openai')) return 'openai';
  if (pathname.endsWith('/responses')) return 'responses';
  if (hostname === 'api.anthropic.com' || pathname.endsWith('/messages')) return 'claude';
  if (hostname === 'generativelanguage.googleapis.com' || pathname.endsWith(':generateContent')) return 'gemini';
  if (/^claude-/i.test(model)) return 'claude';
  if (/^gemini-/i.test(model)) return 'gemini';
  if (/^(gpt-5|o[134])\b/i.test(model)) return 'responses';
  return 'openai';
}

function apiHeaders(protocol, key, custom) {
  const headers = new Headers({ 'content-type': 'application/json' });
  if (protocol === 'claude') headers.set('anthropic-version', '2023-06-01');
  if (key) {
    const auth = { claude: 'x-api-key', gemini: 'x-goog-api-key', azure: 'api-key' }[protocol];
    headers.set(auth || 'authorization', auth ? key : 'Bearer ' + key);
  }
  if (custom) {
    const fields = typeof custom === 'string' ? JSON.parse(custom) : custom;
    if (!fields || Array.isArray(fields) || typeof fields !== 'object') throw new Error('Expected JSON headers');
    for (const [name, value] of Object.entries(fields)) {
      if (typeof value !== 'string') throw new Error('Expected string header values');
      headers.set(name, value);
    }
  }
  return Object.fromEntries(headers);
}

export function buildAIRequest(config, { system, text, jpeg, compact = false }) {
  const url = new URL(config.baseUrl);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.username || url.password || !(url.protocol === 'https:' || (url.protocol === 'http:' && local))) {
    throw new Error('Use an HTTPS API URL without credentials');
  }
  const model = config.model.trim();
  if (!model || !PROTOCOLS.includes(config.protocol)) throw new Error('Check model and protocol');
  url.pathname = url.pathname.replace(/\/+$/, '');
  const protocol = config.protocol === 'auto' ? detectProtocol(url, model) : config.protocol;
  const headers = apiHeaders(protocol, config.key, config.headers);
  const limit = compact ? 64 : 2048;
  const detail = compact ? { detail: 'low' } : {};
  const data = jpeg?.split(',')[1];
  const base = url.pathname.replace(/\/(?:chat\/completions|responses|messages|models\/[^/]+:generateContent)$/, '').replace(/\/$/, '');
  let body;
  if (protocol === 'gemini') {
    const parts = [{ text }];
    if (jpeg) parts.push({ inlineData: { mimeType: 'image/jpeg', data } });
    const generationConfig = { maxOutputTokens: limit };
    if (model.startsWith('gemini-2.5-flash')) generationConfig.thinkingConfig = { thinkingBudget: 0 };
    url.pathname = (base || '/v1beta') + '/models/' + encodeURIComponent(model.replace(/^models\//, '')) + ':generateContent';
    body = { systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts }], generationConfig };
  } else if (protocol === 'claude') {
    const content = [{ type: 'text', text }];
    if (jpeg) content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } });
    url.pathname = (base || '/v1') + '/messages';
    body = { model, system, max_tokens: limit, messages: [{ role: 'user', content }] };
  } else if (protocol === 'responses') {
    const content = [{ type: 'input_text', text }];
    if (jpeg) content.push({ type: 'input_image', image_url: jpeg, ...detail });
    url.pathname = (base || '/v1') + '/responses';
    body = { model, instructions: system, input: [{ role: 'user', content }], max_output_tokens: limit, store: false };
  } else {
    let route = base || '/v1';
    if (protocol === 'azure' && !base.endsWith('/openai/v1')) {
      route = base.replace(/\/openai(?:\/deployments\/[^/]+)?$/, '') + '/openai/deployments/' + encodeURIComponent(model);
      if (!url.searchParams.has('api-version')) url.searchParams.set('api-version', '2024-10-21');
    }
    url.pathname = route + '/chat/completions';
    const content = jpeg ? [{ type: 'text', text }, { type: 'image_url', image_url: { url: jpeg, ...detail } }] : text;
    const limitKey = /^(gpt-5|o[134])\b/i.test(model) ? 'max_completion_tokens' : 'max_tokens';
    body = { model, messages: [{ role: 'system', content: system }, { role: 'user', content }], [limitKey]: limit };
  }
  return { protocol, url: url.href, method: 'POST', headers, body: JSON.stringify(body), responseType: 'text' };
}

export function parseAIResponse(protocol, result) {
  let content;
  if (protocol === 'gemini') content = result.candidates?.[0]?.content?.parts.filter(part => !part.thought);
  else if (protocol === 'claude') content = result.content?.filter(part => part.type === 'text');
  else if (protocol === 'responses') {
    content = result.output_text ?? result.output?.filter(item => item.type === 'message').flatMap(item => item.content);
  } else content = result.choices?.[0]?.message?.content;
  const text = Array.isArray(content) ? content.map(part => part.text).join('') : content;
  if (!text?.trim()) throw new Error('No AI text returned');
  return text.trim().replace(/^```(?:json)?\s*|\s*```$/gi, '');
}

async function complete(config, input, signal) {
  const { protocol, ...payload } = buildAIRequest(config, input);
  const output = await request({ ...payload, signal });
  return parseAIResponse(protocol, JSON.parse(output));
}

// Re-encode pixels only: neither EXIF nor the PNG's prompt history goes to the AI provider.
async function preview(image, maxSide, quality) {
  const bitmap = new Image();
  const isBlob = image instanceof Blob;
  if (!isBlob && !image.startsWith('data:image/')) throw new Error('Select a local image');
  bitmap.src = isBlob ? URL.createObjectURL(image) : image;
  try {
    await bitmap.decode();
  } finally {
    if (isBlob) URL.revokeObjectURL(bitmap.src);
  }
  const canvas = document.createElement('canvas');
  const ratio = Math.min(1, maxSide / Math.max(bitmap.naturalWidth, bitmap.naturalHeight));
  canvas.width = Math.max(1, Math.round(bitmap.naturalWidth * ratio));
  canvas.height = Math.max(1, Math.round(bitmap.naturalHeight * ratio));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', quality);
}

const tasks = {
  write: 'Translate the description into a vivid image prompt.',
  optimize: 'Refine the prompt, remove conflicts and preserve the subject.',
  angle: 'Choose a different camera angle and framing; retain the characters and style.',
  style: 'Change the art style and lighting; preserve the subjects and composition.',
  reverse: 'Describe the supplied image to reproduce its subjects, composition, style and lighting.',
};

export async function askAI(config, { action, text, image, signal }) {
  if (action === 'reverse' && !image) throw new Error('Select an image');
  const system = tasks[action] + ' Use comma-separated English NovelAI tags. Put scene tags in prompt, ' +
    'undesired features in negative and individual subject traits in characters. Return ONLY JSON: ' +
    '{"prompt":"...","negative":"...","characters":[{"prompt":"...","negative":"..."}]}. Use [] for no characters.';
  const jpeg = image ? await preview(image, 1280, 0.88) : undefined;
  const result = JSON.parse(await complete(config, { system, text: text || tasks[action], jpeg }, signal));
  const valid = row => typeof row?.prompt === 'string' && typeof row.negative === 'string';
  if (!valid(result) || !result.prompt.trim() || !Array.isArray(result.characters) || !result.characters.every(valid)) {
    throw new Error('Invalid AI prompt JSON');
  }
  const { prompt, negative, characters } = result;
  return { prompt, negative, characters: characters.map(({ prompt, negative }) => ({ prompt, negative })) };
}

export function namingInput(jpeg, prompt, lang) {
  const positive = prompt.split(/(?:negative(?:\s+prompt)?|uc|undesired content|(?:反向|负面|負面)提示[词詞]|ネガティブ(?:プロンプト)?)\s*[:：]/i, 1)[0];
  const quality = /^(?:masterpiece|(?:best|high|amazing|great|absurd|very high) quality|(?:very )?aesthetic|(?:extremely |highly |ultra )?detailed|(?:high|absurd|incrediblyabsurd)res|[48]k|no text|rating:.+|year:.+|杰作|最佳质量|高质量|超高分辨率)$/i;
  const tags = positive.replace(/-\d+(?:\.\d+)?::[\s\S]*?(?:::|$)/g, '').split(/[,，;\n]/)
    .map(tag => tag.replace(/[{}\[\]()]|\d+(?:\.\d+)?::|::/g, '').replaceAll('_', ' ').trim())
    .filter(tag => tag && !quality.test(tag));
  const hint = [...new Set(tags)].slice(0, 10).join(',');
  return {
    system: 'Short image title only (' + lang + ').',
    text: Array.from(hint).slice(0, 120).join('') || 'Title',
    jpeg,
    compact: true,
  };
}

export async function nameImage(config, { image, prompt, lang, signal }) {
  const jpeg = await preview(image, 448, 0.78);
  const answer = await complete(config, namingInput(jpeg, prompt, lang), signal);
  const title = answer.startsWith('{') ? JSON.parse(answer).title : answer;
  const clean = title.replace(/^["“「]|["”」]$/g, '').replace(/\.(png|jpe?g|webp)$/i, '').trim();
  if (!clean || clean.length > 120 || /[<>:"/\\|?*\x00-\x1f]/.test(clean)) throw new Error('Invalid title');
  return clean;
}
