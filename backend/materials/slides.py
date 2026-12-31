"""
Lecture slides: reading a deck (PDF or a saved HTML export) into one text per slide, and the
staging area where an upload waits while the student reviews Net-san's plan for it.

Staging (never visible to Net-san's tools, unlike materials/):
    teacher-memory/uploads/<upload id>/upload.json   {"id", "filename", "slides": [text, ...], "plan": {...} | null}
    teacher-memory/uploads/<upload id>/<filename>    the original file, moved into the library on approval
"""
from __future__ import annotations

import io
import json
import re
import shutil
import time
from html.parser import HTMLParser
from pathlib import Path
from typing import Optional

from materials import library
from core import files, paths

UPLOAD_ID_PATTERN = re.compile(r"[0-9]{10,}")
MAX_UPLOAD_BYTES = 50 * 1024 * 1024
MAX_SLIDES = 150                    # the planner reads the whole deck at once; ~60 is the expected size
# Only a guard against absurd pages: HTML "slides" can be whole chapters of a lab page, and
# cutting them silently loses content. Budgets are applied later, per use (see format_slides).
MAX_CHARACTERS_PER_SLIDE = 30000
STAGING_LIFETIME_SECONDS = 7 * 24 * 3600
SUPPORTED_SUFFIXES = (".pdf", ".html", ".htm")


class SlidesError(ValueError):
    """A problem with the uploaded file, shown to the student as-is."""


# ---------------------------------------------------------------- reading a deck
def _tidy(text: str) -> str:
    lines = [re.sub(r"[ \t ]+", " ", line).strip() for line in (text or "").splitlines()]
    text = "\n".join(line for line in lines if line)
    return text[:MAX_CHARACTERS_PER_SLIDE]


def _pdf_slides(data: bytes) -> list[str]:
    from pypdf import PdfReader
    if not data.startswith(b"%PDF"):
        raise SlidesError("This file does not look like a PDF.")
    try:
        reader = PdfReader(io.BytesIO(data))
        return [_tidy(page.extract_text() or "") for page in reader.pages]
    except Exception as error:
        raise SlidesError(f"Could not read this PDF: {error}")


