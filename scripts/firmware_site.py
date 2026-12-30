#!/usr/bin/env python3
"""
Packages PlatformIO builds and generates the firmware list used by the web flasher.
Shared verbatim by Nectar-RxStation-LoRa32 and Wasp-TxTracker-TTGO; everything that
is specific to a board lives in firmware.json.

  package  .pio/build/<env>/*.bin -> <out>/ + firmware-manifest.json
  site     packages + archived versions -> docs/firmware/ + index.json

Standard library only, so it runs as is in GitHub Actions.
"""

import argparse
import hashlib
import json
import re
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MANIFEST = "firmware-manifest.json"
# ESP32 flash layout (the NVS partition at 0x9000 is never written: settings survive).
PARTS = (("bootloader", 0x1000), ("partitions", 0x8000), ("firmware", 0x10000))


def load_config() -> dict:
    return json.loads((ROOT / "firmware.json").read_text(encoding="utf-8"))


def firmware_version() -> str:
    text = (ROOT / "include" / "header.h").read_text(encoding="utf-8")
    match = re.search(r'#define\s+FW_VERSION\s+"([^"]+)"', text)
    if not match:
        sys.exit("FW_VERSION not found in include/header.h")
    return match.group(1)


def describe(path: Path, offset: int) -> dict:
    data = path.read_bytes()
    # Only app and bootloader images start with 0xE9; the partition table uses 0xAA50.
    expected = b"\xaa\x50" if offset == 0x8000 else b"\xe9"
    if not data.startswith(expected):
        sys.exit(f"{path} is not a valid ESP32 image for offset {offset:#x}")
    return {
        "path": path.name,
        "offset": offset,
        "size": len(data),
        "sha256": hashlib.sha256(data).hexdigest(),
    }


def cmd_check_tag(args):
    expected = f"v{firmware_version()}"
    if args.tag != expected:
        sys.exit(f"Tag {args.tag} does not match FW_VERSION: expected {expected}. "
                 "Update include/header.h, then tag again.")
    print(f"Tag {args.tag} matches FW_VERSION.")


def cmd_package(args):
    config = load_config()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    builds = []
    for variant in config["variants"]:
        build_dir = ROOT / ".pio" / "build" / variant["env"]
        prefix = f"{config['name']}_{args.version}_{variant['board']}_{variant['band']}"
        parts = []
        for part, offset in PARTS:
            target = out / f"{prefix}_{part}.bin"
            shutil.copyfile(build_dir / f"{part}.bin", target)
            parts.append(describe(target, offset))
        shutil.copyfile(build_dir / "firmware.elf", out / f"{prefix}.elf")
        builds.append({"board": variant["board"], "band": variant["band"], "parts": parts})
    manifest = {
        "version": args.version,
        "channel": args.channel,
        "date": args.date,
        "commit": args.commit,
        "builds": builds,
    }
    (out / MANIFEST).write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"Packaged {args.version}: {len(builds)} build(s) in {out}")


def git(*args) -> bytes:
    return subprocess.run(["git", "-C", str(ROOT), *args], check=True, stdout=subprocess.PIPE).stdout


def restore_archived(entry: dict, out: Path) -> dict:
    """Restores a version published before GitHub Releases from the git history."""
    commit = entry["commit"]
    try:
        git("cat-file", "-e", f"{commit}^{{commit}}")
    except subprocess.CalledProcessError:
        git("fetch", "--quiet", "--depth=1", "--filter=blob:none", "origin", commit)
    target_dir = out / entry["version"]
    target_dir.mkdir(parents=True, exist_ok=True)
    builds = []
    for build in entry["builds"]:
        parts = []
        for part in build["parts"]:
            name = f"{build['board']}_{build['band']}_{Path(part['source']).name}"
            target = target_dir / name
            target.write_bytes(git("show", f"{commit}:{part['source']}"))
            parts.append({**describe(target, part["offset"]), "path": f"{entry['version']}/{name}"})
        builds.append({"board": build["board"], "band": build["band"], "parts": parts})
    return {"version": entry["version"], "channel": "archive", "date": entry["date"],
            "commit": commit, "builds": builds}


def add_package(package: Path, out: Path) -> dict:
    manifest = json.loads((package / MANIFEST).read_text(encoding="utf-8"))
    version = manifest["version"]
    if not re.fullmatch(r"[A-Za-z0-9._-]+", version) or version.startswith("."):
        sys.exit(f"Unsafe version name in {package}: {version!r}")
    target_dir = out / version
    target_dir.mkdir(parents=True, exist_ok=True)
    for build in manifest["builds"]:
        for part in build["parts"]:
            name = Path(part["path"]).name
            source = package / name
            if hashlib.sha256(source.read_bytes()).hexdigest() != part["sha256"]:
                sys.exit(f"Checksum mismatch: {source}")
            shutil.copyfile(source, target_dir / name)
            part["path"] = f"{version}/{name}"
    return manifest


def version_key(entry: dict) -> tuple:
    return tuple(int(n) for n in re.findall(r"\d+", entry["version"]))


def cmd_site(args):
    config = load_config()
    out = Path(args.out)
    if out.exists():
        shutil.rmtree(out)
    out.mkdir(parents=True)

    found = [add_package(p.parent, out) for p in sorted(Path(args.packages).rglob(MANIFEST))]
    released = {m["version"] for m in found}
    found += [restore_archived(e, out) for e in config.get("archive", []) if e["version"] not in released]

    # Published versions first (newest on top), development build last: it must never be the default.
    stable = sorted((m for m in found if m["channel"] != "dev"), key=version_key, reverse=True)
    dev = [m for m in found if m["channel"] == "dev"]
    versions = stable + dev
    if not versions:
        sys.exit("No firmware found: refusing to publish an empty list")
    index = {"name": config["name"], "versions": versions}
    (out / "index.json").write_text(json.dumps(index, indent=2) + "\n", encoding="utf-8")
    for m in versions:
        print(f"{m['version']:<16} {m['channel']:<8} {m['date']}  {len(m['builds'])} build(s)")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)

    tag = sub.add_parser("check-tag", help="fail unless the tag equals v<FW_VERSION>")
    tag.add_argument("tag")
    tag.set_defaults(func=cmd_check_tag)

    package = sub.add_parser("package")
    package.add_argument("--version", required=True)
    package.add_argument("--channel", choices=("release", "dev"), required=True)
    package.add_argument("--commit", required=True)
    package.add_argument("--date", required=True)
    package.add_argument("--out", default="dist")
    package.set_defaults(func=cmd_package)

    site = sub.add_parser("site")
    site.add_argument("--packages", default="packages")
    site.add_argument("--out", default=str(ROOT / "docs" / "firmware"))
    site.set_defaults(func=cmd_site)

    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
