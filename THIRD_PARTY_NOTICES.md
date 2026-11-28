# Third-party notices

NovelAI Desk 自有源码采用 PolyForm Noncommercial 1.0.0；下列第三方组件保留各自许可证。

本目录收录本次 Windows 构建环境中直接依赖、主要运行依赖与构建工具的随包许可文本。构建工具不一定随应用运行。

| Component | Version | License texts |
| --- | --- | --- |
| pypdf | 7.0.1 | [pypdf](third_party/licenses/pypdf) |
| PyJWT | 2.15.1 | [PyJWT](third_party/licenses/pyjwt) |
| pillow | 11.3.0 | [pillow](third_party/licenses/pillow) |
| pywebview | 6.2.1 | [pywebview](third_party/licenses/pywebview) |
| certifi | 2026.6.17 | [certifi](third_party/licenses/certifi) |
| regex | 2026.11.9 | [regex](third_party/licenses/regex) |
| cryptography | 50.0.2 | [cryptography](third_party/licenses/cryptography) |
| cffi | 2.1.1 | [cffi](third_party/licenses/cffi) |
| pycparser | 3.12 | [pycparser](third_party/licenses/pycparser) |
| pythonnet | 3.2.1 | [pythonnet](third_party/licenses/pythonnet) |
| clr_loader | 0.3.1 | [clr_loader](third_party/licenses/clr_loader) |
| bottle | 0.13.4 | [bottle](third_party/licenses/bottle) |
| typing_extensions | 4.16.0 | [typing_extensions](third_party/licenses/typing_extensions) |
| packaging | 26.3 | [packaging](third_party/licenses/packaging) |
| pyinstaller | 6.22.3 | [pyinstaller](third_party/licenses/pyinstaller) |
| pyinstaller-hooks-contrib | 2026.10 | [pyinstaller-hooks-contrib](third_party/licenses/pyinstaller_hooks_contrib) |
| proxy_tools | 0.1.0 | [proxy_tools](third_party/licenses/proxy_tools) |
| Python | 3.12.10 | [Python](third_party/licenses/python) |
| setuptools | 84.2.1 | [setuptools](third_party/licenses/setuptools) |
| altgraph | 0.17.5 | [altgraph](third_party/licenses/altgraph) |
| pefile | 2024.8.26 | [pefile](third_party/licenses/pefile) |
| pywin32-ctypes | 0.2.3 | [pywin32-ctypes](third_party/licenses/pywin32_ctypes) |
| Microsoft WebView2 SDK | 1.0.3856.49 | [Microsoft WebView2 SDK](third_party/licenses/webview2) |
| OpenSSL (Python runtime) | 3.0.16 | [OpenSSL (Python runtime)](third_party/licenses/openssl) |
| Expat (Python runtime) | 2.7.1 | [Expat (Python runtime)](third_party/licenses/expat) |

## External services and data

- NovelAI and optional AI providers are separate services; this repository grants no rights to their services or data. Users supply their own accounts and cover service charges.
- NovelAI tokenizer data is not included in the repository or application bundle. The application fetches it on demand from the HTTPS addresses recorded in `source/ui/tokenizers/SOURCES.json`, verifies its SHA256, and caches it on the user computer.
- No private accounts, library database, generated images, conversations, personal instruction profiles or third-party background artwork are included.

## Native component sources

- WebView2: https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.3856.49/microsoft.web.webview2.1.0.3856.49.nupkg
- OpenSSL: https://github.com/openssl/openssl/tree/openssl-3.0.16
- Expat: https://github.com/libexpat/libexpat/tree/R_2_7_1