class _SlideHtmlParser(HTMLParser):
    """Collects the text of every innermost <section> (reveal.js, Marp and most slide tools put
    one slide per <section>; reveal.js nests vertical slides). Also keeps the whole page's text,
    split at headings, for HTML that has no <section> elements."""

    SKIPPED_TAGS = {"script", "style", "noscript", "template", "head", "title"}
    BLOCK_TAGS = {"p", "div", "li", "br", "tr", "h1", "h2", "h3", "h4", "h5", "h6", "pre", "blockquote", "td", "th"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.skip_depth = 0
        self.open_sections: list[dict] = []   # {"text": [...], "has_child": bool}
        self.section_slides: list[str] = []
        self.heading_chunks: list[list[str]] = [[]]

    def handle_starttag(self, tag, attributes):
        if tag in self.SKIPPED_TAGS:
            self.skip_depth += 1
        elif tag == "section":
            if self.open_sections:
                self.open_sections[-1]["has_child"] = True
            self.open_sections.append({"text": [], "has_child": False})
        elif tag in ("h1", "h2") and self.heading_chunks[-1]:
            self.heading_chunks.append([])  # a top-level heading starts a new "slide" in plain pages
        if tag in self.BLOCK_TAGS:
            self._add("\n")

    def handle_endtag(self, tag):
        if tag in self.SKIPPED_TAGS:
            self.skip_depth = max(0, self.skip_depth - 1)
        elif tag == "section" and self.open_sections:
            section = self.open_sections.pop()
            if not section["has_child"]:
                self.section_slides.append("".join(section["text"]))
        if tag in self.BLOCK_TAGS:
            self._add("\n")

    def handle_data(self, data):
        if not self.skip_depth:
            self._add(data)

    def _add(self, text):
        if self.open_sections:
            self.open_sections[-1]["text"].append(text)
        self.heading_chunks[-1].append(text)


def _html_slides(data: bytes) -> list[str]:
    text = data.decode("utf-8", errors="replace")
    parser = _SlideHtmlParser()
    parser.feed(text)
    parser.close()
    slides = [_tidy(slide) for slide in parser.section_slides]
    if not any(slides):
        slides = [_tidy("".join(chunk)) for chunk in parser.heading_chunks]
    return [slide for slide in slides if slide]


def extract_slides(data: bytes, filename: str) -> list[str]:
    suffix = Path(filename).suffix.lower()
    if suffix not in SUPPORTED_SUFFIXES:
        raise SlidesError("Net-san can read PDF or saved HTML slides (.pdf, .html).")
    slides = _pdf_slides(data) if suffix == ".pdf" else _html_slides(data)
    if not slides:
        raise SlidesError("Net-san could not find any slides in this file.")
    if len(slides) > MAX_SLIDES:
        raise SlidesError(f"This deck has {len(slides)} slides; Net-san can plan up to {MAX_SLIDES} at once. "
                          "Try splitting it into smaller decks.")
    if not any(slides):
        raise SlidesError("These slides have no readable text (scanned images?), so Net-san cannot read them.")
    return slides


def format_slides(slides: list[str], ranges: Optional[list] = None, character_limit: int = 60000) -> str:
    """Slide texts with '--- Slide N ---' markers (1-based), optionally only the given [first, last] ranges.
    The budget is shared out so that EVERY wanted slide appears: short slides are kept whole and the
    longest ones are shortened (marked), instead of the last slides silently falling off the end."""
    wanted = set()
    for first, last in ranges or [[1, len(slides)]]:
        wanted.update(range(max(1, first), min(len(slides), last) + 1))
    numbers = sorted(wanted)
    texts = {number: slides[number - 1] or "(no text on this slide)" for number in numbers}

    # Give each slide an equal share; whatever short slides do not use goes to the longer ones.
    remaining_budget, remaining_slides = character_limit, len(numbers)
    shares = {}
    for number in sorted(numbers, key=lambda slide_number: len(texts[slide_number])):
        share = remaining_budget // max(1, remaining_slides)
        shares[number] = min(len(texts[number]), share)
        remaining_budget -= shares[number]
        remaining_slides -= 1

    parts = []
    for number in numbers:
        text = texts[number]
        if len(text) > shares[number]:
            text = text[:shares[number]].rstrip() + " […shortened]"
        parts.append(f"--- Slide {number} ---\n{text}")
    return "\n".join(parts)


def describe_ranges(ranges: list) -> str:
    """[[3, 5], [9, 9]] -> '3–5, 9'"""
    return ", ".join(f"{first}–{last}" if last != first else f"{first}" for first, last in ranges)


# ---------------------------------------------------------------- staging uploads
def _upload_dir(upload_id: str) -> Path:
    if not UPLOAD_ID_PATTERN.fullmatch(upload_id or ""):
        raise SlidesError("bad upload id")
    return paths.UPLOADS_DIR / upload_id


def safe_filename(filename: str) -> str:
    path = Path(filename or "slides")
    stem = library.safe_folder_name(path.stem)[:60]
    return stem + path.suffix.lower()


def _purge_old_uploads() -> None:
    if not paths.UPLOADS_DIR.exists():
        return
    for folder in paths.UPLOADS_DIR.iterdir():
        if folder.is_dir() and time.time() - folder.stat().st_mtime > STAGING_LIFETIME_SECONDS:
            shutil.rmtree(folder, ignore_errors=True)


def create_upload(data: bytes, filename: str) -> dict:
    _purge_old_uploads()
    filename = safe_filename(filename)
    slides = extract_slides(data, filename)
    upload_id = files.new_identifier(paths.UPLOADS_DIR, suffix="")
    folder = _upload_dir(upload_id)
    folder.mkdir(parents=True)
    (folder / filename).write_bytes(data)
    record = {"id": upload_id, "filename": filename, "slides": slides, "plan": None}
    save_upload(record)
    return record


def load_upload(upload_id: str) -> dict:
    path = _upload_dir(upload_id) / "upload.json"
    if not path.exists():
        raise SlidesError("This upload is gone (it may have been added already or cancelled).")
    return json.loads(path.read_text(encoding="utf-8"))


def save_upload(record: dict) -> None:
    path = _upload_dir(record["id"]) / "upload.json"
    path.write_text(json.dumps(record, ensure_ascii=False), encoding="utf-8")


def uploaded_file(record: dict) -> Path:
    return _upload_dir(record["id"]) / record["filename"]


def delete_upload(upload_id: str) -> None:
    shutil.rmtree(_upload_dir(upload_id), ignore_errors=True)
