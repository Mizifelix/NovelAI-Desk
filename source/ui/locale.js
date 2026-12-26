// UI only. Never translate the payload, option values, editable fields or model output.
const DeskI18n = (() => {
  'use strict';
  const messages = new Map(), patterns = new Map(), variableFirst = [];
  const attrs = ['title', 'aria-label', 'placeholder', 'alt', 'label', 'aria-description', 'data-points', 'data-crowd'];
  const sources = new WeakMap();
  const skip = [
    'script', 'style', 'pre', 'code', '[contenteditable]', '[translate=no]', '#uiLanguage option',
    '.chat-message.user', '.pure-chat-text', '.concise-prompt-snippet', '.chat-file', '.chat-request-settings',
    '#promptAutocomplete [data-match]', '#directorSummary', '.precise-reference-enabled span',
    '.reference-tile-name', '#preciseReferencePanel img', '#imageEditFavPicker button[title]',
    '#characterCoordsGrid [data-cell]', '[data-coord-pin]', '#artistRollText', '.roll-source > span', '[data-roll-image] > span',
    '#mangaFolder option:not([value=""])', '#mangaSource option', '.compare-info > :first-child', '.compare-prompts mark',
    '#postGenReviewCard > p:not(.review-warning)', '#postGenReviewCard > ul',
    '.prompt-tag-label', '.prompt-tag-body', '.prompt-tag-zh', '.prompt-tags-inline-input',
    '.prompt-tags-raw', '.prompt-chunk-text',
    '.thumb-caption', '.thumbnail img', '.v2-workspace-title',
    '#aiQuickManagedInstruction', '.concise-prompt-chips button', '#aiSavedInstruction option',
    '#aiQuickManagePreset option', '#aiQuickPreset option:not([value=""])', '.ai-reference-card summary > span',
    '.ai-image-heading strong', '.concise-audit-term > span', '.send-filter-preset-chips span', '.delete-target',
    '#previousState', '#basisSummary', '#starterOutput', '#aiResponseText', '.ai-filter-keyword span', '.ai-skill-desc',
    '#previewTitle', '#previewTitleBadge > span', '#aiQuickSwitcherList [data-model] strong',
    '#promptCompareImage', '#artistPreviewTitle', '#theaterPreviewTitle', '#qtTitle',
    '.preset-card', '.chunk-label', '.chunk-library-name', '[data-suggest-chunk]',
    '.artist-body strong', '#galleryFolderContextName', '.gallery-browse-option span', '.folder-drop-name',
    '[data-view-image] strong', '[data-view-image] small', '#archiveFolder option:not([value="null"]):not([value=\'""\'])',
    '#chunkCategoryFilter option:not([value="*"]):not([value=""])',
    '#workflowSelect option', '#basisCharacterSelect option',
    '#characterPreset option:not([value=""])', '#stylePreset option:not([value=""])',
    '#apiModelPicker option:not([value=""])', '#chatModel option:not([value=""])',
    '#studyModel option:not([value=""]):not([value="Codex CLI"])', '#model option', 'datalist'
  ].join(',');
  let language = 'zh-CN';
  const slot = /\{(\d+)\}/g;
  function add(dictionary) {
    for (const [key, pair] of Object.entries(dictionary)) {
      messages.set(key, pair);
      if (!key.includes('{0}')) continue;
      const parts = key.split(/\{\d+\}/);
      const item = {key, parts, weight: parts.join('').length};
      if (!parts[0]) variableFirst.push(item);
      else {
        if (!patterns.has(key[0])) patterns.set(key[0], []);
        patterns.get(key[0]).push(item);
      }
    }
  }

  // Match complete UI formats in linear scans. Arguments are data, not translation keys.
  function format(key) {
    const column = language === 'en' ? 0 : 1;
    if (messages.has(key)) return messages.get(key)[column];
    for (const item of patterns.get(key[0]) || variableFirst) {
      if (key.includes('\n') && !item.key.includes('\n')) continue;
      if (key.includes(' · ') && !item.key.includes(' · ')) continue;
      const {parts} = item;
      if (!key.startsWith(parts[0]) || !key.endsWith(parts.at(-1))) continue;
      if ((item.key === '{0}人' || item.key === '{0} 点') && !/^\d+/.test(key)) continue;
      let pos = parts[0].length;
      const args = [];
      for (let i = 1; i < parts.length; i++) {
        const end = i === parts.length - 1 ? key.length - parts[i].length : key.indexOf(parts[i], pos);
        if (end < pos) break;
        args.push(key.slice(pos, end));
        pos = end + parts[i].length;
      }
      if (args.length === parts.length - 1) {
        return messages.get(item.key)[column].replace(slot, (_, i) => args[i]);
      }
    }
    return key;
  }
  function translate(raw) {
    if (language === 'zh-CN' || !/[\u3400-\u9fff]/.test(raw)) return raw;
    const original = raw.trim();
    if (original.startsWith('＋ 连接 ') && !messages.has(original)) {
      return format('＋ 连接 {0}').replace('{0}', format(original.slice(5)));
    }
    // The AI flow lists reference types; the editor instead shows a price or "not used".
    const types = /^精确参考 ×(\d+)（((?:角色\+画风|角色|画风|服装)(?:、(?:角色\+画风|角色|画风|服装))*)）$/.exec(original);
    if (types) {
      const labels = types[2].split('、').map(format).join(language === 'en' ? ', ' : '、');
      return format('精确参考 ×{0}（{1}）').replace('{0}', types[1]).replace('{1}', labels);
    }
    const tiers = /(?:^| · )(默认|关闭|最低|低|中|高|极高|超高|最高|Max|Ultra|持续思考) \/ (默认|快速|优先|高速|极速|灵活调度)$/.exec(original);
    if (tiers) {
      if (tiers.index) return original.split(' · ').map(translate).join(' · ');
      const effort = ['高', '关闭'].includes(tiers[1]) ? '推理档位 ' + tiers[1] : tiers[1];
      return format(effort) + ' / ' + format(tiers[2]);
    }
    // A bilingual Antigravity effort label is one unit, even in a longer model summary.
    const key = /^(?:思考 |(?:跟随 AI 助手 · |本轮已锁定：|逐张用 )?本机 Antigravity · )/.test(original)
      ? original.replace(/(?:低 · Low|中 · Medium|高 · High|超高 · Extra|最高 · Max)(?= · | 写提示词，|$)/g, format)
      : original;
    let text = format(key);
    if (text === key && key.includes('\n')) text = key.split('\n').map(translate).join('\n');
    if (text === key && key.includes(' · ')) text = key.split(' · ').map(translate).join(' · ');
    return text === original ? raw : raw.replace(original, () => text);
  }

  function source(node, attr, value) {
    const saved = sources.get(node)?.[attr];
    return saved && saved.shown === value ? saved.raw : value;
  }
  function original(el, attr) {
    if (attr) return source(el, attr, el.getAttribute(attr));
    return el.childNodes.length === 1 ? source(el.firstChild, 'data', el.textContent) : el.textContent;
  }
  function translateQuote(raw) {
    // Research quotes concatenate multiple sentences, sometimes with a model ID.
    if (language === 'zh-CN') return raw;
    return raw.split('\n').map(line => {
      const whole = translate(line);
      if (!/[\u3400-\u9fff]/.test(whole) || messages.has(line)) return whole;
      return line.split(/(?<=。)/).map(sentence => translate(sentence.trim())).join(' ').trim();
    }).join('\n');
  }
  function update(node, attr, value) {
    if (!value) return;
    const raw = source(node, attr, value);
    if (attr === 'data') {
      const el = node.parentElement;
      if (el.matches('.review-source') && raw !== '查看成品') return;
      if (el.matches('.compare-prompts > div')) return;
      if (el.matches('[data-own-id] > span') && !raw.startsWith('仅整段 · ')) return;
      if (el.matches('.ai-skill-title-btn')) return;
      if (el.matches('[data-char]') && !/^角色 [0-9]+$/.test(raw)) return;
      if (el.matches('.chat-conversation-name') && raw !== '新对话') return;
      if (el.id === 'chunkEditTitle' && raw !== '提示词块') return;
    }
    if (attr === 'aria-label' && node.matches('.manga-bubble') && raw !== '空白气泡') return;
    if (attr === 'title' && (node.matches('[data-slot],.prompt-tag') ||
        (node.matches('[data-own-id],[data-roll-image]') && !/(^|\n)无独立画风词/.test(raw)))) return;
    let shown;
    if (language !== 'zh-CN' && attr === 'data' && node.parentElement.matches('#aiQuickTiers,.ai-switch-tier')) {
      shown = raw.split(' · ').map(tier => /^(高|关闭)$/.test(tier) ? format('推理档位 ' + tier) : translate(tier)).join(' · ');
    } else if (language !== 'zh-CN' && /^(高|关闭)$/.test(raw) &&
        (attr === 'data' ? node.parentElement : node).matches('[data-effort], #chatReasoningEffort, #chatReasoningEffort option')) {
      shown = format('推理档位 ' + raw);
    } else {
      shown = node.parentElement?.id === 'sequenceQuoteNote' ? translateQuote(raw) : translate(raw);
    }
    if (shown === value) return;
    if (!sources.has(node)) sources.set(node, {});
    sources.get(node)[attr] = {raw, shown};
    if (node.nodeType === Node.TEXT_NODE) node.data = shown;
    else node.setAttribute(attr, shown);
  }
  function visit(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      if (sources.has(node) || /[\u3400-\u9fff]/.test(node.data)) update(node, 'data', node.data);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    if (node.matches(skip)) {
      if (node.matches('.prompt-tags-inline-input')) update(node, 'aria-label', node.getAttribute('aria-label'));
      return;
    }
    for (const attr of attrs) update(node, attr, node.getAttribute(attr));
    if (node.matches('textarea, input, option:not([value])')) return;
    for (const child of node.childNodes) visit(child);
  }

  // Newly rendered panels and status labels share the same catalogue. Only visit
  // changed branches, and do not observe our own writes or replace DOM elements.
  const observer = new MutationObserver(records => {
    observer.disconnect();
    const added = new Set();
    for (const record of records) {
      if (!record.target.isConnected) continue;
      if (record.type === 'childList') {
        for (const child of record.addedNodes) if (child.isConnected) added.add(child);
      } else if (record.type === 'characterData') {
        added.add(record.target);
      } else if (!record.target.closest(skip)) {
        update(record.target, record.attributeName, record.target.getAttribute(record.attributeName));
      }
    }
    const parents = new Map();
    for (const child of added) {
      const parent = child.parentElement;
      if (!parent || added.has(parent)) continue;
      if (!parents.has(parent)) parents.set(parent, !parent.closest(skip + ',textarea,option:not([value])'));
      if (parents.get(parent)) visit(child);
    }
    observe();
  });
  function observe() {
    observer.observe(document.body, {childList: true, subtree: true, characterData: true, attributeFilter: attrs});
  }
  function apply(code) {
    observer.disconnect();
    language = code;
    document.documentElement.lang = code;
    document.title = translate('NovelAI-Shang 工作台');
    document.getElementById('uiLanguage').value = code;
    visit(document.body);
    observe();  // Detached tabs may be reattached after switching back to Chinese.
    document.dispatchEvent(new Event('desk-language-change'));
  }
  function init(code, api) {
    const bySpecificity = (a, b) => b.weight - a.weight;
    variableFirst.sort(bySpecificity);
    for (const list of patterns.values()) {
      list.push(...variableFirst);
      list.sort(bySpecificity);
    }
    const picker = document.getElementById('uiLanguage');
    if (code !== language || picker.value !== code) apply(code);
    picker.disabled = false;
    picker.onchange = async () => {
      picker.disabled = true;
      try {
        apply(await api.save_ui_language(picker.value));
      } catch (error) {
        picker.value = language;
        toast(error.message, true);
      } finally {
        picker.disabled = false;
      }
    };
  }
  return {add, init, original, translate};
})();
