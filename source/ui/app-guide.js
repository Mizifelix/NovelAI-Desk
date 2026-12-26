'use strict';
const APP_GUIDE_ITEMS = [
  {
    group: 'left', groupLabel: '左 · AI 与分镜',
    title: '新手先看：普通模式 vs 简洁模式怎么选？', where: '顶栏开关「简洁模式」',
    text: '**简洁模式**把日常用不到的杂项折叠起来，把更多屏幕留给右侧大图预览，同时已经完整保留了画师串、精确参考、图生图、局部重绘、导演工具、2×放大、角色 5×5 站位，以及左侧一键打开的连续出图 / 小说生图 / 反推研究，**非常适合平时画图常驻使用**。**普通模式**能看到完整聊天记录和更多设置，适合批量整理图库、细调 AI 参数或分镜长创作。两种模式都能用 Alt+M 换模型、F2 改图名。两边数据实时互通，随时切换不会丢任何图或提示词。'
  },
  {
    group: 'left', groupLabel: '左 · AI 与分镜',
    title: '想让 AI 帮写词：提示词模式 vs 专注执行模式 vs 纯净对话模式', where: '左侧 AI 助手顶部',
    text: '不会写英文标签？用中文说想画什么，再看你希望 AI 帮到哪一步：\n'+
      '**提示词模式**：帮你整理提示词，自动排查冲突、优化构图。\n'+
      '**专注执行模式**：严格照字面改，不自由发挥、不擅自扩写。比如说「只把外套改成蓝色」，没提到的发型、姿势和背景都原样不动。\n'+
      '**纯净对话模式**：不带写词规矩，拿着当前画稿和参考图自由聊，回复后照常自动填词。\n'+
      '改图时点「AI 写局部重绘词」或「AI 写图生图词」，左栏就会打开。支持看图的模型会勾上「AI 看改图底图」：即使用了收藏或本地图，AI 看的也是这张底图，不是右侧另一张图。不想发图可以取消勾选。补一句「修好左手」再发送，AI 会把改好的词填回画稿。纯净对话不预填引导句。\n'+
      '点「系统提示词」能分别编辑、保存「提示词」和「专注执行」两套规则。打开「填入后生图」，填完就会自动出图。'
  },
  {
    group: 'mid', groupLabel: '中 · 写词与过滤',
    title: '想改已有图片：图生图 / 局部重绘 / 导演工具 / 一键放大', where: '大图下方「改图/放大」或右键图片',
    text: '点中栏「改图」，新手先看这 4 招：修手选**涂哪改哪**，换画风选**整图微调 / 换风格**，去背景选**一键抠图 / 换表情**，只想说要求就点**让 AI 帮我改这张图**，在左侧补一句再发送。\n'+
      '没选底图时会自动用当前预览图，不用再导入。没图就从本地选。已经选过底图就继续用它，想换回右边那张就点「切回当前预览图」。先试场景预设和强度，需要调噪声、蒙版边缘再展开「进阶细调」。\n'+
      '图生图和局部重绘用的是**当前画稿提示词**。可以展开「快速微调正面词」，也能点「编辑提示词」回去改全稿，底图和蒙版都还在。想用图库底图的原词，点「载入底图提示词与角色」。\n'+
      '也可以在大图下方点「改图/放大」，普通和简洁模式都能用这 4 招：\n'+
      '① **图生图**：整张照着改，选「轻度精修 / 保构图换细节 / 参考构图大改」预设，或手拖强度滑块（越低越像原图）；\n'+
      '② **局部重绘**：想修手、改眼睛或换件衣服？就在右侧主图直接涂改，用画笔涂或矩形框选，洋红色就是要改的区域。Ctrl+Z 撤回，Ctrl+Y 重做，最多 40 步。按 [ / ] 调笔刷、H 显隐，点「大画布」放大精涂；\n'+
      '③ **导演工具**：可去背景、换 23 种表情、给线稿上色、提取线稿、转草图、清文字杂物。默认用省点档（不超过 1MP），去背景另计点数。默认只存 1 张透明抠图，需要另外两层再勾「同时保存遮罩与辅助层」；\n'+
      '④ **一键放大**：使用 NovelAI 官方 2× 放大，所有改图和放大成品都会自动存进图库并挂在原图谱系下，不会覆盖原图。\n'+
      '图生图和局部重绘时，点「⚡ 省点」可将输出限制在 1MP 和 28 步以内，退出改图后自动还原。尺寸改乱了点「对齐底图」恢复推荐比例，参数调乱了点「复位参数」。涂完蒙版，按钮上就能看到涂了百分之几。'
  },
  {
    group: 'mid', groupLabel: '中 · 写词与过滤',
    title: '想保持同角色/同画风：精确参考（参考图生图）', where: '中栏顶栏「参考图」(Alt+R) 或右键图片',
    text: '想换个构图，又保留人物长相、画风或服装（服装需 V5）？把图片拖到「参考图」按钮，或右键点「设为精确参考图」。也能复用最近用过的 16 张参考图，正在生效的会标出「已启用」。\n'+
      '用右侧预览图，直接选「角色+画风」「仅画风」或「仅角色」。想用改图底图，就在改图栏点「＋ 同步为参考图」。参考图和当前画稿的词一起生效，点「编辑提示词」随时回去改。点「AI 配合参考改词」，左栏会带上已启用的参考类型和强度，补上动作或场景，发送后自动填词。\n'+
      '强度和保真度可用滑块旁的 − / + 每次微调 ±0.1。「强度全归 1.0」只重置强度。每启用 1 张参考，每张成图加 5 点。在任何页签都能点顶栏「全部暂停」，再点「全部启用」就能恢复，不用重新导入。'
  },
  {
    group: 'mid', groupLabel: '中 · 写词与过滤',
    title: '拖动彩点安排人物：角色 5×5 可视化站位', where: '中栏 02 角色 · 名称旁「站位」',
    text: '点「站位」，画布会跟着画稿变横、变竖。可叠加当前预览图，照着画面拖动带名字的彩点；也能点画布空白处，把当前角色移过去。默认吸附到格子中心，按住 **Shift** 拖动就能精调。\n两个人站反了？试试「双人左右」「左主右辅」，也有「前景+远景」「上下对峙」和「三人横排」。下方 5×5 格子仍能点，编号对应角色顺序。想让 AI 自己安排，点回「AI 自动站位」。'
  },
  {
    group: 'mid', groupLabel: '中 · 写词与过滤',
    title: '手搓提示词与画风盲盒：Tag 联想、权重微调与随机混搭', where: '任意提示词框 / 画师串 → 🎲 随机混搭',
    text: '想自己微调标签？在提示词框里直接打中文（如“白丝”“俯视”“逆光”）或英文前缀，就能弹出联想词，按 Tab 或点一下自动补英文和逗号（不会打断正常回车换行），在「⋯ 更多」里可随时开关；选中词语按 **Ctrl+↑ / Ctrl+↓** 就能像调音量一样每次加减 0.1 权重。打开「画师串 → 🎲 随机混搭」还能抽画风盲盒，锁住喜欢的必出画师，抽到好画风一键填入或存成新画师串。'
  },
  {
    group: 'left', groupLabel: '左 · AI 与分镜',
    title: '连画多张与看图反推：连续出图 / 小说生图 / 反推研究', where: '左侧 AI 栏（普通与简洁模式均可一键打开）',
    text: '**连续出图**和**小说生图**默认只让 AI 读图写词。NovelAI 按文字画，不带画稿里的参考图，也不扣参考点。想用精确参考，自己打开**「生图带参考」**（V4.5 / V5）：选「上一张」从第 2 张开始，选「首图」每张都用起点图，有参考才加 5 点/张。\n规划、审核、出图时，随时点红色**「终止任务」**。收起面板或切图后，入口旁也能停。已有成图可点「继续剩余」。想从喜欢的图找画师串，用**反推研究**。'
  },
  {
    group: 'mid', groupLabel: '中 · 写词与过滤',
    title: '四个提示词框：整理与清空', where: '画面 / 角色的正面和负面提示词框上方',
    text: '「整理」会收掉多余的逗号、空格和完全重复的短词，不会拆开权重组。要清空某个框，点「清空」后 3 秒内再点一次；点别处就取消。改错了按 Ctrl+Z 撤回。左栏 AI 输入框的清空只清这次输入，点一次即可。'
  },
  {
    group: 'left', groupLabel: '左 · AI 与分镜',
    title: 'Alt+M 跨平台快速切换 AI 模型', where: '左栏顶部模型按钮 · Ctrl+K 也能找到',
    text: '按 **Alt+M**，输入平台或模型名，用 ↑↓ 挑一行，Enter 同时切换连接、账号、模型和可用档位。点 ☆ 固定常用，点 ★ 取消。面板里还能找最近 5 套；列表没更新就点对应平台的「刷新」。底部胶囊直接调当前模型的思考强度与速度。按 Esc 或点外面收起。'
  },
  {
    group: 'mid', groupLabel: '中 · 写词与过滤',
    title: '法典网站：保存到 App 不挡放大键', where: '法典例图左下角',
    text: '鼠标停在图上，点左下角「保存到 App」。工具栏会给网站的放大键让位，点 ▾ 可收成 ✦。保存不再等主窗口刷新；例图下载超时会提示，完整提示词仍会保留。'
  },
  {
    group: 'mid', groupLabel: '中 · 写词与过滤',
    title: '从画师卡直达 AI 填入', where: '中栏「画师串」· 收藏卡片',
    text: '不用进详情，点卡片上的 **AI 填入**，就会把画面和角色的正负面、可用的例图一起放到左栏。它不会替你发送。可以补一句「只换画风」再发；要手动复制或填到画稿，点卡片上的文字进详情。'
  },
  {
    group: 'right', groupLabel: '右 · 图库与命名',
    title: '大画廊：按日期分组与极速挑图', where: '大画廊 · 顶栏',
    text: '先选「今天」或「近7天」，再点「竖图」等画幅缩小范围。打开 **按日期分组**，每组标题旁都能「全选本组」，方便一起归档。\n打开 **极速挑图**，按 ← / → 切图，F 标星或取消，M 移入文件夹。按 X 先标「待清」，再按一次就取消，不会马上删。看好底栏张数后，在清理按钮上连点两下才会删除。'
  },
  {
    group: 'right', groupLabel: '右 · 图库与命名',
    title: 'A/B 并排对比：两张里挑一张', where: '图库多选栏或大画廊 · 并排对比',
    text: '选中两张图，点「并排对比」。大画廊没多选时，也能拿当前图和下一张比。滚轮同步放大，按住拖动一起看细节；点「1:1」看原始大小，点「适应」看全图。底下可以核对尺寸、模型、步数、Seed 和提示词差异。\n想保留两张就只给喜欢的那张标星。确定另一张不要了，再连点两下「留左删右」或「留右删左」。'
  },
  {
    group: 'right', groupLabel: '右 · 图库与命名',
    title: '快捷漫画与分镜预览工坊', where: '图库多选、大画廊、故事分镜、连续系列条或 Ctrl+K 搜「漫画」',
    text: '大画廊选好图点「制作漫画」，没多选就先取当前筛选前 4 张。从故事分镜进去，能对着镜号和状态看已出的图；连续出图或小说生图完成后，也能把整组拼起来。\n选一个模板，拖动分镜列表中的图片或用 ↑ / ↓ 换顺序。拖动格子里的图调位置，滚轮缩放，双击复位。加入对白或旁白，拖到合适位置再改台词。最后导出高清 PNG，或选好文件夹一键存入图库。**拼页在本机完成，不扣生图点数。**'
  },
  {
    group: 'right', groupLabel: '右 · 图库与命名',
    title: '把原图拖出到桌面，或复制图片文件', where: '主预览图 · 图库缩略图 · 大画廊',
    text: '按住图片拖到桌面、资源管理器或支持文件拖放的软件，就能带走原画质 PNG。多选拖出时取第一张，工作台内移动仍是整组选图。也可以右键图片或点预览下方「⋯ 更多」→「复制图片文件」，再到聊天或文件夹按 Ctrl+V。'
  },
  {
    group: 'mid', groupLabel: '中 · 写词与过滤',
    title: '无痕精简操作与 Ctrl+K 快速搜功能', where: '随时按 Ctrl+K，或点速览里的「快速命令」',
    text: '找不到按钮？写词时也能按 **Ctrl+K**，搜“粘贴”“导演”或 Alt+R。按 ↑↓ 挑选，Enter 执行，Esc 回到刚才输入的地方。灰色的命令旁会写明原因。生图和再来一张可能直接扣点，执行前先看费用。\n把鼠标移到提示词框、费用栏或缩略图上，或按 Tab 移入，就能看到复制、刷新余额或删除等按钮。锁住的核心会一直亮着。想换栏位？拖动每栏最上面的一小条，或聚焦后按左右方向键。'
  },
  {
    group: 'left', groupLabel: '左 · AI 与分镜',
    title: '画完让 AI 看一眼：AI 审核', where: '左侧 AI 栏或分镜面板 · 结果在预览下方',
    text: '**AI 审核默认关闭**，普通、简洁和分镜共用一个开关。打开后，每出一张图，当前 AI 看图模型会按你的要求检查，能和上一张或原图对比。对比图只给 AI 看，不算 NovelAI 参考。\n默认**仅给建议**，不自动扣点重画。你可以填入优化词、重画 1 张或忽略。想让 AI 自己试改，点齿轮选**自动重画 1–3 次**。重画另计点数，超过已确认的单张上限或余额不够就停，也能随时点「终止」。AI 用量另计。'
  },
  {
    group: 'right', groupLabel: '右 · 图库与命名',
    title: '改图、局部重绘与一键放大', where: '预览「改图/放大」 / 中栏「改图」 · Alt+E',
    text: '打开「改图」，用当前图、从图库收藏选底图，或直接拖入图片。输出尺寸与底图不合时，点「对齐底图」用推荐宽高，避免把画面拉长或压扁。想整张精修，选「图生图」再点预设，角标数字越大，改动越多。只改一处，选「局部重绘」，直接在右侧大图涂蒙版，切回提示词仍可涂改。「编辑蒙版」显示覆盖百分比，点开可放大精涂。接缝明显可试「轻柔」或「柔和」。「复位参数」恢复当前模式的默认设置，不会擦掉蒙版。换底图会清空旧蒙版，收起面板则保留设置。点「关闭（文生图）」退出改图。\n导演工具里可搜中文或英文表情。默认省点档，Opus 的 5 项工具在 1MP 以内预计免费，去背景另计点数。默认只存 1 张透明抠图，勾选后也保存遮罩与辅助层。工具会等比适配底图，小图也可能放大。面板顶部「2× 放大」优先用图库底图，否则用右侧预览图。确认前请核对图片、送图尺寸、预计点数和余额。'
  },
  {
    group: 'mid', groupLabel: '中 · 写词与过滤',
    title: '角色 5×5 站位', where: '02 角色 · 名称旁的「站位」',
    text: 'V4.5 / V5 默认由 AI 自动安排。选中角色再点格子即可切到手动站位，亮色编号是当前角色。居中只移动当前角色，双人、三人、四角预设按角色顺序排列。导入的精确坐标显示在最近格下方，只有重新点位或套用排版才会改变。'
  },
  {
    group: 'mid', groupLabel: '中 · 写词与过滤',
    title: 'Tag 联想与 Ctrl+↑/↓ 权重', where: '提示词输入框 / ⋯ 更多',
    text: '输入两个英文字母或一个汉字，查内置词典与本地收藏、图库。Tab 接受首项，↑/↓ 选词后可按 Enter 确认，未选时 Enter 正常换行。Esc 收起，「⋯ 更多」可关闭联想。选中文字或将光标放在词内，Ctrl+↑/↓ 每次加减 0.1，回到 1.0 时自动去掉权重标记。'
  },
  {
    group: 'mid', groupLabel: '中 · 写词与过滤',
    title: '画师串 Roll 随机混搭', where: '画师串 → 🎲 随机混搭',
    text: '从收藏、图库或拖入的图片抽 1–5 组，也可点「＋ 入槽」直接加入。可标必出，排除仅对下一抽生效。拖画师名或把手排序，松手前看落点。点彩条定位，拖滑块看倍率、增减和占比，改动的提示词会亮起。\n禁止画师合作 ×2 强力融合搅拌：默认关闭，勾选后在混搭末尾附加两段 -3::artist collaboration::。顶栏「禁合作 ×2」或 Ctrl+K 可直接给当前正面补足两份，再点清除。\n「主辅配比」一键调权，点数字精调，👁 暂停，✎ 筛词，不改原收藏。「还原这组」回到初抽。可回看最近 30 组。「仅替换上次混搭」保留其他正面词；「同步画稿」可撤回。保存可选名称、分区和封面。'
  },
  {
    group: 'left', groupLabel: '左 · AI 与分镜',
    title: '切换提示词模式、专注执行模式与纯净对话模式', where: '左侧「AI 助手」顶部 · 普通与简洁模式',
    text: '想让 AI 帮忙检查冲突、优化构图，用「提示词」；只想改指定的几处，用「专注执行」。两者共用对话、输入和附件，但在「系统提示词」里分别保存规则。\n「纯净对话」单独保留输入和对话，不加写词规则、技能，也不自动清理冲突。回复后照常填入画面及角色正负面，保留锁定内容、只读词块和发送过滤回填。可复制回复或重新应用。开启「AI 填入后生图」会自动生成，请留意点数。切换不清空历史，重启后仍沿用上次选择。'
  },
  {
    group: 'left', groupLabel: '左 · AI 与分镜',
    title: '把主图、图库图片或画师串拖给 AI', where: '左侧「AI 助手」· 普通与简洁模式',
    text: '保留当前画稿，直接把右侧主图、图库缩略图或画师串卡片拖到 AI 助手，高亮后松手。图库可多选后拖动已选图片，每次最多 8 张。三种对话模式都按已保存的当前提示词版本生成「引用资料卡」，包含画面和全部角色正负面，原图可用时附去元数据的压缩净图。无词图片只作为参考图片。展开卡片可复制、编辑或单独移除例图。提示词模式可点「只换画风」或「只留角色重画」，三种模式都可直接输入局部修改要求。画风参考也可按本轮要求借用角色、动作或场景。选「完整改图」后，勾选想用的参考角色，可指定目标或自动对应。已有角色默认只换动作、保留原角色，也可逐个或一键切换为替换角色；选新增角色则直接加入该角色。拖入不会切图、改写输入框或自动发送，发送时仍按四区过滤。'
  },
  {
    group: 'left', groupLabel: '左 · AI 与分镜',
    title: '只换画风、只留角色重画与自动清旧冲突', where: '左侧输入框上方 · 提示词模式',
    text: '六枚快捷按钮「优化提示词 / 调整构图 / 延展画面 / 只换画风 / 只留角色重画 / 换视角」只追加可编辑指令，保留已贴参考词，重复点击不会叠写，点击发送才生效。「只换画风」（原「换此画风」）换掉旧画师和画风，权重按新画风调整，不照抄参考人物，保留当前角色、外貌服饰、动作、构图和背景。「只留角色重画」（原「保角全换」）只留当前角色身份、核心外貌和受保护内容，按本轮参考与需求重写画风、场景、道具、动作、构图及四区正负面。两者都会清除旧文字、对白、气泡、拟声词、标题、水印和署名，需要画字请明确说明。「自动清旧冲突」（原「换风清冲突」）默认开启，换画风或改图时会清理画面和角色正负面四区里打架的旧词，不用开技能。局部修改不涉及动作时保留原姿势，不混入历史参考图。关闭只停用附加清理规则，不影响明确重画指令或换视角防冲突，也不改输入框；普通与简洁模式共用，切换自动保存。Token 计数仅供参考，不根据长度精简、截断或阻止填入和生成。「换视角」严格分开机位、身体/头部朝向、视线与可见部位，不擅自回头；跨四区删冲突负面，多人朝向负面分角色隔离。任意视角（正面/背面/侧面/俯视/仰视/远景/特写/过肩/荷式/第一人称）在 AI 回复填入画稿与触发自动/连续生图前，会按本轮指令意图与新旧草稿差异自动清理明确打架的旧负面、互斥景别与背对不可见五官（跳过否定要求、显式保留的回头/过肩及 🔒 已锁核心）；「提示词检查」也提供「一键清理冲突词」并支持撤销，不阻断生图。锁定核心、只读词块和分镜基础不变，历史引用例图保存在原对话，换模型不丢。',
  },
  {
    group: 'left', groupLabel: '左 · AI 与分镜',
    title: '轻抓手与当前词一瞥', where: '每栏顶部 · 简洁模式「查看」',
    text: '顶部细条悬停或键盘聚焦后显示「拖动换位」，拖拽和左右方向键都能调序。简洁模式的「审查过滤」默认平时仅走本地规则过滤（不调用 AI），配下方「没过才用 AI」开关控制是否在被拒失败后自动用 AI 分析写入当前图过滤；点「查看」原地查看、逐条放行或清空本图屏蔽，Esc 收起。新生成的图片会独立继承提交时前图（或当前画稿）的本图过滤词；过滤词与继承结果会独立保存到本地数据库，重启客户端后依然保留；之后修改、放行或清空只影响本图，不影响前图和其他图片。「填入后生图」可一键控制 AI 填入中间后是否立即按当前参数自动生图。',
  },
  {
    group: 'right', groupLabel: '右 · 图库与命名',
    title: '直接改图名，也能双击对话标题改名', where: '大图上方 / 左侧对话标题',
    text: '看图时命名区默认折叠。点大图上方「命名/整理」就能用 AI 命名和归档；点图名或按 **F2** 直接全选改名。改过文字后「保存」会亮起，按 **Enter** 或点到别处就会保存；不想改就按 **Esc** 还原，再按一次收起。改的是这张图的 PNG 文件名和内嵌标题，不是新画稿名。\n要改对话名，双击当前对话标题，或把鼠标移到标题旁点「改名」。'
  },
  {
    group: 'right', groupLabel: '右 · 图库与命名',
    title: '再来一张与顺手缩图', where: '图片下方 · 图库',
    text: '「再来一张」用当前画稿只生成 1 张，仍走账号、报价和费用确认，不改原张数。图库默认在主图下方，拉宽不会自动换边。普通模式图片区够宽时可点「放右侧」或「放下方」，记住你的选择。向上拖分隔条放大图库和缩略图，分栏时向左拖；拉宽整个图片区也会放大缩略图。双击分隔条复位尺寸。图库内按住 Ctrl 滚轮缩放，不按 Ctrl 正常滚动。点主图放大，再点图片返回，双击切换 100% / 适应窗口，拖动平移。大画廊里点开大图后再点图返回画廊。普通模式点图库缩略图仍载入原图提示词。「整理与维护…」收起低频工具。预览条右侧「⋯ 更多」可导出、定位到资源管理器、提示词命名或查看提示词参数。中栏徽章标明独立画稿或联动本图，生成按钮上方可直接确认存入目录。',
  },
  {
    group: 'left',
    groupLabel: '左 · AI 与分镜',
    title: '简洁模式：压缩编辑区，放大当前图片',
    where: '顶栏「核心锁定」右侧的「简洁模式」开关',
    text: '打开后默认压缩 AI 与编辑区，把约 54% 宽度留给图片预览；简洁与普通模式各自记住栏宽，关闭开关即恢复普通布局，三栏仍可拖动换位。左边保留平台、模型、指令回填、「审查过滤 / 查看」、「没过才用 AI」和「填入后生图」，AI 回复仍自动填入中间；下拉切换对话，「＋新窗」默认保留旧窗口记录与未发草稿；旁边「删旧」开关默认关闭，开启后先新开成功再免确认移除旧窗并释放旧窗附件，避免叠历史重复耗 Token；旧窗有运行中任务则暂不删除，普通与简洁开关双向同步并持久化，「删窗」直接删除当前窗口、不弹确认框，后台任务不取消。审查平时只走本地规则过滤，仅在未通过或被拒且开关开启时用 AI 静默补过滤词。中间保留正负面、角色与生图参数，也可点「画师串」或按 Alt+A 填入收藏。右栏「直删」开启后一点即删；关闭时在同一个删除按钮连点两下直接删，首次红底金框待删；不弹确认条或弹窗，收起图库也能用。点「收起图库」可让当前大图占满预览高度；点「展开图库」或底部分隔条（也可双击、向上拖动）恢复图库。切换简洁模式不删除任何已有功能和数据，也不关掉过滤、核心锁或后台任务。',
  },
  {
    group: 'right',
    groupLabel: '右 · 图库与命名',
    title: '提示词命名、自定义分配角色与近似统一（0额度）',
    where: '图片下方「⋯ 更多」 / AI 命名区 / 多选底栏',
    text: '不花 AI 额度。最方便用法：点「多选」勾中几张图，在底栏输入角色名（多人用、隔开，图名留空就自动写「角色 · 提示词关键词」）点「分配角色并命名」，系统自动建夹归档并把它们当成学习样本；之后新图点「提示词命名」「按此图近似统一命名」或跑 AI 命名都会自动认出同角色。另外中间栏上方输入框是“新出图预设名称”，改已有图片请直接用右侧改名或多选批量分配。',
  },
  {
    group: 'right',
    groupLabel: '右 · 图库与命名',
    title: 'AI 命名 / 整理（3 个主力按钮）',
    where: '右栏「AI 命名 / 整理」折叠区',
    text: '「当前 · 按角色归档」只挪夹不改图名；「当前 · 命名＋归档」一次调用同时起中文名＋认全角色＋按第1角色归档＋删空夹；「批量 · 识别改名并归档」支持选“仅未归类/未识别”或全库/多选，开 4～16 路并发同时跑，批末统一刷图库更快。',
  },
  {
    group: 'right',
    groupLabel: '右 · 图库与命名',
    title: '平时生图自动 AI 命名整理',
    where: '「AI 命名 / 整理」最下方开关',
    text: '把「生图后自动归档」和「生图同时 AI 命名」都勾上，平时出完一张新图，后台会自动一次完成起名、补全角色名和按首角色归夹，完全不卡下一张生图；勾「命中已有文件夹自动改名」还会对齐已有目录名。',
  },
  {
    group: 'right',
    groupLabel: '右 · 图库与命名',
    title: '图库快选、一键改角色名、直删与重整',
    where: '右侧图库上方筛选与工具栏',
    text: '在主图或大画廊点星标收藏，会把完整提示词与例图保存到「画师串 · 我的收藏」。取消星标只影响图库，不会删除画师串。也可以右键一张或多选的图片，选「存入画师串（完整信息）」而不加星。\n点快切条上的文件夹可浏览或进入子夹，拖入图片可移动。滚轮横向浏览，聚焦图库后按 Alt+[ / Alt+] 切夹。\n在快切条、文件夹快选或大画廊左栏**拖动文件夹**，对准金线松手即可调整同级顺序。顺序自动保存，关闭软件后再打开仍保留。右键文件夹或在快选里可逐步撤回本次调整，或一键恢复初始排序。\n在「全部」、搜索或收藏等视图中，选中或悬停下方图库的缩略图，点左上角的「📁 文件夹名」即可切入所属文件夹并选中该图。点预览图名旁的文件夹也能定位当前图。两处都会清除筛选，不会改变新图存入位置。点「角色 / 文件夹」直接就地展开下拉，点一下即筛选并收起；点开文件夹后下方可直接「一键改角色名」统一改夹内图的首角色名；点夹名文字可原地改名；普通删图（缩略图、标题栏、多选、大图预览）在原按钮连点两下直接删，开「直删」一下删；旧回收站单条与清空也是两下；Delete 键同样两下，开直删一下；Esc、点别处、切图或改选取消待删；分类管理「删除分类」原地连点两下，空夹清理、有图归并到未分类；「0图自动删夹」自动清掉空文件夹；点「整理与维护… → 按首角色重整」可清理历史双角色乱夹。',
  },
  {
    group: 'mid',
    groupLabel: '中 · 写词与过滤',
    title: '新建独立画稿',
    where: '中栏顶部 · 普通与简洁模式',
    text: '「＋ 新建」清空提示词、角色、核心、词块和参考。「⋯ 更多 → 带词新建」保留这些内容和锁定。两者都沿用生图参数和助手设置，切回独立画稿，不改原图和原图对话。',
  },
  {
    group: 'mid',
    groupLabel: '中 · 写词与过滤',
    title: '核心锁定（🔒）',
    where: '顶部「核心锁定」开关 · 01 画面 / 02 角色',
    text: '两种模式的中栏都是「画师串、参考图、改图、＋ 新建、⋯ 更多」。点 **⋯ 更多** 找整段粘贴、复制给 AI、AI 分框贴入、提示词检查、AI 过滤接口和标签视图，也能开关 Tag 联想、带词新建、完整导出、存为整套或展开提示词。用上标签视图或留有搜索词时，「更多」会亮起。\n开启核心锁定后，把画风或主角外貌写进「核心」并锁上 🔒，让 AI 改词时保留这部分。关闭后原有核心仍参与生图，但不再拦截修改。发送过滤在「总过滤」。点角色标签可直接改名。',
  },
  {
    group: 'mid',
    groupLabel: '中 · 写词与过滤',
    title: '提示词分块、调权和原位放大',
    where: '中栏提示词上方 · Alt+Z',
    text: '点 **分块** 看中文释义。点一块就能调权或联想换词，双击改词，在末尾输入后回车加一块。按住 Ctrl 点选多块，用 Ctrl+↑↓ 一起调权。\n选 **宽框** 把正负面上下排，拖中线调宽、拖底边调高，双击拖柄复位。点框头的原位放大或按 Alt+Z，仍能用助手、看图和生图，再按一次还原。',
  },
  {
    group: 'mid',
    groupLabel: '中 · 写词与过滤',
    title: '精确参考（参考图生图）',
    where: '中栏顶部「画师串」旁的「参考图」 · Alt+R',
    text: '普通模式、简洁模式和分镜都能用，无需开启核心锁定。把主图、图库多选、画师串例图或本地图片拖到「参考图」，也能 Ctrl+V 粘贴或右键「设为精确参考图」。在「当前生效」用滑块旁的 − / + 微调强度或保真度（每次 ±0.1），点「强度全归 1.0」可一次复位所有图的强度。调好后点 ☆，图和参数一起存到「★ 参考收藏」，以后点卡片就能复用。「最近用过」会标出「已启用」，也能转存。移除收藏不删原图。\n在「画师串」页签按名称、提示词或分区找例图，点「＋ 设为参考」即可使用。右侧已标星的图也在「☆ 图库收藏」里，可直接设为参考或另存到「★ 参考收藏」。也可以右键图片选「收藏到参考图库」。图生图和局部重绘可同时使用精确参考，每张成图每启用一张参考加 5 点；导演工具不使用精确参考，也不扣参考点。支持 V4.5 和 V5，服装仅限 V5。不管在哪个页签，顶栏都能「全部暂停」或「全部启用」，参数不丢；Esc 返回编辑不会停用。简洁模式左侧的「参考当前图」只控制 AI 助手看图。',
  },
  {
    group: 'mid',
    groupLabel: '中 · 写词与过滤',
    title: 'AI 发送端过滤、可视化状态与独立查词接口（不丢原词）',
    where: '工作台顶栏「总过滤」→「设置」',
    text: '开启「总过滤」后，画师串和引用资料卡也会一起过滤。**「只取画风时剥离参考人物」默认开启**：只借别人的画风时，发给 AI 的副本会去掉原图人物的正面词和负面词，避免无关人物词卡住审核。选「完整改图」仍会保留人物并按规则过滤。不改本地收藏、原稿或 NovelAI 生图词。\n点「设置」可调整未成年保护、预设词、画面与角色四区及各角色槽位规则，预览发送内容，选择 AI 审查 / 拒图分析接口。总过滤不依赖核心锁定，关闭后停止过滤并收起设置。简洁模式下与「审查过滤」同步，不改普通模式保存的开关。',
  },
  {
    group: 'mid',
    groupLabel: '中 · 写词与过滤',
    title: '画师串浏览与拖拽直接入库',
    where: '中间「画师串」按钮 · 顶部「图谱系」',
    text: '图库点星标收藏会自动将完整提示词与例图保存到「画师串 · 我的收藏」，包括画面和每个角色的正负面。重复收藏更新原条目，保留手动分区。点卡片「参考」、详情「设为参考图」，或在「参考图 → 画师串」里一键设为参考图。空分区默认收起，点「空分区」展开。\n在法典或社区例图上点「完整填入 AI」可追加画面正负面与全部角色正负面，不受分区勾选影响，不会自动发送。来源缺项会提示。需要部分内容可在「分区填入 App」里勾选。旧网站收藏自动对照网站补全，不用重存。可点「补全提示词」重新核对。相同画师串有多套不同结果时保留原内容。点卡片「AI 填入」引用正负面、角色词和可用例图，不会自动发送；要手动复制或填入画稿，点卡片文字进入详情。点「画师串」浏览收藏：点卡片图片直接大窗放大看高清原图，用左右按钮或 ← / → 翻看当前列表中有例图的收藏；滚轮缩放、拖动平移，双击切换 100% / 适应窗口，也支持 + / - / 0 / 1，Esc 关闭。点旁边文字进入详情，完整提示词默认展开；详情例图也能点击放大，无例图卡片则直接进入详情。把卡片或详情例图拖到右边图片区或文件夹胶囊，就能带着全套提示词存进图库，拖完不会误弹大图。画师大图中不提供图库删除，Delete 不会删除背后图片。右侧图库关闭「直删」时，同一个垃圾桶连点两下或 Delete 连按两下直接删，无确认弹窗或确认条；第一下红底金框待删，键盘操作也联动高亮图库图标，异步重绘不会打断第二下，开启「直删」则一下即删。顶部「图谱系」可查看母图与子图。画师卡片右下角 × 点一次高亮待删，再点同一个 × 直接删除；点别处、搜索、切分类或按 Esc 取消。编辑窗口也连点两次删除，删除正在查看的条目会收起详情。',
  },
  {
    group: 'left',
    groupLabel: '左 · AI 与分镜',
    title: '反推研究、自动迭代与 AI 决定张数',
    where: '普通与简洁模式左侧 · 连续出图 / 小说生图 / 反推研究',
    text: '反推研究：选择图片或导入示例。默认选择本机 Codex 单次看图（需安装并登录 CLI），也可选助手看图 API。不是网页 Chat 或 Work。L1 对话直推可编辑指令，直接看图，不自动检索。「反推并生成 1 张」先确认费用，再自动填词出一张，不评分、不循环；「只反推一次」不生图。L2 深度反推先独立写初稿，再对照试图或参考校对，可复制画风、材质、光照和查看核心用词。L3 原综合研究保留分项检索和调权。L2 和原综合研究可由 AI 决定检索词、候选串和例图数量。失效例图会尝试补选，容量不足时压缩网站参考副本。默认遍历法典 V5 和其他非 V4.5 来源（含可读的受限分类），只比较画风；关闭联网仅查收藏。点「网站画师串」打开已保存的法典和社区收藏，点「＋ 画师串收藏」看全库。可搜分区、放大例图看词、点选或拖入调整方向，所选例图和保存的提示词发给模型。运行中改方向或参考后点「应用到下一轮」，只影响此任务。修改正负词或角色词可另存版本。所有档位均可切换「有限轮数 / ∞ 无限迭代」，设每轮张数后明确确认费用。选两个自动版本可按共同种子看分差和实图。成果可查看实发词并预览填入最佳版。点当前版本继续迭代，选择另一版并排看词。自动迭代默认按轮数、张数、点数和停滞上限控制；切换无限模式后不限制累计张数或费用，也不会因无提升而停止。逐图确认后可并行，点击任务可回看；关闭反推页不停止，需手动停止或退出软件。逐张评分，从最佳版继续优化，可暂停或停止。临时断线且确认未发送的 NovelAI 请求会等待重连；送达不明的请求不自动重发。AI 或 Codex 用量另计。试生成一张要先确认点数；预览填入前不会改动画稿。连续出图和小说生图可选「AI 决定张数」，按剧情规划可编辑分镜，确认费用才运行。'
  },
  {
    group: 'left',
    groupLabel: '左 · AI 与分镜',
    title: 'AI 助手改词、审查与失败分析',
    where: '左侧「AI 助手」',
    text: '普通模式在底部发送按钮旁点「＋ 新建对话」直接新建。点上方对话名称切换历史对话或设置「开新删旧」；开启后底部按钮显示「＋ 新建并删旧」。顶部直接选平台和模型。普通和简洁模式下，模型框下方的圆框都能一键恢复最近 3 套 AI 设置，包括连接、模型、账号、模式、思考和速度。金色边框表示当前设置，悬停可看详情，重启后仍保留。「参数与预设」里可调档位、换账号及调用预设。已完成的命名、填入等任务收为一行，点状态展开并复制结果。可切换 ChatGPT 订阅账号、自定义 API 模型或「本机 Codex · 提示词」。选择「本机 Antigravity」可刷新最新模型（含 Helium）；连接异常且尚未收到回复时会自动回退到独立连接重试一次。本机 Codex 需先登录 CLI，点「刷新」获取可看图模型，选定后按模型设置思考和速度。AI 助手顶部选好模型就会记住，不用发送消息或另存预设。切换新旧图片、回到画稿或重启后，沿用当前连接、账号、模型、思考和速度；对话、附件和草稿仍按图保存。任意第三方中转站可选「自动协议 · 中转站」，填写服务商提供的 /v1 基础地址（勿填控制台）和 Key，保存后自动读取模型，也可点模型旁「刷新」。自动协议按接口声明选择 Responses、Chat Completions 或 Claude Messages；仅支持 Chat Completions 时也可手选「OpenAI 兼容」，手动选择不会被覆盖。思考、速度与看图能力以接口声明为准；外部 API 模型目录不可用时可手填模型 ID，未声明协议时默认 Responses；点「参数与预设」里的「技能」除了自带的漫画分镜技巧，还能直接新增自己的 AI 技能，技能「删除」原地连点两下直接删；普通对话列表 × 也是连点两下直接删，不弹确认框，Esc、点别处或切换对话取消待删；点击任意技能名称即可原地无缝改名；勾「参考当前图片」对着现图提要求；下面带「AI 深度审查」和「拒绝/失败分析」；点「连续出图 / 小说生图」能拆 1～50 镜自动排队画图，图库卡片与预览下方系列条会标出「连续 1/N」等顺序，完成一轮后可在首图一键「重新再跑一遍」或打开分镜微调。开始前在应用内核对报价，按 Esc 或点取消都不会提交这一轮。',
  },
  {
    group: 'left',
    groupLabel: '左 · AI 与分镜',
    title: '故事分镜连拍',
    where: '顶部「分镜工作流」或左侧「分镜」',
    text: '先锁住角色基础和画风，再一镜一镜写当前镜头去哪、做什么动作，系统会记下上一镜结束时的衣着状态方便往下接下一镜，适合连载组图。',
  },
  {
    group: 'mid', groupLabel: '中 · 写词与过滤',
    title: '第一张图：账号、正负面、参数和点数', where: '速览 · 从零开始',
    text: '初次使用不必先连 AI 助手。NovelAI 负责生图，连接账号后，正面写想画的内容，负面写要避开的内容。核心词可能一起参与生图。Steps 是计算步数，Guidance 是提示词影响强度，Seed 是随机起点。先试 1 张，确认预计点数和余额后再点生成，可能直接扣点。用「从零开始」可先搭一组示例，不会直接改画稿。'
  },
  {
    group: 'left', groupLabel: '左 · AI 与分镜',
    title: 'AI 助手与本机连接：NovelAI、Codex、Antigravity', where: '速览 · 从零开始',
    text: '生图用 NovelAI 账号。AI 助手写词可选订阅、服务商 API 或本机连接。AI 用量和 NovelAI 点数分开算，不要把密钥发进聊天框。\n**本机 Antigravity**：先登录，再点「刷新」查看账号可用的最新模型（含 Helium）。连接异常且还没收到回复时，会自动回退到独立连接重试一次。\n**本机 Codex**：先登录 CLI。它使用临时联网会话，不读取本机其他聊天。反推研究也可选订阅、服务商 API 或本机 Codex。连续和小说生图共用助手的 API 或本机 Codex。'
  },
  {
    group: 'right', groupLabel: '右 · 图库与命名',
    title: '手机、安卓平板扫码直连', where: '电脑顶栏「手机端」或 Ctrl+K 搜「扫码」',
    text: '在可信 Wi-Fi 下开启局域网访问，手机扫码进入。扫码不便时，复制地址，在手机浏览器打开并输入 6 位配对码。多网卡时请选与手机同网段的地址。\n手机底部切换写词、AI、图库和改图；平板点顶部 AI 打开助手。浏览器菜单可尝试「添加到主屏幕」；普通 HTTP 下可能只能创建快捷方式。\n工作台需保持运行，账号与密钥只在电脑上管理。配对设备共用图库和付费额度。用完请停止访问，或重置配对码让旧设备重新验证。'
  },
];

