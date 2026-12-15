# NovelAI Desk · Python 工具包

**简体中文** · [English](README.md) · [日本語](README.ja.md)

[![Tests](https://github.com/Mizifelix/NovelAI-Desk/actions/workflows/kit.yml/badge.svg)](https://github.com/Mizifelix/NovelAI-Desk/actions/workflows/kit.yml) · Python 3.10+ · [MIT](LICENSE) · [返回 NovelAI Desk](../../README.md)

从图片中读出可编辑的提示词，拆分标签时保留权重组内的逗号，再判断所选模型是否支持看图。三个 Python 模块可单独导入，不依赖桌面主程序，也不需要登录、API 密钥或运行 Codex。

## 先跑一个例子

```sh
git clone https://github.com/Mizifelix/NovelAI-Desk.git
cd NovelAI-Desk/packages/creative-desk-kit
python -m pip install ".[images]"
python examples/offline.py
```

[离线示例](examples/offline.py) 在内存里创建一张微型 PNG，解析提示词并打印命令参数，不发请求、不启动 CLI。只需要提示词或模型适配时，执行 `python -m pip install .` 即可，无额外运行时依赖。

## 1 · 保留权重拆词

```python
from creative_desk_kit.prompts import artist_tags, parse_bundle, parse_prompt

line = "lake, 1.2::artist:ink, fog::, lake"
assert parse_prompt(line) == ["lake", "1.2::artist:ink, fog::", "lake"]
assert artist_tags(line) == "1.2::artist:ink::"
assert artist_tags(line, keep_artist=False) == "lake, 1.2::fog::, lake"

card = parse_bundle({
    "positive": line, "negative": "text",
    "characters": [{"name": "A", "positive": "blue coat", "negative": ""}],
})
assert card["characters"][0]["negative"] == ""
```

只在最外层按英文逗号、中文逗号和换行切分。相同标签不会被去重，顺序不变。`parse_bundle` 支持字典或 JSON 文本，保留画面与角色正负面、空角色位，剔除无关元数据。

## 2 · 读取自己的 PNG 或 WebP

安装 `images` 可选依赖，把 `sample.png` 换成有权查看的图片路径。

```python
from pathlib import Path
from creative_desk_kit.metadata import read_metadata

record = read_metadata(Path("sample.png").read_bytes())
if record is not None:
    print(record["parameters"], len(record["characters"]))
```

支持 PNG Comment、`stealth_pngcomp` 与 WebP EXIF UserComment。结果含 `positive`、`negative`、`characters`、`parameters`。普通图片没有可识别的生成信息时返回 `None`；损坏或不支持的数据可能抛出异常。仅支持单帧，上限 32 MiB、2²⁴ 像素。不会修改原图。提示词本身可能包含隐私。

## 3 · 从目录选择 Codex 模型

```python
from creative_desk_kit.codex import build_exec_args, parse_catalog

catalog = {"models": [{
    "slug": "demo-vision", "display_name": "Demo", "visibility": "list",
    "input_modalities": ["text", "image"],
    "supported_reasoning_levels": [{"effort": "high"}],
    "service_tiers": [{"id": "priority"}],
}]}
models = parse_catalog(catalog, require_image=True)
args = build_exec_args(models["demo-vision"], effort="high", speed="fast")
assert args[-1] == "-"
```

上面的模型是虚构样例。可以传入字典，或兼容版本 `codex --no-daemon debug models --bundled` 输出的 JSON。只列出可见模型；未声明的强度或速度会抛出 `ValueError`，省略则沿用 CLI 默认值。目录可见不代表账号一定有使用权限。

**只构造参数，不替你执行。** 自行运行时使用可信程序和干净的工作目录，通过标准输入发送提示词，不要拼接成 Shell 字符串。只读模式不代表断网，实际运行仍可能向服务商发送内容并消耗额度。

## 来源与授权

由维护者从 [NovelAI Desk 公开版 fb352a5](https://github.com/Mizifelix/NovelAI-Desk/tree/fb352a5cd4a0ec5d6b74f40ecd42895405f94422/source) 的提示词结构与过滤、图片读取和模型能力选择逻辑提取改编。安装时不引入桌面程序。

[MIT](LICENSE) 只适用于 `packages/creative-desk-kit/` 子目录，保留版权和许可声明即可商用。[NovelAI Desk 主程序](../../LICENSE.md) 仍限非商业使用。第三方软件与用户素材不在本许可范围内。本工具包并非官方 SDK。

[参与贡献与测试](CONTRIBUTING.md) · [反馈问题](https://github.com/Mizifelix/NovelAI-Desk/issues/new/choose)
