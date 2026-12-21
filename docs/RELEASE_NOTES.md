# 2.0.129-public.1

[Windows x64 · v2.0.129-public.1](https://github.com/Mizifelix/NovelAI-Desk/releases/tag/v2.0.129-public.1) · [ZIP](https://github.com/Mizifelix/NovelAI-Desk/releases/download/v2.0.129-public.1/NovelAI-Desk-2.0.129-public.1-win-x64.zip) · [SHA256SUMS.txt](https://github.com/Mizifelix/NovelAI-Desk/releases/download/v2.0.129-public.1/SHA256SUMS.txt)

## 简体中文

本版让你在 Studio 里逐块修改提示词，对着预览图调权，不用打开大窗。首页演示使用脚本绘制的橘猫与湖景，在空白工作台离线录制。

- **文本 / 分块**：卡片显示权重徽标和可用的中文简译。点卡片打开操作条，通过「联想换词」查找中英 Tag，双击直接改词，末尾输入后回车成块。按住 `Ctrl` 点选多块，`Ctrl+↑/↓` 每次调权 0.1。「定位文本」选中对应原文。
- **单框原位放大**：按 `Alt+Z` 放大或还原当前框，不挡住预览、图库或 AI 助手。选「宽框」让正负面上下排；选「并排」后拖中线调宽度比例。拖底边调高，双击拖柄复位。
- **本机记忆**：重启后恢复视图、排版、高度、比例和放大的框。`Ctrl+K` 新增四项命令，可切换视图、排版、原位放大或重置布局。「？速览」增加操作指引。
- **Windows release**：离线测试中主页面 Chrome 子进程限时调整为 180 秒，其余为 120 秒，不增加虚拟时间预算。

**一并包含的 2.0.120–2.0.128 功能**

- **参考图与收藏**：`Alt+R` 打开「当前生效 / 画师串 / ★ 参考收藏 / ☆ 图库收藏 / 最近用过」五个页签。星标图片会把例图、画面和角色提示词存入「画师串 → 我的收藏」。取消星标不会删除画师串。
- **改图与放大**：`Alt+E` 可用图生图或局部重绘。用画笔或矩形涂蒙版，按 `H` 对照原图。六项导演工具包括去背景、换表情（23 种）、智能上色、提取线稿、转草图、去文字与杂物。独立放大仅提供 2×，确认前查看实际尺寸与费用。
- **角色与提示词**：V4.5 / V5 可用 5×5 网格安排角色。`Tab` 接受 Tag 联想，`Ctrl+↑/↓` 按 0.1 调权。随机混搭 2.0 可加入自己的图、逐槽锁定、调权或重抽，保存时可选封面。
- **连续出图与小说生图**：「生图带参考」默认关闭，不继承画稿参考；启用后可选上一张或首图。「AI 审核」默认关闭，开启后先给建议，也可设自动重画 1–3 次。审核消耗模型额度，重画另计生图点数。「终止任务」不能撤回已发送的请求。
- **工作台与公开版**：普通和简洁模式共用单行工具栏、`Ctrl+K` 快速命令和「？速览」分步引导。加强按钮对比，补充改图与参考冲突提示。整段粘贴的两个附加标签框默认留空。仓库自有代码与文档统一采用 MIT 许可证，第三方许可不变。

## 日本語

初回は画面右上の「简体中文」から **日本語** を選択してください。Studio ではプレビューを見ながらタグごとに重みを調整できます。デモはスクリプトで描いた茶トラ猫と湖の風景を使い、空の作業環境でオフライン収録しました。

- **テキスト / ブロック**：タグには重みのバッジや、辞書にあれば中国語の訳が表示されます。クリックで操作バーを開き、「候補から変更」で英語か中国語で検索します。ダブルクリックで直接編集、末尾に入力して Enter で追加。`Ctrl` を押しながら複数選び、`Ctrl+↑/↓` で重みを 0.1 ずつ変更できます。「テキストへ」で元の箇所を確認できます。
- **その場で拡大**：`Alt+Z` で入力欄を広げてもプレビュー、ギャラリー、AI アシスタントは隠れません。もう一度押すと元に戻ります。「全幅」で上下に並べ、「横並び」では中央の境界で幅の比率を調整できます。下端で高さを変え、境界をダブルクリックすると元に戻ります。
- **表示設定を保存**：表示形式、配置、高さ、幅の比率、拡大中の欄を次回起動時に復元します。`Ctrl+K` に表示切り替え、配置切り替え、拡大・復元、レイアウトのリセットを追加しました。「？ガイド」でも手順を確認できます。
- **Windows release**：オフラインテストでの Chrome の制限時間は、メイン画面が 180 秒、その他が 120 秒です。仮想時間の設定は変えていません。

**同梱の機能（2.0.120～2.0.128）**

- **参照画像とお気に入り**：`Alt+R` で「適用中 / 作家タグ / ★ 参照お気に入り / ☆ ギャラリー / 履歴」の 5 タブを開けます。画像に星を付けると、作例と画面・キャラクターのプロンプトが「作家タグ」→「お気に入り」に保存されます。星を外しても登録内容は残ります。
- **画像編集**：`Alt+E` で「画像から生成」か「部分修正」を選択。ブラシや矩形でマスクを塗り、`H` で元画像と見比べられます。ディレクターツールは背景除去、表情変更（23 種類）、自動着色、線画抽出、スケッチ化、文字や不要物の除去の 6 種類です。単独の拡大は 2× のみ。送信前に実際のサイズと見積もりを確認してください。
- **配置とプロンプト**：V4.5 / V5 では 5×5 のマスでキャラクターの位置を指定できます。タグ候補は `Tab` で確定、重みは `Ctrl+↑/↓` で 0.1 ずつ調整します。ランダムミックス 2.0 は手持ちの画像も使えます。枠ごとに固定、重みの変更、引き直しができ、表紙も選べます。
- **連続生成と小説挿絵**：「参照付き生成」と「AIレビュー」は初期状態ではオフです。下書きの参照画像は引き継がず、必要に応じて直前の結果か最初の画像を選びます。レビューは提案のみが既定で、自動で描き直す回数を 1～3 回に設定できます。レビューには AI の利用枠、描き直しには別途生成ポイントを使います。「タスクを停止」でも送信済みのリクエストは取り消せません。
- **画面とライセンス**：通常表示と簡易表示で 1 行のツールバー、`Ctrl+K` のクイックコマンド、手順ガイドを利用できます。ボタンのコントラストを高め、参照画像と画像編集の併用時に注意を表示します。一括貼り付けの追加タグ欄はどちらも空欄です。リポジトリ独自のコードと文書は MIT に統一し、第三者のライセンスは変更していません。

## English

Choose **English** from the **简体中文** menu at the top right. In Studio, adjust individual tags while keeping the image in view. The offline tour uses a fresh workspace and illustrations of a ginger cat and a lake drawn by the recording script.

- **Text and Blocks.** Cards show weight badges and Chinese glosses where available. Click a card for actions, open **Suggestions** to search in English or Chinese, or double-click to edit. Type at the end and press Enter to add a block. `Ctrl`-click multiple blocks and use `Ctrl+↑/↓` to change their weights by 0.1. **Locate text** selects the original tag.
- **Expand in place.** Press `Alt+Z` to expand or restore one field without covering the preview, gallery or AI assistant. **Wide** stacks the fields. In **Side by side**, drag the center divider to adjust the split. Drag the bottom edge to change height. Double-click a handle to reset it.
- **Local preferences.** Desk restores the view, layout, heights, splits and expanded field on restart. Four new `Ctrl+K` commands switch views, change layouts, expand or restore a field, and reset the layout. **? Tour** walks you through the new controls.
- **Windows release.** Offline tests now allow Chrome up to 180 seconds for the main page and 120 seconds for other checks. The virtual time budgets are unchanged.

**Also included from 2.0.120–2.0.128**

- **References and favorites.** `Alt+R` opens five tabs: Active, Artist mix, ★ Saved refs, ☆ Gallery and Recent. Starring an image saves its preview, scene prompts and character prompts in **Artist mix → My favorites**. Removing the star keeps the saved entry.
- **Image editing.** Press `Alt+E` for Img2Img or Inpaint. Paint a mask with the brush or rectangle and press `H` to compare. The six Director Tools remove backgrounds, change expressions (23 choices), colorize, extract line art, make sketches or remove text and clutter. Standalone upscaling is 2× only. Check the actual dimensions and estimate before submitting.
- **Characters and prompts.** Place characters on a 5×5 grid with V4.5 or V5. Accept Tag hints with `Tab` and adjust weights by 0.1 with `Ctrl+↑/↓`. Random mix 2.0 accepts your own images. Lock, adjust or reroll individual slots, then choose a cover.
- **Sequence and Novel.** Both **Use references** and **AI review** start off. A run ignores draft references. You can choose the previous result or starting image instead. Review gives suggestions by default or can redraw up to three times. Reviews use model quota; redraws incur generation costs. **Stop task** cannot recall submitted requests.
- **Workspace and license.** The standard layout and Simple mode share single-row toolbars, `Ctrl+K` quick commands and a guided tour. Buttons have stronger contrast, and a warning flags conflicts between references and edits. Both extra tag fields in the paste dialog start empty. All original code and documentation in the repository now use MIT. Third-party licenses remain unchanged.

**隐私 / プライバシー / Privacy**：本机 CLI 仍会发送资料，分享 PNG 前请检查元数据。ローカル CLI でも資料はモデルの提供元に送信されます。PNG の共有前にメタデータをご確認ください。Local CLIs still send inputs to the model service. Check embedded metadata before sharing a PNG. [详细说明 / 詳細 / Details](https://github.com/Mizifelix/NovelAI-Desk/blob/v2.0.129-public.1/docs/PRIVACY.md)

### 下载・ダウンロード・Download

Windows 10 / 11 x64 · Microsoft Edge WebView2

- 升级前退出旧版并备份 / 更新前に旧版を終了しバックアップ / Close the previous version and back up: `%LOCALAPPDATA%\NovelAI Desk Public`
- 下载 / ダウンロード / Download: **[NovelAI-Desk-2.0.129-public.1-win-x64.zip](https://github.com/Mizifelix/NovelAI-Desk/releases/download/v2.0.129-public.1/NovelAI-Desk-2.0.129-public.1-win-x64.zip)** · [SHA256SUMS.txt](https://github.com/Mizifelix/NovelAI-Desk/releases/download/v2.0.129-public.1/SHA256SUMS.txt)
- 完整解压到新目录，再运行 / 新しいフォルダーに展開して実行 / Extract to a new folder and run: **NovelAI Desk.exe**
