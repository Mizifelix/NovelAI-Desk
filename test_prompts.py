"""Offline examples for creative_desk_kit.prompts."""

import json
import unittest

from creative_desk_kit.prompts import artist_tags, parse_bundle, parse_prompt


class PromptTests(unittest.TestCase):
    def test_preserves_weights_duplicates_and_escaped_commas(self):
        text = "sky, 1.2::clouds, rain::, sky，sun\\, moon\r\n{[fog, mist]}, ,"
        self.assertEqual(
            parse_prompt(text),
            ["sky", "1.2::clouds, rain::", "sky", r"sun\, moon", "{[fog, mist]}"],
        )
        self.assertEqual(parse_prompt(" , \n"), [])
        self.assertEqual(parse_prompt("a, (b, c"), ["a", "(b, c"])

    def test_artist_groups(self):
        text = "1.2::artist:ink, rain::, {Artist：pen, [light, artist:ink]}, (artist:d, sky:0.75)"
        self.assertEqual(artist_tags(text), "1.2::artist:ink::, {Artist：pen, [artist:ink]}, (artist:d:0.75)")
        self.assertEqual(artist_tags(text, keep_artist=False), "1.2::rain::, {[light]}, (sky:0.75)")

    def test_negative_weights_and_qualifiers(self):
        text = r"-.5::artist:a (b, c), artist:d\,e::, nonartist:pen, (left, right)"
        self.assertEqual(artist_tags(text), r"-.5::artist:a (b, c), artist:d\,e::")
        self.assertEqual(artist_tags(text, keep_artist=False), "nonartist:pen, (left, right)")

    def test_group_boundaries(self):
        self.assertEqual(artist_tags("1::artist:a::, 1::artist:a::"), "1::artist:a::, 1::artist:a::")
        self.assertEqual(artist_tags("{artist:a, artist:a}"), "{artist:a, artist:a}")
        self.assertEqual(artist_tags("artist:a, {sky, clouds}"), "artist:a")

    def test_limits(self):
        with self.assertRaises(TypeError):
            parse_prompt(None)
        with self.assertRaisesRegex(ValueError, "nesting"):
            artist_tags("{" * 65 + "artist:a" + "}" * 65)

    def test_bundle_is_a_copy_and_keeps_empty_slots(self):
        source = {
            "positive": "sky, sky", "negative": "",
            "characters": [
                {"name": "", "positive": "", "negative": ""},
                {"positive": "1.25::hat, scarf::", "negative": "rain"},
            ],
            "ignored": "discard",
        }
        result = parse_bundle(source)
        self.assertEqual(result, parse_bundle(json.dumps(source)))
        self.assertNotIn("ignored", result)
        self.assertEqual(result["positive"], "sky, sky")
        self.assertEqual(result["characters"][0], source["characters"][0])
        self.assertEqual(result["characters"][1]["name"], "Character 2")
        self.assertEqual(result["characters"][1]["positive"], "1.25::hat, scarf::")
        result["characters"][1]["negative"] = "wind"
        self.assertEqual(source["characters"][1]["negative"], "rain")

    def test_invalid_bundles(self):
        scene = {"positive": "", "negative": "", "characters": []}
        for bad in (
            "{", {}, {**scene, "characters": None}, {**scene, "positive": 42},
            {**scene, "characters": [{"positive": ""}]},
            {**scene, "characters": [{"name": None, "positive": "", "negative": ""}]},
            {**scene, "negative": "x" * 200_000},
        ):
            with self.subTest(kind=type(bad).__name__), self.assertRaises(ValueError):
                parse_bundle(bad)


if __name__ == "__main__":
    unittest.main()
