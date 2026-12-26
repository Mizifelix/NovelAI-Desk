import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PRESETS, PROTOCOLS, askAI, buildAIRequest, namingInput, parseAIResponse,
} from '../web/ai-client.js';

const preset = id => PRESETS.find(row => row.id === id);
const image = 'data:image/jpeg;base64,AA==';
const input = { system: 'NovelAI tags', text: '雨中的花园', jpeg: image };
const chat = text => ({ choices: [{ message: { content: text } }] });

test('AI: 21 distinct presets build one POST each, without embedding credentials in URL or body', () => {
  assert.equal(PRESETS.length, 21);
  assert.equal(new Set(PRESETS.map(p => p.id)).size, 21);
  assert.deepEqual(PROTOCOLS, ['openai', 'responses', 'claude', 'gemini', 'azure', 'auto']);
  for (const p of PRESETS) {
    const request = buildAIRequest({
      ...p, model: p.model || 'demo', baseUrl: p.baseUrl || 'https://example.invalid',
      key: 'offline-only', headers: '{"X-Test":"offline"}',
    }, input);
    assert.equal(request.method, 'POST', p.id);
    assert.equal(request.headers['x-test'], 'offline');
    assert.equal(request.headers['content-type'], 'application/json');
    assert.match(request.url, /^https:\/\//);
    assert.doesNotMatch(request.url + request.body, /offline-only/);
    assert.ok(request.body.includes(input.text));
    assert.ok(request.body.includes(input.system));
  }
});

test('AI: OpenAI Chat Completions and Responses retain their own multimodal formats', () => {
  const openai = buildAIRequest({ ...preset('openai'), key: 'offline' }, input);
  assert.equal(openai.url, 'https://api.openai.com/v1/chat/completions');
  assert.equal(openai.headers.authorization, 'Bearer offline');
  assert.deepEqual(JSON.parse(openai.body).messages[1].content[1], { type: 'image_url', image_url: { url: image } });
  assert.equal(parseAIResponse('openai', chat('garden')), 'garden');
  const responses = buildAIRequest(preset('responses'), input);
  assert.equal(responses.url, 'https://api.openai.com/v1/responses');
  const body = JSON.parse(responses.body);
  assert.equal(body.instructions, input.system);
  assert.equal(body.store, false);
  assert.deepEqual(body.input[0].content[1], { type: 'input_image', image_url: image });
  assert.equal(parseAIResponse('responses', { output: [
    { type: 'reasoning' }, { type: 'message', content: [{ type: 'output_text', text: 'garden' }] },
  ] }), 'garden');
  assert.equal(parseAIResponse('responses', { output_text: 'sky' }), 'sky');
});

test('AI: native Claude Messages and Gemini generateContent', () => {
  const claude = buildAIRequest({ ...preset('claude'), key: 'offline' }, input);
  assert.equal(claude.url, 'https://api.anthropic.com/v1/messages');
  assert.equal(claude.headers['x-api-key'], 'offline');
  assert.equal(claude.headers['anthropic-version'], '2023-06-01');
  assert.deepEqual(JSON.parse(claude.body).messages[0].content[1].source,
    { type: 'base64', media_type: 'image/jpeg', data: 'AA==' });
  assert.equal(parseAIResponse('claude', { content: [
    { type: 'thinking', text: 'skip' }, { type: 'text', text: 'rose' },
  ] }), 'rose');
  const gemini = buildAIRequest({ ...preset('gemini'), key: 'offline' }, input);
  assert.equal(gemini.url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent');
  assert.equal(gemini.headers['x-goog-api-key'], 'offline');
  assert.deepEqual(JSON.parse(gemini.body).contents[0].parts[1].inlineData,
    { mimeType: 'image/jpeg', data: 'AA==' });
  assert.equal(parseAIResponse('gemini', { candidates: [{ content: { parts: [
    { thought: true, text: 'skip' }, { text: '雨' }, { text: '夜' },
  ] } }] }), '雨夜');
});

test('AI: Azure deployment, API version and endpoint-based Auto dispatch without probing', () => {
  const baseUrl = 'https://example.invalid';
  const azure = buildAIRequest({ ...preset('azure'), key: 'offline', baseUrl, model: 'deployment' }, input);
  assert.equal(azure.url, baseUrl + '/openai/deployments/deployment/chat/completions?api-version=2024-10-21');
  assert.equal(azure.headers['api-key'], 'offline');
  assert.equal(parseAIResponse(azure.protocol, chat('moon')), 'moon');
  for (const [path, model, protocol] of [
    ['/v1/chat/completions/', 'claude-model', 'openai'],
    ['/v1/messages', 'demo', 'claude'],
    ['/v1/responses', 'demo', 'responses'],
    ['/v1beta/models/demo:generateContent', 'demo', 'gemini'],
    ['/openai/deployments/demo/chat/completions?api-version=custom', 'demo', 'azure'],
  ]) {
    const resolved = buildAIRequest({ ...preset('auto'), baseUrl: baseUrl + path, model }, input);
    assert.equal(resolved.protocol, protocol);
    assert.equal(resolved.url, baseUrl + path.replace(/\/$/, ''));
  }
  const auto = buildAIRequest({ ...preset('auto'), baseUrl, model: 'gpt-5' }, input);
  assert.equal(auto.protocol, 'responses');
  assert.equal(parseAIResponse(auto.protocol, { output_text: 'rain' }), 'rain');
});

test('AI: naming sends only a short positive hint, low-detail image and compact title instruction', () => {
  const prompt = 'masterpiece, {best quality}, 1.2::very aesthetic::, absurdres, 樱花, 樱花, -1::fog, tree::, lake\nNegative prompt: noise, blur';
  const compact = namingInput(image, prompt, 'zh-CN');
  assert.equal(compact.text, '樱花,lake');
  assert.ok(compact.system.length < 40);
  const request = buildAIRequest(preset('openai'), compact);
  const body = JSON.parse(request.body);
  assert.equal(body.max_tokens, 64);
  assert.deepEqual(body.messages[1].content[1].image_url, { url: image, detail: 'low' });
  assert.doesNotMatch(request.body, /noise|blur|masterpiece|quality|aesthetic|fog|tree/);
  assert.equal(namingInput(image, 'a'.repeat(400), 'ja').text.length, 120);
  assert.equal(namingInput(image, '星空，反向提示词：字样', 'zh-CN').text, '星空');
});

test('AI: offline write, optimize, angle, style and structured character extraction', async t => {
  const draft = { prompt: 'garden', negative: 'snow', characters: [{ prompt: 'gardener', negative: 'hat' }] };
  const instructions = new Set();
  const mock = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://example.invalid/v1/chat/completions');
    const { messages } = JSON.parse(options.body);
    assert.equal(messages[1].content, input.text);
    instructions.add(messages[0].content);
    const output = '```json\n' + JSON.stringify(draft) + '\n```';
    return Response.json(chat(output));
  });
  const config = { ...preset('openai'), baseUrl: 'https://example.invalid/v1' };
  for (const action of ['write', 'optimize', 'angle', 'style']) {
    assert.deepEqual(await askAI(config, { action, text: input.text }), draft);
  }
  assert.equal(instructions.size, 4);
  await assert.rejects(askAI(config, { action: 'reverse' }), /Select an image/);
  assert.equal(mock.mock.callCount(), 4);
});

test('AI: malformed credentials, headers and empty provider output fail before use', () => {
  const config = preset('openai');
  for (const baseUrl of ['file:///public', 'https://user@example.invalid', 'http://example.invalid']) {
    assert.throws(() => buildAIRequest({ ...config, baseUrl }, input), /HTTPS/);
  }
  assert.throws(() => buildAIRequest({ ...config, headers: '[]' }, input), /JSON headers/);
  assert.throws(() => buildAIRequest({ ...config, headers: { bad: 'x\r\ny' } }, input));
  assert.throws(() => parseAIResponse('gemini', { candidates: [] }), /No AI text/);
});
