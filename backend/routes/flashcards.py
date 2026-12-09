"""Flashcards: importing Anki decks (anki.py), listing and opening them, and "💡 Quick explain"."""
from __future__ import annotations

import json
import re
import shutil
import time
from pathlib import Path
from urllib.parse import unquote

from typing import List, Optional

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from materials import anki
from materials import card_maker
from materials import library
from materials import notes_jobs
from core import paths
from lessons import finals
from lessons import session_store
from lessons.lesson_digest import lecture_digest
from ai.quick_answers import explain_card

router = APIRouter()

MAX_UPLOAD_BYTES = 200 * 1024 * 1024


def _deck_path(set_id: str) -> Path:
    if not re.fullmatch(r"[0-9]{10,}", set_id):
        raise HTTPException(400, "bad set id")
    return paths.ANKI_DIR / f"{set_id}.json"


@router.post("/api/anki/import")
async def import_deck(request: Request):
    if int(request.headers.get("content-length") or 0) > MAX_UPLOAD_BYTES:
        raise HTTPException(413, "File too large (max 200 MB).")
    data = await request.body()
    if not data or len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(400, "Empty or too large upload.")
    filename = unquote(request.headers.get("x-filename") or "deck.apkg")[:200]
    set_id = str(int(time.time() * 1000))
    try:
        imported = anki.import_file(data, filename, paths.ANKI_MEDIA_DIR / set_id, f"/anki-media/{set_id}")
    except ValueError as error:
        raise HTTPException(400, str(error))
    except Exception as error:
        raise HTTPException(400, f"Could not read this file: {error}")
    record = {"id": set_id, "name": imported["name"], "created": time.time(), "cards": imported["cards"]}
    _deck_path(set_id).write_text(json.dumps(record), encoding="utf-8")
    return {"id": set_id, "name": record["name"], "count": len(record["cards"]), "warnings": imported["warnings"]}


@router.get("/api/anki")
def list_decks():
    found = []
    for path in sorted(paths.ANKI_DIR.glob("*.json"), reverse=True):
        try:
            record = json.loads(path.read_text(encoding="utf-8"))
            decks: dict = {}
            for card in record["cards"]:
                decks.setdefault(card.get("deck") or "", []).append(card["id"])
            top_level_decks = {deck.split(" › ")[0] for deck in decks if deck}
            name = next(iter(top_level_decks)) if len(top_level_decks) == 1 and "" not in decks else record["name"]
            found.append({"id": record["id"], "name": name, "created": record.get("created"),
                          "ids": [card["id"] for card in record["cards"]], "decks": decks})
        except Exception:
            continue
    return found


@router.get("/api/anki/{set_id}")
def get_deck(set_id: str):
    path = _deck_path(set_id)
    if not path.exists():
        raise HTTPException(404, "not found")
    return json.loads(path.read_text(encoding="utf-8"))


@router.delete("/api/anki/{set_id}")
def delete_deck(set_id: str):
    _deck_path(set_id).unlink(missing_ok=True)
    shutil.rmtree(paths.ANKI_MEDIA_DIR / set_id, ignore_errors=True)
    return {"ok": True}


class ExplainRequest(BaseModel):
    set_id: str
    card_id: str
    question: str = Field(default="", max_length=500)


@router.post("/api/anki/explain")
def explain(request: ExplainRequest):
    path = _deck_path(request.set_id)
    if not path.exists():
        raise HTTPException(404, "deck not found")
    record = json.loads(path.read_text(encoding="utf-8"))
    card = next((card for card in record["cards"] if card["id"] == request.card_id), None)
    if not card:
        raise HTTPException(404, "card not found")
    try:
        return explain_card(card.get("deck") or record["name"], card["front"], card["back"], request.question)
    except Exception as error:
        raise HTTPException(502, f"Explanation failed: {error}")


class CardsFromChaptersRequest(BaseModel):
    chapter_ids: List[str] = Field(min_length=1, max_length=30)


