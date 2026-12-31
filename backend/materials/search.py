"""
Fast keyword search across the student's whole library: lesson content (dialogue, blackboard text,
SVG labels, quizzes, raised-hand Q&A, final questions), concept TL;DR notes, and uploaded lecture
slides (including unbuilt slide concepts).

Caches extracted plain text per file by modification time (like session_store.SUMMARY_CACHE), so
searches run in a few milliseconds in memory with no database and no model calls.
"""
from __future__ import annotations

import html
import json
import re
from pathlib import Path
from typing import Optional

from core import files, paths
from lessons import finals
from materials import library

MIN_QUERY_LENGTH = 2
SNIPPET_RADIUS = 44

POSSESSIVE = re.compile(r"['’]s\b")
NON_WORD = re.compile(r"[^\w]+", re.UNICODE)
WHITESPACE = re.compile(r"\s+")
SVG_TEXT_TAG = re.compile(r"<text\b[^>]*>(.*?)</text>", re.IGNORECASE | re.DOTALL)
ANY_XML_TAG = re.compile(r"<[^>]+>")
MARKDOWN_NOISE = re.compile(r"[`*_#>]+|\[\[|\]\]")

_SESSION_CACHE: dict = paths.file_cache()  # path -> (mtime, list[(where, display_text, normalized_text)])
_NOTES_CACHE: dict = paths.file_cache()    # path_str -> (mtime, display_text, normalized_text)
_DECK_CACHE: dict = paths.file_cache()     # path_str -> (mtime, list[(slide_number, display_text, normalized_text)])


def _normalize(text: str) -> str:
    """Lowercases, strips English possessives ('s), and turns punctuation/hyphens into single spaces."""
    lowered = POSSESSIVE.sub("", str(text or "").lower())
    cleaned = NON_WORD.sub(" ", lowered.replace("_", " "))
    return WHITESPACE.sub(" ", cleaned).strip()


def _query_tokens(query: str) -> list[str]:
    return [token for token in _normalize(query).split() if token]


def _clean_display(text: str) -> str:
    """Turns markdown/keyword markers into clean single-line text suitable for a short snippet."""
    stripped = MARKDOWN_NOISE.sub(" ", str(text or ""))
    return WHITESPACE.sub(" ", stripped).strip()


def _extract_svg_text(svg_body: str) -> str:
    """Pulls only visible <text> labels out of an SVG so raw tags/paths never match searches."""
    labels = []
    for raw_inner in SVG_TEXT_TAG.findall(svg_body or ""):
        plain = html.unescape(ANY_XML_TAG.sub(" ", raw_inner))
        plain = WHITESPACE.sub(" ", plain).strip()
        if plain:
            labels.append(plain)
    return " · ".join(labels)


def _step_text(step: dict) -> str:
    parts = []
    if step.get("dialogue"):
        parts.append(_clean_display(step["dialogue"]))
    if step.get("caption"):
        parts.append(_clean_display(step["caption"]))
    step_format = step.get("format")
    body = step.get("body") or ""
    if step_format == "svg":
        svg_labels = _extract_svg_text(body)
        if svg_labels:
            parts.append(svg_labels)
    elif step_format in ("markdown", "latex", "mermaid", "packet") and body:
        parts.append(_clean_display(body))
    question = step.get("question")
    if isinstance(question, dict):
        for field in ("prompt", "explanation"):
            if question.get(field):
                parts.append(_clean_display(question[field]))
        for option in question.get("options") or []:
            parts.append(_clean_display(option))
    challenge = step.get("challenge")
    if isinstance(challenge, dict):
        for field in ("prompt", "explanation"):
            if challenge.get(field):
                parts.append(_clean_display(challenge[field]))
    return " ".join(part for part in parts if part)


def _extract_session_chunks(record: dict) -> list[tuple[str, str, str]]:
    chunks: list[tuple[str, str, str]] = []

    def add(where: str, text: str) -> None:
        display = _clean_display(text)
        normalized = _normalize(display)
        if normalized:
            chunks.append((where, display, normalized))

    lecture = record.get("lecture") or {}
    if lecture.get("title"):
        add("Title", lecture["title"])

    for page in lecture.get("pages") or []:
        page_label = f"Page {page.get('page', '?')}"
        if page.get("title"):
            add(page_label, page["title"])
        for step in page.get("steps") or []:
            if isinstance(step, dict):
                add(page_label, _step_text(step))

    for detour in record.get("detours") or []:
        if not isinstance(detour, dict):
            continue
        if detour.get("question"):
            add("Q&A", detour["question"])
        if detour.get("title"):
            add("Q&A", detour["title"])
        for step in detour.get("steps") or []:
            if isinstance(step, dict):
                add("Q&A", _step_text(step))

    for final in finals.finals_of(dict(record)):
        if final.get("prompt"):
            add("Final", final["prompt"])
        for attempt in final.get("attempts") or []:
            if attempt.get("answer"):
                add("Final", attempt["answer"])
            if attempt.get("feedback"):
                add("Final", attempt["feedback"])
            for point in attempt.get("points") or []:
                if isinstance(point, dict) and point.get("point"):
                    add("Final", point["point"])

    return chunks


def _session_chunks(session_id: str) -> list[tuple[str, str, str]]:
    try:
        path = library.session_path(session_id)
    except library.LibraryError:
        return []
    if not path.exists():
        _SESSION_CACHE.pop(path, None)
        return []
    modified = files.version(path)
    cached = _SESSION_CACHE.get(path)
    if cached and cached[0] == modified:
        return cached[1]
    try:
        record = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return []
    chunks = _extract_session_chunks(record)
    _SESSION_CACHE[path] = (modified, chunks)
    return chunks


