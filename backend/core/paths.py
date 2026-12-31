"""
Every file and folder the app reads or writes, in one place.

Other modules use these as `paths.SESSIONS_DIR` (looked up when used, never copied at import), so
`use_memory_dir()` can move all of the student's data at once: the tests point it at a temporary
folder, and setting TEACHME_MEMORY_DIR before starting the server does the same for a second profile.
"""
from __future__ import annotations

import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]   # backend/core/paths.py -> the project folder

# ---- the app itself (part of the code)
FRONTEND_DIR = ROOT / "frontend"
SPRITES_DIR = ROOT / "sprites"
VOICES_DIR = ROOT / "voices"
STOCK_CHARACTERS_DIR = SPRITES_DIR / "stock_characters"
SPRITE_MANIFEST_FILE = SPRITES_DIR / "net-san" / "manifest.json"    # built by scripts/build_sprites.py
LINES_FILE = ROOT / "NETSAN_LINES.md"                                # Net-san's hand-written lines
ENV_FILE = ROOT / ".env.secret"                                      # model, base URL, API keys


_file_caches = []


def file_cache() -> dict:
    """Discard cached material when a test or profile changes the data root."""
    cache = {}
    _file_caches.append(cache)
    return cache


def use_memory_dir(memory_dir: Path) -> None:
    """Points every path of the student's data at `memory_dir` (a teacher-memory folder)."""
    global MEMORY_DIR, SESSIONS_DIR, MATERIALS_DIR, UPLOADS_DIR, ENGINES_DIR, ANKI_DIR, ANKI_MEDIA_DIR
    global IDENTITY_FILE, MEMORY_FILE, STUDENT_FILE, NETSAN_FILE, KEYWORDS_FILE
    global PROFILE_FILE, PROFILE_BACKUP_FILE, PROFILE_STATE_FILE, USAGE_FILE
    for cache in _file_caches:
        cache.clear()
    MEMORY_DIR = Path(memory_dir).absolute()
    SESSIONS_DIR = MEMORY_DIR / "sessions"            # one JSON file per lesson / review / test
    MATERIALS_DIR = MEMORY_DIR / "materials"          # library.json, TL;DR notes, slide decks
    UPLOADS_DIR = MEMORY_DIR / "uploads"              # slide decks waiting for the student's approval
    ENGINES_DIR = MEMORY_DIR / "engines"              # one JSON file per engine
    ANKI_DIR = MEMORY_DIR / "anki"                    # imported flashcard decks
    ANKI_MEDIA_DIR = MEMORY_DIR / "anki_media"        # their images and sounds
    IDENTITY_FILE = MEMORY_DIR / "IDENTITY.md"        # Net-san's personality (the owner writes it)
    MEMORY_FILE = MEMORY_DIR / "MEMORY.md"            # her notes on how the student learns (a log, only grows)
    PROFILE_FILE = MEMORY_DIR / "LEARNING_PROFILE.md"  # the short profile condensed from that log
    PROFILE_BACKUP_FILE = MEMORY_DIR / "LEARNING_PROFILE.prev.md"  # the profile before the last rewrite
    PROFILE_STATE_FILE = MEMORY_DIR / "learning_profile.json"      # how much of the log the profile covers
    USAGE_FILE = MEMORY_DIR / "usage.jsonl"           # tokens of every model request (no content)
    STUDENT_FILE = MEMORY_DIR / "student.json"        # facts the student told her (name, age, ...)
    NETSAN_FILE = MEMORY_DIR / "netsan.json"          # things she said and must remember (made-up names)
    KEYWORDS_FILE = MEMORY_DIR / "keywords.json"      # cache of the [[keyword]] explanations
    for folder in (SESSIONS_DIR, ANKI_DIR, ANKI_MEDIA_DIR):
        folder.mkdir(parents=True, exist_ok=True)


use_memory_dir(Path(os.environ.get("TEACHME_MEMORY_DIR") or ROOT / "teacher-memory"))
