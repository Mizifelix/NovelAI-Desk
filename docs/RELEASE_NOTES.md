# NovelAI-Shang 2.0.136-public.1

[v2.0.136-public.1](https://github.com/Mizifelix/NovelAI-Shang/releases/tag/v2.0.136-public.1) · [简体中文](#简体中文) · [日本語](#日本語) · [English](#english)

| 下载 · ダウンロード · Download | 2.0.136-public.1 |
| --- | --- |
| Windows 10 / 11 x64 · WebView2 | [`NovelAI-Shang-2.0.136-public.1-win-x64.zip`](https://github.com/Mizifelix/NovelAI-Shang/releases/download/v2.0.136-public.1/NovelAI-Shang-2.0.136-public.1-win-x64.zip) |
| Android 8.0+ · `assembleDebug` | [`NovelAI-Shang-2.0.136-public.1-android.apk`](https://github.com/Mizifelix/NovelAI-Shang/releases/download/v2.0.136-public.1/NovelAI-Shang-2.0.136-public.1-android.apk) |
| SHA-256 · ZIP + APK | [SHA256SUMS.txt](https://github.com/Mizifelix/NovelAI-Shang/releases/download/v2.0.136-public.1/SHA256SUMS.txt) |

## 简体中文

### NovelAI-Shang 工作台 · Windows + Android

- **苹果风毛玻璃与即时分块**：在「分块」末尾输入 `cat，lake,`，两种逗号或回车都能立即生成按语义着色的标签。
- **四档看图背景**：主图、灯箱和对比视图可一键切换透明格、纯白、纯黑或柔灰，方便检查抠图边缘，不改变原图。
- **万能 API 接入中心**：21 个平台预设、6 种协议选项、自定义请求头，本机服务可免 Key。按 `Alt+M` 从顶部筛选平台，模型按平台分卡显示，暂无模型的平台折叠在底部。
- **AI 命名更省 Token**：命名、整理和归档使用最长边 448 px 的 JPEG 或精简正面词，按模型降低或关闭思考预算。命名预计节省 **77–96%** 的 Token，实际取决于输入和模型；桌面端反推仍保留最长边 1024 px。
- **独立 Android APK**：手机直连所选服务，支持相册导入、AI 写词、局部重绘和图库对比。生图与云端 AI 仍需联网，分别计费。
- **延续 2.0.135 的桌面工具**：主图直涂蒙版、导演工具省点档、拖拽角色站位、大画廊挑图与漫画工坊拼页。

安装前，请核对下载文件的 SHA-256 是否与 `SHA256SUMS.txt` 中对应行一致。Windows 升级前先退出旧版，备份正在使用的数据目录，再将 ZIP 完整解压到新目录，运行 `NovelAI-Shang.exe`。

Android 8.0 及以上：安装 APK，打开「设置」配置自己的 NovelAI 账号，需要助手时再选「API 设置」。默认不保存凭据；勾选记住后会在本机明文保存。此 APK 为调试签名版，若签名不同，不能直接覆盖安装。卸载前请先导出要保留的图片。

### 桌面版上手：从主图涂改到漫画拼页

- **直接画蒙版**：按 `Alt+E` →「涂哪改哪」。主图和全屏「大画布」同步蒙版，可撤回、重做 40 步。`H` 暂时隐藏蒙版，便于对照原图。图生图或局部重绘时，点「⚡ 省点」将输出限制到 1 MP、28 步以内，退出改图后恢复原设置。
- **核对导演工具费用**：卡片显示预计点数，默认省点档（≤1 MP），也可选原图高清档（≤3 MP）。去背景另计点数，默认只存一张透明前景；需要其他结果时勾选「同时保存遮罩与辅助层」。
- **安排画面**：收藏画师卡上的「AI 填入」只追加参考资料，不自动发送；复制和填入画稿在详情页。站位画布跟随画稿比例，可叠加预览图，拖动角色标记，按住 `Shift` 精调，或选 7 种预设之一。
- **大画廊审片**：按时间、状态、画幅筛选和按日期分组。开启「极速挑图」，`←` / `→` 切图，`F` 标星，`M` 移夹，`X` 标记或取消待清，不立即删除。选两张图做 A/B 并排对比，同步缩放、平移，查看参数与提示词差异。
- **拼漫画**：用图库选图、故事分镜或连续系列进入工坊，也可按 `Ctrl+K` 搜「漫画」。从 8 套模板中选一套，拖动列表调整格序，在格内平移、缩放，添加对白、旁白或喊话。排版在本机完成，不扣生图点数，成品可导出高清 PNG 或直接存入图库。

### 可选：用手机浏览器访问电脑图库（与 APK 无关）

电脑顶栏点「手机端」开启局域网访问，保持工作台运行。扫码，或在浏览器打开所示地址并输入 6 位配对码。手机底栏切换写词、AI、图库和改图，可从相册导入；平板采用双栏，2K / 4K 桌面调整了间距和窗口尺寸。

**只在可信局域网开启。** HTTP 传输不加密，配对设备可以修改图库并使用付费额度。不要分享二维码或配对码。重置配对码会断开所有设备；停止服务或退出桌面程序即可关闭访问。普通 HTTP 下「添加到主屏幕」可能只创建快捷方式；标准 PWA 独立安装需要 HTTPS 和浏览器支持。

## 日本語

### NovelAI-Shang スタジオ · Windows + Android

- **すりガラス風の画面とタグ入力**：「ブロック」で `cat，lake,` と入力してみてください。全角・半角のコンマまたは `Enter` で、意味ごとに色分けしたタグがすぐにできます。画面は Apple 風の半透明デザインです。
- **背景は 4 種類**：プレビュー、拡大表示、比較画面で市松模様・白・黒・ライトグレーをワンタップで切り替えられます。元画像を変更せず、切り抜きの縁を確認できます。
- **API 接続を一元管理**：21 種類のプリセットと 6 通りのプロトコル設定を用意。追加ヘッダーも指定でき、ローカル接続ではキーを省略できます。`Alt+M` で上部のボタンから接続先を絞り込むと、モデルがカードごとにまとまります。モデルがない接続先は下部に折りたたまれます。
- **AI 命名のトークンを節約**：命名・整理・振り分けには長辺 448 px 以下の JPEG または絞り込んだ正のタグを使い、対応モデルでは推論を抑えます。命名時の削減幅は推定 **77–96%** で、画像やモデルによって異なります。PC で画像からプロンプトを作る場合は従来どおり長辺 1024 px まで使います。
- **Android 単体版**：端末の写真の取り込み、AI でのプロンプト作成、部分修正、画像比較に対応。画像生成とクラウド AI には通信が必要で、料金は別々にかかります。
- **2.0.135 の PC 版機能も引き続き利用可能**：プレビューでのマスク描画、ディレクターツールの節約設定、キャラのドラッグ配置、大型ギャラリーでの選別、漫画のコマ割り。

Windows 版は、旧版を終了して使用中のデータフォルダーをバックアップし、ZIP を新しいフォルダーに展開して `NovelAI-Shang.exe` を起動します。インストール前に、ダウンロードしたファイルの SHA-256 と `SHA256SUMS.txt` の該当行を照合してください。

Android 8.0 以降で APK をインストールし、「設定」で NovelAI に接続します。アシスタントを使う場合は「API 設定」も開きます。認証情報は通常メモリ内にのみ保持され、保存を選ぶと端末に平文で残ります。APK はデバッグ署名版です。署名が異なると上書きできないため、アンインストール前に必要な画像を書き出してください。

### Windows 版の使い方：プレビューでの部分修正から漫画の作成まで

初回は右上の「简体中文」から **日本語** を選びます。

- **マスクを直接描く**：`Alt+E` →「塗った部分を修正」で、プレビューと全画面のどちらからでも同じマスクを編集できます。最大 40 回の取り消し・やり直しができ、`H` で元画像と見比べられます。画像から生成・部分修正では、出力を一時的に 1 MP・28 ステップ以内に制限できます。編集を終了すると元の設定に戻ります。
- **費用を確認する**：ディレクターツールのカードに見積もりが表示されます。初期設定は 1 MP 以下で、高画質を選ぶと上限は 3 MP です。背景除去は別料金です。通常は背景を透過した画像を 1 枚だけ保存し、必要に応じてマスクと補助レイヤーも保存できます。
- **画風と配置を決める**：作家タグのお気に入りカードから AI に資料を追加できます。自動送信はしません。コピーと下書きへの入力は詳細画面から行えます。下書きと同じ縦横比のキャンバスにプレビューを重ね、キャラの目印をドラッグします。`Shift` で微調整でき、7 種類の配置も選べます。
- **画像を選ぶ**：大型ギャラリーで日付や状態、画像の向きで絞り込み、日付別に表示できます。選別モードでは `←` / `→` で移動、`F` でお気に入り、`M` でフォルダー移動、`X` で削除候補の指定・解除ができます。その場では削除されません。A/B 比較では 2 枚の拡大・移動が連動し、設定とプロンプトの違いを確認できます。
- **漫画を作る**：ギャラリーの選択画像や絵コンテ、連続生成の結果から、または `Ctrl+K` から開きます。8 種類のテンプレートを使い、一覧でコマをドラッグして順序を変更。コマ内の位置と倍率を調整し、セリフ、ナレーション、叫び声を追加できます。ページは端末上で作成するため、生成ポイントは不要です。高解像度 PNG に書き出すか、ギャラリーに保存できます。

### PC のギャラリーにブラウザーで接続する場合（APK とは別の機能）

PC の上部バーから LAN 接続を有効にし、アプリを起動したままにします。QR コードを読み取るか、表示されたアドレスを開いて 6 桁のコードを入力します。スマートフォンでは下部の 4 タブでプロンプト、AI、ギャラリー、画像編集を切り替え、写真を取り込めます。タブレットは 2 ペイン表示で、2K / 4K のデスクトップでは余白とウィンドウの大きさを調整しました。

**信頼できる LAN 内でのみお使いください。** HTTP 通信は暗号化されず、接続した端末はギャラリーの変更や有料枠の利用ができます。QR コードやペアリングコードは共有しないでください。コードをリセットすると全端末の接続が解除されます。使用後は PC でサービスを停止するかアプリを終了してください。HTTP ではホーム画面にショートカットしか追加できない場合があります。PWA の単独インストールには HTTPS と対応ブラウザーが必要です。

## English

### NovelAI-Shang Studio · Windows + Android

- **Frosted glass and instant tags.** In Blocks, try `cat，lake,`. Both comma styles and `Enter` instantly create color-coded tags in the Apple-inspired interface.
- **Four preview backgrounds.** Switch between checkerboard, white, black and soft gray in the preview, lightbox or comparison view. Check cutout edges without changing the image.
- **One API hub.** Choose from 21 provider presets and six protocol options. Add custom headers or use a local server without a key. Press `Alt+M` to filter by provider and browse grouped cards; empty providers collapse at the bottom.
- **Lower token use.** Naming, sorting and filing use JPEGs up to 448 px on the long edge or concise positive tags, with less or no reasoning where supported. Estimated token savings for naming are **77–96%**, depending on inputs and model. Desktop image-to-prompt analysis still uses up to 1024 px.
- **Standalone Android APK.** Import photos, write prompts with AI, inpaint and compare images on your phone. Generation and cloud AI still require a network connection and are billed separately.
- **Desktop tools from 2.0.135.** Paint masks on the preview, choose a lower-cost Director Tools preset, drag character markers, review the large gallery and lay out a comic page.

On Windows, close the previous version and back up your active data folder. Extract the ZIP to a new folder and run `NovelAI-Shang.exe`. Before installing either package, compare its SHA-256 with the matching line in `SHA256SUMS.txt`.

Android 8.0 or later: install the APK and open **Settings** to connect NovelAI. Use **API settings** if you want an assistant. Credentials stay in memory unless you opt to save them in plain text. This APK is debug-signed. A different signature prevents an in-place update, so export images before uninstalling.

### Windows walkthrough: from inpainting to a finished comic page

Choose **English** from the **简体中文** menu at the top right.

- **Paint on the preview.** Press `Alt+E` → **Edit a region**. The preview and full-screen canvas share one mask. Undo or redo up to 40 edits and press `H` to check the original. For Img2Img and Inpaint, you can cap output at 1 MP and 28 steps. Leaving edit mode restores the previous settings.
- **Check costs.** Director Tools display estimates on each card. The default caps the image at 1 MP; the higher-resolution option allows up to 3 MP. Background removal costs extra. It saves one transparent cutout by default, with an option to keep the mask and auxiliary layer too.
- **Plan the composition.** Add references from a saved artist card to the assistant without sending a message. Open the details to copy or apply prompts to the draft. Overlay the preview on a canvas matching the draft’s aspect ratio, drag character markers and hold `Shift` for fine adjustments. Seven preset layouts are available.
- **Review images.** Filter the large gallery by time or status and orientation, then group by date. In review mode, use `←` / `→` to browse, `F` to toggle a star, `M` to move and `X` to mark or unmark a reject without deleting it. Compare two images side by side with linked zoom and pan, generation settings and highlighted prompt differences.
- **Compose a page.** Start from gallery picks, a storyboard, a generated series or `Ctrl+K`. Choose from eight templates. Drag rows to reorder panels, pan and zoom within a panel, then add speech bubbles, narration boxes or bursts. Composing the page locally uses no generation credits. Export a high-resolution PNG or save it to the gallery.

### Optional browser access to the PC gallery (separate from the APK)

Enable LAN access from the top bar on the PC and leave NovelAI-Shang running. Scan the QR code, or open the displayed address and enter the six-digit code. Phones support photo import and provide four bottom tabs for prompts, AI, the gallery and editing. Tablets use two panes. Spacing and dialog sizes adjust for 2K and 4K desktops.

**Use only on a trusted LAN.** HTTP traffic is unencrypted. Paired devices can change the gallery and spend credits. Do not share the QR code or pairing code. Resetting the code disconnects all devices. Stop the service or quit NovelAI-Shang to close access. Over HTTP, adding to the home screen may create only a shortcut. Standalone PWA installation requires HTTPS and a compatible browser.

**隐私 / プライバシー / Privacy**：本机 CLI 仍会发送资料，分享 PNG 前请检查元数据。ローカル CLI でも資料はモデルの提供元に送信されます。PNG の共有前にメタデータをご確認ください。Local CLIs still send inputs to the model service. Check embedded metadata before sharing a PNG. [详细说明 / 詳細 / Details](https://github.com/Mizifelix/NovelAI-Shang/blob/v2.0.136-public.1/docs/PRIVACY.md)