def _notes_chunk(path: Path) -> Optional[tuple[str, str]]:
    key = str(path)
    if not path.exists():
        _NOTES_CACHE.pop(key, None)
        return None
    modified = files.version(path)
    cached = _NOTES_CACHE.get(key)
    if cached and cached[0] == modified:
        return cached[1], cached[2]
    try:
        raw_markdown = path.read_text(encoding="utf-8")
    except OSError:
        return None
    display = _clean_display(raw_markdown)
    normalized = _normalize(display)
    _NOTES_CACHE[key] = (modified, display, normalized)
    return display, normalized


def _deck_chunks(subject: dict, deck: dict) -> list[tuple[int, str, str]]:
    path = library.slides_dir(subject) / f"{deck['file']}.slides.json"
    key = str(path)
    if not path.exists():
        _DECK_CACHE.pop(key, None)
        return []
    modified = files.version(path)
    cached = _DECK_CACHE.get(key)
    if cached and cached[0] == modified:
        return cached[1]
    try:
        raw_slides = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return []
    chunks = []
    for slide_number, slide_text in enumerate(raw_slides, 1):
        display = _clean_display(slide_text)
        normalized = _normalize(display)
        if normalized:
            chunks.append((slide_number, display, normalized))
    _DECK_CACHE[key] = (modified, chunks)
    return chunks


def _make_snippet(display_text: str, tokens: list[str], phrase: str) -> str:
    """Extracts a short window around the first matched phrase or token in `display_text`."""
    if not display_text:
        return ""
    lowered = display_text.lower()
    anchor = -1
    if phrase:
        pattern = r"\W+".join(re.escape(token) + r"(?:['’]s)?" for token in tokens)
        found = re.search(pattern, lowered)
        if found:
            anchor = found.start()
    if anchor < 0:
        for token in tokens:
            position = lowered.find(token)
            if position >= 0:
                anchor = position
                break
    if anchor < 0:
        anchor = 0
    start = max(0, anchor - SNIPPET_RADIUS)
    end = min(len(display_text), anchor + SNIPPET_RADIUS + 28)
    if start > 0:
        space = display_text.find(" ", start)
        if 0 < space < anchor:
            start = space + 1
    if end < len(display_text):
        space = display_text.rfind(" ", anchor, end)
        if space > anchor:
            end = space
    prefix = "…" if start > 0 else ""
    suffix = "…" if end < len(display_text) else ""
    return prefix + display_text[start:end].strip() + suffix


def _match_chunks(chunks: list[tuple[str, str, str]], tokens: list[str], phrase: str) -> Optional[dict]:
    """Returns {"where", "snippet"} if every query token appears across `chunks`, else None."""
    if not chunks or not tokens:
        return None
    combined = " ".join(normalized for _, _, normalized in chunks)
    if not all(token in combined for token in tokens):
        return None
    # Prefer a single chunk with the exact phrase, then one with all tokens, then the densest match.
    best_score = -1
    best_chunk = chunks[0]
    for chunk in chunks:
        where, _, normalized = chunk
        hit_count = sum(1 for token in tokens if token in normalized)
        if hit_count == 0:
            continue
        score = hit_count * 10
        if hit_count == len(tokens):
            score += 40
        if phrase and phrase in normalized:
            score += 60
        if where != "Title":
            score += 5  # prefer showing a body snippet when a non-title chunk also explains it
        if score > best_score:
            best_score = score
            best_chunk = chunk
    where, display, _ = best_chunk
    return {"where": where, "snippet": _make_snippet(display, tokens, phrase)}


def _concept_slide_chunks(subject: dict, deck_by_id: dict, concept: dict) -> list[tuple[str, str, str]]:
    source = concept.get("source")
    if not source:
        return []
    deck = deck_by_id.get(source.get("deck"))
    if not deck:
        return []
    all_slides = _deck_chunks(subject, deck)
    allowed: set = set()
    for first, last in source.get("slides") or []:
        allowed.update(range(first, last + 1))
    return [
        (f"Slide {slide_number}", display, normalized)
        for slide_number, display, normalized in all_slides
        if not allowed or slide_number in allowed
    ]


def search_library(query: str) -> dict:
    """Searches every lesson, TL;DR note, and uploaded slide range in the library."""
    cleaned = str(query or "").strip()
    tokens = _query_tokens(cleaned)
    if len(cleaned) < MIN_QUERY_LENGTH or not tokens:
        return {"query": cleaned, "lessons": {}, "concepts": {}}

    phrase = " ".join(tokens) if len(tokens) > 1 else ""
    tree = library.load_library()
    matched_lessons: dict = {}
    matched_concepts: dict = {}

    for subject in tree.get("subjects") or []:
        deck_by_id = {deck["id"]: deck for deck in subject.get("decks") or []}
        for study_id in subject.get("studies") or []:
            hit = _match_chunks(_session_chunks(study_id), tokens, phrase)
            if hit:
                matched_lessons[study_id] = hit
        for chapter in subject.get("chapters") or []:
            for concept in chapter.get("concepts") or []:
                for session_id in concept.get("lessons") or []:
                    hit = _match_chunks(_session_chunks(session_id), tokens, phrase)
                    if hit:
                        matched_lessons[session_id] = hit
                concept_chunks: list[tuple[str, str, str]] = []
                notes = _notes_chunk(library.notes_path(subject, chapter, concept))
                if notes:
                    concept_chunks.append(("Notes", notes[0], notes[1]))
                concept_chunks.extend(_concept_slide_chunks(subject, deck_by_id, concept))
                concept_hit = _match_chunks(concept_chunks, tokens, phrase)
                if concept_hit:
                    matched_concepts[concept["id"]] = concept_hit

    return {"query": cleaned, "lessons": matched_lessons, "concepts": matched_concepts}
