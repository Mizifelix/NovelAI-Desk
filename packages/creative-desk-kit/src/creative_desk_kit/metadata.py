"""Read generation prompts locally, without returning a full image metadata dump.

Adapted from the image reader and prompt-card extraction in NovelAI Desk.
Pillow is only imported when reading an image. No files are written.
"""

import gzip
import io
import json
import math
import re
from itertools import zip_longest

_MAX_BYTES = 32 * 1024 * 1024
_MAX_PIXELS = 16 * 1024 * 1024
_MAX_COMMENT = 4 * 1024 * 1024
_MAGIC = b"stealth_pngcomp"
_PROMPT_KEYS = {"prompt", "uc", "negative_prompt", "v4_prompt", "v4_negative_prompt"}


def _exif_comment(exif):
    # UserComment may live in the EXIF sub-IFD or directly on the first IFD.
    value = exif.get_ifd(34665).get(37510, exif.get(37510, ""))
    if isinstance(value, bytes):
        if value.startswith(b"UNICODE\x00"):
            data = value[8:]
            # JSON begins with ASCII whitespace or '{'. Infer the byte order
            # for exports that omit a UTF-16 byte order mark.
            if data.startswith((b"\xff\xfe", b"\xfe\xff")):
                return data.decode("utf-16").rstrip("\x00")
            encoding = "utf-16-be" if data.startswith(b"\x00") else "utf-16-le"
            return data.decode(encoding).rstrip("\x00")
        value = value.removeprefix(b"ASCII\x00\x00\x00").decode("utf-8")
    return value.rstrip("\x00") if isinstance(value, str) else value


def _alpha_comment(image):
    from PIL import Image

    # Bits are stored in column-major order, most significant bit first.
    alpha = image.getchannel("A").transpose(Image.Transpose.TRANSPOSE).tobytes()

    def unpack(start, count):
        if (start + count) * 8 > len(alpha):
            raise ValueError("Truncated alpha metadata")
        return bytes(
            sum((alpha[i + bit] & 1) << (7 - bit) for bit in range(8))
            for i in range(start * 8, (start + count) * 8, 8)
        )

    if len(alpha) < 8 * len(_MAGIC) or unpack(0, len(_MAGIC)) != _MAGIC:
        return None
    bits = int.from_bytes(unpack(len(_MAGIC), 4), "big")
    if not bits or bits % 8:
        raise ValueError("Invalid alpha metadata length")
    payload = unpack(len(_MAGIC) + 4, bits // 8)
    with gzip.GzipFile(fileobj=io.BytesIO(payload)) as stream:
        raw = stream.read(_MAX_COMMENT + 1)
    if len(raw) > _MAX_COMMENT:
        raise ValueError("Expanded alpha metadata exceeds 4 MiB")
    obj = json.loads(raw)
    if not isinstance(obj, dict):
        raise ValueError("Expected an object in alpha metadata")
    return obj.get("Comment", obj)


def _text(value):
    if not isinstance(value, str):
        raise ValueError("Expected prompt text")
    return value


def _caption(prompt, key):
    field = prompt.get(key)
    if field is None:
        return {}
    if not isinstance(field, dict) or not isinstance(field.get("caption"), dict):
        raise ValueError(f"Expected an object for {key}.caption")
    return field["caption"]


def _character(slot):
    if slot is None:
        return ""
    if not isinstance(slot, dict):
        raise ValueError("Expected a character object or null")
    return _text(slot.get("char_caption", ""))


def _parameters(prompt, size):
    # Only expose generation settings. Use measured dimensions rather than
    # trusting width and height embedded in a resized image.
    result = {"width": size[0], "height": size[1]}
    for key in ("steps", "scale", "seed", "cfg_rescale"):
        value = prompt.get(key)
        if value is None or value == "":
            continue
        if isinstance(value, bool) or not isinstance(value, (int, float, str)):
            raise ValueError(f"Invalid {key}")
        if key in ("steps", "seed"):
            if isinstance(value, float) and not value.is_integer():
                raise ValueError(f"Expected an integer for {key}")
            result[key] = int(value)
        else:
            number = float(value)
            if not math.isfinite(number):
                raise ValueError(f"Expected a finite number for {key}")
            result[key] = number
    for key in ("model", "sampler", "noise_schedule"):
        value = prompt.get(key, prompt.get("model_name") if key == "model" else None)
        if isinstance(value, str) and re.fullmatch(r"[\w. +()-]{1,100}", value):
            result[key] = value
    return result


def _bundle(comment, description, size):
    pos = _caption(comment, "v4_prompt")
    neg = _caption(comment, "v4_negative_prompt")
    pc, nc = pos.get("char_captions", []), neg.get("char_captions", [])
    if not isinstance(pc, list) or not isinstance(nc, list):
        raise ValueError("Expected character caption lists")
    if max(len(pc), len(nc)) > 512:
        raise ValueError("More than 512 character slots")
    return {
        "positive": _text(pos.get("base_caption", comment.get("prompt", description))),
        "negative": _text(neg.get("base_caption", comment.get("uc", comment.get("negative_prompt", "")))),
        "characters": [
            {"name": f"Character {i}", "positive": _character(a), "negative": _character(b)}
            for i, (a, b) in enumerate(zip_longest(pc, nc), 1)
        ],
        "parameters": _parameters(comment, size),
    }


def read_metadata(data: bytes) -> dict | None:
    """Read PNG Comment, PNG stealth_pngcomp or WebP EXIF UserComment.

    Return positive, negative, characters (by slot), and parameters, or
    None for an ordinary image. Explicit caption fields, even empty ones,
    override legacy prompt fields. Raw EXIF, file paths and editor snapshots
    are not forwarded. Prompt text itself may still be sensitive.

    Only single-frame images up to 32 MiB and 16 megapixels (2**24 pixels)
    are supported. Invalid images and malformed metadata raise OSError or
    ValueError. This operation does not modify the source image.
    """
    from PIL import Image

    if len(data) > _MAX_BYTES:
        raise ValueError("Input image exceeds 32 MiB")
    with Image.open(io.BytesIO(data), formats=("PNG", "WEBP")) as image:
        if image.width * image.height > _MAX_PIXELS or image.n_frames != 1:
            raise ValueError("Expected one frame with at most 2**24 pixels")
        size = image.size
        if image.format == "WEBP":
            exif = image.getexif()
            comment = _exif_comment(exif)
            description = exif.get(270, "")
            source = exif.get(305, "")
        else:
            image.load()  # PNG text chunks can follow the pixels.
            comment = image.info.get("Comment")
            description = image.info.get("Description", "")
            source = f"{image.info.get('Software', '')} {image.info.get('Source', '')}"
            if comment is None and "A" in image.getbands():
                comment = _alpha_comment(image)

    if isinstance(comment, str):
        if len(comment.encode("utf-8")) > _MAX_COMMENT:
            raise ValueError("Image comment exceeds 4 MiB")
        if not comment.lstrip().startswith("{"):
            if comment.strip():
                return None
            comment = None
        else:
            comment = json.loads(comment)
    if comment is None:
        comment = {}
    if not isinstance(comment, dict):
        raise ValueError("Expected a JSON object in the image comment")
    if not _PROMPT_KEYS.intersection(comment) and not (
        description and isinstance(source, str) and "novelai" in source.lower()
    ):
        return None
    return _bundle(comment, description, size)
