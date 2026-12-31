"""
Generates spaced-repetition flashcards from chapter notes, lessons, or missed final-question points,
and saves them into a per-subject deck under teacher-memory/anki/ so the Cards page picks them up.
"""
from __future__ import annotations

import html
import json
import re
import threading
import time
from pathlib import Path
from typing import Optional

from ai import llm
from ai.agent import parse_json
from core import files, paths
from core.prompt_text import prompt_text

MAX_SOURCE_CHARACTERS = 9000
MAX_GENERATED_CARDS = 8
MAX_CARD_CHARACTERS = 800
DECK_LOCK = threading.Lock()


def _normalize_key(text: str) -> str:
    """Lowercased, whitespace-collapsed plain text used to avoid duplicate cards in the same deck."""
    stripped = re.sub(r"<[^>]+>", " ", text or "")
    return re.sub(r"\s+", " ", html.unescape(stripped)).strip().casefold()


def _format_card_side(text: str) -> str:
    """Turns plain model text into clean, escaped HTML with line breaks (cards.js renders maths in it)."""
    escaped = html.escape(str(text or "").strip()[:MAX_CARD_CHARACTERS])
    return escaped.replace("\n", "<br>")


def _parse_cards(raw_text: str) -> list[dict]:
    parsed = parse_json(raw_text)
    raw_cards = parsed.get("cards") if isinstance(parsed, dict) else parsed
    if not isinstance(raw_cards, list):
        raise ValueError("The model did not return a list of cards.")
    cleaned = []
    seen = set()
    for entry in raw_cards:
        if not isinstance(entry, dict):
            continue
        front = str(entry.get("front") or "").strip()
        back = str(entry.get("back") or "").strip()
        if not front or not back:
            continue
        key = _normalize_key(front)
        if key in seen:
            continue
        seen.add(key)
        cleaned.append({"front": _format_card_side(front), "back": _format_card_side(back)})
        if len(cleaned) >= MAX_GENERATED_CARDS:
            break
    if not cleaned:
        raise ValueError("Net-san could not extract any usable flashcards from this material.")
    return cleaned


def generate_cards(subject: str, deck_label: str, source_text: str, focus_points: Optional[list[str]] = None) -> list[dict]:
    """Asks the model to write concise Q&A cards from `source_text`, optionally focused on missed points."""
    focus_block = ""
    if focus_points:
        bullet_lines = "\n".join(f"- {point}" for point in focus_points if str(point).strip())
        if bullet_lines:
            focus_block = (
                "\nPrioritize these specific points the student missed or only partly got right "
                "(make at least one card targeting each):\n" + bullet_lines + "\n"
            )
    prompt = prompt_text(
        "make_cards",
        subject=subject,
        deck_label=deck_label,
        focus_block=focus_block,
        source_text=(source_text or "")[:MAX_SOURCE_CHARACTERS],
    )
    message = llm.llm_call(messages=[{"role": "user", "content": prompt}], max_tokens=2000, thinking=False)
    return _parse_cards(message.content or "")


def _find_subject_deck(subject: str) -> tuple[Optional[Path], Optional[dict]]:
    """Finds an existing Net-san-generated deck file for `subject`, if one already exists."""
    target = subject.strip().casefold()
    for path in sorted(paths.ANKI_DIR.glob("*.json"), reverse=True):
        try:
            record = json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            continue
        if str(record.get("generated_subject") or "").strip().casefold() == target:
            return path, record
    return None, None


def save_generated_cards(subject: str, deck_label: str, cards: list[dict]) -> dict:
    """Appends `cards` into the subject's generated deck (creating it if needed), skipping duplicates."""
    subject_name = subject.strip() or "General"
    sub_label = deck_label.strip() or "Review"
    deck_path_name = f"{subject_name} › {sub_label}"
    with DECK_LOCK:
        paths.ANKI_DIR.mkdir(parents=True, exist_ok=True)
        existing_path, record = _find_subject_deck(subject_name)
        now_ms = int(time.time() * 1000)
        if record is None:
            set_id = files.new_identifier(paths.ANKI_DIR)
            existing_path = paths.ANKI_DIR / f"{set_id}.json"
            record = {
                "id": set_id,
                "name": f"Net-san: {subject_name}",
                "generated_subject": subject_name,
                "created": time.time(),
                "cards": [],
            }
        existing_keys = {_normalize_key(card.get("front") or "") for card in record.get("cards") or []}
        added = 0
        for offset, card in enumerate(cards):
            key = _normalize_key(card["front"])
            if key in existing_keys:
                continue
            existing_keys.add(key)
            record["cards"].append({
                "id": f"gen-{now_ms}-{offset}",
                "deck": deck_path_name,
                "front": card["front"],
                "back": card["back"],
            })
            added += 1
        existing_path.write_text(json.dumps(record, indent=1, ensure_ascii=False), encoding="utf-8")
        return {
            "id": record["id"],
            "name": record["name"],
            "deck": deck_path_name,
            "added": added,
            "skipped": len(cards) - added,
            "total": len(record["cards"]),
        }
