# Contributing · 参与贡献

Use [Issues](https://github.com/Mizifelix/creative-desk-kit/issues/new/choose) for this library. For the Windows interface, use [NovelAI Desk](https://github.com/Mizifelix/NovelAI-Desk/issues).
本库只处理通用组件；桌面界面问题请在主程序仓库提交。中英文均可。

1. Fork, clone and use Python 3.10+ in a virtual environment. / 在独立虚拟环境中开发。
2. Add a focused case to `test_prompts.py`, `test_metadata.py` or `test_codex.py`. / 请把对应的例子放入已有测试文件。
3. From the repository root / 在仓库根目录运行：

```sh
python -m pip install -e ".[images]"
python -B -m unittest discover -v
python -B examples/offline.py
```

Use fictional catalogs, tiny generated fixtures and synthetic prompts. Never send a request or invoke a real model in tests. Keep Pillow optional, preserve empty slots and ordering, and document interface changes in both languages.
使用虚构目录、微型测试样本和示例词，不调用真实模型。Pillow 必须保持可选，保留空槽与顺序，接口变更同步中英文说明。

Submit only code you may release under [MIT](LICENSE). Do not copy code from the noncommercial desktop application or third-party packages without separate authorization.
请只提交有权按 MIT 发布的内容。未经单独授权，不得从非商业主程序或第三方包复制代码。
