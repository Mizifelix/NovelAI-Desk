# NovelAI Desk

A Windows workspace for images, prompts, AI conversations and NovelAI generation.

**Windows 10 / 11 x64 · 2.0.13-public.1 · Source available for noncommercial use**

[Download](https://github.com/Mizifelix/NovelAI-Desk/releases/latest) · [Changelog](CHANGELOG.md) · [中文](README.md)

## Workspace

Edit AI conversations, prompts and parameters beside the image preview and gallery. Resize columns, adjust the preview/gallery split, change thumbnail size, or use focus editing. The top bar shows images with active tasks.

Each image keeps its own prompt versions, conversations, draft input and task targets. AI replies and generation continue in the background while you work on other images.

## AI editing and presets

Connect ChatGPT accounts, DeepSeek, Claude, Grok or OpenAI-compatible endpoints. Select the model, account and supported reasoning options yourself, then save the current configuration as a named preset, optionally including the input instruction.

The preset selector sits directly below the provider selector. Applying a preset makes it the current image default, including when returning to previously visited images. Running requests retain their captured settings. Naming and classification use independent model settings.

The instruction library stores sent instructions and named reusable commands. Search and restore them directly into the composer.

## Prompts and generation

- Original and AI-edited prompt versions, field comparison and full-prompt copying.
- Scene and character positives/negatives, character positions and locked style/character cores.
- Text/tag editing, search, multi-selection, sorting, reusable prompt blocks and duplicate inspection.
- Style, character and complete prompt presets with click-to-apply and click-again-to-restore behavior.
- NovelAI models, dimensions, steps, guidance, seeds, samplers, schedules, token counts and cost estimates.
- Per-task generation snapshots, an account queue, incremental image saving and failed-item retry.
- Optional generation after successful AI prompt application, disabled by default.
- Model-specific precise references, with independent enable/disable and strength settings.

## Gallery and character classification

Import, search, favorite, rename, batch-select, reorder and move images between folders. Deleting a category moves its images into Uncategorized before removing the empty folder.

Run AI naming, naming with folder organization, or main-character classification for one image, a selection or the full library. Choose a separate endpoint, model and account for these operations. Character recognition prioritizes image input, with explicit visual and prompt-only modes.

Unidentified images retain their folder and receive a persistent marker. Retry only unidentified images after changing settings. New generation results become visible immediately and can be classified in the background.

## Storyboards

Maintain shared style and character cores, edit each scene, inspect the previous shot, finalize a result and continue to the next shot. AI core recognition works from the shot's linked image, with editable results and a selectable model.

## Run

1. Install Microsoft Edge WebView2.
2. Download and extract the Windows x64 package.
3. Run `NovelAI Desk.exe` and configure your own service connections.

Data is stored under `%LOCALAPPDATA%\NovelAI Desk Public`. AI and generation requests use the connected services' quotas. Visual tasks use models that accept image input.

## Build

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r source/requirements-build.txt -r source/requirements-ai.txt -r source/requirements-prompt-tokens.txt
.\.venv\Scripts\python.exe -B source/build.py
.\.venv\Scripts\python.exe -B tools/package_release.py
```

## License

[PolyForm Noncommercial 1.0.0](LICENSE.md) permits noncommercial use, modification and distribution. Commercial use is not permitted. Preserve the license and copyright notice when distributing.

[Copyright](COPYRIGHT.md) · [Third-party notices](THIRD_PARTY_NOTICES.md) · [Data and privacy](docs/PRIVACY.md)
