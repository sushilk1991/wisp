"""Identify Wisp source even when the renderer is an uncommitted patch."""

import hashlib
import subprocess
from pathlib import Path

root = Path(__file__).resolve().parents[2]
paths = (
    "Cargo.toml",
    "Cargo.lock",
    "crates",
    "platforms/wisp.h",
    "platforms/android/scripts/env.sh",
    "platforms/android/scripts/use-core.sh",
    "platforms/android/wisp-android",
    "platforms/ios/scripts/build-xcframework.sh",
    "platforms/ios/WispKit/Package.swift",
    "platforms/ios/WispKit/Sources",
)


def git(*args):
    return subprocess.check_output(["git", "-C", str(root), *args])


digest = hashlib.sha256()
files = git("ls-files", "--cached", "--others", "--exclude-standard", "-z", "--", *paths)
for name in sorted(set(filter(None, files.split(b"\0")))):
    path = root / name.decode()
    digest.update(name + b"\0")
    digest.update(hashlib.sha256(path.read_bytes()).digest() if path.is_file() else b"missing")
print(f"HEAD {git('rev-parse', 'HEAD').decode().strip()}, Wisp native source SHA-256 {digest.hexdigest()}")
