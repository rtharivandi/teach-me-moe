"""Flashcards: importing Anki decks (anki.py), listing and opening them, and "💡 Quick explain"."""
from __future__ import annotations

import json
import re
import shutil
import time
from pathlib import Path
from urllib.parse import unquote

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from materials import anki
from core import paths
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
