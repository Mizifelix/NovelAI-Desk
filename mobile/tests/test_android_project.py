"""Offline structural checks. The Kotlin compiler and APK checks run in the Gradle CI job."""

import re
import struct
import subprocess
import sys
import unittest
import xml.etree.ElementTree as ET
import zlib
from pathlib import Path
from textwrap import dedent


MOBILE = Path(__file__).resolve().parents[1]
ANDROID = MOBILE / "android"
MAIN = ANDROID / "app/src/main"
PACKAGE = "com.mizifelix.novelaishang"
KOTLIN = MAIN / "java" / PACKAGE.replace(".", "/")
WORKFLOW = MOBILE.parent / ".github/workflows/android-apk.yml"
RELEASE = WORKFLOW.with_name("release.yml")
A = "{http://schemas.android.com/apk/res/android}"


def read(path):
    return path.read_text(encoding="utf-8")


class AndroidProject(unittest.TestCase):
    def test_gradle(self):
        settings = read(ANDROID / "settings.gradle.kts")
        for entry in ('include(":app")', "google()", "mavenCentral()", "gradlePluginPortal()"):
            self.assertIn(entry, settings)
        self.assertIn("android.useAndroidX=true", read(ANDROID / "gradle.properties"))
        root = read(ANDROID / "build.gradle.kts")
        app = read(ANDROID / "app/build.gradle.kts")
        version = subprocess.check_output(
            [sys.executable, "-I", "-S", "-B", MOBILE.parent / "tools/package_release.py", "--version"],
            encoding="utf-8",
        ).strip()
        for plugin in ("com.android.application", "org.jetbrains.kotlin.android"):
            self.assertRegex(root, rf'id\("{re.escape(plugin)}"\) version "\d+\.\d+\.\d+" apply false')
            self.assertIn(f'id("{plugin}")', app)
        for key, value in {
            "namespace": f'"{PACKAGE}"', "applicationId": f'"{PACKAGE}"',
            "compileSdk": "35", "minSdk": "26", "targetSdk": "35",
            "versionCode": "200136", "versionName": f'"{version}"',
        }.items():
            self.assertRegex(app, rf"(?m)^\s*{key}\s*=\s*{re.escape(value)}\s*$")
        for dep in ("androidx.core:core-ktx:", "androidx.appcompat:appcompat:",
                    "androidx.webkit:webkit:", "com.squareup.okhttp3:okhttp:4.12.0"):
            self.assertIn(f'implementation("{dep}', app)
        for entry in ("buildConfig = true", "jvmToolchain(17)", 'dependsOn("packageDebug")',
                      'it.name == "assembleDebug"', 'finalizedBy(copyDebugApk)',
                      'rename { "NovelAI-Shang-android.apk" }', 'dir("outputs/shang")',
                      'buildTypes.getByName("release").signingConfig'):
            self.assertIn(entry, app)
        for env in ("KEYSTORE_FILE", "KEYSTORE_PASSWORD", "KEY_ALIAS", "KEY_PASSWORD"):
            self.assertIn(f'environmentVariable("SHANG_{env}")', app)

    def test_single_web_source(self):
        app = read(ANDROID / "app/build.gradle.kts")
        for entry in ("val syncWebAssets by tasks.registering(Sync::class)",
                      'from(rootProject.file("../web"))', 'into(layout.projectDirectory.dir("src/main/assets/web"))',
                      'it.name == "preBuild" }.configureEach { dependsOn(syncWebAssets) }'):
            self.assertIn(entry, app)
        self.assertIn("/app/src/main/assets/web/", read(ANDROID / ".gitignore"))
        web = MOBILE / "web"
        for filename in ("index.html", "style.css", "app.js", "novelai-client.js", "tag-chips.js",
                         "ai-client.js", "gallery-store.js", "png-meta.js", "http.js"):
            self.assertTrue((web / filename).stat().st_size, filename)
        # A clean checkout has no generated assets. The CI job also compares the APK bytes.
        synced = MAIN / "assets/web"
        if synced.exists():
            def files(folder):
                return {p.relative_to(folder) for p in folder.rglob("*") if p.is_file()}
            self.assertEqual(files(web), files(synced))
            for path in files(web):
                self.assertTrue((web / path).read_bytes() == (synced / path).read_bytes(), path)

    def test_manifest_and_provider(self):
        manifest = ET.parse(MAIN / "AndroidManifest.xml")
        self.assertEqual([p.get(A + "name") for p in manifest.findall("uses-permission")],
                         ["android.permission.INTERNET"])
        app = manifest.find("application")
        self.assertEqual(app.get(A + "allowBackup"), "false")
        self.assertEqual(app.get(A + "label"), "@string/app_name")
        for locale, label in (("", "NovelAI-Shang Studio"), ("-zh-rCN", "NovelAI-Shang 工作台"),
                              ("-ja", "NovelAI-Shang スタジオ")):
            strings = ET.parse(MAIN / "res" / ("values" + locale) / "strings.xml")
            self.assertEqual(strings.findtext("string[@name='app_name']"), label)
        self.assertEqual(app.get(A + "icon"), "@mipmap/ic_launcher")
        self.assertEqual(app.get(A + "roundIcon"), "@mipmap/ic_launcher_round")
        activity = app.find("activity")
        self.assertEqual(activity.get(A + "name"), ".MainActivity")
        self.assertEqual(activity.get(A + "exported"), "true")
        self.assertEqual(activity.find("intent-filter/action").get(A + "name"), "android.intent.action.MAIN")
        self.assertEqual(activity.find("intent-filter/category").get(A + "name"), "android.intent.category.LAUNCHER")
        provider = app.find("provider")
        self.assertEqual(provider.get(A + "name"), "androidx.core.content.FileProvider")
        self.assertEqual(provider.get(A + "authorities"), "${applicationId}.files")
        self.assertEqual(provider.get(A + "exported"), "false")
        self.assertEqual(provider.get(A + "grantUriPermissions"), "true")
        self.assertEqual(provider.find("meta-data").get(A + "resource"), "@xml/file_paths")
        paths = ET.parse(MAIN / "res/xml/file_paths.xml")
        self.assertEqual([(p.tag, p.get("path")) for p in paths.getroot()], [("cache-path", "shared/")])

    def test_kotlin_structure(self):
        # Ignore literals and comments when checking the source and build script delimiters.
        token = re.compile(r'""".*?"""|"(?:\\.|[^"\n\\])*"|\'(?:\\.|[^\'\n\\])\'|//[^\n]*|/\*.*?\*/|[{}()\[\]"\']', re.S)
        closers = {"(": ")", "{": "}", "[": "]"}
        for path in [*ANDROID.glob("*.kts"), ANDROID / "app/build.gradle.kts", *KOTLIN.glob("*.kt")]:
            with self.subTest(file=path.name):
                source = read(path)
                if path.suffix == ".kt":
                    self.assertTrue(source.startswith(f"package {PACKAGE}\n"))
                    self.assertIn(f"class {path.stem}", source)
                stack = []
                for part in token.findall(source):
                    if part in closers:
                        stack.append(closers[part])
                    elif len(part) == 1:
                        self.assertTrue(stack)
                        self.assertEqual(stack.pop(), part)
                self.assertEqual(stack, [])

    def test_webview(self):
        source = read(KOTLIN / "MainActivity.kt")
        for entry in ("https://appassets.androidplatform.net/assets/web/index.html",
                      'addPathHandler("/assets/"', "WebViewAssetLoader.AssetsPathHandler",
                      "application/javascript", "javaScriptEnabled = true", "domStorageEnabled = true",
                      "allowFileAccess = false", "allowContentAccess = false", 'addJavascriptInterface(bridge, "ShangAndroid")',
                      "shouldOverrideUrlLoading", "shouldInterceptRequest", "Content-Security-Policy",
                      "script-src 'self'", "onShowFileChooser", "ActivityResultContracts.StartActivityForResult()",
                      "Intent.ACTION_OPEN_DOCUMENT", '"image/*"', "window.__shangHandleBack()",
                      "onBackPressedDispatcher", "WindowInsetsCompat.Type.ime()", "webView.destroy()"):
            self.assertIn(entry, source)
        self.assertNotRegex(source, r"file://|allow(?:Universal|File)AccessFromFileURLs\s*=\s*true")

    def test_bridge(self):
        source = read(KOTLIN / "ShangBridge.kt")
        methods = re.findall(r"@JavascriptInterface\s+fun (\w+\([^)]*\))", source)
        self.assertCountEqual(methods, [
            "httpRequest(reqId: String, payloadJson: String)", "cancelRequest(reqId: String)",
            "saveToGallery(filename: String, base64Data: String)", "shareImage(filename: String, base64Data: String)",
            "setSystemBars(isDark: Boolean)", "getAppInfo()",
        ])
        for entry in ("OkHttpClient.Builder()", 'startsWith("https://"', 'startsWith("http://"',
                      ".toHttpUrl()", ".followRedirects(false)",
                      '"GET", "POST", "PUT", "DELETE"', "request.header(", '"bodyBase64"', "Charsets.UTF_8",
                      '"responseType"', '"base64"', 'put("body", data)', 'put("status", it.code)',
                      "call.enqueue(", "calls[reqId]?.cancel()", "webView.post", "JSONObject.quote(result.toString())",
                      "webView.evaluateJavascript", "window.__shangHttpCallback", "MediaStore.Images.Media.IS_PENDING",
                      '"Pictures/NovelAI-Shang/"', "getExternalFilesDir", "MediaScannerConnection.scanFile",
                      'File(activity.cacheDir, "shared")', "FileProvider.getUriForFile", "Intent.ACTION_SEND",
                      "Intent.FLAG_GRANT_READ_URI_PERMISSION", "Intent.createChooser", "isAppearanceLightStatusBars",
                      "isAppearanceLightNavigationBars", 'put("standalone", true)', 'put("platform", "android")',
                      'put("version", BuildConfig.VERSION_NAME)', 'put("sdk", Build.VERSION.SDK_INT)'):
            self.assertIn(entry, source)

    def test_launcher_icons(self):
        for density, size in zip(("mdpi", "hdpi", "xhdpi", "xxhdpi", "xxxhdpi"), (48, 72, 96, 144, 192)):
            for icon in ("ic_launcher.png", "ic_launcher_round.png"):
                with self.subTest(density=density, icon=icon):
                    data = (MAIN / "res" / f"mipmap-{density}" / icon).read_bytes()
                    self.assertEqual(data[:8], b"\x89PNG\r\n\x1a\n")
                    offset, pixels = 8, bytearray()
                    while offset < len(data):
                        size_bytes, tag = struct.unpack_from(">I4s", data, offset)
                        end = offset + size_bytes + 8
                        expected_crc, = struct.unpack_from(">I", data, end)
                        self.assertEqual(zlib.crc32(data[offset + 4:end]), expected_crc)
                        content = data[offset + 8:end]
                        if tag == b"IHDR":
                            self.assertEqual(struct.unpack(">IIBBBBB", content), (size, size, 8, 6, 0, 0, 0))
                        if tag == b"IDAT":
                            pixels.extend(content)
                        offset = end + 4
                    self.assertEqual(tag, b"IEND")
                    self.assertEqual(len(zlib.decompress(pixels)), size * (1 + size * 4))

    def test_workflow(self):
        # Check this workflow's indentation and ordered steps, not arbitrary YAML.
        header, steps = read(WORKFLOW).rstrip().split("\n    steps:\n")
        self.assertEqual(header, dedent("""
            name: Android APK

            "on":
              push:
                paths:
                  - 'mobile/**'
                  - '.github/workflows/android-apk.yml'
              pull_request:
              workflow_dispatch:

            permissions:
              contents: read

            jobs:
              apk:
                runs-on: ubuntu-latest
        """).strip())
        checkout, python, node, tests, java, gradle, build, package, upload = re.split(
            r"^      - ", steps, flags=re.M)[1:]
        self.assertRegex(checkout, r"^uses: actions/checkout@[a-f0-9]{40}\n        with:\n          persist-credentials: false\n$")
        self.assertRegex(python, r"^uses: actions/setup-python@[a-f0-9]{40}\n        with:\n          python-version: '3.12'\n$")
        self.assertEqual(node, "uses: actions/setup-node@v4\n        with:\n          node-version: '24'\n")
        self.assertIn("        run: |\n          node mobile/tests/test_mobile_standalone.mjs\n"
                      "          python3 -B -m unittest mobile/tests/test_android_project.py\n", tests)
        self.assertEqual(java, "uses: actions/setup-java@v4\n        with:\n"
                         "          distribution: temurin\n          java-version: '17'\n")
        self.assertEqual(gradle, "uses: gradle/actions/setup-gradle@v4\n        with:\n          gradle-version: '8.10.2'\n")
        self.assertIn("        run: cd mobile/android && gradle assembleDebug --no-daemon --stacktrace\n", build)
        prefix = "mobile/android/app/build/outputs/shang"
        self.assertIn("        id: package\n        shell: bash\n        run: |\n", package)
        commands = dedent(package.split("        run: |\n")[1]).splitlines()
        self.assertEqual(commands, [
            "version=$(python3 -B tools/package_release.py --version)",
            'echo "version=$version" >> "$GITHUB_OUTPUT"',
            f"dir={prefix}",
            'apk="$dir/NovelAI-Shang-$version-android.apk"',
            'mv "$dir/NovelAI-Shang-android.apk" "$apk"',
            'test -s "$apk"', 'unzip -tq "$apk"',
            "for file in mobile/web/*; do",
            '  cmp "$file" <(unzip -p "$apk" "assets/web/$(basename "$file")")',
            "done", 'cd "$dir"',
            'sha256sum "NovelAI-Shang-$version-android.apk" > SHA256SUMS-android.txt',
            "sha256sum --check SHA256SUMS-android.txt",
        ])
        self.assertEqual(upload.splitlines(), [
            "uses: actions/upload-artifact@v4", "        with:", "          name: NovelAI-Shang-android",
            "          if-no-files-found: error", "          path: |",
            "            " + prefix + "/NovelAI-Shang-${{ steps.package.outputs.version }}-android.apk",
            "            " + prefix + "/SHA256SUMS-android.txt",
        ])

    def test_dual_release(self):
        windows, android = read(RELEASE).split("\n  android-build:\n")
        android, publish = android.split("\n  publish:\n")
        gate = ("    if: github.ref == 'refs/heads/main' && (github.event_name == 'workflow_dispatch' || "
                "startsWith(github.event.head_commit.message, 'Release '))\n")
        self.assertIn("  windows-build:\n" + gate + "    runs-on: windows-latest\n", windows)
        self.assertIn("python -B source/build.py", windows)
        self.assertIn("python -B tools/package_release.py", windows)
        self.assertEqual(android.rstrip(), gate + read(WORKFLOW).split("\n  apk:\n")[1].rstrip())
        self.assertIn("    needs: [windows-build, android-build]\n", publish)
        self.assertEqual(publish.count("uses: actions/download-artifact@"), 2)
        self.assertIn("cat windows/SHA256SUMS.txt android/SHA256SUMS-android.txt > SHA256SUMS.txt", publish)
        self.assertIn("sha256sum --check --strict SHA256SUMS.txt", publish)
        self.assertIn("not release['draft'] or release['target_commitish'] != sha", publish)
        self.assertNotIn("--clobber", publish)
        compile(dedent(publish.rsplit("        run: |\n", 1)[1]), RELEASE.name, "exec")

    def test_no_embedded_credentials_or_machine_paths(self):
        forbidden = re.compile(
            r"-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:gh[pousr]_|github_pat_|sk-|AIza|pst-)[\w-]{20,}"
            r"|Bearer\s+[A-Za-z0-9_.-]{24,}|(?:api[_-]?key|token|password)\s*[:=]\s*['\"][\w.-]{20,}"
            r"|[a-z]:[\\/]+(?:Users|Documents and Settings|Codex)[^'\"]*|/(?:home|Users)/[^/\s]+/"
            r"|\ufffd", re.I
        )
        for path in [WORKFLOW, RELEASE, *MOBILE.rglob("*")]:
            if not path.is_file() or set(path.parts) & {".gradle", ".kotlin", "build", "__pycache__", "node_modules"}:
                continue
            self.assertNotIn(path.suffix, {".jks", ".keystore", ".pem", ".p12"})
            if path.suffix in {".kt", ".kts", ".js", ".mjs", ".html", ".css", ".svg", ".json",
                               ".xml", ".properties", ".yml", ".py"}:
                self.assertFalse(forbidden.search(read(path)), f"Inspect {path.name} for sensitive literals")


if __name__ == "__main__":
    unittest.main()
