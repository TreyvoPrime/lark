#!/usr/bin/env python3
"""Build and validate release/update.json.

  update-feed.py write <path> <version> <feed_base>   notes come from $LARK_UPDATE_NOTES
  update-feed.py check <path> [expected_version]

The feed is written with json.dumps, so quotes, backslashes (for example
app\\lark.jar.pending) and newlines in the notes are escaped correctly.
"""
import json
import os
import sys
from urllib.parse import urlparse

REQUIRED_DOWNLOADS = {
    "windows", "mac", "linux", "any", "desktop", "desktop-windows", "desktop-mac",
    "desktop-linux", "executable", "executable-windows",
}
REQUIRED_SHA = {"any", "desktop", "lark-desktop-update.zip", "executable"}


def write(path, version, feed_base):
    notes = os.environ.get("LARK_UPDATE_NOTES", "")
    data = {
        "version": version,
        "notes": notes,
        "page": "https://treyvoprime.github.io/lark-download/",
        "downloads": {
            **{k: f"{feed_base}/lark-desktop-update.zip" for k in
               ["windows", "mac", "linux", "any", "desktop", "desktop-windows", "desktop-mac", "desktop-linux"]},
            "executable": f"{feed_base}/lark-executable-update.zip",
            "executable-windows": f"{feed_base}/lark-executable-update.zip",
        },
        "desktop": {
            "windows": f"{feed_base}/LarkDesktopSetup.exe",
            "windows-zip": f"{feed_base}/lark-desktop-windows.zip",
            "mac": f"{feed_base}/lark-desktop-mac.zip",
            "linux": f"{feed_base}/lark-desktop-linux.zip",
        },
        "executable": {"windows": f"{feed_base}/lark-executable-windows.zip"},
        "sha256": {},
    }
    with open(path, "w", encoding="utf-8") as f:
        f.write(json.dumps(data, indent=2, ensure_ascii=False) + "\n")


def check(path, expected_version=None):
    errors = []
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
    except (OSError, ValueError) as e:
        print(f"update.json is not valid JSON: {e}", file=sys.stderr)
        return 1
    if not isinstance(data, dict):
        errors.append("top level is not an object")
        data = {}
    version = data.get("version")
    if not isinstance(version, str) or not version.strip():
        errors.append("missing version")
    elif expected_version and version != expected_version:
        errors.append(f"version is {version}, expected {expected_version}")
    if not isinstance(data.get("notes"), str) or not data.get("notes", "").strip():
        errors.append("missing notes")
    downloads = data.get("downloads")
    if not isinstance(downloads, dict):
        errors.append("missing downloads")
        downloads = {}
    for k in sorted(REQUIRED_DOWNLOADS - set(downloads)):
        errors.append(f"downloads.{k} is missing")
    sha = data.get("sha256") if isinstance(data.get("sha256"), dict) else {}
    for group in ("downloads", "desktop", "executable"):
        urls = data.get(group, {})
        if not isinstance(urls, dict):
            continue
        for k, url in urls.items():
            if not isinstance(url, str) or urlparse(url).scheme not in ("https", "http"):
                errors.append(f"{group}.{k} is not a URL: {url!r}")
    for k in sorted(REQUIRED_SHA):
        h = str(sha.get(k, "")).strip()
        if len(h) != 64 or any(c not in "0123456789abcdefABCDEF" for c in h):
            errors.append(f"sha256.{k} is missing or not a SHA-256")
    if errors:
        for e in errors:
            print("update.json: " + e, file=sys.stderr)
        return 1
    print(f"update.json OK: version {version}, {len(downloads)} download keys, notes {len(data['notes'])} chars")
    return 0


def main(argv):
    if len(argv) >= 5 and argv[1] == "write":
        write(argv[2], argv[3], argv[4])
        return 0
    if len(argv) >= 3 and argv[1] == "check":
        return check(argv[2], argv[3] if len(argv) > 3 else None)
    print(__doc__, file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
