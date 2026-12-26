"""Prompt counts with verified, on-demand NovelAI vocabularies cached locally."""
from functools import lru_cache
import hashlib
import json
import os
from pathlib import Path
import re
import tempfile
import threading
import unicodedata
import urllib.parse
import urllib.request
import zlib

import regex

from network_transport import open_response
from public_identity import public_data_dir


LIMITS = {'nai-diffusion-5-full': 1471, 'nai-diffusion-5-curated': 703,
          'nai-diffusion-4-5-full': 512, 'nai-diffusion-4-5-curated': 512}
MODEL_ALIASES = {
    'novelai diffusion v5': 'nai-diffusion-5-full',
    'novelai diffusion v5 full': 'nai-diffusion-5-full',
    'v5 full': 'nai-diffusion-5-full',
    'novelai diffusion v5 curated': 'nai-diffusion-5-curated',
    'v5 curated': 'nai-diffusion-5-curated',
    'novelai diffusion v4.5': 'nai-diffusion-4-5-full',
    'novelai diffusion v4.5 full': 'nai-diffusion-4-5-full',
    'v4.5 full': 'nai-diffusion-4-5-full',
    'novelai diffusion v4.5 curated': 'nai-diffusion-4-5-curated',
    'v4.5 curated': 'nai-diffusion-4-5-curated',
    **{model: model for model in LIMITS},
}
_lock = threading.Lock()


def normalize_model_id(model):
    return MODEL_ALIASES.get(model.strip().lower(), model)


def _tokenizer_bytes(kind):
    name = kind + '_tokenizer.def'
    manifest = Path(__file__).resolve().parent / 'ui' / 'tokenizers' / 'SOURCES.json'
    asset = next(item for item in json.loads(manifest.read_text(encoding='utf-8'))['assets']
                 if Path(urllib.parse.urlsplit(item['url']).path).name == name)
    cache = public_data_dir() / 'cache' / 'tokenizers' / name
    def verified(data):
        return len(data) == asset['bytes'] and hashlib.sha256(data).hexdigest() == asset['sha256']
    if cache.is_file():
        data = cache.read_bytes()
        if not verified(data):
            raise RuntimeError('Token 词表缓存校验失败，请删除此文件后重试：' + str(cache))
        return data
    request = urllib.request.Request(asset['url'], headers={'User-Agent': 'NovelAI-Shang/2'})
    try:
        with open_response(request, timeout=60) as response:
            data = response.read(asset['bytes'] + 1)
    except (OSError, RuntimeError) as error:
        raise RuntimeError('首次 Token 计数需要下载 NovelAI 词表；下载失败，请检查网络后重试：' + str(error)) from error
    if not verified(data):
        raise RuntimeError('NovelAI Token 词表下载校验失败，未写入缓存；请稍后重试。')
    cache.parent.mkdir(parents=True, exist_ok=True)
    descriptor, filename = tempfile.mkstemp(dir=cache.parent, prefix=name + '.', suffix='.download')
    temporary = Path(filename)
    try:
        with os.fdopen(descriptor, 'wb') as output:
            output.write(data)
        os.replace(temporary, cache)
    finally:
        temporary.unlink(missing_ok=True)
    return data


