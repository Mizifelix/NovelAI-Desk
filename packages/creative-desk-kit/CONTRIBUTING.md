# Contributing · 参与贡献

Use [NovelAI Desk Issues](https://github.com/Mizifelix/NovelAI-Desk/issues/new/choose) and mention `packages/creative-desk-kit` for Python package reports.
桌面端与 Python 组件共用一个反馈入口。组件问题请注明 `packages/creative-desk-kit`。

1. Fork, clone and use Python 3.10+ in a virtual environment. / 在独立虚拟环境中开发。
2. Add a focused case to `test_prompts.py`, `test_metadata.py` or `test_codex.py`. / 请把对应的例子放入已有测试文件。
3. From the repository root / 在仓库根目录运行：

```sh
cd packages/creative-desk-kit
python -m pip install -e ".[images]"
python -B -m unittest discover -v
python -B examples/offline.py
```

Use fictional catalogs, tiny generated fixtures and synthetic prompts. Never send a request or invoke a real model in tests. Keep Pillow optional, preserve empty slots and ordering, and document interface changes in all three README languages.
使用虚构目录、微型测试样本和示例词，不调用真实模型。Pillow 必须保持可选，保留空槽与顺序，接口变更同步中文、英文和日文说明。

Submit only code you may release under [MIT](LICENSE). Do not copy code from the noncommercial desktop application or third-party packages without separate authorization.
请只提交有权按 MIT 发布的内容。未经单独授权，不得从非商业主程序或第三方包复制代码。
