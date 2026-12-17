# 2.0.118-public.1

## 简体中文

- **两种 Google 连接**：选「＋ 连接 Google Gemini」使用 API，或通过已登录的 `agy` CLI 选择「本机 Antigravity · Google 订阅」。Gemini 自动识别常见地址，遇到 400/422 参数错误可调整参数重试；Antigravity 显示读图进度与思考摘要。
- **按角色改图**：「完整改图」可勾选参考角色，在「只换动作（保当前角色）」和「替换当前角色」之间逐个或批量切换。「AI 附例图」控制新引用是否带图。改进机位切换和角色编号识别，Token 仅作计数参考。
- **任务与点数**：新建对话移到发送旁。任务灰点表示等待，绿点表示生图。切图时运行中的任务显示自己的模型，修复自动生图误报超出已确认点数的问题。
- **单 PNG 图库**：提示词、生成参数、AI 版本和谱系随图片保存。先备份，再到文件夹管理点「清理图库多余 JSON」，仅删除核验通过的旧伴随文件。右键图片可在资源管理器中选中它。

## 日本語

初回は画面右上の「简体中文」から **日本語** を選択してください。

- Google Gemini API に加え、ログイン済みの `agy` CLI を通じて Google サブスクリプションで Antigravity を利用できます。
- 参考画像からポーズだけを取り入れるか、人物ごと置き換えるかをキャラクター別に選べます。新しい参考資料に作例画像を付けるかどうかも切り替えられます。
- 新しい会話は送信ボタンの隣から開始できます。灰色の点は応答待ち、緑色は画像生成中です。自動生成時にポイント上限の超過を誤って知らせる問題を修正しました。
- プロンプトや生成設定、AI 編集版、画像の系統を 1 枚の PNG に保存します。バックアップ後にフォルダー管理から、照合できた旧 JSON ファイルだけを削除できます。画像を右クリックするとエクスプローラーで選択できます。

## English

Choose **English** from the **简体中文** menu at the top right. The app remembers your choice.

- Connect to the Google Gemini API or use your Google subscription through a signed-in Antigravity CLI (`agy`).
- Borrow a pose without changing the current character, or replace the character. Apply either choice individually or in bulk, and decide whether new references include example images.
- Start a chat next to Send. A gray dot means the task is waiting for AI; green means NovelAI is generating. Fixed false point-limit warnings after automatic prompt edits.
- Each gallery PNG carries its prompts, settings, AI edits and lineage. Back up first, then use folder management to remove verified legacy JSON sidecars. Right-click an image to select it in File Explorer.

**隐私 / プライバシー / Privacy**：本机 CLI 仍会发送资料，分享 PNG 前请检查元数据。ローカル CLI でも資料はモデルの提供元に送信されます。PNG の共有前にメタデータをご確認ください。Local CLIs still send inputs to the model service. Check embedded metadata before sharing a PNG. [详细说明 / 詳細 / Details](https://github.com/Mizifelix/NovelAI-Desk/blob/v2.0.118-public.1/docs/PRIVACY.md)

### 下载・ダウンロード・Download

Windows 10 / 11 x64 · Microsoft Edge WebView2

- 升级前退出旧版并备份 / 更新前に旧版を終了しバックアップ / Close the previous version and back up: `%LOCALAPPDATA%\NovelAI Desk Public`
- 下载 / ダウンロード / Download: **NovelAI-Desk-2.0.118-public.1-win-x64.zip** · `SHA256SUMS.txt`
- 完整解压到新目录，再运行 / 新しいフォルダーに展開して実行 / Extract to a new folder and run: **NovelAI Desk.exe**