class PromptTokenizer:
    def __init__(self, kind):
        self.kind = kind
        config = json.loads(zlib.decompress(_tokenizer_bytes(kind), -15))
        if kind == 'qwen35':
            self.vocab = config['vocab']
            self.ranks = {tuple(pair): rank for rank, pair in enumerate(config['merges'])}
            self.pattern = regex.compile(config['config']['splitRegex'])
            self.specials = set(config['specialTokens'])
            self.special_pattern = re.compile('(' + '|'.join(re.escape(s) for s in sorted(self.specials, key=len, reverse=True)) + ')')
            byte_values = list(range(33, 127)) + list(range(161, 173)) + list(range(174, 256))
            chars = byte_values[:]
            for b in range(256):
                if b not in byte_values:
                    byte_values.append(b)
                    chars.append(256 + len(chars) - 188)
            self.byte_chars = dict(zip(byte_values, map(chr, chars)))
        else:
            self.trie = {}
            self.unknown = config['model']['unk_id']
            self.unknown_score = min(score for _, score in config['model']['vocab']) - 10
            for token_id, (piece, score) in enumerate(config['model']['vocab']):
                node = self.trie
                for char in piece:
                    node = node.setdefault(char, {})
                node[None] = (token_id, self.unknown_score if token_id == self.unknown else score)

    @lru_cache(maxsize=8192)
    def word_tokens(self, word):
        if self.kind == 'qwen35':
            pieces = [self.byte_chars[b] for b in word.encode('utf-8')]
            while len(pieces) > 1:
                pairs = list(zip(pieces, pieces[1:]))
                pair = min(pairs, key=lambda p: self.ranks.get(p, float('inf')))
                if pair not in self.ranks:
                    break
                merged, i = [], 0
                while i < len(pieces):
                    if i + 1 < len(pieces) and (pieces[i], pieces[i+1]) == pair:
                        merged.append(pieces[i] + pieces[i+1]); i += 2
                    else:
                        merged.append(pieces[i]); i += 1
                pieces = merged
            return tuple(self.vocab[p] for p in pieces)
        # T5's browser counter uses one unknown token per UTF-16 unit.
        units = word.encode('utf-16-le')
        word = ''.join(chr(int.from_bytes(units[i:i+2], 'little')) for i in range(0, len(units), 2))
        scores = [float('-inf')] * (len(word) + 1)
        paths = [()] * (len(word) + 1)
        scores[0] = 0
        for start in range(len(word)):
            node, single = self.trie, False
            for end in range(start, len(word)):
                if word[end] not in node:
                    break
                node = node[word[end]]
                if None in node:
                    token_id, score = node[None]
                    if end == start:
                        single = True
                    total = scores[start] + score
                    if total > scores[end+1]:
                        scores[end+1] = total
                        paths[end+1] = paths[start] + (token_id,)
            if not single and scores[start] + self.unknown_score > scores[start+1]:
                scores[start+1] = scores[start] + self.unknown_score
                paths[start+1] = paths[start] + (self.unknown,)
        return paths[-1]

    def encode(self, text):
        if self.kind == 't5':
            if not text:
                return (1,)
            text = re.sub(r'[\[\]{}]', '', text)
            text = re.sub(r'-?\d*\.?\d*::', '', text)
            return tuple(token for word in re.split(r'\s+', text)
                         for token in self.word_tokens(word if word.startswith('▁') else '▁' + word)) + (1,)
        text = unicodedata.normalize('NFC', text)
        tokens = []
        for part in self.special_pattern.split(text):
            if part in self.specials:
                tokens.append(self.vocab[part])
            else:
                for match in self.pattern.finditer(part):
                    tokens.extend(self.word_tokens(match.group()))
        return tuple(tokens)


@lru_cache(maxsize=2)
def _load(kind):
    return PromptTokenizer(kind)


def prompt_chunks(text):
    parts = text.split('||')
    for i in range(1, len(parts), 2):
        parts[i] = max(reversed(parts[i].split('|')), key=lambda s: len(s.encode('utf-16-le')))
    chunks = ''.join(parts).split('|')
    return chunks[:5] + ['|'.join(chunks[5:])] if len(chunks) > 5 else chunks


def count_prompt_tokens(model, texts):
    model = normalize_model_id(model)
    if model not in LIMITS:
        raise ValueError('此模型暂不支持 Token 计数：' + model)
    if not isinstance(texts, dict) or any(not isinstance(t, str) for t in texts.values()):
        raise ValueError('提示词须为文本')
    with _lock:
        tokenizer = _load('qwen35' if model.startswith('nai-diffusion-5-') else 't5')
    counts = {key: sum(len(tokenizer.encode(chunk)) for chunk in prompt_chunks(text)) for key, text in texts.items()}
    return {'limit': LIMITS[model], 'counts': counts}
