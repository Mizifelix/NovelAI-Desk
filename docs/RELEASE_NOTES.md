# 2.0.119-public.1

## 简体中文

- **发送与填入**：修复「正在发送…」和「等待填入」卡住的问题。AI 请求不再等待生图报价或偏好保存；回复先填入目标画稿，对话在后台刷新。自动生图仍核对点数上限。
- **长对话与大图**：流式进度从内存读取，切换工作区时复用本地缓存。对话历史不再保存一次性图片和当前图片的完整 Base64 数据，可复用附件不受影响。
- **保存与退出**：未变化的 PNG 不再重写。Windows 短暂占用文件时自动重试；退出时若保存失败，窗口会保持打开，方便重试。
- **中转站**：选择「自动协议 · 中转站」，填写服务商提供的 `/v1` 地址。已有连接不必重新配置。

## 日本語

初回は画面右上の「简体中文」から **日本語** を選択してください。

- **送信と反映**：AI への送信中や、返信を下書きに反映する際に処理が止まる問題を修正しました。画像生成の見積もりや設定の保存を待たずに送信し、返信を先に反映してから会話履歴をバックグラウンドで更新します。自動生成時は引き続き承認済みのポイント上限を確認します。
- **長い会話と大きな画像**：応答中の進捗はメモリから読み取り、作業画面の切り替えにはキャッシュを使います。今回限りの画像や現在の画像の Base64 データ全体は会話履歴に保存しません。再利用できる添付ファイルはそのまま残ります。
- **保存と終了**：変更のない PNG は書き直さず、Windows で一時的にファイルがロックされた場合は再試行します。終了時に保存できなかった場合は、再試行できるようウィンドウを開いたままにします。
- **中継サービス**：「自動判定 · 中継サービス」を選び、提供元の `/v1` アドレスを入力してください。既存の接続は設定し直す必要がありません。

## English

Choose **English** from the **简体中文** menu at the top right. The app remembers your choice.

- **Sending and applying edits.** Fixed stalls while sending a request or waiting for an edit. Desk sends the request without waiting for a generation quote or a settings save, then applies the reply before refreshing chat history in the background. Automatic generation still checks the approved cost limit.
- **Long chats and large images.** Live progress stays in memory, and workspace switches reuse cached state. Chat history no longer stores full Base64 copies of the current image or single-turn images. Reusable attachments are unchanged.
- **Saving and closing.** Desk skips unchanged PNGs and retries brief file locks on Windows. If the final save fails, the window stays open so you can retry.
- **Proxy connections.** Choose **Auto-detect · Proxy** and enter your provider’s `/v1` URL. Existing connections need no changes.

**隐私 / プライバシー / Privacy**：本机 CLI 仍会发送资料，分享 PNG 前请检查元数据。ローカル CLI でも資料はモデルの提供元に送信されます。PNG の共有前にメタデータをご確認ください。Local CLIs still send inputs to the model service. Check embedded metadata before sharing a PNG. [详细说明 / 詳細 / Details](https://github.com/Mizifelix/NovelAI-Desk/blob/v2.0.119-public.1/docs/PRIVACY.md)

### 下载・ダウンロード・Download

Windows 10 / 11 x64 · Microsoft Edge WebView2

- 升级前退出旧版并备份 / 更新前に旧版を終了しバックアップ / Close the previous version and back up: `%LOCALAPPDATA%\NovelAI Desk Public`
- 下载 / ダウンロード / Download: **NovelAI-Desk-2.0.119-public.1-win-x64.zip** · `SHA256SUMS.txt`
- 完整解压到新目录，再运行 / 新しいフォルダーに展開して実行 / Extract to a new folder and run: **NovelAI Desk.exe**
