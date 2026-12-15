# Contributing to NovelAI Desk · 参与贡献

[中文 README](README.md) · [English README](README.en.md) · [Issues](https://github.com/Mizifelix/NovelAI-Desk/issues/new/choose)

## 先选仓库 / Choose a repository

- **桌面端 / Desktop** — 界面、工作区、队列、图库和服务接入在这里反馈。本仓库源码公开，仅限非商业使用。 / Use this repository for the UI, workspaces, queues, gallery and connected services. Its source is available under [PolyForm Noncommercial 1.0.0](LICENSE.md).
- **Python 组件 / Python utilities** — 提示词解析、元数据读取与模型目录工具在 [Creative Desk Kit](https://github.com/Mizifelix/creative-desk-kit)（MIT）。请勿未经授权跨仓库搬运主程序代码。 / The separate package is MIT-licensed. Do not copy desktop code into it without authorization.

## 反馈 / Reports

写明公开版本、Windows 版本、操作步骤和预期结果。模型问题可附服务类型和公开模型 ID。请用虚构内容，不上传登录信息、原图、生成记录、数据库、完整日志或本机路径。已收费的任务不必为反馈重跑。

Include the public version, Windows version, minimal steps and expected result. Use sample prompts and redact messages. Do not share credentials, original images, generation history, local paths, data directories or unfiltered logs. Never repeat a paid request just to file a bug.

## 开发 / Development

1. Fork the repository and create a branch. Set up Python 3.12 on Windows as in the [build instructions](README.en.md#build). / 在独立分支开发，按构建说明准备环境。
2. Keep changes focused. Preserve image-specific chats, task ownership, fee confirmations and separation of public data. / 保留每图会话、任务归属、费用确认和公开版数据隔离。
3. Run the relevant checks. From an activated environment at the repository root, the following command matches the offline checks on pull requests. / 激活环境后，在仓库根目录运行以下离线短测：

```powershell
cd source
python -B -m unittest -v test_app.AppTests.test_png_multicharacter_metadata test_app.AppTests.test_webp_metadata test_app.AppTests.test_stealth_metadata test_app.AppTests.test_no_metadata_is_not_invented test_app.AppTests.test_artist_site_shortcut_keeps_full_ai_reference test_ai_providers.OfflineTests.test_research_codex_declared_model_and_efforts
```

4. Explain what changed and what was tested. Use synthetic samples only. For changes to user-facing behavior update the Chinese and English instructions. / 说明改动与验证范围，只用测试数据，同步双语说明。

Only contribute work you may submit under the project's license. Preserve [copyright notices](COPYRIGHT.md) and [third-party terms](THIRD_PARTY_NOTICES.md). / 请仅提交有权按本项目许可发布的内容，保留版权与第三方声明。
