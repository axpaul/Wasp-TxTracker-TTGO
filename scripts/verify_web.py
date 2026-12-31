#!/usr/bin/env python3
"""
Automated static & local HTTP verification suite for the harmonized web consoles
(RocketStation-LoRa32 & Wasp-TX). Designed to run both locally and in GitHub Actions.
"""

import http.server
import re
import sys
import threading
import urllib.request
from pathlib import Path

DOCS_DIR = Path(__file__).resolve().parent.parent / "docs"

SHARED_CSS = ["tokens.css", "base.css", "components.css", "layout.css"]
SHARED_CORE_JS = [
    "EspFlasher.js",
    "FirmwareCatalog.js",
    "FrameDecoder.js",
    "I18nManager.js",
    "MapView.js",
    "SerialPortManager.js",
    "StorageManager.js",
    "TerminalView.js",
    "theme.js",
]
OPTIONAL_IDS = {
    "btn-list-sd",
    "sd-progress-container",
    "sd-progress-bar",
    "lbl-sd-progress-percent",
    "row-empty-sd-files",
}

errors: list[str] = []


def check_required_structure():
    if not (DOCS_DIR / "index.html").is_file():
        errors.append(f"Missing {DOCS_DIR / 'index.html'}")

    for css_name in SHARED_CSS:
        if not (DOCS_DIR / "css" / css_name).is_file():
            errors.append(f"Missing shared CSS: docs/css/{css_name}")

    for js_name in SHARED_CORE_JS:
        if not (DOCS_DIR / "js" / "core" / js_name).is_file():
            errors.append(f"Missing shared core JS: docs/js/core/{js_name}")

    if not (DOCS_DIR / "js" / "app" / "translations.js").is_file():
        errors.append("Missing docs/js/app/translations.js")


def check_css_balance(path: Path):
    text = re.sub(r"/\*[\s\S]*?\*/", "", path.read_text(encoding="utf-8"))
    depth = 0
    in_str = None
    esc = False
    for ch in text:
        if esc:
            esc = False
            continue
        if ch == "\\" and in_str:
            esc = True
            continue
        if in_str:
            if ch == in_str:
                in_str = None
            continue
        if ch in ("'", '"'):
            in_str = ch
        elif ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth < 0:
                errors.append(f"Unmatched '}}' in CSS: {path.relative_to(DOCS_DIR.parent)}")
                return
    if in_str or depth != 0:
        errors.append(f"Unbalanced CSS braces/strings in {path.relative_to(DOCS_DIR.parent)}: depth={depth}")


def check_js_balance(path: Path):
    text = path.read_text(encoding="utf-8")
    stack: list[str] = []
    i = 0
    n = len(text)
    in_single = False
    in_double = False
    in_template = False
    in_line_comment = False
    in_block_comment = False
    template_brace_stack: list[int] = []

    while i < n:
        ch = text[i]
        nxt = text[i + 1] if i + 1 < n else ""

        if in_line_comment:
            if ch == "\n":
                in_line_comment = False
            i += 1
            continue
        if in_block_comment:
            if ch == "*" and nxt == "/":
                in_block_comment = False
                i += 2
                continue
            i += 1
            continue
        if in_single:
            if ch == "\\":
                i += 2
                continue
            if ch == "'":
                in_single = False
            i += 1
            continue
        if in_double:
            if ch == "\\":
                i += 2
                continue
            if ch == '"':
                in_double = False
            i += 1
            continue
        if in_template:
            if ch == "\\":
                i += 2
                continue
            if ch == "`":
                in_template = False
                i += 1
                continue
            if ch == "$" and nxt == "{":
                template_brace_stack.append(len(stack))
                stack.append("{")
                in_template = False
                i += 2
                continue
            i += 1
            continue

        if ch == "/" and nxt == "/":
            in_line_comment = True
            i += 2
            continue
        if ch == "/" and nxt == "*":
            in_block_comment = True
            i += 2
            continue
        if ch == "'":
            in_single = True
            i += 1
            continue
        if ch == '"':
            in_double = True
            i += 1
            continue
        if ch == "`":
            in_template = True
            i += 1
            continue

        if ch == "/":
            prev = text[:i].rstrip()
            if not prev or prev[-1] in "(=[,:!?;{&|":
                j = i + 1
                in_class = False
                while j < n:
                    rc = text[j]
                    if rc == "\\":
                        j += 2
                        continue
                    if rc == "[":
                        in_class = True
                    elif rc == "]":
                        in_class = False
                    elif rc == "/" and not in_class:
                        i = j + 1
                        break
                    elif rc == "\n":
                        break
                    j += 1
                else:
                    i += 1
                continue

        if ch in "({[":
            stack.append(ch)
        elif ch in ")}]":
            if not stack:
                errors.append(f"Unmatched '{ch}' in {path.relative_to(DOCS_DIR.parent)} at char {i}")
                return
            top = stack.pop()
            expected = {"(": ")", "{": "}", "[": "]"}[top]
            if ch != expected:
                errors.append(f"Mismatched '{top}' vs '{ch}' in {path.relative_to(DOCS_DIR.parent)} at char {i}")
                return
            if ch == "}" and template_brace_stack and len(stack) == template_brace_stack[-1]:
                template_brace_stack.pop()
                in_template = True
        i += 1

    if stack or in_single or in_double or in_template:
        errors.append(f"Unclosed tokens at EOF in {path.relative_to(DOCS_DIR.parent)}: {stack}")


