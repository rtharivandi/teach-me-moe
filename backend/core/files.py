"""Publish complete local JSON files and identify versions for in-memory readers."""
from __future__ import annotations

import json
import threading
import time
from pathlib import Path
from tempfile import NamedTemporaryFile


_identifier_lock = threading.Lock()
_last_identifier = 0


def new_identifier(directory: Path, suffix: str = ".json") -> str:
    """Keep millisecond ordering for simultaneous saves and skip files from earlier runs."""
    global _last_identifier
    with _identifier_lock:
        candidate = max(int(time.time() * 1000), _last_identifier + 1)
        while (directory / f"{candidate}{suffix}").exists():
            candidate += 1
        _last_identifier = candidate
        return str(candidate)


def write_json(path: Path, value: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False)
    pending = Path(temporary.name)
    try:
        with temporary:
            json.dump(value, temporary, indent=2, ensure_ascii=False)
        pending.replace(path)
    finally:
        pending.unlink(missing_ok=True)


def version(path: Path) -> tuple:
    metadata = path.stat()
    return metadata.st_ino, metadata.st_size, metadata.st_mtime_ns, metadata.st_ctime_ns
