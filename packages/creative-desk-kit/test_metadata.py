"""Offline fixtures, generated in memory. Install the Pillow extra to run."""

import gzip
import io
import json
import unittest
from importlib.util import find_spec

from creative_desk_kit.metadata import read_metadata

if find_spec("PIL"):
    from PIL import Image, PngImagePlugin, features


def _save(image, fmt="PNG", **options):
    data = io.BytesIO()
    image.save(data, fmt, **options)
    return data.getvalue()


def _png(**fields):
    info = PngImagePlugin.PngInfo()
    for key, value in fields.items():
        info.add_text(key, value if isinstance(value, str) else json.dumps(value))
    return _save(Image.new("RGB", (19, 11)), pnginfo=info)


def _alpha_png(raw, bits=None):
    compressed = gzip.compress(raw)
    if bits is None:
        bits = len(compressed) * 8
    payload = b"stealth_pngcomp" + bits.to_bytes(4, "big") + compressed
    image = Image.new("RGBA", (len(payload) * 8 // 97 + 1, 97))
    for i, byte in enumerate(payload):
        for bit in range(8):
            x, y = divmod(i * 8 + bit, image.height)
            image.putpixel((x, y), (9, 8, 7, 254 | (byte >> (7 - bit) & 1)))
    return _save(image)


@unittest.skipUnless(find_spec("PIL"), "Install Pillow to test image metadata")
class MetadataTests(unittest.TestCase):
    def test_plain_images_and_unrelated_comments(self):
        for png in (_png(), _png(Comment="caption"), _png(Comment={"name": "not a prompt"}),
                    _png(Description="album"), _save(Image.new("RGBA", (2, 1)))):
            self.assertIsNone(read_metadata(png))

    def test_png_exposes_only_prompt_and_generation_fields(self):
        fields = {"prompt": "clouds", "uc": "fog", "seed": 0, "scale": "4.5",
                  "width": 900, "model_name": "model-a", "extra": "discard",
                  "sampler": "k_euler", "cfg_rescale": 0, "steps": "24"}
        image = _png(Comment=fields, Title="discard", **{"NovelAI Desk": {"snapshot": "discard"}})
        self.assertEqual(read_metadata(image), {
            "positive": "clouds", "negative": "fog", "characters": [],
            "parameters": {"width": 19, "height": 11, "seed": 0, "scale": 4.5,
                           "model": "model-a", "sampler": "k_euler", "cfg_rescale": 0, "steps": 24},
        })
        image = _png(Software="NovelAI", Description="garden")
        self.assertEqual(read_metadata(image)["positive"], "garden")

    def test_v4_caption_priority_and_negative_only_slots(self):
        pos = {"base_caption": "", "char_captions": [{"char_caption": "blue hat"}]}
        neg = {"base_caption": "blur", "char_captions": [None, {}, {"char_caption": "red hat"}]}
        image = _png(Comment={"prompt": "old", "uc": "old", "v4_prompt": {"caption": pos},
                              "v4_negative_prompt": {"caption": neg}})
        result = read_metadata(image)
        self.assertEqual((result["positive"], result["negative"]), ("", "blur"))
        self.assertEqual(result["characters"], [
            {"name": "Character 1", "positive": "blue hat", "negative": ""},
            {"name": "Character 2", "positive": "", "negative": ""},
            {"name": "Character 3", "positive": "", "negative": "red hat"},
        ])

    def test_webp_exif_encodings(self):
        if not features.check("webp"):
            self.skipTest("Pillow has no WebP support")
        for encoding in ("ascii", "utf-16", "utf-16-be", "utf-16-le"):
            with self.subTest(encoding=encoding):
                text = json.dumps({"prompt": "空"}, ensure_ascii=encoding == "ascii") + "\x00"
                header = b"ASCII\x00\x00\x00" if encoding == "ascii" else b"UNICODE\x00"
                value = header + text.encode(encoding)
                exif = Image.Exif()
                if encoding == "utf-16":
                    exif[34665] = {37510: value}
                else:
                    exif[37510] = value
                image = _save(Image.new("RGB", (16, 16)), "WEBP", exif=exif)
                self.assertEqual(read_metadata(image)["positive"], "空")

    def test_alpha_direct_and_wrapped(self):
        fields = {"prompt": "sky", "negative_prompt": "haze"}
        for obj in (fields, {"Comment": json.dumps(fields)}):
            info = read_metadata(_alpha_png(json.dumps(obj).encode()))
            self.assertEqual((info["positive"], info["negative"]), ("sky", "haze"))

    def test_truncated_and_oversized_alpha(self):
        for payload in (_alpha_png(b"{}", 1), _alpha_png(b"{}", 800000),
                        _alpha_png(b" " * (4 * 1024 * 1024 + 1))):
            with self.assertRaises(ValueError):
                read_metadata(payload)

    def test_malformed_fields_and_invalid_images(self):
        for obj in ("{", {"uc": 1}, {"prompt": "", "seed": True}, {"prompt": "", "scale": "NaN"},
                    {"v4_prompt": {"caption": {"char_captions": 1}}}):
            with self.assertRaises(ValueError):
                read_metadata(_png(Comment=obj))
        with self.assertRaises(OSError):
            read_metadata(b"not an image")