def extract_exports(js_path: Path) -> set[str]:
    text = js_path.read_text(encoding="utf-8")
    exports = set()
    for m in re.finditer(r"export\s+(?:async\s+)?(?:class|function|const|let|var)\s+([A-Za-z_$][\w$]*)", text):
        exports.add(m.group(1))
    for m in re.finditer(r"export\s*\{([^}]+)\}", text):
        for item in m.group(1).split(","):
            part = item.strip().split(" as ")[-1].strip()
            if part:
                exports.add(part)
    return exports


def check_es_imports():
    for js_file in (DOCS_DIR / "js").rglob("*.js"):
        text = js_file.read_text(encoding="utf-8")
        for m in re.finditer(r"import\s+\{([^}]+)\}\s+from\s+['\"](\.[^'\"]+)['\"]", text):
            symbols = [s.strip().split(" as ")[0].strip() for s in m.group(1).split(",") if s.strip()]
            rel_path = m.group(2)
            target = (js_file.parent / rel_path).resolve()
            if not target.is_file():
                errors.append(f"Missing import target '{rel_path}' in {js_file.relative_to(DOCS_DIR.parent)}")
                continue
            exported = extract_exports(target)
            for sym in symbols:
                if sym not in exported:
                    errors.append(f"Symbol '{sym}' imported by {js_file.name} not exported by {target.name}")


def extract_translation_keys(trans_path: Path) -> tuple[set[str], set[str]]:
    text = trans_path.read_text(encoding="utf-8")
    match = re.search(r"fr:\s*\{([\s\S]*?)\n\s*\},\s*\n\s*en:\s*\{([\s\S]*?)\n\s*\}\s*\n\};", text)
    if not match:
        errors.append(f"Could not parse fr/en blocks in {trans_path.relative_to(DOCS_DIR.parent)}")
        return set(), set()
    fr_keys = set(re.findall(r"^\s*([a-zA-Z0-9_]+)\s*:", match.group(1), re.MULTILINE))
    en_keys = set(re.findall(r"^\s*([a-zA-Z0-9_]+)\s*:", match.group(2), re.MULTILINE))
    return fr_keys, en_keys


