"""
A throw-away data folder for tests: a fresh, empty teacher-memory in a temporary directory, so tests
never read or write the student's real data. Also pins the files the student edits (Net-san's lines,
the sprite manifest, her identity) to fixed copies in tests/fixtures, so editing them never breaks
the prompt snapshots.

Use:  memory_dir = sandbox.start()   (before importing server)
"""
from __future__ import annotations

import shutil
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BACKEND = ROOT / "backend"
FIXTURES = ROOT / "tests" / "fixtures"

if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))


def start() -> Path:
    """Creates the temporary memory folder and points every module at it. Returns its path."""
    memory_dir = Path(tempfile.mkdtemp(prefix="teachme-test-")) / "teacher-memory"
    memory_dir.mkdir()
    shutil.copy(FIXTURES / "IDENTITY.md", memory_dir / "IDENTITY.md")
    (memory_dir / "MEMORY.md").write_text("This file contains everything the teacher needs to know about the student's preferences.\n",
                                           encoding="utf-8")
    from core import paths
    paths.use_memory_dir(memory_dir)
    paths.LINES_FILE = FIXTURES / "NETSAN_LINES.md"
    paths.SPRITE_MANIFEST_FILE = FIXTURES / "sprite_manifest.json"
    paths.ENV_FILE = memory_dir / ".env.secret"  # saving settings in a test must never touch the real one
    return memory_dir


def stop(memory_dir: Path) -> None:
    shutil.rmtree(memory_dir.parent, ignore_errors=True)
