# NovelAI Desk

**A Windows workspace organized around your images, prompts, and AI tasks.**

Edit prompts with AI assistance, switch between independent image workspaces, and organize generated results into a gallery or a sequence of storyboard scenes.

[简体中文](README.md) · [Releases](https://github.com/Mizifelix/NovelAI-Desk/releases) · [Getting started](docs/GETTING_STARTED.md) · [Privacy](docs/PRIVACY.md) · [Issues](https://github.com/Mizifelix/NovelAI-Desk/issues)

> Version: **1.0.76-public.1** · Windows desktop  
> This is an independent third-party client. NovelAI generates images online; AI editing uses services and accounts you configure.  
> The repository is publicly visible, but **no open-source license is currently granted**. See [COPYRIGHT.md](COPYRIGHT.md).

## One image, one workspace

**Import → edit prompts → ask AI for changes → review and generate → organize results**

Keep the original image prompts alongside an AI-edited version. Choose which version appears in the editor and is used for the next generation, without overwriting the original image.

## Features

| Feature | What it does |
| --- | --- |
| Independent image workspaces | Keep image-specific prompt drafts and AI conversations. Switching images does not cancel an already-dispatched AI request |
| AI prompt editing | Use DeepSeek, Grok, Claude, OpenAI-compatible APIs, or the available ChatGPT sign-in connection to edit scene and character fields |
| Core prompts and reusable chunks | Manage positive and negative style/character cores separately from ordinary prompts; lock core fields and reuse prompt chunks |
| Original / AI-edited prompts | Switch the active prompt version for editing and generation |
| Background generation | Continue editing, browsing images, and using AI while image tasks run; retain each task's captured parameters and target |
| Batch gallery organization | Select multiple images and move them into an existing or newly created folder; move PNG files, parameter sidecars, and database records together |
| Temporary task priority | Active AI/generation source images appear first in the current gallery view; completing tasks does not overwrite your saved manual order |
| Storyboard workflow | Inherit character/style foundations, write each scene's setting and actions, review the previous scene, select an image, and mark a scene finished |
| Metadata and reusable settings | Read supported NovelAI image metadata and reuse prompts/settings; manage presets and draft history |
| Token and cost information | Count supported model prompts locally and inspect account/cost information before generation |

### Task targets stay attached to the request

AI requests capture their target workspace before they are sent. Browsing another image does not redirect the reply into that image. If the target has been edited again, the previous result is retained for review instead of silently overwriting newer work.

Multiple tasks can be managed in the client, but service-side concurrency, account permissions, quotas, and charges still apply. The client queues work when an account's generation slot is occupied; it does not bypass provider limits.

### Advanced prompts are a different view, not missing content

Stable style and character details can be kept in core fields, while ordinary prompts describe the current setting, actions, and expressions. With advanced prompts off, core text is folded into the ordinary editor view rather than omitted from the generation request.

AI send-side keyword filtering applies to the corresponding AI editing context. The same rules are not reapplied to strip local image-generation prompts. This is not a blanket redaction system for every message or attachment.

## Scope and requirements

- Windows desktop with Microsoft Edge WebView2 Runtime.
- NovelAI Diffusion V4.5 and V5 model families; availability depends on the UI and your account.
- Focused on text-to-image generation, prompt editing, and image management.
- Importing image parameters or sending an image to an AI assistant is **not image-to-image generation**.
- No mask-based inpainting, Precise Reference, Vibe Transfer, upscaling, or video-generation workspace is included.
- Storyboards do not automatically write an entire story, lay out comic pages, or guarantee visual character consistency.
- Online AI/image services require your own accounts and may incur charges. No credentials, subscriptions, or credits are included.
- ChatGPT sign-in, models, and quotas remain subject to server authorization and account availability.

## Run the clean edition

Open [Releases](https://github.com/Mizifelix/NovelAI-Desk/releases) and select a version with a Windows attachment. Extract it and run `NovelAI Desk.exe`. If no release attachment is available yet, use the source instructions below.

Connect your NovelAI account, then import an image or enter prompts. Configure an AI service separately if you want AI-assisted editing.

The clean edition includes no author's accounts, image library, conversations, or private rules. Its default data directory is:

```text
%LOCALAPPDATA%\NovelAI Desk Public
```

It does not automatically load the existing private client's data.

The first token count for a model family downloads its vocabulary from NovelAI's public endpoint and validates it. The vocabulary is then cached locally for offline counting; vocabulary files are not redistributed with the repository or executable package. See [Privacy](docs/PRIVACY.md).

## Run and build from source

Install Python 3.12 and Microsoft Edge WebView2 Runtime on Windows. From PowerShell in the repository root:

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

Dependency installation, initial vocabulary downloads, and online services need network access. Do not include your personal data directory in a build or release.

## Privacy, feedback, and licensing

Credentials are protected locally with Windows DPAPI. Images, prompts, conversations, and task records still contain private information and should not be published.

When reporting a problem, include the application version, Windows version, reproduction steps, and error text. Redact credentials, account details, private paths, and sensitive image/prompt content.

This project is not a product of NovelAI or other AI service providers. Their names belong to their respective owners.

No MIT, GPL, or other open-source license has been selected. Public visibility does not grant a general license to reuse or redistribute the source. Contact the maintainer about permission; see [COPYRIGHT.md](COPYRIGHT.md).
