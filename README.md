# NovelAI Desk

Windows 图片、提示词与 AI 任务工作台。

**2.0.4-public.1** · [下载 Windows 版](https://github.com/Mizifelix/NovelAI-Desk/releases/download/v2.0.4-public.1/NovelAI-Desk-2.0.4-public.1-win-x64.zip) · [English](README.en.md)

## 功能

| 功能 | 内容 |
| --- | --- |
| 三栏工作台 | AI 与素材、提示词与参数、图片预览与图库；支持调节栏宽、隐藏 AI 栏、专注编辑 |
| 独立图片工作区 | 每张图分别保存提示词、AI 对话和任务关联，后台继续处理回复与生图 |
| AI 提示词编辑 | 接入 ChatGPT、DeepSeek、Claude、Grok 和 OpenAI 兼容接口，按画面与角色字段填入 |
| 原图／AI 编辑版 | 切换编辑器和生图使用的提示词；AI 返回内容写入对应图片的 AI 编辑版 |
| AI 填入后生图 | 开关默认关闭；开启后按请求独立提交，使用对应任务当前参数生成，显示各任务完成或失败状态 |
| 核心与词块 | 画风、角色正负核心，锁定字段，提示词块和高级提示词开关 |
| 标签编辑 | 文本与标签视图、搜索、多选复制、添加、删除和排序 |
| 预设切换 | 点击预设替换并亮起，再次点击恢复；画风、整套和角色分别管理 |
| 一键 AI 命名 | 使用视觉模型看图命名，或按图片提示词命名 |
| 分镜工作流 | 继承角色与画风，编辑每镜场景和动作，对照上一镜、选图与定稿 |
| 分镜核心识别 | 按本镜图片识别画风与角色核心，编辑结果、选择对应角色或换 AI 重识别 |
| 图库整理 | 导入、收藏、重命名、批量选中、移动与新建文件夹；活动任务图片置顶 |
| 参数与导出 | 读取图片元数据，调整模型、尺寸、采样与种子，查看 Token 和费用，复制或导出提示词 |

## 开始使用

1. 安装 Microsoft Edge WebView2 运行时。
2. 解压下载包，运行 `NovelAI Desk.exe`。
3. 连接 NovelAI 账户，导入图片或填写提示词。
4. 在 AI 助手中配置连接与模型。

图片生成和 AI 编辑使用所连接账户的额度。看图命名、图片参考和核心识别使用支持图片输入的模型。

默认数据目录：`%LOCALAPPDATA%\NovelAI Desk Public`。

[操作说明](docs/GETTING_STARTED.md) · [数据与隐私](docs/PRIVACY.md) · [反馈问题](https://github.com/Mizifelix/NovelAI-Desk/issues)

## 源码运行与构建

Windows、Python 3.12、Microsoft Edge WebView2。

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r .\source\requirements-build.txt
.\.venv\Scripts\python.exe .\source\app.py
```

构建单文件程序：

```powershell
.\.venv\Scripts\python.exe .\source\build.py
```

输出：`source/dist/NovelAI Desk.exe`。

首次 Token 计数会下载对应模型的词表并缓存到本地。

## 授权

[版权说明](COPYRIGHT.md) · [第三方许可](THIRD_PARTY_NOTICES.md)
