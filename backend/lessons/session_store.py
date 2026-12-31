"""
Lesson records as the API serves them: ids, opening one safely, and the short summaries shown in
lists (the library rail, recent lessons). Summaries are cached by file path and version, because a
session file can be 100 KB+ and the library lists every lesson.

The records themselves are read and written by library.py (read_session, write_session,
update_session); this module only adds what the HTTP side needs on top.
"""
from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Optional

from fastapi import HTTPException

from lessons import finals
from materials import library
from core import files, paths

SUMMARY_CACHE: dict = paths.file_cache()  # path -> (file version, summary)


def pretty_name(value) -> str:
    """"tcp-flow-control" -> "Tcp Flow Control"; names that already have capitals or spaces stay."""
    value = str(value or "").strip()
    return value.replace("-", " ").title() if value and value == value.lower() and " " not in value else value


def new_session_id() -> str:
    with library.LIBRARY_LOCK:
        return files.new_identifier(paths.SESSIONS_DIR)


def session_path_or_400(session_id: str) -> Path:
    try:
        return library.session_path(session_id)
    except library.LibraryError:
        raise HTTPException(400, "bad session id")


def read_session_or_404(session_id: str) -> dict:
    session_path_or_400(session_id)  # validates the id
    record = library.read_session(session_id)
    if record is None:
        raise HTTPException(404, "not found")
    return record


def concept_of_session(session_id: str) -> Optional[str]:
    """The id of the concept a lesson is filed under, or None."""
    try:
        _, _, concept = library.find_lesson(library.load_library(), session_id)
        return concept["id"] if concept else None
    except library.LibraryError:
        return None


def summary(path: Path) -> dict:
    modified = files.version(path)
    cached = SUMMARY_CACHE.get(path)
    if cached and cached[0] == modified:
        return cached[1]
    record = json.loads(path.read_text(encoding="utf-8"))
    lecture = record["lecture"]
    found = {"id": record["id"], "kind": record.get("kind") or "lesson",
             "title": lecture.get("title", ""), "created": record.get("created"),
             "best": finals.best_score(record),
             "subject": pretty_name(lecture.get("subject")) or "General",
             "chapter": pretty_name(library.lecture_chapter(lecture)) or "Miscellaneous",
             "concept": pretty_name(library.lecture_concept(lecture)) or "Miscellaneous"}
    practice = finals.practice_summary(record)
    if practice:
        found["practice"] = practice
    SUMMARY_CACHE[path] = (modified, found)
    return found


def summaries(session_ids: list) -> list:
    """Summaries for the given session ids, in order, skipping files that vanished or are unreadable."""
    found = []
    for session_id in session_ids:
        try:
            # Only Home uses the prompts. Keep them out of chapter and library responses.
            lesson = summary(library.session_path(session_id))
            found.append({key: value for key, value in lesson.items() if key != "practice"})
        except Exception as error:
            logging.warning("Cannot list lesson %s (%s)", session_id, type(error).__name__)
    return found


def all_summaries() -> list:
    """Every lesson, review and test, newest first."""
    found = []
    for path in sorted(paths.SESSIONS_DIR.glob("*.json"), reverse=True):
        try:
            found.append(summary(path))
        except Exception as error:
            logging.warning("Cannot list lesson %s (%s)", path.stem, type(error).__name__)
    return found
