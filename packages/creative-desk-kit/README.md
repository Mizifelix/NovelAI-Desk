# NovelAI Desk · Python utilities

[简体中文](README.zh-CN.md) · **English** · [日本語](README.ja.md)

[![Tests](https://github.com/Mizifelix/NovelAI-Desk/actions/workflows/kit.yml/badge.svg)](https://github.com/Mizifelix/NovelAI-Desk/actions/workflows/kit.yml) · Python 3.10+ · [MIT](LICENSE) · [Back to NovelAI Desk](../../README.en.md)

Turn a PNG into editable prompt fields, keep the commas inside weighted groups, and check whether a model accepts image input. Use any of the three Python modules separately. No desktop app, account, API key or running CLI is required.

## Run a complete example

```sh
git clone https://github.com/Mizifelix/NovelAI-Desk.git
cd NovelAI-Desk/packages/creative-desk-kit
python -m pip install ".[images]"
python examples/offline.py
```

[The example](examples/offline.py) creates a tiny PNG in memory and prints the parsed fields and a proposed command. It makes no requests and starts no processes. For prompts and model catalogs only, use `python -m pip install .` with no runtime dependencies.

## 1 · Parse prompts without breaking weights

```python
from creative_desk_kit.prompts import artist_tags, parse_bundle, parse_prompt

line = "lake, 1.2::artist:ink, fog::, lake"
assert parse_prompt(line) == ["lake", "1.2::artist:ink, fog::", "lake"]
assert artist_tags(line) == "1.2::artist:ink::"
assert artist_tags(line, keep_artist=False) == "lake, 1.2::fog::, lake"

card = parse_bundle({
    "positive": line, "negative": "text",
    "characters": [{"name": "A", "positive": "blue coat", "negative": ""}],
})
assert card["characters"][0]["negative"] == ""
```

Only top-level commas, Chinese commas and line breaks separate tags. Repeats and order are preserved. `parse_bundle` accepts a dictionary or JSON text; it keeps scene and character prompt fields, including empty character slots, but not unrelated metadata.

## 2 · Read your own PNG or WebP

Install the `images` extra and replace `sample.png` with the path to a file you may inspect.

```python
from pathlib import Path
from creative_desk_kit.metadata import read_metadata

record = read_metadata(Path("sample.png").read_bytes())
if record is not None:
    print(record["parameters"], len(record["characters"]))
```

Reads PNG Comment, `stealth_pngcomp` and WebP EXIF UserComment. Returns `positive`, `negative`, `characters` and `parameters`, or `None` for an ordinary image without recognized generation data. Unsupported or malformed input can raise an exception. Single frame only; maximum 32 MiB and 2²⁴ pixels. The original image is not changed. Prompt text may itself contain personal information.

## 3 · Check a Codex catalog before building arguments

```python
from creative_desk_kit.codex import build_exec_args, parse_catalog

catalog = {"models": [{
    "slug": "demo-vision", "display_name": "Demo", "visibility": "list",
    "input_modalities": ["text", "image"],
    "supported_reasoning_levels": [{"effort": "high"}],
    "service_tiers": [{"id": "priority"}],
}]}
models = parse_catalog(catalog, require_image=True)
args = build_exec_args(models["demo-vision"], effort="high", speed="fast")
assert args[-1] == "-"
```

The demo model is fictional. Pass a dictionary or the JSON output of a compatible CLI's `codex --no-daemon debug models --bundled` instead. Only listed models are exposed. Unsupported effort or speed raises `ValueError`; omit either for CLI defaults. Catalog entries do not guarantee account access.

**Nothing is executed.** If you run the returned list yourself, use a trusted executable and a clean working directory, pass the prompt on stdin and do not join arguments into a shell string. Read-only mode does not prevent data being sent to a provider; real calls may incur charges.

## Source and license

Adapted by the maintainer from [NovelAI Desk at fb352a5](https://github.com/Mizifelix/NovelAI-Desk/tree/fb352a5cd4a0ec5d6b74f40ecd42895405f94422/source): prompt bundles and filtering, the image reader, and model capability selection. The package does not import the desktop application.

[MIT](LICENSE) applies only to `packages/creative-desk-kit/`. Commercial reuse is permitted with the copyright and license notices intact. The [NovelAI Desk application](../../LICENSE.md) remains noncommercial. Third-party software and user media are not covered. This package is not an official SDK.

[Contributing & tests](CONTRIBUTING.md) · [Report an issue](https://github.com/Mizifelix/NovelAI-Desk/issues/new/choose)
