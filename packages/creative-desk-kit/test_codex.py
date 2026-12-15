"""Offline tests for the Codex catalog adapter; never invoke Codex."""

import json
import unittest
from pathlib import Path

from creative_desk_kit.codex import build_exec_args, parse_catalog


VISION = {
    "slug": "demo-vision",
    "display_name": "Demo",
    "visibility": "list",
    "input_modalities": ["text", "image"],
    "supported_reasoning_levels": [{"effort": "high"}, "low", "high"],
    "default_reasoning_level": "high",
    "service_tiers": [{"id": "priority"}],
    "additional_speed_tiers": ["fast", "flex"],
}

TEXT = {
    "slug": "demo-text",
    "display_name": "Text",
    "visibility": "list",
    "input_modalities": ["text"],
}


class CodexTests(unittest.TestCase):
    def test_visible_and_image_models(self):
        catalog = {"models": [TEXT, VISION, dict(VISION, visibility="hide")]}
        self.assertEqual(list(parse_catalog(json.dumps(catalog))), ["demo-text", "demo-vision"])
        models = parse_catalog(json.dumps(catalog).encode(), require_image=True)
        self.assertEqual(list(models), ["demo-vision"])
        model = models["demo-vision"]
        self.assertEqual(model.efforts, ("high", "low"))
        self.assertEqual(model.speeds, ("fast", "flex"))
        self.assertEqual(model.default_effort, "high")
        self.assertEqual(parse_catalog({"models": [TEXT]}, require_image=True), {})

    def test_read_only_argv(self):
        model = parse_catalog({"models": [VISION]})["demo-vision"]
        args = build_exec_args(model, effort="high", speed="fast",
                               images=[Path("view 1.png"), "--option.png"])
        self.assertEqual(args[args.index("--model") + 1], "demo-vision")
        self.assertEqual(args[args.index("--sandbox") + 1], "read-only")
        self.assertIn('model_reasoning_effort="high"', args)
        self.assertIn('service_tier="fast"', args)
        self.assertEqual(args[-3:], ["--image=view 1.png", "--image=--option.png", "-"])

    def test_undeclared_options_never_sent(self):
        model = parse_catalog({"models": [TEXT]})["demo-text"]
        args = build_exec_args(model)
        self.assertFalse(any(s.startswith(("model_reasoning_effort=", "service_tier=")) for s in args))
        for kwargs in ({"effort": "high"}, {"speed": "fast"}, {"images": ["view.png"]}):
            with self.subTest(kwargs=kwargs), self.assertRaises(ValueError):
                build_exec_args(model, **kwargs)

    def test_ambiguous_image_arguments(self):
        model = parse_catalog({"models": [VISION]})["demo-vision"]
        for images in ("view.png", ["a.png,b.png"], ["\x00"], [""]):
            with self.subTest(images=images), self.assertRaises(ValueError):
                build_exec_args(model, images=images)

    def test_invalid_catalog(self):
        for rows in (
            [TEXT, TEXT],
            [dict(TEXT, slug="--option")],
            [dict(TEXT, input_modalities="image")],
            [dict(TEXT, service_tiers=[{}])],
            [dict(VISION, default_reasoning_level="unknown")],
        ):
            with self.subTest(rows=rows), self.assertRaises(ValueError):
                parse_catalog({"models": rows})


if __name__ == "__main__":
    unittest.main()