let appGuideBound = false;
let appGuideFilter = 'all';

function positionAppGuidePopover() {
  const btn = $('appGuideBtn'), pop = $('appGuidePopover');
  if (!btn || !pop || pop.hidden) return;
  const r = btn.getBoundingClientRect();
  const maxLeft = Math.max(12, window.innerWidth - pop.offsetWidth - 12);
  pop.style.left = Math.max(12, Math.min(maxLeft, r.right - pop.offsetWidth)) + 'px';
  pop.style.top = Math.min(window.innerHeight - 120, Math.max(8, r.bottom + 6)) + 'px';
}

function renderAppGuideList() {
  const list = $('appGuideList');
  if (!list) return;
  const query = ($('appGuideSearch')?.value || '').trim().toLowerCase();
  const visible = APP_GUIDE_ITEMS.filter(item => {
    if (appGuideFilter !== 'all' && item.group !== appGuideFilter) return false;
    if (!query) return true;
    return [item.title, item.where, item.text, item.groupLabel].some(text =>
      text.toLowerCase().includes(query) || DeskI18n.translate(text).toLowerCase().includes(query));
  });
  if (!visible.length) {
    list.innerHTML = '<div class="app-guide-empty">没有找到匹配“' + escapeHTML(query) + '”的功能说明</div>';
    return;
  }
  list.innerHTML = visible.map(item => (
    '<article class="app-guide-card">' +
      '<div class="app-guide-card-head"><strong>' + escapeHTML(item.title) + '</strong><span>' + escapeHTML(item.where) + '</span></div>' +
      '<p>' + escapeHTML(DeskI18n.translate(item.text)).replace(/\*\*([^*]+)\*\*/g,'<strong>$1</strong>') + '</p>' +
    '</article>'
  )).join('');
}

