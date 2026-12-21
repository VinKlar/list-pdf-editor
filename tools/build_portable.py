#!/usr/bin/env python3
"""Build a portable ZIP while preserving the macOS launcher executable bit."""

from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


ROOT = Path(__file__).resolve().parent.parent
OUTPUT = ROOT / "PDF-редактор-portable.zip"
FILES = [
    "index.html",
    "styles.css",
    "app.js",
    "server.py",
    "server.mjs",
    "README.md",
    "vendor/pdfjs/pdf.min.mjs",
    "vendor/pdfjs/pdf.worker.min.mjs",
    "vendor/pdf-lib/pdf-lib.esm.js",
    "Windows/Диагностика.cmd",
    "Windows/Запустить редактор.vbs",
    "macOS/Диагностика.command",
    "macOS/PDF Редактор.app/Contents/Info.plist",
    "macOS/PDF Редактор.app/Contents/MacOS/launcher",
]


with ZipFile(OUTPUT, "w", ZIP_DEFLATED) as archive:
    for name in FILES:
        source = ROOT / name
        info = ZipInfo.from_file(source, arcname=name)
        info.create_system = 3
        mode = 0o755 if name.endswith(".command") or "/MacOS/" in name else 0o644
        info.external_attr = (mode & 0xFFFF) << 16
        info.compress_type = ZIP_DEFLATED
        archive.writestr(info, source.read_bytes())

print(OUTPUT)
