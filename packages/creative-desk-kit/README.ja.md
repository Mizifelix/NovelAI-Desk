# NovelAI Desk · Python ツール

[简体中文](README.zh-CN.md) · [English](README.md) · **日本語**

[![Tests](https://github.com/Mizifelix/NovelAI-Desk/actions/workflows/kit.yml/badge.svg)](https://github.com/Mizifelix/NovelAI-Desk/actions/workflows/kit.yml) · Python 3.10+ · [MIT](LICENSE) · [NovelAI Desk に戻る](../../README.ja.md)

画像からプロンプトを読み取り、重み付きのグループを崩さずにタグを分割したり、モデルが画像入力に対応しているかを調べたりできます。3 つの Python モジュールは単独でも使えます。デスクトップアプリのインストールやログイン、API キー、Codex の起動は不要です。

## サンプルを実行する

```sh
git clone https://github.com/Mizifelix/NovelAI-Desk.git
cd NovelAI-Desk/packages/creative-desk-kit
python -m pip install ".[images]"
python examples/offline.py
```

[オフラインのサンプル](examples/offline.py) は、メモリ上に小さな PNG を作成し、解析した項目とコマンド引数を表示します。外部への通信や CLI の起動は行いません。プロンプト解析とモデル一覧だけを使う場合は `python -m pip install .` でインストールでき、実行時の追加ライブラリは不要です。

## 1 · 重みを保ったままタグを分ける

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

グループの外にある半角・全角のコンマと改行だけでタグを区切ります。重複したタグも元の順番で残ります。`parse_bundle` は辞書または JSON 文字列を受け取り、画面全体とキャラクターごとのポジティブ・ネガティブプロンプト、空のキャラクター枠を保持します。無関係なメタデータは除外されます。

## 2 · PNG または WebP から生成情報を読み取る

オプションの `images` をインストールし、`sample.png` を読み取り権限のある画像のパスに置き換えてください。

```python
from pathlib import Path
from creative_desk_kit.metadata import read_metadata

record = read_metadata(Path("sample.png").read_bytes())
if record is not None:
    print(record["parameters"], len(record["characters"]))
```

PNG の Comment、`stealth_pngcomp`、WebP の EXIF UserComment に対応しています。結果は `positive`、`negative`、`characters`、`parameters` を含む辞書です。認識できる生成情報がない場合は `None` を返します。破損したデータや未対応の形式では例外が発生することがあります。対象は単一フレームの画像のみで、上限は 32 MiB、2²⁴ 画素です。元の画像は変更しません。プロンプトに個人情報が含まれる場合があります。

## 3 · Codex のモデル一覧から対応する引数を組み立てる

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

この例のモデルは架空のものです。辞書か、対応するバージョンの CLI で `codex --no-daemon debug models --bundled` を実行して得た JSON を渡してください。一覧に表示されるモデルだけが対象です。未対応の推論強度や速度を指定すると `ValueError` が発生します。省略した項目には CLI の既定値が使われます。一覧にあっても、アカウントによっては利用できないことがあります。

**引数を作成するだけで、コマンドは実行しません。** 自分で実行する場合は、信頼できる実行ファイルとクリーンな作業ディレクトリを使い、プロンプトは標準入力から渡してください。引数を連結してシェルコマンドにしないでください。読み取り専用モードでも、実際に実行すると外部サービスに内容が送信され、料金が発生する場合があります。

## 出典とライセンス

メンテナーが [NovelAI Desk 公開版 fb352a5](https://github.com/Mizifelix/NovelAI-Desk/tree/fb352a5cd4a0ec5d6b74f40ecd42895405f94422/source) のプロンプト構造とフィルター、画像の読み取り、モデルの機能選択をもとに作成しました。デスクトップアプリには依存しません。

[MIT ライセンス](LICENSE) は `packages/creative-desk-kit/` 内にのみ適用されます。著作権表示とライセンス文を保持すれば商用利用も可能です。[NovelAI Desk 本体](../../LICENSE.md) は引き続き非商用に限られます。第三者のソフトウェアや利用者の素材は対象外です。このパッケージは公式 SDK ではありません。

[開発への参加とテスト](CONTRIBUTING.md) · [問題を報告する](https://github.com/Mizifelix/NovelAI-Desk/issues/new/choose)