def check_dom_and_i18n():
    html_path = DOCS_DIR / "index.html"
    if not html_path.is_file():
        return
    html = html_path.read_text(encoding="utf-8")
    html_ids = set(re.findall(r'\bid="([^"]+)"', html))

    trans_path = DOCS_DIR / "js" / "app" / "translations.js"
    if not trans_path.is_file():
        return
    fr_keys, en_keys = extract_translation_keys(trans_path)

    if fr_keys != en_keys:
        missing_en = sorted(fr_keys - en_keys)
        missing_fr = sorted(en_keys - fr_keys)
        if missing_en:
            errors.append(f"Translation keys in FR missing in EN: {missing_en}")
        if missing_fr:
            errors.append(f"Translation keys in EN missing in FR: {missing_fr}")

    for attr in ("data-i18n", "data-i18n-placeholder", "data-i18n-title", "data-i18n-aria-label"):
        for key in re.findall(rf'{attr}="([^"]+)"', html):
            if key not in fr_keys or key not in en_keys:
                errors.append(f"index.html {attr}='{key}' missing from translations")

    js_files = list((DOCS_DIR / "js" / "app").glob("*.js"))
    i18n_core = DOCS_DIR / "js" / "core" / "I18nManager.js"
    if i18n_core.is_file():
        js_files.append(i18n_core)

    for jf in js_files:
        text = jf.read_text(encoding="utf-8")
        for el_id in re.findall(r"getElementById\(['\"]([^'\"]+)['\"]\)", text):
            if el_id not in html_ids and el_id not in OPTIONAL_IDS:
                errors.append(f"{jf.name}: getElementById('{el_id}') not found in index.html")
        for tkey in re.findall(r"this\.i18n\.t\(['\"]([a-zA-Z0-9_]+)['\"]", text):
            if tkey not in fr_keys or tkey not in en_keys:
                errors.append(f"{jf.name}: i18n.t('{tkey}') missing from translations")


def check_vercel_guidelines():
    html_path = DOCS_DIR / "index.html"
    if html_path.is_file():
        html = html_path.read_text(encoding="utf-8")
        if re.search(r"\sstyle\s*=", html, re.IGNORECASE):
            errors.append("Inline style attribute found in docs/index.html")
        if 'class="skip-link"' not in html:
            errors.append("Missing .skip-link in docs/index.html")
        for tag in re.findall(r'<a\b[^>]*target="_blank"[^>]*>', html):
            if 'rel="noopener noreferrer"' not in tag:
                errors.append(f"Anchor with target=_blank missing rel='noopener noreferrer': {tag}")
        for btn in re.findall(r"<button\b[^>]*>", html):
            if 'type="button"' not in btn and 'type="submit"' not in btn:
                errors.append(f"Button missing explicit type attribute: {btn}")

    css_files = [DOCS_DIR / "css" / f for f in SHARED_CSS if (DOCS_DIR / "css" / f).is_file()]
    all_css = "\n".join(p.read_text(encoding="utf-8") for p in css_files)
    if re.search(r"transition\s*:\s*all\b", all_css):
        errors.append("Forbidden 'transition: all' found in CSS")
    for token in ("color-scheme: dark", "tabular-nums", ":focus-visible", "prefers-reduced-motion", "text-wrap: balance"):
        if token not in all_css:
            errors.append(f"Missing Vercel guideline CSS rule/token '{token}'")


def check_http_serving():
    files = ["index.html"] + [
        p.relative_to(DOCS_DIR).as_posix()
        for p in sorted(list((DOCS_DIR / "css").glob("*.css")) + list((DOCS_DIR / "js").rglob("*.js")))
    ]

    class QuietHandler(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=str(DOCS_DIR), **kwargs)

        def log_message(self, format, *args):
            pass

    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
    port = srv.server_address[1]
    thread = threading.Thread(target=srv.serve_forever, daemon=True)
    thread.start()
    try:
        for rel in files:
            url = f"http://127.0.0.1:{port}/{rel}"
            with opener.open(url, timeout=5) as resp:
                if resp.status != 200:
                    errors.append(f"HTTP {resp.status} for {rel}")
                elif len(resp.read()) == 0:
                    errors.append(f"Empty HTTP body for {rel}")
        return len(files)
    finally:
        srv.shutdown()
        srv.server_close()


def main():
    check_required_structure()
    for css_file in (DOCS_DIR / "css").glob("*.css"):
        check_css_balance(css_file)
    for js_file in (DOCS_DIR / "js").rglob("*.js"):
        check_js_balance(js_file)
    check_es_imports()
    check_dom_and_i18n()
    check_vercel_guidelines()
    served_count = check_http_serving()

    if errors:
        print("WEB CI FAILED:")
        for err in errors:
            print(f" - {err}")
        sys.exit(1)

    print(f"WEB CI PASSED: static checks + {served_count} HTTP 200 assets verified in {DOCS_DIR}.")


if __name__ == "__main__":
    main()