@router.post("/api/anki/from-chapters")
def cards_from_chapters(request: CardsFromChaptersRequest):
    """Generates flashcards from one or more chapters' notes/lessons and appends them to the subject's deck."""
    tree = library.load_library()
    picked = [library.find_chapter(tree, chapter_id) for chapter_id in dict.fromkeys(request.chapter_ids)]
    subject = picked[0][0]
    if any(chapter_subject is not subject for chapter_subject, _ in picked):
        raise HTTPException(400, "Pick chapters from one subject at a time.")
    sections = []
    chapter_names = []
    for _, chapter in picked:
        chapter_parts = []
        for concept in chapter["concepts"]:
            notes_markdown = library.read_notes_markdown(subject, chapter, concept)
            if notes_markdown:
                chapter_parts.append(f"### {concept['name']}\n{notes_markdown}")
                continue
            lessons_text = [
                lecture_digest(record["lecture"], 1800)
                for record in map(library.read_session, concept["lessons"])
                if record
            ]
            if lessons_text:
                chapter_parts.append(f"### {concept['name']}\n" + "\n\n".join(lessons_text))
                continue
            slide_text = notes_jobs.concept_slide_text(tree, concept, 2500)
            if slide_text:
                chapter_parts.append(f"### {concept['name']}\n{slide_text}")
        if chapter_parts:
            chapter_names.append(chapter["name"])
            sections.append(f"## {chapter['name']}\n" + "\n\n".join(chapter_parts))
    if not sections:
        raise HTTPException(400, "These chapters are empty, so there is nothing to turn into cards yet.")
    deck_label = chapter_names[0] if len(chapter_names) == 1 else ", ".join(chapter_names)[:80]
    try:
        cards = card_maker.generate_cards(subject["name"], deck_label, "\n\n".join(sections))
        return card_maker.save_generated_cards(subject["name"], deck_label, cards)
    except Exception as error:
        print(f"Card generation from chapters failed: {type(error).__name__}: {error}")
        raise HTTPException(502, f"Net-san could not make cards: {error}")


class CardsFromFinalRequest(BaseModel):
    session_id: str = Field(min_length=1, max_length=40)
    final_index: Optional[int] = None


@router.post("/api/anki/from-final")
def cards_from_final(request: CardsFromFinalRequest):
    """Generates flashcards targeting the missed/partial points of a lesson's final question."""
    record = session_store.read_session_or_404(request.session_id)
    all_finals = finals.finals_of(record)
    if not all_finals:
        raise HTTPException(400, "This lesson has no graded final question yet.")
    index = len(all_finals) - 1 if request.final_index is None else request.final_index
    if not 0 <= index < len(all_finals):
        raise HTTPException(400, "That final question does not exist.")
    target_final = all_finals[index]
    attempts = target_final.get("attempts") or []
    if not attempts:
        raise HTTPException(400, "Answer the final question first before turning missed points into cards.")
    latest = attempts[-1]
    focus_points = []
    for point in latest.get("points") or []:
        if point.get("verdict") in ("partly", "not"):
            reason = f" ({point['reason']})" if point.get("reason") else ""
            focus_points.append(f"{point.get('point', '')}{reason}")
    for mistake in latest.get("incorrect") or []:
        focus_points.append(f"Mistake to fix: {mistake}")
    for missing in latest.get("missing") or []:
        if not latest.get("points"):
            focus_points.append(str(missing))
    lecture = record.get("lecture") or {}
    subject_name = session_store.pretty_name(lecture.get("subject")) or "General"
    concept_name = session_store.pretty_name(library.lecture_concept(lecture)) or lecture.get("title") or "Final Review"
    source_parts = [
        f"Question: {target_final.get('prompt', '')}",
        f"Worked answer: {target_final.get('answer', '')}" if target_final.get("answer") else "",
        f"Student's answer: {latest.get('answer', '')}",
        f"Feedback: {latest.get('feedback', '')}" if latest.get("feedback") else "",
        "Lesson summary:\n" + lecture_digest(lecture, 3500),
    ]
    source_text = "\n\n".join(part for part in source_parts if part)
    try:
        cards = card_maker.generate_cards(subject_name, concept_name, source_text, focus_points=focus_points or None)
        return card_maker.save_generated_cards(subject_name, concept_name, cards)
    except Exception as error:
        print(f"Card generation from final failed: {type(error).__name__}: {error}")
        raise HTTPException(502, f"Net-san could not make cards: {error}")
