"""Split weighted prompt text and read structured scene/character prompts.

Adapted from the prompt_bundle and send_filter modules in NovelAI Desk.
SPDX-License-Identifier: MIT
"""

import json
import re

__all__ = ["parse_prompt", "artist_tags", "parse_bundle"]

_NUMBER = r"[-+]?(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)"
_WEIGHT = re.compile(_NUMBER + r"::")
_PAREN_WEIGHT = re.compile(r":\s*" + _NUMBER + r"\s*$")
_CLOSE = {"(": ")", "{": "}", "[": "]"}
_ARTIST = re.compile(r"artist\s*[:：]", re.IGNORECASE)
_MAX_BUNDLE = 200_000


def _scan(text):
    """Find top-level separators and the bounds of a single enclosing group."""
    stack, separators = [], []
    outer = None
    i, at_start = 0, True
    while i < len(text):
        char = text[i]
        if char == "\\":
            i += 2
            at_start = False
            continue
        weight = _WEIGHT.match(text, i) if at_start else None
        if weight or char in _CLOSE:
            end = weight.end() if weight else i + 1
            stack.append(("::" if weight else _CLOSE[char], i, end))
            if len(stack) > 64:
                raise ValueError("Prompt nesting exceeds 64 levels")
            i, at_start = end, True
        elif stack and text.startswith(stack[-1][0], i):
            close, start, content = stack.pop()
            if start == 0 and i + len(close) == len(text):
                outer = (content, i)
            i += len(close)
            at_start = False
        else:
            if char in ",，\r\n":
                if not stack:
                    separators.append(i)
                at_start = True
            elif not char.isspace():
                at_start = False
            i += 1
    return separators, outer


def parse_prompt(text: str) -> list[str]:
    """Return nonempty top-level tags, preserving duplicates and weight syntax.

    Commas (including full-width commas) and line breaks delimit tags. Backslash
    escapes, (), [], {}, and signed decimal weight groups protect delimiters.
    Outer whitespace is trimmed. An unclosed group keeps its remaining text
    together. More than 64 nested groups raises ValueError.
    """
    if not isinstance(text, str):
        raise TypeError("Prompt must be a string")
    separators, _ = _scan(text)
    tags, start = [], 0
    for end in [*separators, len(text)]:
        tag = text[start:end].strip()
        if tag:
            tags.append(tag)
        start = end + 1
    return tags


def _select(tag, keep_artist):
    _, outer = _scan(tag)
    if outer:
        start, end = outer
        if tag.startswith("("):
            # A name qualifier like "(a, b)" is not a weighting operator.
            weight = _PAREN_WEIGHT.search(tag, start, end)
            if not weight:
                return "" if keep_artist else tag
            end = weight.start()
        inner = artist_tags(tag[start:end], keep_artist=keep_artist)
        return tag[:start] + inner + tag[end:] if inner else ""
    return tag if bool(_ARTIST.match(tag)) == keep_artist else ""


def artist_tags(text: str, *, keep_artist: bool = True) -> str:
    """Keep artist: tags, or everything else if keep_artist=False.

    Rebuild surviving weight groups in their original order with comma-space
    separators. Artist names are matched by prefix, not by substring.
    """
    return ", ".join(filter(None, (_select(tag, keep_artist) for tag in parse_prompt(text))))


def _fields(value, location):
    if not isinstance(value, dict) or not all(
        isinstance(value.get(key), str) for key in ("positive", "negative")
    ):
        raise ValueError(f"{location} requires string positive and negative fields")
    return {"positive": value["positive"], "negative": value["negative"]}


def parse_bundle(value: str | dict) -> dict:
    """Read a dict or JSON string into a new, prompt-only dictionary.

    The scene and each character require positive and negative strings. The
    scene must also contain a characters list. Missing names become "Character
    N" (one-based). Explicit empty names, empty slots and text are preserved.
    Other fields are ignored. The normalized JSON must fit 200,000 characters.
    """
    if isinstance(value, str):
        value = json.loads(value)
    result = _fields(value, "Scene")
    if not isinstance(value.get("characters"), list):
        raise ValueError("Scene requires a characters list")
    characters = []
    for index, item in enumerate(value["characters"], 1):
        label = f"Character {index}"
        fields = _fields(item, label)
        name = item.get("name", label)
        if not isinstance(name, str):
            raise ValueError(f"{label} name must be a string")
        characters.append({"name": name, **fields})
    result["characters"] = characters
    if len(json.dumps(result, ensure_ascii=False)) > _MAX_BUNDLE:
        raise ValueError(f"Prompt bundle exceeds {_MAX_BUNDLE} characters")
    return result
