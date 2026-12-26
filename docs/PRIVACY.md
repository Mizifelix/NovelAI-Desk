# 数据与隐私

[首页](../README.md) · [操作说明](GETTING_STARTED.md)

**2.0.136-public.1** · [简体中文](#网络请求) · [日本語](#日本語) · [English](#english)

**提交前先分清接收方。** 使用改图、导演工具、放大或精确参考时，所选图片会发给 NovelAI。AI 读图写词、成品审核和图片归档使用各自选择的模型服务。只想本地整理时，请检查自动生成、审核、命名及归档开关。

## 发布内容

Windows 便携包包含 `NovelAI-Shang.exe`、源码、说明和第三方许可。Android 版为独立 APK。两端使用各自的运行数据，不会自动互传账号或图库。

**Windows 数据目录**：新安装默认使用 `%LOCALAPPDATA%\NovelAI-Shang Public`。如果只有旧目录 `%LOCALAPPDATA%\NovelAI Desk Public`，仍沿用旧目录。两者都在时优先使用新目录，不自动合并。启动时可用 `--data-dir` 指定其他目录。升级前退出程序并备份实际使用的目录。

**Android 独立版**：APK 直接连接所选服务，不使用电脑端的配对码、账号或密钥。图库保存在应用内，清除应用数据或卸载前请先把需要的图片存入相册。凭据默认只在内存中使用；勾选「在此设备上记住凭据」后，账号令牌、助手密钥或自定义请求头会按各自设置明文写入 WebView 的 `localStorage`。仅在可信设备上启用。应用为调试签名版，签名不同时不能覆盖安装。

以下本机界面、目录与 DPAPI 说明适用于 Windows 版。

## 本机界面如何加载

为避免页面过大导致 WebView2 白屏，程序启动时在 `127.0.0.1` 上临时分配端口，通过 HTTP 加载内置界面。它不监听局域网地址，不提供图库或数据目录浏览，退出时关闭。打包版不再从程序旁的源码目录替换界面。

**可选的手机局域网访问**是另一项服务，默认关闭，需在电脑上手动开启。HTTP 不加密，配对后的浏览器用会话 Cookie 访问工作台，可查看、修改或删除图库图片，也可使用付费额度。仅在可信局域网使用，不要分享二维码或 6 位配对码。账号和密钥在电脑上管理。重置配对码会撤销全部配对；停止服务或退出桌面程序会关闭访问。

## 本机保存

- 账户连接信息，凭据使用 Windows DPAPI 保护。
- 图库数据库、含生成参数的 PNG、缩略图和本地删除记录。旧图库可能仍有同名 JSON 伴随文件。
- 提示词、原图与 AI 编辑版、预设、词块和分镜。
- AI 对话、请求状态、回复和任务关联。各图对话仍分开。流式进度在内存中更新，请求开始和结束时仍会保存状态。对话历史不再保存仅本轮使用的图片和当前图片的完整 Base64 数据，仍可保留缩略图或附件说明。此变化不影响图库原图，也不改变发送给模型的内容。连续出图和小说生图会保存分镜、已完成进度和续跑所需的画稿及设置。
- 助手的对话模式和最近 5 套 AI 设置。快切记录只存连接及账号标识、模型、运行模式、思考强度和速度，不另存 API Key、登录令牌或指令。
- 界面设置、自动生图开关和词表缓存。「AI 附例图」默认开启，选择保存在公开版的本机数据库中，重启后仍有效。
- 「参考图」五个页签（当前生效、画师串、参考收藏、图库收藏、最近用过）会显示本机素材。导入的参考图以重新编码的副本保存。移除参考收藏或最近记录不删除原图，也不保证删除其他画稿仍可使用的参考素材。
- 主预览或大画廊标星会尝试将归档的画面和角色正负面、画师串摘要及可用例图保存至「画师串 → 我的收藏」。右键「存入画师串（完整信息）」也会保存这些信息。**取消星标不会删除已保存的画师串。**
- **Studio 分块与布局**：程序把文本/分块视图、并排/宽框、高度档、各组自定义高度和分栏比例、放大的框记在本机数据库的 `prompt_preferences` 中，供下次启动恢复。界面也在当前 WebView 的 `localStorage` 中保存这些设置。此偏好记录不含提示词正文或选区。切换视图和拖动调整布局不调用模型；改词和调权会修改画稿，提交时请检查实际发送内容。
- Tag 联想在本机使用内置词典、收藏及最近最多 200 张图库图片的提示词；随机混搭 2.0 可在本机从所选图片提取已有画风词或整段正面词。查看建议、微调权重或抽取组合本身不调用模型，填入的词会随之后的请求发送。共享屏幕前请检查联想列表和收藏封面。
- 简洁模式不会减少实际提交的字段。`Ctrl+K` 打开快速命令面板只用于搜索，执行命令与点击对应按钮的发送范围相同。

## 分享图片前检查 PNG

图库 PNG 除画面外，还可包含标准生成信息（正负面提示词、角色、种子、模型和参数）及 工作台快照（原始信息、画稿、AI 编辑版、上级图片标识和谱系名称等）。即使你只在编辑器里看到一个版本，另一个版本也可能留在文件里。导入的图片还可能保留原有的其他元数据。**删除同名 JSON 不会清除 PNG 里的信息。** 只想分享画面时，另存一份不带元数据的副本，核对后再发送。

新图库不再为图片另写同名 JSON。编辑、改名或移动旧图也可能将可核验的伴随文件合入 PNG。「清理图库多余 JSON」只处理图库记录对应的文件，按需补写 PNG 并回读核对后才删除旧 JSON；遇到身份不明、数据冲突或文件损坏会跳过。清理前请先备份整个数据目录。单张 PNG 不能替代包含会话、预设及图库数据库的完整备份。

## 网络请求

| 操作 | 发送内容与目标 |
| --- | --- |
| 账户查询与图片生成 | NovelAI：账户请求、生成提示词、模型及参数。启用手动 5×5 站位时包含角色坐标；使用精确参考时还包括启用的去重参考图及类型、强度等参数。 |
| 改图：图生图、局部重绘 | NovelAI：生成请求另含按输出尺寸处理的整张底图、强度和噪声等参数。局部重绘还传蒙版和未涂抹区域的保留设置。开启的精确参考也会参与；不想附带请先暂停。**蒙版标的是要重画的区域，不是隐私遮挡。** |
| 导演工具 | NovelAI：底图副本、实际送图尺寸和所选操作（去背景、换表情、智能上色、提取线稿、转草图、去文字与杂物）。上色与换表情另含档位及补充词，换表情还含所选表情。不附带画稿精确参考。 |
| 独立 2× 放大 | NovelAI：所选图片重新编码的副本及放大处理参数。超过尺寸上限时需确认等比适配。不会把旧蒙版、精确参考或整套画稿提示词作为放大参数。 |
| AI 审核 | 所选看图模型：成品图的去元数据副本、本轮目标和按发送过滤设置处理的画面及角色提示词、角色编号和名称，不附对话历史。开启对比时，如有可用的上一张或原图，还会附上其去元数据副本。对比图不会因此成为 NovelAI 生成参考。 |
| 提示词模式、纯净对话模式 | 所选 AI 服务：本次指令、同模式的相关历史、当前画稿和选定的参考资料。 |
| 连续出图、小说生图 | 所选 API、本机 Codex 或本机 Antigravity：故事、正文、分镜、角色及画稿信息。看图模型默认还接收可用的起点图或最近成图的去元数据副本；可取消「AI 读图」。规划和逐镜写词消耗模型额度，图片另由 NovelAI 生成。 |
| 反推研究与自动迭代 | 所选看图模型：目标图、试图、研究目标、相关提示词、候选画师串、所选例图及评分反馈。L1 不自动检索；L2、L3 可查 QuickTag 非 V4.5 目录和社区，可单独关闭受限分类画风。研究图不上传到法典。关闭检索不会关闭模型请求。 |
| 画师串与引用资料卡 | 浏览目录、读取例图或补全旧收藏时会访问对应站点。在本机对照公开词条，不上传收藏库。加入资料卡不自动调用模型；发送时会提交所选文字和保留的例图。网站直填使用压缩、去元数据的例图副本。 |
| AI 图片参考与附件 | 所选 AI 服务：启用的图片或附件 |
| AI 看图命名、整理及角色归档 | 所选 AI 服务：最长边 448 px 的 JPEG 副本及相关识别上下文；这不会遮挡可见的个人信息 |
| 分镜核心识别 | 所选 AI 服务：对应图片的像素内容及相关识别上下文 |
| 按提示词命名 | 所选 AI 服务：场景及角色的精简正面词、可用的角色名，不发送负面词 |
| 生成后后台归档 | 开关启用后，使用命名区捕获的配置发送新图进行主要角色识别 |
| AI 填入后生图 | 开关启用后，使用填入后的提示词向 NovelAI 发起生成请求 |
| 服务登录 | 对应服务的授权页面或接口 |
| 首次 Token 词表下载 | 从 NovelAI 公开地址下载词表，并校验大小与 SHA256 |

自定义接口与代理按配置转发请求。自定义请求头也会发给配置的服务，包括连接测试；不要在不可信的连接中填写敏感信息。**「∞ 无限迭代」不设累计费用上限。** 切图、最小化或退出研究页不会停止任务；点「停止当前任务」或退出软件可停止后续提交。已发送的请求仍可能计费。

**连续出图和小说生图**不继承画稿手动参考、底图或蒙版。「生图带参考」与「AI 读图」独立，默认关闭。前者开启时才会将上一张成图或起点首图的去元数据副本作为额外参考发给 NovelAI，每次预计加 5 点。只关掉它，不会阻止所选 AI 看图写词。

**「AI 审核」默认关闭**，普通、简洁、连续出图和小说生图共用开关。开启后默认仅给建议，默认允许对比，可在设置中关闭对比。审核消耗所选模型额度。选择「重画 1 张」或开启自动重画（上限 1–3 次）会将优化后的生成请求再次提交给 NovelAI，另计生图点数。新结果也可能再送审。收起面板、换图或换模型不会停止后台规划；可点「终止任务」停止后续处理，「继续剩余」需重新确认未完成部分的费用。

**文件处理不等于隐私遮挡。** 改图底图、导演工具和放大使用重新编码的副本，适配尺寸不改原图。结果快照不重复保存底图、蒙版和精确参考的请求像素，但可能含提示词、参数和来源标识。重新编码不能遮住画面里的姓名、地址或其他可见内容；请在选图前另做脱敏副本。

## 纯净对话仍会发送画稿

「纯净」指不附加默认写词规则、自定义系统提示词、技能、自动清旧冲突或视角规则，仍要求按栏返回。它不是隐私模式：当前画面和角色正负面、锁定状态、引用资料卡及选择的附件仍可能发送给模型。按设置执行四区发送过滤和回填，回复仍会自动填入画稿。若已开启「AI 填入后生图」，成功填入后还会向 NovelAI 提交生成请求。

## Google Gemini API 与本机 Antigravity

- **Google Gemini API**：测试连接和读取模型列表会使用该连接的密钥。自动识别官方地址或密钥不等于验证了自定义接口。已有自定义地址可能保留，确认可信后再测试或保存。HTTP 400/422 参数错误可能触发多次请求，按顺序放宽结构约束、去掉可选思考参数或改用 JSON 对象格式。识别为鉴权或额度错误时不这样重试。
- **本机 Antigravity**：NovelAI-Shang 调用另行安装并登录的 `agy` CLI，使用 Google 订阅额度。**本机运行的是 CLI，不是离线模型。** 对话、画稿、选定资料和附件会按功能交给模型服务；看图请求中还可能含临时文件路径。使用前请核对发送内容。
- NovelAI-Shang 为这次调用创建临时目录，写入设置、输出格式和所需附图，结束后清理。无图时禁用 `read_file`，有图时为临时目录及本次附图设置读取权限，禁止访问工作区外路径，并禁用写文件、命令及网页工具。这不妨碍 CLI 连接模型服务。停止本机任务无法撤回已送达的内容。

## 本机 Codex 不等于离线推理

使用单独安装并登录的 Codex CLI。客户端为请求创建独立的临时会话，按需在临时目录写入提示词、图片和结果，结束后清理。资料随请求提供，客户端要求模型不调用工具或读取代码工作区。不会接续已有的 Codex 对话，但会按所选功能把上表中的资料交给模型服务，包括助手本轮需要的 NovelAI-Shang 对话上下文。

模型调用不再有 180 秒硬超时。停止研究、停止分镜规划或退出时客户端会回收对应的 CLI 子进程，不能撤回服务端已收到的资料。Codex 用量不计入 NovelAI 点数上限。

## 图片信息与引用资料

从主图、图库或画师串拖入助手时，有词的图片会生成引用资料卡。图库图使用已保存的提示词版本，默认在原图可用时附去元数据的压缩例图。「AI 附例图 · 关」只影响新加入的画师串、法典和拖图资料卡，仍会加入所选文字；已有附件不会被移除，无词图片仍作看图附件。拖入不自动发送，发前可移除例图。

从文件夹拖入助手时，在本机解析 PNG Comment、WebP EXIF、隐写信息和 工作台快照。查看资料不提交模型请求。发送前请逐张检查：

| 模式 | 该附件会发送什么 |
| --- | --- |
| 仅图片信息（默认） | 画面与各角色正负面、已有生成参数和尺寸。不发送原图、整份快照、原始 EXIF、本地路径或锁定标记。 |
| 信息＋净图 | 上述文字加重新编码的 RGB 视觉副本。去除原元数据和透明通道隐写，不会遮挡画面中可见的个人信息。 |
| 普通附件 | 发送原图，文件内可能含未过滤的元数据。未识别出生成信息的图片也按普通附件处理。 |

带信息图片仅用于本轮。对话的附件记录只保留模式回执，不在后续请求中重复附上原图或提取的资料。手写指令、模型回复和已填入画稿的内容仍可能进入后续上下文。普通附件和网站引用卡并不都遵循这项单轮规则。

图库、网站或收藏的引用资料与手写指令分开，不自动写入指令库。发送副本中的画面、角色正负面按四区和角色专属设置过滤；本地收藏不变。文字过滤不能清除原文件元数据或图中可见内容。需要时请移除例图，并核对「查看过滤后发送内容」。

## 词表缓存

词表地址、大小和 SHA256 见 [SOURCES.json](../source/ui/tokenizers/SOURCES.json)。模型词表按需下载并校验，缓存位于默认数据目录的 `cache/tokenizers` 子目录，不随 `--data-dir` 改变。

缓存建立后，该词表用于本地 Token 计数。

## 备份与反馈

完成任务并关闭客户端后备份整个数据目录。账户凭据与 Windows 用户环境关联。

反馈可提供版本、Windows 版本、操作步骤和错误文本；上传前移除凭据、个人路径、会话和私人图片内容。

## 授权

[版权说明](../COPYRIGHT.md) · [第三方许可](../THIRD_PARTY_NOTICES.md)

## 新增连接与公开词条

中转站的模型列表和接口能力查询发往所配置的中转站地址并携带该连接的凭据；推理只在用户发起相应功能时提交。法典图鉴窗口访问 quicktagcloud.com，词条与例图来自该站可访问的资源。

## 日本語

- **Windows の保存先**：新規インストールでは `%LOCALAPPDATA%\NovelAI-Shang Public` を使います。旧フォルダー `%LOCALAPPDATA%\NovelAI Desk Public` しかない場合はそのまま使用します。更新前に使用中のフォルダーをバックアップしてください。
- **Android 単体版**：PC と別のギャラリーを使用し、選択したサービスに直接接続します。アンインストール前に画像を書き出してください。認証情報は既定ではメモリ内でのみ使用し、保存を選ぶとトークンやキー、追加ヘッダーが端末に平文で残ります。追加ヘッダーは接続テストでも送信されます。
- **スマートフォンからの接続**：通常の画面は PC 内の `127.0.0.1` から読み込みます。別の LAN 接続サービスは PC で手動で有効にするまで停止しています。HTTP 通信は暗号化されません。ペアリング後のブラウザーはセッション Cookie を使い、ギャラリーの閲覧・変更・削除や有料枠の利用ができます。信頼できる LAN 内だけで使い、QR コードや 6 桁のコードを共有しないでください。アカウントとキーは PC で管理します。コードのリセットで全端末のペアリングが解除されます。使用後はサービスを停止するかアプリを終了してください。
- **Studio の表示設定**：テキスト／ブロック、横並び／全幅、高さの設定、各組の高さと幅の比率、拡大中の欄を端末のデータベース（`prompt_preferences`）と WebView の `localStorage` に保存し、次回起動時に復元します。この設定にはプロンプト本文や選択範囲は含まれません。表示や配置を変えてもモデルには送信されません。タグや重みの編集は下書きに反映されるため、送信前に内容を確認してください。
- **ローカルの記録**：参照画像の取り込み、タグ候補、重みの調整、ランダムミックスは端末内で処理します。画像に星を付けると、作例とプロンプトが作家タグにも保存されます。星を外しても作家タグの記録は残ります。PNG の共有前に画像と埋め込み情報を確認してください。
- **NovelAI に送るもの**：生成用プロンプト、設定、指定したキャラクター座標、有効な参照画像です。画像からの生成と部分修正では元画像全体も送信し、部分修正ではマスクも送ります。マスクは個人情報を隠しません。ディレクターツールは画像のコピー、サイズと操作、着色・表情変更時は強さや補足語、表情変更時は選んだ表情も送信します。2× 拡大は画像のコピーと処理設定を送信します。どちらも下書きの参照画像は使いません。
- **選択した AI に送るもの**：連続生成・小説挿絵の AI による画像読み取りと、NovelAI への「参照付き生成」は別の設定です。後者は初期状態ではオフで、下書きの参照画像は引き継ぎません。「AIレビュー」も既定ではオフです。オンにすると完成画像、目標、キャラクター名、フィルター設定に従ったプロンプトを送信します。比較が有効なら利用可能な直前の画像か元画像も送ります。会話履歴は含みません。レビューは AI の利用枠を消費し、描き直しには生成ポイントが別途必要です。送信済みのリクエストは停止しても課金される場合があります。

## English

- **Windows data.** New installs use `%LOCALAPPDATA%\NovelAI-Shang Public`. If only `%LOCALAPPDATA%\NovelAI Desk Public` exists, the app keeps using it. Back up the active folder before upgrading.
- **Standalone Android app.** The APK has a separate gallery and connects directly to the services you choose. Export images before uninstalling. Credentials stay in memory by default. If you enable saving, tokens, keys or custom headers are stored as plain text on the device. Custom headers also accompany desktop connection tests.
- **Mobile access.** The desktop interface loads from `127.0.0.1`. A separate LAN service stays off until you start it on the PC. HTTP is unencrypted. Paired browsers use a session cookie and can view, change or delete gallery images and spend credits. Use only on a trusted LAN. Keep the QR code and six-digit code private. Manage accounts and keys on the PC. Resetting the code revokes all pairings. Stop the service or quit NovelAI-Shang to close access.
- **Studio preferences.** The local database (`prompt_preferences`) and WebView `localStorage` store the text or block view, side-by-side or wide layout, height preset, custom heights, split ratios and expanded field. NovelAI-Shang restores these on restart. This preference record excludes prompt text and selections. Changing the view or layout does not call a model. Editing tags or weights changes the draft, so review the prompt before sending it.
- **Local records.** Importing reference images, suggesting tags, adjusting weights and mixing styles happen locally. Starring an image also saves its example and prompts under Artist mix. Removing the star does not erase that entry. Check visible content and embedded metadata before sharing a PNG.
- **Sent to NovelAI.** Generation can include prompts, settings, manually assigned character coordinates and active references. Img2Img and Inpaint also send the entire base image. Inpaint adds the mask; it does not hide sensitive areas. Director Tools send an image copy, dimensions and the requested operation. Colorization and expression changes also send the slider value and extra prompt, plus the chosen expression when applicable. Standalone 2× upscaling sends a copy and processing parameters. Neither Director Tools nor upscaling uses draft references.
- **Sent to the selected AI service.** In Sequence and Novel, using images for prompt writing is independent of **Use references**, which starts off and does not inherit draft references. **AI review** also starts off. When enabled, it sends the finished image, goal, character names and prompt context subject to your filter settings, without chat history. Comparison adds the previous result or original when available. Review uses model quota; redraws incur separate generation charges. Stopping a task cannot recall requests already sent.