function closeAppGuide() {
  const btn = $('appGuideBtn'), pop = $('appGuidePopover');
  if (!pop || pop.hidden) return;
  pop.hidden = true;
  if (btn) btn.setAttribute('aria-expanded', 'false');
}

function toggleAppGuide(forceOpen) {
  const btn = $('appGuideBtn'), pop = $('appGuidePopover');
  if (!btn || !pop) return;
  const open = typeof forceOpen === 'boolean' ? forceOpen : pop.hidden;
  if (!open) { closeAppGuide(); return; }
  pop.hidden = false;
  btn.setAttribute('aria-expanded', 'true');
  renderAppGuideList();
  positionAppGuidePopover();
  $('appGuideSearch')?.focus();
}

function bindAppGuide() {
  if (appGuideBound) return;
  const btn = $('appGuideBtn');
  if (!btn) return;
  appGuideBound = true;
  document.addEventListener('desk-language-change', renderAppGuideList);
  let pop = $('appGuidePopover');
  if (!pop) {
    pop = document.createElement('div');
    pop.id = 'appGuidePopover';
    pop.className = 'app-guide-popover';
    pop.setAttribute('role', 'region');
    pop.setAttribute('aria-label', '软件功能白话速览');
    pop.hidden = true;
    pop.innerHTML = (
      '<div class="app-guide-head">' +
        '<strong>功能白话速览</strong>' +
        '<small>不遮挡界面 · 点外面或 Esc 随时收起</small>' +
        '<button type="button" id="appGuideClose" class="icon-btn" aria-label="关闭功能速览">×</button>' +
      '</div>' +
      '<div class="app-guide-controls">' +
        '<button type="button" id="appGuideStart" aria-controls="starterPane" aria-expanded="false">从零开始</button>' +
        '<button type="button" id="appGuideQuickCmdBtn" class="quiet" aria-controls="quickCommandDialog" aria-haspopup="dialog" aria-keyshortcuts="Control+K">快速命令 · Ctrl+K</button>' +
        '<input id="appGuideSearch" class="app-guide-search" type="search" placeholder="搜说明：提示词 / 归档 / 过滤…" aria-label="搜索功能说明">' +
      '</div>' +
      '<div id="appGuideTabs" class="app-guide-tabs" role="group" aria-label="按区域筛选">' +
        '<button type="button" data-guide-group="all" class="active">全部</button>' +
        '<button type="button" data-guide-group="right">右 · 图库与命名</button>' +
        '<button type="button" data-guide-group="mid">中 · 写词与过滤</button>' +
        '<button type="button" data-guide-group="left">左 · AI 与分镜</button>' +
      '</div>' +
      '<div id="appGuideList" class="app-guide-list"></div>'
    );
    pop.insertAdjacentHTML('beforeend',`<section id="starterPane" aria-label="从零开始" hidden>
  <div id="starterHome">
    <h3>你想先做什么</h3>
    <p>选一件事，从第一步开始。定位只会标出位置，不会提交任务。</p>
    <div id="starterRoutes"></div>
    <details class="starter-terms"><summary>看懂常用词</summary>
      <p><b>提示词</b> 是给画图模型的描述。正面写想要的，负面写想避免的。</p>
      <p><b>种子（Seed）</b> 决定随机起点。尽量保持其他参数不变，方便对照一处改动。</p>
      <p><b>步数（Steps）</b> 是单张图的计算步数，不是张数。<b>Guidance</b> 控制画面对提示词的响应强度，不是越大越好。</p>
      <p><b>画师串</b> 是一组影响画风的标签。<b>分镜</b> 是按顺序写出的单幅画面。</p>
      <p><b>NovelAI 点数</b> 用于生图；助手 API 或 Codex 的用量另算。使用外部 AI 时，选中的素材可能发送给该服务。</p>
    </details>
  </div>
  <div id="starterTask" hidden>
    <header><button type="button" class="quiet" id="starterTaskBack">‹ 全部任务</button><h3 id="starterTaskName"></h3></header>
    <p id="starterState"></p>
    <div id="starterLab" hidden>
      <strong>试着搭一组正面提示词</strong>
      <div class="starter-builder">
        <label>主体<select><option value="orange cat">橘猫</option><option value="white sailboat">白帆船</option><option value="small wooden cottage">木屋</option><option value="red bicycle">红色自行车</option></select></label>
        <label>场景<select><option value="lakeside, soft morning light">清晨湖畔</option><option value="seaside, sunset">日落海边</option><option value="rainy night, warm lights">雨夜暖灯</option></select></label>
        <label>风格<select><option value="watercolor, soft colors">清新水彩</option><option value="anime style, clean lineart">清爽动漫</option><option value="oil painting, rich colors">浓彩油画</option></select></label>
      </div>
      <output id="starterOutput" aria-live="polite"></output>
      <div><small>本地练习，不调用 AI</small><button type="button" class="quiet" id="starterCopy">复制</button><button type="button" id="starterPreview">预览填入</button></div>
    </div>
    <div id="starterSteps"></div>
  </div>
</section>`);
    document.body.append(pop);
    document.body.insertAdjacentHTML('beforeend',`<aside id="starterHint" aria-label="定位提示" hidden>
  <div><b id="starterTipTitle"></b><button type="button" aria-label="结束定位" id="starterTipClose">×</button></div>
  <p id="starterTipText" role="status"></p>
  <div><button type="button" id="starterStepBack">返回步骤</button><button type="button" id="starterStepNext">下一处 ›</button></div>
</aside>`);
  }
  bindStarterGuide(pop);
  btn.onclick = () => toggleAppGuide();
  $('appGuideClose').onclick = () => closeAppGuide();
  $('appGuideQuickCmdBtn').onclick = () => {
    closeAppGuide();
    btn.focus({preventScroll:true});
    openQuickCommands();
  };
  $('appGuideSearch').oninput = () => renderAppGuideList();
  $('appGuideTabs').onclick = e => {
    const tab = e.target.closest('[data-guide-group]');
    if (!tab) return;
    appGuideFilter = tab.dataset.guideGroup;
    for (const node of $('appGuideTabs').querySelectorAll('button')) {
      node.classList.toggle('active', node === tab);
    }
    renderAppGuideList();
  };
  document.addEventListener('pointerdown', e => {
    if (!pop.hidden && !pop.contains(e.target) && !btn.contains(e.target)) closeAppGuide();
  }, true);
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !e.isComposing && !pop.hidden) {
      e.preventDefault();
      e.stopImmediatePropagation();
      closeAppGuide();
      btn.focus();
    }
  }, true);
  window.addEventListener('resize', () => positionAppGuidePopover());
}

