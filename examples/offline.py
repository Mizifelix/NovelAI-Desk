"""Offline round trip: a synthetic PNG, its prompt and a CLI argument list."""

import io
import json

from PIL import Image, PngImagePlugin

from creative_desk_kit.codex import build_exec_args, parse_catalog
from creative_desk_kit.metadata import read_metadata
from creative_desk_kit.prompts import artist_tags, parse_bundle, parse_prompt


def main() -> None:
    # No external image, login or model is required.
    source = {"prompt": "lake, 1.2::artist:ink, fog::, lake", "uc": "text", "steps": 24}
    png = PngImagePlugin.PngInfo()
    png.add_text("Comment", json.dumps(source))
    buffer = io.BytesIO()
    Image.new("RGB", (8, 8), "#548685").save(buffer, format="PNG", pnginfo=png)
    record = read_metadata(buffer.getvalue())
    bundle = parse_bundle(record)
    assert bundle["positive"] == source["prompt"] and bundle["negative"] == "text"
    print("Tags:", parse_prompt(bundle["positive"]))
    print("Artists:", artist_tags(bundle["positive"]))

    # This model is fictional; replace the catalog with one supplied by your CLI.
    catalog = {"models": [{
        "slug": "demo-vision", "display_name": "Demo Vision", "visibility": "list",
        "input_modalities": ["text", "image"],
        "supported_reasoning_levels": [{"effort": "high"}],
        "service_tiers": [{"id": "priority"}],
    }]}
    models = parse_catalog(catalog, require_image=True)
    args = build_exec_args(models["demo-vision"], effort="high", speed="fast")
    print("Arguments only:", args)


if __name__ == "__main__":
    main()
