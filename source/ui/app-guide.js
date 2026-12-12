'use strict';
const APP_GUIDE_ITEMS = [
  {
    group: 'left', groupLabel: '左 · AI 与分镜',
    title: '换风清冲突：默认开启，可随时关闭', where: '左侧输入框上方 · 普通与简洁模式',
    text: '「换风清冲突」开关就在「优化提示词 / 调整构图 / 延展画面 / 换此画风 / 换视角」右侧，默认开启，不用多点一次，也不用开技能；开是高亮，关是弱化，切换自动保存，重启仍保留，普通与简洁模式共用同一状态。直接贴画师串、完整参考词或改写要求即可：开启时按本轮文字和新附图替换，联动清理画面与角色正负面四区的旧画风、旧动作和冲突负面；没指定动作也没附新图，就保持当前统一姿势，不混入历史旧图。接近或超过 Token 预算会主动去重精简，不硬截权重组，也不因超限拒回或阻止生成。关闭后不额外注入强替换清冲突策略，方便温和增补，随时可再打开。切换开关不会往输入框塞字，也不覆盖已输入内容；旁边五枚快捷按钮仍只追加指令，保留已贴参考词，重复点击不会叠写，窄栏按组排成两列，仍由你点击发送。「换此画风」适合先贴完整参考词或画师串，再一键追加专用要求：只取画风壳，整块换掉旧画师和旧画风，不照抄参考人物、外貌、服装、动作或背景，保留当前图内容；权重按新画风调整，包括新画师配比和全稿权重密度，压平旧稿多余高权重长句。「换视角」严格分开机位、身体/头部朝向、视线与可见部位，不擅自回头；跨四区删冲突负面，多人朝向负面分角色隔离。任意视角（正面/背面/侧面/俯视/仰视/远景/特写/过肩/荷式/第一人称）在 AI 回复填入画稿与触发自动/连续生图前，会按本轮指令意图与新旧草稿差异自动清理明确打架的旧负面、互斥景别与背对不可见五官（跳过否定要求、显式保留的回头/过肩及 🔒 已锁核心）；「提示词检查」也提供「一键清理冲突词」并支持撤销，不阻断生图。已锁核心和只读内容保持保护，历史引用例图仍随原对话保留，换模型不丢。',
  },
  {
    group: 'left', groupLabel: '左 · AI 与分镜',
    title: '轻抓手与当前词一瞥', where: '每栏顶部 · 简洁模式「查看」',
    text: '顶部细条悬停或键盘聚焦后显示「拖动换位」，拖拽和左右方向键都能调序。简洁模式的「审查过滤」默认平时仅走本地规则过滤（不调用 AI），配下方「没过才用 AI」开关控制是否在被拒失败后自动用 AI 分析写入当前图过滤；点「查看」原地查看、逐条放行或清空本图屏蔽，Esc 收起。新生成的图片会独立继承提交时前图（或当前画稿）的本图过滤词；过滤词与继承结果会独立保存到本地数据库，重启客户端后依然保留；之后修改、放行或清空只影响本图，不影响前图和其他图片。「填入后生图」可一键控制 AI 填入中间后是否立即按当前参数自动生图。',
  },
  {
    group: 'right', groupLabel: '右 · 图库与命名',
    title: '再来一张与顺手缩图', where: '图片下方 · 图库',
    text: '「再来一张」用当前画稿只生成 1 张，仍走账号、报价和费用确认，不改原张数。图库默认在主图下方，拉宽不会自动换边。普通模式图片区够宽时可点「放右侧」或「放下方」，记住你的选择。向上拖分隔条放大图库和缩略图，分栏时向左拖；拉宽整个图片区也会放大缩略图。双击分隔条复位尺寸。图库内按住 Ctrl 滚轮缩放，不按 Ctrl 正常滚动。点主图放大，再点图片返回，双击切换 100% / 适应窗口，拖动平移。大画廊里点开大图后再点图返回画廊。普通模式点图库缩略图仍载入原图提示词。「整理与维护…」收起低频工具。窄栏的「命名 / 放大 / 参数」仍是提示词命名、放大预览和提示词参数，悬停可看全名。中栏徽章标明独立画稿或联动本图，生成按钮上方可直接确认存入目录。',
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
    where: '右上工具栏 / AI 命名区 / 多选底栏',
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
    text: '点「角色 / 文件夹」直接就地展开下拉，点一下即筛选并收起；点开文件夹后下方可直接「一键改角色名」统一改夹内图的首角色名；点夹名文字可原地改名；普通删图（缩略图、标题栏、多选、大图预览）在原按钮连点两下直接删，开「直删」一下删；旧回收站单条与清空也是两下；Delete 键同样两下，开直删一下；Esc、点别处、切图或改选取消待删；分类管理「删除分类」原地连点两下，空夹清理、有图归并到未分类；「0图自动删夹」自动清掉空文件夹；点「整理与维护… → 按首角色重整」可清理历史双角色乱夹。',
  },
  {
    group: 'mid',
    groupLabel: '中 · 写词与过滤',
    title: '核心锁定（🔒）',
    where: '顶部「核心锁定」开关 · 01 画面 / 02 角色',
    text: '中栏顶部的「画师串」与「提示词检查 / AI 过滤接口」在一组，普通模式另外提供粘贴、复制与导出。开启核心锁定后显示画风/角色核心词与🔒锁定、词块、精确参考与完整导出；关闭后原有核心仍参与生图且不受锁定拦截。发送过滤已独立移至「总过滤」。把画风或主角外貌写进「核心」并锁上 🔒，之后让 AI 怎么改动作或场景，主角长相和画风都不会跑偏。点击角色标签可直接原地改名（例如把「角色 1」改成「殇」）。',
  },
  {
    group: 'mid',
    groupLabel: '中 · 写词与过滤',
    title: 'AI 发送端过滤、可视化状态与独立查词接口（不丢原词）',
    where: '工作台顶栏「总过滤」→「设置」',
    text: '顶部「总过滤」不依赖核心锁定：关闭就不做发送过滤，并收起设置入口；开启后点旁边「设置」，可修改未成年保护、预设词、画面与角色四区规则、各角色槽位规则，查看发送预览并选择 AI 审查 / 拒图分析接口。只过滤发给外部 AI 的副本，不改本地原稿或 NovelAI 生图词。简洁模式下它与左侧「审查过滤」同步，切换模式不会改写普通模式保存的开关。',
  },
  {
    group: 'mid',
    groupLabel: '中 · 写词与过滤',
    title: '画师串浏览与拖拽直接入库',
    where: '中间「画师串」按钮 · 顶部「图谱系」',
    text: '点「画师串」浏览收藏：点卡片图片直接大窗放大看高清原图，用左右按钮或 ← / → 翻看当前列表中有例图的收藏；滚轮缩放、拖动平移，双击切换 100% / 适应窗口，也支持 + / - / 0 / 1，Esc 关闭。点旁边文字进入详情，完整提示词默认展开；详情例图也能点击放大，无例图卡片则直接进入详情。把卡片或详情例图拖到右边图片区或文件夹胶囊，就能带着全套提示词存进图库，拖完不会误弹大图。画师大图中不提供图库删除，Delete 不会删除背后图片。右侧图库关闭「直删」时，同一个垃圾桶连点两下或 Delete 连按两下直接删，无确认弹窗或确认条；第一下红底金框待删，键盘操作也联动高亮图库图标，异步重绘不会打断第二下，开启「直删」则一下即删。顶部「图谱系」可查看母图与子图。画师卡片右下角 × 点一次高亮待删，再点同一个 × 直接删除；点别处、搜索、切分类或按 Esc 取消。编辑窗口也连点两次删除，删除正在查看的条目会收起详情。',
  },
  {
    group: 'left',
    groupLabel: '左 · AI 与分镜',
    title: '反推研究、自动迭代与 AI 决定张数',
    where: '普通模式左侧 · 连续出图 / 小说生图 / 反推研究',
    text: '反推研究：选择图片或导入示例。使用当前助手看图 API，或选择已安装并登录的本机 Codex CLI 独立会话。每轮两步 AI 先分析画风，再从收藏和可选的法典 V5 公开索引匹配画师串、优化分区提示词。点当前版本继续迭代，选择另一版并排看词。自动迭代按轮数、张数、点数和停滞上限控制；确认后逐张评分，从最佳版继续优化，可暂停或停止。AI 或 Codex 用量另计。试生成一张要先确认点数；预览填入前不会改动画稿。连续出图和小说生图可选「AI 决定张数」，按剧情规划可编辑分镜，确认费用才运行。'
  },
  {
    group: 'left',
    groupLabel: '左 · AI 与分镜',
    title: 'AI 助手改词、审查与失败分析',
    where: '左侧「AI 助手」',
    text: '普通模式点当前对话名称，可新建、切换对话或设置「开新删旧」。点「连接与模型」切换平台、模型、预设与技能。已完成的命名、填入等任务收为一行，点状态展开并复制结果。可切换 ChatGPT 订阅账号或自定义 API 模型；任意第三方中转站可选「自动协议 · 中转站 / 合聚 API」，填写服务商提供的 /v1 基础地址（勿填控制台）和 Key，保存后自动读取模型，也可点模型旁「刷新」。自动协议按接口声明选择 Responses、Chat Completions 或 Claude Messages；仅支持 Chat Completions 时也可手选「OpenAI 兼容」，手动选择不会被覆盖。思考、速度与看图能力以接口声明为准；模型目录不可用时可手填模型 ID，未声明协议时默认 Responses；点顶部「技能」除了自带的漫画分镜技巧，还能直接新增自己的 AI 技能，技能「删除」原地连点两下直接删；普通对话列表 × 也是连点两下直接删，不弹确认框，Esc、点别处或切换对话取消待删；点击任意技能名称即可原地无缝改名；勾「参考当前图片」对着现图提要求；下面带「AI 深度审查」和「拒绝/失败分析」；点「连续出图 / 小说生图」能拆 1～50 镜自动排队画图，图库卡片与预览下方系列条会标出「连续 1/N」等顺序，完成一轮后可在首图一键「重新再跑一遍」或打开分镜微调。开始前在应用内核对报价，按 Esc 或点取消都不会提交这一轮。',
  },
  {
    group: 'left',
    groupLabel: '左 · AI 与分镜',
    title: '故事分镜连拍',
    where: '顶部「分镜工作流」或左侧「分镜」',
    text: '先锁住角色基础和画风，再一镜一镜写当前镜头去哪、做什么动作，系统会记下上一镜结束时的衣着状态方便往下接下一镜，适合连载组图。',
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
    return (item.title + ' ' + item.where + ' ' + item.text + ' ' + item.groupLabel).toLowerCase().includes(query);
  });
  if (!visible.length) {
    list.innerHTML = '<div class="app-guide-empty">没有找到匹配“' + escapeHTML(query) + '”的功能说明</div>';
    return;
  }
  list.innerHTML = visible.map(item => (
    '<article class="app-guide-card">' +
      '<div class="app-guide-card-head"><strong>' + escapeHTML(item.title) + '</strong><span>' + escapeHTML(item.where) + '</span></div>' +
      '<p>' + escapeHTML(item.text) + '</p>' +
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
        '<input id="appGuideSearch" class="app-guide-search" type="search" placeholder="搜功能关键词，如：提示词 / 归档 / 过滤 / 并发…" aria-label="搜索功能说明">' +
      '</div>' +
      '<div id="appGuideTabs" class="app-guide-tabs" role="group" aria-label="按区域筛选">' +
        '<button type="button" data-guide-group="all" class="active">全部</button>' +
        '<button type="button" data-guide-group="right">右 · 图库与命名</button>' +
        '<button type="button" data-guide-group="mid">中 · 写词与过滤</button>' +
        '<button type="button" data-guide-group="left">左 · AI 与分镜</button>' +
      '</div>' +
      '<div id="appGuideList" class="app-guide-list"></div>'
    );
    document.body.append(pop);
  }
  btn.onclick = () => toggleAppGuide();
  $('appGuideClose').onclick = () => closeAppGuide();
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
    if (e.key === 'Escape' && !pop.hidden) {
      e.preventDefault();
      e.stopImmediatePropagation();
      closeAppGuide();
      btn.focus();
    }
  }, true);
  window.addEventListener('resize', () => positionAppGuidePopover());
}
