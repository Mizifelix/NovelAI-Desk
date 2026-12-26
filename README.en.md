# NovelAI Desk

[简体中文](README.md) · **English** · [日本語](README.ja.md)

Windows 10 / 11 x64　|　[MIT License](LICENSE.md)　|　[Checks](https://github.com/Mizifelix/NovelAI-Desk/actions/workflows/checks.yml)

Edit a prompt beside its image, plan a sequence of shots and organize the results in one Windows workspace. Each image keeps its own original prompt, AI edits and conversation. Switching images does not cancel submitted jobs.

**[Download for Windows · 2.0.135-public.1](https://github.com/Mizifelix/NovelAI-Desk/releases/tag/v2.0.135-public.1)** · [Getting started](docs/GETTING_STARTED.md#english) · [Feature guide](docs/FEATURE_GUIDE.md#english) · [Changelog](CHANGELOG.md) · [Report an issue](https://github.com/Mizifelix/NovelAI-Desk/issues/new/choose)

**New in this release:** Paint a mask on the preview, compare two images side by side and turn your picks into a comic page. You can also pair a phone with the desktop app over a trusted local network. [Release notes](docs/RELEASE_NOTES.md#english)

## Interface language

Choose **English**, **日本語** or **简体中文** in the top bar next to the account button. The app starts in Simplified Chinese and remembers your choice. Switching languages does not change prompts, conversations, model IDs or generation settings. External messages can appear in their original language.

## First session

1. Extract [`NovelAI-Desk-2.0.135-public.1-win-x64.zip`](https://github.com/Mizifelix/NovelAI-Desk/releases/download/v2.0.135-public.1/NovelAI-Desk-2.0.135-public.1-win-x64.zip) to a new folder and run `NovelAI Desk.exe`. Microsoft Edge WebView2 is required. Before upgrading, exit the previous version and back up `%LOCALAPPDATA%\NovelAI Desk Public`.
2. Choose **English** from the **简体中文** menu beside the account button. Open **? Tour → First steps** to preview a sample prompt without generating an image. Or drop a PNG or WebP into the assistant to inspect available prompts and parameters.
3. Connect your own NovelAI account for image generation. Configure a separate assistant connection for AI edits. These services meter usage separately. Review the outgoing data and costs before enabling automatic generation. [Data and privacy](docs/PRIVACY.md#english)

![Selecting a weighted block and expanding a prompt in the wide Studio layout](docs/quick-tour.gif)

*See a weighted tag’s controls and suggestions for a replacement while the gallery and AI assistant stay in view. The [recording script](tools/record_quick_tour.py) draws the ginger cat and lakeside scenes and records this 17.5-second tour offline in a fresh workspace. It never reads a personal gallery or calls a model.*

## Find your workflow

| Goal | Where to start |
| --- | --- |
| Fix a detail in the preview | Press `Alt+E`, choose **Edit a region**, paint the mask and ask AI for an inpainting prompt. Check **Show source to AI** before sending. |
| Switch AI models | Press `Alt+M` and search by provider, account or model. Use ↑/↓ and `Enter` to switch. Pin with ☆ or pick from the last five choices. |
| Rename an image or get the PNG | Click the name or press `F2`. Drag the image to the desktop or right-click **Copy image file** to paste it into a folder. |
| Limit an AI edit to specific changes | Select **Strict** in the assistant and describe just those changes. If you attach a reference, preview **Artist mixes / Reference cards** under **Filters** first. |
| Replace a tag or adjust several weights | In Studio, choose **Blocks**, click a tag and open **Suggestions**. Search in English or Chinese. `Ctrl`-click several tags and press `Ctrl+↑/↓` to adjust them together. |
| Edit a long prompt beside the image | Choose **Wide** to stack the positive and negative fields, or press `Alt+Z` to expand the active field in place. The gallery and AI assistant stay usable. Press again to restore. |
| Find a tool | Search with `Ctrl+K` or follow **? Tour → First steps**. |
| Reuse a favorite | Press `Alt+R` for **References**, pick an image from **Artist mix** or **Gallery**, then check the cost under **Active**. |
| Change one area or enlarge a result | Open **Edit/Upscale** below the preview. Choose **Inpaint** to paint a mask, or select 2× upscaling. |
| Change the composition or mix styles | Place characters on the 5×5 grid. In **Artist mix → Random mix**, roll a mix, drag a slider to adjust a weight or click 👁 to compare with a slot muted. |
| Try a style without changing the original | Choose **⋯ More → New from prompts**, drop in a reference and choose **Style only**. |
| Borrow a pose without changing the character | Drag a reference into the assistant, choose **Full edit**, select the source character and map it to an existing one. Keep the pose-only option selected. |
| Compare two prompt versions | Switch between **Original prompts** and **AI edit** to see field differences. |
| Illustrate a story | Review shots and costs in **Sequence** or **Novel**. **Use references** and **AI review** are optional. Choose **Stop task** to stop the run. |
| Recover a prompt from a reference | **Reverse** runs one analysis or compares successive trials. Unlimited runs can keep accruing charges after the panel closes. Stop the task explicitly. |
| Find the image on disk | Right-click the preview, thumbnail or task tab and choose the option to select the image in File Explorer. |
| Sort the gallery | Browse by folder or character, select a separate naming model and follow each image's lineage. |
| Reorder folders | Drag a folder sideways on the gallery strip or up and down in **Quick pick → Folders** or the **Large gallery** sidebar. Release it at the gold line. |

## For developers

Install the [Python utilities](packages/creative-desk-kit/README.md) from this repository to parse weighted prompts, read PNG/WebP metadata or check Codex model capabilities without installing the desktop app.

The desktop app, UI, workflows and Python utilities are all available under the [MIT License](LICENSE.md). [Contribute](CONTRIBUTING.md) · [Build](#build)

<details>
<summary><strong>Detailed workflows and controls</strong></summary>

## Workspace

Edit AI conversations, prompts and parameters beside the image preview and gallery. Resize columns, adjust the preview/gallery split, change thumbnail size, or use focus editing. The top bar shows images with active tasks. Task images move to the front of the gallery and retain their saved position after completion and restart.

Each image keeps its own prompt versions, conversations, draft input and task targets. AI replies and generation continue in the background while you work on other images.

## AI editing and presets

Connect a ChatGPT account, DeepSeek, Claude, Grok, the Google Gemini API or an OpenAI-compatible endpoint. To use a Google subscription instead of an API key, install and sign in to the Antigravity CLI (`agy`) and choose Local Antigravity. Local Codex is also available. Both CLIs send selected inputs to the model service. NovelAI generates the images. Save the model, account and supported reasoning options as a named preset, optionally including the instruction.

Idle workspaces use your last confirmed selection, even after a restart. Manually changing the model takes precedence over a default preset. Reapply the preset to restore it. Switching to a running task shows its own model and settings without changing your last selection. Naming and classification use independent models.

QuickTag and community entries can be saved with all scene and character prompts, or as artist tags only. Existing favorites can recover missing fields from unambiguous matches. Expand a reference card to inspect, copy or edit the text, or remove its example image. Adding a card does not send it or put its contents in the instruction library.

Outgoing references follow the positive and negative filters for the scene and each character. **只换画风** (Replace style) asks the model to remove the old artists and style from editable fields while preserving the subject, pose, composition and essential weights. See [Data and privacy](docs/PRIVACY.md#english).

## Image-to-prompt and visual comparison

Import or drop an example image, or use the current gallery image. Select an image-capable model in the assistant and reconstruct scene, character and editable core prompts. Successful application uses the existing AI-edited version and optional auto-generation switch.

Compare the example and a generated result side by side. Enter feedback to adjust the prompts, or continue editing from a selected result while keeping the original example. Requests remain bound to their submitted image workspace.

The task panel also lets you copy the exact submitted instruction after success or failure.

## Prompts and generation

- Original and AI-edited prompt versions, field comparison and full-prompt copying.
- Scene and character positives/negatives, character positions and locked style/character cores.
- Text and block views of the same prompt, search, multi-selection, sorting, reusable prompt blocks and duplicate inspection.
- Style, character and complete prompt presets with click-to-apply and click-again-to-restore behavior.
- NovelAI models, dimensions, steps, guidance, seeds, samplers, schedules, token counts and cost estimates. Prompt token counts are for reference only. The app no longer blocks edits or generation based on a token budget; service limits still apply.
- Per-task generation snapshots, an account queue, incremental image saving and failed-item retry.
- Optional generation after successful AI prompt application, disabled by default.
- Model-specific precise references, with independent enable/disable and strength settings.

## Gallery and character classification

Import, search, favorite, rename, batch-select, reorder and move images between folders. Deleting a category moves its images into Uncategorized before removing the empty folder.

Open **Name / sort** above the preview for AI naming, naming with folder organization, or main-character classification for one image, a selection or the full library. Choose a separate endpoint, model and account for these operations. Character recognition prioritizes image input, with explicit visual and prompt-only modes.

Unidentified images retain their folder and receive a persistent marker. Retry only unidentified images after changing settings. New generation results become visible immediately and can be classified in the background.

### Serial and parallel organization

Skip previously completed images or explicitly process them again. Completion is tracked separately for naming, naming with organization, and character classification, and persists across restarts.

The separate parallel panel lets you choose an operation, the full library or selected images, and a concurrent image count. Existing serial actions remain available. Stopping a batch leaves already submitted requests running and stops the remaining queue.

## Image lineages

Browse root-image cards, direct children and all descendants in a dedicated page. Use the branch tree, breadcrumbs and search to navigate. Rename branches, choose a different parent or split an image into a new root, then open any image for continued editing.

Generation captures its source image automatically. Lineage information is independent of folders, filenames, prompts and conversations.

## Storyboards

Maintain shared style and character cores, edit each scene, inspect the previous shot, finalize a result and continue to the next shot. AI core recognition works from the shot's linked image, with editable results and a selectable model.

## Run

1. Install Microsoft Edge WebView2.
2. Download and extract [`NovelAI-Desk-2.0.135-public.1-win-x64.zip`](https://github.com/Mizifelix/NovelAI-Desk/releases/tag/v2.0.135-public.1).
3. Run `NovelAI Desk.exe` and configure your own service connections.

Data is stored under `%LOCALAPPDATA%\NovelAI Desk Public`. AI and generation requests use the connected services' quotas. Visual tasks use models that accept image input.

</details>

<details>
<summary><strong>2.0.135-public.1 and recent changes</strong></summary>

## Current release: 2.0.135-public.1

- **Masks and costs.** Press `Alt+E` and choose **Edit a region**. The preview and full-screen editor share a mask, with up to 40 steps of undo and redo. Temporarily cap Img2Img or Inpaint at 1 MP and 28 steps. Director Tools show estimates for the 1 MP and 3 MP options. Background removal costs extra and saves one transparent cutout by default.
- **Styles and placement.** Add an artist card to the assistant without sending a message. Overlay the preview on a canvas that matches the draft’s aspect ratio. Drag character markers, hold `Shift` for finer control or choose one of seven layouts.
- **Review and layout.** In the large gallery, filter by date or status and orientation, group by date and review with the keyboard. Compare two images with synchronized zoom and highlighted prompt differences. Press `Ctrl+K` to open the comic editor. Choose from eight templates, reorder panels, adjust framing and add bubbles. Export a PNG or save to the gallery. Composing a page uses no generation credits.
- **Phones and tablets.** Start access on the PC, then scan the QR code or open the address and enter the six-digit code. Phones get four bottom tabs; tablets use two panes. Use only on a trusted LAN: HTTP is unencrypted, and paired devices can change the gallery and spend credits. Stop access when done. Standalone PWA installation requires HTTPS and browser support.

### 2.0.134

- **Edit from the preview.** Press `Alt+E` to edit a region, refine the whole image, use Director Tools or ask AI to help. Desk uses the preview unless you’ve selected another source. Check the source label and expand **Advanced settings** for noise and mask edges.
- **Use references with draft prompts.** Edit the positive prompt in place or return to the full draft without losing the mask. Use `Alt+R` to reference the character or style in the preview, or add the edit source as a reference. The assistant receives the active edit and reference settings. Uncheck **Show source to AI** to omit the source. Otherwise, Desk sends a copy without metadata and keeps the image out of chat history.
- **Models and input.** `Alt+M` restores the connection, account, model and supported settings. Adjust reasoning effort and speed at the bottom. In any of the four prompt fields, use **Tidy** or click **Clear** twice within 3 seconds. Press `Ctrl+Z` to undo. One click clears the assistant input without removing attachments.
- **Gallery and QuickTag.** **Name / sort** starts collapsed. Drag an original PNG from the preview, gallery or large gallery. Only the first image in a selection is exported. QuickTag’s collapsible toolbar leaves the zoom button accessible. Saving no longer waits for a window refresh. If the image download times out, Desk keeps the complete prompts.

### 2.0.133

- **Strict edits.** Choose **Strict** at the top of the assistant or via `Ctrl+K` to ask for just one change, such as a blue coat. **Prompt** and **Strict** share a chat and attachments but save separate system prompts. **Direct** keeps its own context.
- **Reference filters.** With **Filters** on, artist mixes and cards are filtered by default. Style-only references omit character prompts from the outgoing copy and do not restore them later. **Full edit** keeps those fields and filters them. Check **Artist mixes / Reference cards** in the preview.
- **References and edits.** Press `Alt+R` to pause or enable all references from any tab, adjust strength or fidelity in steps of 0.1, or set all strengths to 1.0. Press `Alt+E` to match the source size, reset settings or check mask coverage.
- **Local Antigravity.** Refresh the list for available models, including Helium if offered. Desk notifies you if it replaces an unavailable model. A connection failure before any reply text arrives triggers one retry on a separate connection.

### 2.0.132

- **Folder order.** Top-level folders move with their subfolders. You can reorder subfolders within the same parent. The strip, **Quick pick**, **Save to** list and **Large gallery** update immediately and remember the order after a restart.
- **Undo and reset.** Click **Undo** in the notification after a drag. You can undo up to 30 changes in the current session, including an accidental reset. Even after restarting, right-click a folder or press `Ctrl+K` and choose **Reset folder order**.

### 2.0.131

- **Random mix 3.1.** Drag a slot header to see where it will land. Hover over a slot, the five-color bar or a span of the resulting prompt to highlight all three. The slider shows the weight, change and share as you drag. **↺ Reset mix** restores the original draw.
- **Add to mix and strong blend.** With the mixer open, click **＋ Add to mix** on a favorite to keep your existing adjustments. **Suppress artist collaboration ×2** is off by default. Turn it on to end the mix with two copies of `-3::artist collaboration::`. To change the current positive prompt directly, click **No collab ×2** or search for **Strong blend** with `Ctrl+K`. You can undo this change.
- **Continuous gallery browsing.** `150 / 320` means 150 of 320 matching images have loaded. Scroll down or click **Load all**. You can step from image 150 to 151 without leaving the enlarged preview. New images no longer reset the gallery to the first 150.

### 2.0.130

- **Random mix 3.0 in Studio.** Draw 1–5 groups, drag the handles to reorder slots, click a weight to enter an exact value or use ✎ to edit tags without changing the original favorites. Press `Ctrl+K` for **Tiered**, **Shuffle weights** or **Add slot**.
- **Try variations.** Choose **Replace last mix only** to keep the rest of the positive prompt, or turn on **Sync draft** to update it as you adjust the mix. Undo consecutive adjustments in one step. Revisit the last 30 mixes in this session and save one with your own name, section and cover.

### 2.0.129

- **Prompt blocks.** Cards show weight badges and Chinese glosses where available. Click a block for actions or double-click to edit. Type a tag at the end and press Enter to add it. **Locate text** jumps to its position in the original prompt.
- **Field layout.** In **Side by side**, drag the center divider to change the split. Drag the bottom edge to change the height. Double-click a handle to reset it. Desk remembers the view, layout, split, heights and expanded field across restarts. Use `Ctrl+K` to switch views or layouts, expand a field or reset the layout.

### 2.0.120–2.0.128

- **References and favorites.** `Alt+R` opens five tabs: Active, Artist mix, ★ Saved refs, ☆ Gallery and Recent. Starring an image saves its preview, scene prompts and character prompts in **Artist mix → My favorites**. Removing the star keeps the saved entry.
- **Image editing.** Press `Alt+E` for Img2Img or Inpaint. Paint a mask with the brush or rectangle and press `H` to compare. The six Director Tools remove backgrounds, change expressions (23 choices), colorize, extract line art, make sketches or remove text and clutter. Standalone upscaling is 2× only. Check the actual dimensions and estimate before submitting.
- **Characters and prompts.** Place characters on a 5×5 grid with V4.5 or V5. Accept Tag hints with `Tab` and adjust weights by 0.1 with `Ctrl+↑/↓`. Random mix 2.0 accepts your own images. Lock, adjust or reroll individual slots, then choose a cover.
- **Sequence and Novel.** Both **Use references** and **AI review** start off. A run ignores draft references. You can choose the previous result or starting image instead. Review gives suggestions by default or can redraw up to three times. Reviews use model quota; redraws incur generation costs. **Stop task** cannot recall submitted requests.
- **Workspace and license.** The standard layout and Simple mode share single-row toolbars, `Ctrl+K` quick commands and a guided tour. Buttons have stronger contrast, and a warning flags conflicts between references and edits. Both extra tag fields in the paste dialog start empty. All original code and documentation in the repository now use MIT. Third-party licenses remain unchanged.

### 2.0.119-public.1

- **Sending and applying edits.** Fixed stalls while sending a request or waiting for an edit. Desk sends the request without waiting for a generation quote or a settings save, then applies the reply before refreshing chat history in the background. Automatic generation still checks the approved cost limit.
- **Long chats and large images.** Live progress stays in memory, and workspace switches reuse cached state. Chat history no longer stores full Base64 copies of the current image or single-turn images. Reusable attachments are unchanged.
- **Saving and closing.** Desk skips unchanged PNGs and retries brief file locks on Windows. If the final save fails, the window stays open so you can retry.
- **Proxy connections.** Choose **Auto-detect · Proxy** and enter your provider’s `/v1` URL. Existing connections need no changes.

### 2.0.118-public.1

- **Google connections.** Desk recognizes official Gemini URLs and API keys. It can retry HTTP 400/422 parameter errors with fewer options, but not authentication or quota errors. Antigravity shows image-reading progress and streams reasoning summaries when available.
- **Reference cards.** In **Full edit**, borrow a pose or replace a character, individually or in bulk. You can also add a character. Camera changes and responses with skipped numbers or duplicate names are handled more reliably, with fewer unnecessary follow-up questions. The artist panel highlights QuickTag and lets you include or omit example images in new references.
- **Chats and tasks.** Start a new chat next to Send. A gray dot means the task is waiting for a reply or a plan; green means NovelAI is generating. Fixed false point-limit warnings after AI edits. A real price increase still requires confirmation.
- **Gallery.** Each PNG carries its prompts, characters, seed, settings, draft, AI edits and lineage. Back up first, then use folder management to remove legacy JSON sidecars only after Desk verifies the PNGs. Right-click images and folders to locate them in File Explorer. Check embedded metadata before sharing.

Switch between English, Japanese and Simplified Chinese in the top bar. Earlier notes below use Chinese control names.

### December 15, 2026 · Start a new draft and resume unfinished shots

Choose **＋ 新建** for a blank draft or **⋯ 更多 → 带词新建** to keep prompts, characters, locks and references. Both keep your generation and assistant settings without changing the original image or conversation. Drag the preview, one or more gallery images, or an artist card into the assistant to add references. Images without prompts become visual attachments.

- **Switch models** directly at the top of the assistant. The buttons below the highlighted model field restore your last three combinations of connection, model, account, operating mode, reasoning effort and speed. The list persists across restarts and does not store keys.
- **Change just the style** with **只换画风**, or keep only the characters and protected details with **只留角色重画**. Both shortcuts ask the model to remove old text, speech bubbles, signatures and watermarks unless you request lettering.
- **Direct chat** (**纯净对话模式**) sends your draft and references without default or custom writing rules, skills, automatic conflict cleanup or camera rules. It still applies structured replies to prompt fields, respecting locks and outbound filters. Direct chat keeps its own history. Automatic generation after application can still spend NovelAI points.
- **Plan in the background.** Changing images or models no longer interrupts storyboard planning. Vision models use images by default to help keep characters, clothing and style consistent across shots. This is separate from optional NovelAI V4.5 / V5 precise references: using the previous result or starting image costs 5 extra points per added reference. Other AI tasks can run independently. If the previous image is deleted, the sequence uses the latest available result, the starting image or no image. After a stop or error, edit unfinished shots and select **继续剩余** to confirm only the remaining cost.
- **Browse and edit.** Switch character folders or jump from the preview or a gallery card to its folder without changing the save destination. Thumbnails omit generation-depth badges; the lineage view is unchanged. Slim dividers appear on hover or focus, and less-used commands remain under **⋯ 更多**. Imported dimensions no longer block editing: only the generation size is rounded to multiples of 64 within 64–2048 pixels.
- **Startup and recovery.** A temporary HTTP server bound only to `127.0.0.1` serves the bundled interface to avoid a blank WebView2 window on large pages. Fixed false workspace-read warnings from local Codex. The assistant repairs stale workspace selections and offers a retry if loading fails.

### December 14, 2026 · Edit from image metadata and compare research runs

Drop a PNG or WebP into the assistant. It reads NovelAI comments, EXIF, hidden metadata and Desk snapshots locally. **Info only** sends the filtered prompt fields and parameters, not the original file, and works with text models. **Info + clean image** adds a new RGB copy without the original metadata. **Regular attachment** sends the original file, which may contain unfiltered metadata.

Review the outgoing fields before sending. Source settings are suggestions until you click **载入原图参数** (Load original settings). This does not copy locks or the image count. Apply the reply first, or enable automatic generation after applying it. Images without recognized generation data remain ordinary attachments.

### December 12, 2026 · Research tabs and sharper gallery previews

Run separate studies in one view. Each task has its own model, output folder and pause/stop controls. Analysis and scoring can run in parallel; generation is queued per NovelAI account. Both galleries now load previews sized for the display. Clicking an enlarged image returns to the workspace more quickly.

### December 12, 2026 · A guided first session

Open **从零开始** (Start from scratch) from **速览** in the top bar or from the empty preview area. Choose a goal and follow the steps to highlight the existing controls. The guide never clicks them, edits prompts, switches modes or sends requests for you. Preview a sample prompt if you want an example.

Separate tips explain your NovelAI generation account and the assistant API. Image-to-prompt research now includes guidance and shows live totals for planned images and the maximum number of AI calls before you start automatic iteration. Continuous generation and novel illustration show what to do next.

### Image-to-prompt research and automatic iteration

Open **反推研究**. L1 drafts prompts directly from the image without automatic lookup. L2 drafts first, then checks the result against references. L3 retains separate style and material searches and weight adjustments. In L2 and L3, you can disable online QuickTag search or exclude restricted categories. Drag saved styles into any mode and apply a new direction to the next round.

Choose analysis only, confirm a single image without scoring, or run 1–50 images per round. Compare versions with the same seed and inspect the actual prompts and scores. Set round, point and early-stop limits, or explicitly confirm **∞ 无限迭代** with no cumulative limits. Closing the panel does not stop the task. Stop it or exit the app to prevent further submissions. Only temporary failures known to precede transmission are retried.

Each task can use a vision API or a separately installed, signed-in Codex or Antigravity CLI. Local CLI sessions still send selected images, prompts and references to the model service. AI usage is metered separately from NovelAI points. The app no longer cuts off Codex model calls at 180 seconds. Stopping research or storyboard planning, or exiting the app, ends the associated CLI processes.

Continuous generation and novel illustration share the assistant’s API, Codex or Antigravity settings for planning and writing shots. Existing plans keep their settings. Select **AI 决定张数** to review the proposed count, rationale and editable shots before confirming generation costs.

### December 12, 2026 · A more compact assistant

In standard mode, click **＋ 新建对话** next to Send to start a chat. Click the name to switch chats or change the option to remove the previous one. Expand **参数与预设** for model options and presets, or **模型参数** in pure chat for model options. Completed tasks take one line; expand the status to inspect or copy the result. Compact mode keeps its separate chat controls.

### December 12, 2026 · Larger previews and thumbnails

Widening the image pane no longer moves the gallery to the right. In standard mode, once the pane is at least **680px** wide, choose **放右侧** (right) or **放下方** (below). Your choice is saved. The default right pane grows from 34% to 40%, with controls sharing a row where space allows. Saved pane widths are kept; double-click a vertical workspace divider to use the new default.

Click the main image to enlarge it and click again to return. Double-click toggles fit and 100%; drag to pan. Gallery thumbnails start at **144px**. Drag the divider up (left in a wide split) or widen the image pane to enlarge them. Selected cards have a visible outline and check mark. The full gallery starts at **240px**. Click a preview to go back without loading it into the editor.

### December 9–11, 2026 updates

- **Universal third-party relay & model auto-detection:** “Auto-detect · Proxy” (`responses`) now works with any third-party relay base URL rather than a single domain allowlist. `/models` accepts `{data}`, `{models}`, or top-level arrays, normalizes string/empty limits and vision metadata (`input_modalities`, `architecture.input_modalities`, `vision`), routes each model across `/responses`, `/chat/completions`, and `/messages` (`anthropic` with `x-api-key` and fallback limit), safely skips unsupported single-model probes on 404, and links resolved reasoning/mode/speed options; explicit manual providers remain unchanged.

- **Top-bar filtering and settings:** “总过滤” controls outbound AI keyword filtering independently; “设置” groups global/per-character four-region rules, safety options, presets and AI review connections. “高级提示词” is now “核心锁定” (Core lock), off by default, without locking ordinary editing.
- **Large-preview concise mode:** the default left/middle/right split is **19% / 27% / 54%**, still adjustable. Collapse the gallery to focus on the image. Left-side shortcuts include review/release terms, AI only after rejection, generate after applying, artist strings, direct delete, and `＋新窗` / `删窗`. Enable “删旧” to remove old chat windows when starting a new one and reduce subsequent history tokens; images remain intact.
- **Style and viewpoint changes:** In prompt mode, “自动清旧冲突” is on by default; “只换画风” replaces the old style block, removes conflicts and aligns weight density with the new style. “换视角” changes the viewpoint. Prompt mode restores protected terms by numbered return slots without saving slot numbers as identities or mixing appearances, removes close over-shoulder framing for full-body shots and invisible facial details for back/distant views, isolates directional negatives per character and checks all four prompt regions. Camera-conflict hints are read-only.
- **Persistent per-image filters:** generated children receive deep copies of their source image's local rules. Parent, children and siblings stay independent, survive restart, and have their corresponding rules cleaned atomically on deletion.
- **Two clicks in place to delete:** thumbnails, toolbars, batch/image-viewer deletion, ordinary-chat `×`, custom skills and folders use two consecutive clicks at the same control, without a confirmation dialog or banner. Pending state survives redraw; repeated `Delete` presses coordinate with card highlighting. Direct-delete mode keeps one-click deletion. Image deletion is permanent; folder deletion still preserves images in Uncategorized.
- **Artist browsing and faster image operations:** click an example for high-resolution zoom/pan/paging; click adjacent text for details and the full prompt. Image activation uses the single-transaction `activate_image_draft`, avoids redundant history snapshots, and uses a 12-image LRU cache with neighbor preloading. Deletion skips redundant writes of the departing image, updates the UI incrementally and synchronizes lineage in the background. The file rollback path supports exFAT with O(1) additional memory per file, not constant total batch time.

- **Custom AI skills:** create, edit, rename in place (including IME input), and delete with two clicks in place; selected skills apply to external APIs, ChatGPT and continuous generation.
- **Zero-credit multi-character recognition:** learn from existing folders and renamed images, fill all recognized character slots, and archive by the first character. Three primary AI naming/organizing actions, similar-image reference naming, batch unified titles and background naming during generation simplify the workflow.
- **Searchable quick guide and linked gallery zoom:** a non-modal “?” guide, synchronized gallery height/64–280px thumbnails, two-level folders, character renaming, empty-folder cleanup and first-character reorganization.
- **Novel-to-image generation:** split prose into 1–50 queued scenes; continuous generation supports 2–50 images. Drag artist cards/reference images into the gallery, with improved QuickTag/community imports.
- **End-to-end outbound filtering:** scene and character prompts, cores, history, continuous generation and final HTTP checks; optional independent AI review and failure analysis preserve local originals and NovelAI drawing prompts.

See the [release notes](docs/RELEASE_NOTES.md). The separate public data directory, on-demand tokenizers and user-configured model instructions remain unchanged. No private accounts, keys, images or conversations are included. Earlier baseline descriptions below are retained; this section takes precedence where behavior has changed.

## 2.0.29 update

Proxy connections select Responses or Chat Completions using model endpoint metadata before sending. Model errors remain visible; saved model options remain usable when listing fails. This release also adds the light workspace and artist-style library, parallel gallery reads and clearer reference-preview states. Existing public data isolation and licensing are unchanged.

</details>

## Build

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r source/requirements-build.txt -r source/requirements-ai.txt -r source/requirements-prompt-tokens.txt
.\.venv\Scripts\python.exe -B source/build.py
.\.venv\Scripts\python.exe -B tools/package_release.py
```

## License

The [MIT License](LICENSE.md) covers all first-party code and documentation in this repository. Commercial use, modification and redistribution are permitted. Include the copyright and permission notices in all copies or substantial portions of the software.

Third-party components retain their own licenses. For earlier releases, see the `LICENSE.md` included in each archive.

[Copyright](COPYRIGHT.md) · [Third-party notices](THIRD_PARTY_NOTICES.md) · [Data and privacy](docs/PRIVACY.md#english)
