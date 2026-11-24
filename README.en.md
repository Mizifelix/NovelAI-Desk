# NovelAI Desk

A Windows workspace for images, prompts, and AI tasks.

**2.0.4-public.1** · [Download for Windows](https://github.com/Mizifelix/NovelAI-Desk/releases/download/v2.0.4-public.1/NovelAI-Desk-2.0.4-public.1-win-x64.zip) · [简体中文](README.md)

## Features

| Feature | Details |
| --- | --- |
| Three-pane workspace | AI and assets, prompts and settings, image preview and gallery; adjustable columns, collapsible AI panel, focused editing |
| Independent image workspaces | Image-specific prompt drafts, conversations, and task targets; background AI replies and generation |
| AI prompt editing | ChatGPT, DeepSeek, Claude, Grok, and OpenAI-compatible connections; scene and character fields |
| Original / AI-edited prompts | Switch the prompts used by the editor and generation; AI results enter the target image's AI-edited version |
| Generate after AI fill | Off by default; submits each successful AI prompt change independently with the target task's current settings, showing completion or failure for each task |
| Core prompts and chunks | Positive and negative style/character cores, field locks, reusable chunks, and advanced prompt controls |
| Tag editing | Text and tag views, search, multi-selection, copy, add, delete, and reorder |
| Preset toggles | Click to apply and highlight; click again to restore; separate style, full-set, and character presets |
| AI image naming | Name an image with a vision model or from its prompts |
| Storyboard workflow | Inherit character and style foundations, edit each scene's setting and actions, review the previous scene, select an image, and finalize |
| Storyboard core recognition | Extract style and character cores from each scene's image; edit results, map characters, or rerun with another AI |
| Gallery management | Import, favorites, rename, batch selection, move, and create folders; active-task images appear first |
| Settings and export | Read image metadata, adjust models, resolution, sampling, and seeds, view token/cost information, and copy or export prompts |

## Getting started

1. Install Microsoft Edge WebView2 Runtime.
2. Extract the download and run `NovelAI Desk.exe`.
3. Connect a NovelAI account, then import an image or enter prompts.
4. Configure a connection and model in the AI assistant.

Image generation and AI editing use the connected accounts' quotas. Image naming, image references, and core recognition require a model with image input support.

Default data directory: `%LOCALAPPDATA%\NovelAI Desk Public`.

[Usage guide](docs/GETTING_STARTED.md) · [Data and privacy](docs/PRIVACY.md) · [Issues](https://github.com/Mizifelix/NovelAI-Desk/issues)

## Run and build from source

Windows, Python 3.12, and Microsoft Edge WebView2 Runtime.

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r .\source\requirements-build.txt
.\.venv\Scripts\python.exe .\source\app.py
```

Build the single-file application:

```powershell
.\.venv\Scripts\python.exe .\source\build.py
```

Output: `source/dist/NovelAI Desk.exe`.

The first token count downloads and caches the vocabulary for the selected model family.

## Licensing

[Copyright notice](COPYRIGHT.md) · [Third-party notices](THIRD_PARTY_NOTICES.md)