// A visual pointer, not a macro: no clicks, writes to the editor, or model requests.
function bindStarterGuide(pop){
  const account=['accountBtn','连接生图账号','打开账号页，在本机填入 NovelAI 的 Persistent API Token，点「保存并连接」。这里不填 AI 服务的密钥。'];
  const model=['aiProvider','选择 AI 连接','在助手顶部选平台。订阅账号在「参数与预设」里登录；本机 Codex 先登录 CLI。用自己的 API 时，点「连接」添加接口。'];
  const picker=['chatModel','切换模型','点金色模型框切换，切图自动沿用。点框下方的圆框可恢复最近 3 套 AI 设置。普通模式下，API 和本机 Codex 可点「刷新」更新列表。思考和速度在「参数与预设」里调整。'];
  const cost=['costPanel','核对用量','首次建议只试 1 张。先看张数、预计点数和余额。0 点不等于 AI 免费，自动命名也可能调用 AI。'];
  const pick=['gallerySection','从图库选图','单击缩略图查看大图，每张图保留自己的画稿和对话。在「全部」或筛选结果里，点缩略图左上角的文件夹名可直接进该图所在的文件夹。只想引用时，把缩略图直接拖到 AI 助手，不会切图或生成。'];
  const sequenceModel=['aiProvider','选择本机 Codex 或 API','连续出图和小说生图都跟随助手。展开分镜面板的「跟随 AI 助手」可选连接、模型、思考和速度。规划后本轮固定使用当时的设置。不使用 ChatGPT 订阅。'];
  const study=['reverseResearchOpen','打开反推研究','可用当前图或导入示例。选择支持看图的助手模型，或已安装并登录的本机 Codex。两者都需要联网。'];
  const start=['positive','写想看到的画面','先写主体、背景和光线。负面框写不希望出现的内容，不需要时可留空。正面框按 Ctrl+Enter 会生图。'];
  const routes={
    first:['画第一张图','从空白画稿开始',[account,start,
      ['size','选择画幅','竖图适合人物，横图适合风景。初次可沿用现有尺寸，其余参数先不动。'],cost,
      ['generateBtn','手动生成','点击「生成图片」可能直接扣点，不一定有第二次确认。完成后到图库看结果。']]],
    picture:['用自己的图片','导入、查看、再编辑',[
      ['importBtn','导入图片','选择要加入本地图库的图片，也可以把文件拖进工作台。导入本身不会生图。'],pick,
      ['reuseBtn','查看原图的提示词','有生成信息的图片可以载入提示词与参数。没有原词时，用「反推研究」从画面推测。'],study]],
    assistant:['AI 写词与对话','随时切换模式',[model,picker,
      ['aiChatMode','选择模式','「提示词」帮你把关构图和冲突，「专注执行」只改你指定的地方，「纯净对话」自由聊完照常填词。'],
      ['chatInput','描述画面或修改要求','拖入参考图后，想保留动作和背景就点「只换画风」，想连场景一起换就点「只留角色重画」。「自动清旧冲突」默认开启。发送前先核对是否开启「AI 填入后生图」。'],
      ['chatSend','发送前检查','发送会调用 AI，成功时可能替换当前提示词。开启「填入后生图」还会自动生成。'],start,cost]],
    research:['从图找提示词','只分析，不自动生图',[study,
      ['reverseResearchOpen','选图和本轮重点','例如：保留主体位置，重点看水彩笔触。只查本地收藏时取消法典联网检索。'],
      ['reverseResearchOpen','分析并看结果','「只反推一次」不生图，但消耗 AI 用量：L1 对话直推及原自由反推调用 1 次，L2 深度反推及 L3 原综合研究调用 2 次。可复制或预览填入；试生成要另行确认。']]],
    iterate:['自动试图选优','让 AI 逐轮调整',[account,study,
      ['reverseResearchOpen','先算好预算','在顶部填轮数和每轮张数，点「开始自动迭代」。例如 2 轮、每轮 1 张，最多出 2 张；含评分，L1 最多调用 AI 4 次，L2 和原综合研究最多 6 次。点数上限只管 NovelAI。'],
      ['reverseResearchOpen','看评分与停止','确认报价才跑图。「＋ 新任务」可并行研究，点顶部标签切换。返回主界面不会停，「停止当前任务」不影响其他任务。同账号逐张排队出图，最佳评分只供参考。']]],
    continuous:['画连续动作','从开头画到结尾',[sequenceModel,
      ['continuousOpen','展开连续出图','写开头和结尾，例如小船离岸 → 抵达灯塔。中间节点可留空。'],
      ['continuousPlan','先规划再生图','手选总张数或让 AI 决定。默认 AI 读图写词，不扣参考点。要用 NovelAI 精确参考才打开「生图带参考」。随时点红色「终止任务」，之后可继续剩余分镜。']]],
    novel:['给小说配图','把文字拆成分镜',[sequenceModel,
      ['novelGenOpen','展开小说生图','贴一小段有画面变化的文字。补充想保持的人物特征、风格或镜头节奏。'],
      ['novelPlan','逐镜检查','点规划会把原文发给 AI。默认 AI 读图不扣参考点；「生图带参考」和「AI 审核」默认关闭。确认报价才生图，随时点红色「终止任务」。']]],
    gallery:['看大图和找图','切换图库、放大预览',[pick,
      ['zoomImageBtn','放大当前图片','点主图，或移到图上点右上角的「放大预览」。在预览中单击图片可返回。'],
      ['galleryDockBtn','调整图库','拖动主图与图库之间的分隔线调整大小。点「放右侧」或「放下方」才切换方向。'],
      ['galleryTheaterBtn','打开大画廊','想同时挑选多张图时，在大画廊里浏览；不需要重新生成。']]]
  };
  const launcher=$('appGuideStart'),pane=$('starterPane'),hint=$('starterHint');
  let route=null,index=0,marked=null,steps=[];
  const visible=node=>node&&node.getClientRects().length&&!node.closest('[inert]')&&getComputedStyle(node).visibility==='visible';
  function dismiss(){
    marked?.classList.remove('starter-highlight');
    marked=null;hint.hidden=true;
  }
  function resolve(id){
    const el=$(id);
    if(lineageBrowserOpen)return [$('lineageEditorTab'),'请先点「编辑工作台」返回，当前在图谱系。'];
    if(workflowActive&&['positive','reverseResearchOpen','continuousOpen','novelGenOpen'].includes(id))
      return [$('workflowToggle'),'此步骤适用于普通画稿。需要时先退出分镜工作流。'];
    if(id==='positive'&&visible(el.closest('label.prompt')))return [el.closest('label.prompt')];
    if(id==='galleryDockBtn'&&!visible(el)&&!$('gallerySection').hidden){
      const bar=$('galleryDivider');
      return [visible(bar)?bar:$('gallerySection'),conciseModeEnabled?'可拖分隔线调整大小。要更改方向，请切回普通模式并拉宽图片区。':'拖动分隔线调整大小。把图片区拉宽到 680 像素以上，就能手动切换方向。'];
    }
    if(id==='chatModel'&&visible($('apiModelPicker')))return [$('apiModelPicker')];
    if(visible(el))return [el];
    if(id==='continuousPlan'&&visible($('continuousOpen')))return [$('continuousOpen'),'先展开连续出图，再填写开头、结尾并规划分镜。'];
    if(id==='novelPlan'&&visible($('novelGenOpen')))return [$('novelGenOpen'),'先展开小说生图，再粘贴原文并规划分镜。'];
    if(['aiProvider','chatModel','aiChatMode','chatInput','chatSend','continuousOpen','continuousPlan','novelGenOpen','novelPlan','reverseResearchOpen'].includes(id)){
      if(!visible($('leftSidebar')))return [$('toggleAI'),'先展开 AI 助手，再从「速览」回到这个步骤。'];
      if($('leftSidebar').dataset.tab!=='chat')return [document.querySelector('[data-left-tab=chat]'),'先切换到「AI 助手」。'];
    }
    if(['gallerySection','galleryDockBtn','galleryTheaterBtn'].includes(id)&&visible($('galleryCollapseBtn')))
      return [$('galleryCollapseBtn'),'先展开图库，再找这个按钮。'];
    if(visible($('artistBack')))return [$('artistBack'),'需要时先从画师库返回工作台。'];
    if(conciseModeEnabled)return [$('conciseModeToggle').closest('label'),'此功能在普通模式中。需要时手动关闭「简洁模式」。'];
    return [null,'当前布局下没有显示这个控件，请回到普通工作台再找。'];
  }
  function point(i){
    const [id,title,body]=steps[i];
    dismiss();
    const [target,why]=resolve(id);
    if(!visible(target)){toast(why||'请先回到编辑工作台。');return;}
    index=i;
    closeAppGuide();
    marked=target;
    target.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});
    target.classList.add('starter-highlight');
    $('starterTipTitle').textContent=(i+1)+' / '+steps.length+'  ·  '+title;
    $('starterTipText').textContent=why||body;
    $('starterStepNext').hidden=!!why||i===steps.length-1;
    hint.hidden=false;
    const r=target.getBoundingClientRect(),w=hint.offsetWidth,h=hint.offsetHeight;
    const x=r.right+w+12<=innerWidth?r.right+9:r.left>=w+12?r.left-w-9:r.left;
    const y=x>=r.right||x+w<=r.left?r.top:r.bottom+h+10<=innerHeight?r.bottom+8:r.top-h-8;
    hint.style.left=Math.max(8,Math.min(x,innerWidth-w-8))+'px';
    hint.style.top=Math.max(8,Math.min(y,innerHeight-h-8))+'px';
    $('starterStepBack').focus({preventScroll:true});
  }
  $('starterRoutes').innerHTML=Object.entries(routes).map(([key,[title,subtitle]],i)=>
    '<button type="button" data-start-route="'+key+'"><span>0'+(i+1)+'</span><strong>'+title+'</strong><small>'+subtitle+'</small></button>'
  ).join('');
  function showRoute(key){
    route=key;index=0;
    $('starterHome').hidden=!!route;$('starterTask').hidden=!route;
    pane.scrollTop=0;
    if(!route)return;
    const pure=route==='assistant'&&isPureChat();
    steps=pure?[
      ['aiProvider','选择 AI 连接','支持 ChatGPT 订阅、本机 Codex、本机 Antigravity 和已连接的 API。'],
      ['chatModel','选择模型','需要附图时，请先选择支持看图的模型。'],
      ['aiChatMode','随时切换模式','纯净对话不附带写词规则、技能或自动清冲突，照常填入提示词。'],
      ['chatInput','输入修改要求','可拖入图片或画师串，随当前画稿一起发送。回复可以复制或重新应用。'],
      ['chatSend','确认写入目标','检查写入的是哪张图或分镜，开启「填入后生图」还会自动生成。']
    ]:routes[route][2];
    $('starterTaskName').textContent=pure?'与 AI 直接对话':routes[route][0];
    $('starterLab').hidden=route!=='first';
    $('starterSteps').innerHTML=steps.map(([id,name,body],i)=>
      '<button type="button" data-start-step="'+i+'"><span>'+(i+1)+'</span><b>'+name+'</b><small>'+body+'</small><em>定位</em></button>'
    ).join('');
    $('starterState').textContent=route==='assistant'?
      (pure?'纯净对话会自动填入提示词。':'')+(aiAutoGenerateEnabled?'当前已开启 AI 填入后生图，发送前请留意费用。':'当前未开启 AI 填入后生图。'):
      route==='gallery'||route==='picture'?'定位只高亮，不会切图或导入。':
      route==='research'?'只做分析不需要连接 NovelAI 生图账号。':
      ($('accountBtn').classList.contains('connected')?'NovelAI 已连接 · 生图前再核对点数。':'NovelAI 未连接 · 可以先了解步骤，生图前再连接。');
    $('starterTaskBack').focus({preventScroll:true});
  }
  function switchPane(show){
    pane.hidden=!show;
    $('appGuideTabs').hidden=$('appGuideList').hidden=show;
    launcher.textContent=show?'功能列表':'从零开始';
    launcher.setAttribute('aria-expanded',String(show));
    if(show&&route)showRoute(route);
    positionAppGuidePopover();
  }
  launcher.onclick=()=>switchPane(pane.hidden);
  $('emptyStart').onclick=()=>{
    showRoute(null);toggleAppGuide(true);switchPane(true);
    $('starterRoutes').querySelector('button').focus({preventScroll:true});
  };
  $('starterRoutes').onclick=e=>{
    const row=e.target.closest('[data-start-route]');
    if(row)showRoute(row.dataset.startRoute);
  };
  $('starterTaskBack').onclick=()=>{showRoute(null);$('starterRoutes').querySelector('button').focus();};
  $('starterSteps').onclick=e=>{
    const row=e.target.closest('[data-start-step]');
    if(row)point(Number(row.dataset.startStep));
  };
  $('starterStepNext').onclick=()=>point(index+1);
  $('starterStepBack').onclick=()=>{
    dismiss();toggleAppGuide(true);
    $('starterSteps').children[index].focus();
  };
  $('starterTipClose').onclick=dismiss;
  function compose(){
    $('starterOutput').textContent=Array.from($('starterLab').querySelectorAll('select'),s=>s.value).join(', ');
  }
  $('starterLab').onchange=compose;
  compose();
  $('starterCopy').onclick=()=>copyText($('starterOutput').textContent);
  $('starterPreview').onclick=()=>{
    if(workflowActive||lineageBrowserOpen||switchingImage||$('promptPasteBtn').disabled){
      toast('请先回到普通画稿并等待载入，或复制示例。');return;
    }
    closeAppGuide();
    openPromptPaste(JSON.stringify({positive:$('starterOutput').textContent},null,2));
  };
  $('appGuideSearch').addEventListener('input',()=>{if(!pane.hidden)switchPane(false);});
  document.addEventListener('pointerdown',e=>{if(marked&&!hint.contains(e.target))dismiss();},true);
  const handleKey=e=>{
    if(e.isComposing)return;
    if(e.key==='Escape'&&marked){e.preventDefault();e.stopPropagation();dismiss();$('appGuideBtn').focus();}
    if(e.ctrlKey&&e.key==='Enter'){e.preventDefault();e.stopPropagation();}
    if(e.key==='Delete'||e.key==='F2')e.stopPropagation();
  };
  pop.addEventListener('keydown',handleKey);
  hint.addEventListener('keydown',handleKey);
  window.addEventListener('resize',dismiss);
}
