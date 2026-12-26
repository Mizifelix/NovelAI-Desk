# 2.0.133-public.1

[Windows x64 · v2.0.133-public.1](https://github.com/Mizifelix/NovelAI-Desk/releases/tag/v2.0.133-public.1) · [ZIP](https://github.com/Mizifelix/NovelAI-Desk/releases/download/v2.0.133-public.1/NovelAI-Desk-2.0.133-public.1-win-x64.zip) · [SHA256SUMS.txt](https://github.com/Mizifelix/NovelAI-Desk/releases/download/v2.0.133-public.1/SHA256SUMS.txt)

## 简体中文

### 只改指定内容，发送前检查参考资料

- **专注执行**：在助手顶部或 `Ctrl+K` 切换模式。例如输入「只把外套改成蓝色」，要求 AI 不动发型、姿势和背景。「提示词」与「专注执行」共用对话和附件，在「系统提示词」中分别保存规则。「纯净对话」保持独立。六枚快捷指令也细化了各自的修改范围。
- **画师串与引用**：开启「总过滤」后，默认把画面和角色四区、各角色槽位的规则合并用于引用。仅参考画风时，发送副本不含参考角色正负面词，也不会回填这些词；「完整改图」则保留角色并过滤。在「发送内容预览」选择「画师串 / 引用资料卡」核对。本地收藏不变。
- **参考图与改图**：`Alt+R` 可跨页签暂停或启用全部参考，用 − / + 微调强度和保真度，或只把所有强度复位到 1.0。「最近用过」标记已启用的图片。`Alt+E` 可对齐底图推荐尺寸、复位改图参数并查看蒙版覆盖率。
- **本机 Antigravity**：刷新账号可用的模型（含 Helium）。旧模型不在列表时会改选并提示。测试连接可查看登录状态和可用的额度摘要。连接中断且尚未收到回复文字时，自动改用独立连接重试一次。

## 日本語

### 指定した箇所だけを変更し、送信前に参考資料を確認

初回は右上の「简体中文」から **日本語** を選びます。

- **指示厳守**：アシスタント上部または `Ctrl+K` で切り替えます。「コートだけ青にして」と指定すれば、髪型やポーズ、背景を変えないよう AI に指示します。「プロンプト」と「指示厳守」は会話と添付資料を共有しますが、「システム指示」は別々に保存できます。「直接対話」は独立しています。6 つのショートカットも編集範囲を明確にしました。
- **作家タグと参考カード**：「全体フィルター」をオンにすると、初期設定では全体とキャラの正負 4 項目と各キャラ枠のルールをまとめて適用します。画風だけを借りるときは、送信用のコピーから参照元のキャラの正負のプロンプトを除外し、回答の反映時にも戻しません。「全体を編集」ではキャラを残してフィルターを適用します。送信前のプレビューで「作家タグ / 参考カード」を確認できます。お気に入りは変わりません。
- **参照画像と画像編集**：`Alt+R` ではどのタブでも全画像を一時停止・有効化できます。− / + で強度と忠実度を微調整し、強度だけ一括で 1.0 に戻せます。「履歴」では使用中の画像に「有効」と表示されます。`Alt+E` では元画像に合わせた推奨サイズへの変更、設定のリセット、マスクの塗布率の確認ができます。
- **ローカルの Antigravity**：「更新」で Helium など利用可能なモデルを確認できます。以前のモデルが一覧にない場合は切り替え先をお知らせします。接続テストではログイン状態と、取得できれば利用枠の概要を表示します。返信の受信前に接続が切れた場合は、別の接続で一度だけ再試行します。

## English

### Limit edits and preview the references you send

Choose **English** from the **简体中文** menu at the top right.

- **Strict mode.** Switch at the top of the assistant or press `Ctrl+K`. For example, “Make only the coat blue” tells the AI to leave the hairstyle, pose and background alone. **Prompt** and **Strict** share a chat and attachments but save separate rules under **System prompt**. **Direct** keeps its own context. The six shortcuts now specify what to change and what to keep.
- **Artist mixes and reference cards.** With **Filters** on, Desk combines scene, character and individual slot rules for references by default. For style-only references, Desk omits character prompts from the outgoing copy and does not restore them when applying a reply. **Full edit** keeps the character fields and filters them. Select **Artist mixes / Reference cards** in the outgoing preview to check the text. Your saved favorites stay unchanged.
- **References and image editing.** Press `Alt+R` to pause or enable all references from any tab. Use − / + to adjust strength or fidelity, or reset only the strengths to 1.0. **Recent** marks active images. Press `Alt+E` to match the recommended source dimensions, reset edit settings or check mask coverage.
- **Local Antigravity.** Refresh the list to see models available to your account, including Helium if offered. Desk notifies you when it replaces an unavailable model. Test the connection to see login status and a usage summary when available. If the connection fails before the first reply text arrives, Desk retries once using a separate connection.

**隐私 / プライバシー / Privacy**：本机 CLI 仍会发送资料，分享 PNG 前请检查元数据。ローカル CLI でも資料はモデルの提供元に送信されます。PNG の共有前にメタデータをご確認ください。Local CLIs still send inputs to the model service. Check embedded metadata before sharing a PNG. [详细说明 / 詳細 / Details](https://github.com/Mizifelix/NovelAI-Desk/blob/v2.0.133-public.1/docs/PRIVACY.md)

### 下载・ダウンロード・Download

Windows 10 / 11 x64 · Microsoft Edge WebView2

- 升级前退出旧版并备份 / 更新前に旧版を終了しバックアップ / Close the previous version and back up: `%LOCALAPPDATA%\NovelAI Desk Public`
- 下载 / ダウンロード / Download: **[NovelAI-Desk-2.0.133-public.1-win-x64.zip](https://github.com/Mizifelix/NovelAI-Desk/releases/download/v2.0.133-public.1/NovelAI-Desk-2.0.133-public.1-win-x64.zip)** · [SHA256SUMS.txt](https://github.com/Mizifelix/NovelAI-Desk/releases/download/v2.0.133-public.1/SHA256SUMS.txt)
- 完整解压到新目录，再运行 / 新しいフォルダーに展開して実行 / Extract to a new folder and run: **NovelAI Desk.exe**
