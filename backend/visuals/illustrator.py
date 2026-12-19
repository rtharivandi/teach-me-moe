"""
The illustration pass after a lesson is written: turns text-only steps into SVG drawings until
about 60% of the steps are pictures (prompt: prompt_texts/illustrator.md).
"""
from __future__ import annotations

import json
import re

from ai.agent import parse_json
from ai.llm import llm_call
from core.prompt_text import prompt_text
from ai.prompts import get_stock_characters
from visuals import svg_clean

PICTURE_SHARE_TENTHS = 6     # aim: 6 in 10 steps are pictures (an engine or diagram counts as one)
PICTURE_FORMATS = ("svg", "mermaid", "packet", "vega-lite", "plot", "engine", "image")
ILLUSTRATOR_FORMATS = ("svg", "mermaid", "packet", "vega-lite", "plot")
MAX_DRAWINGS_PER_PASS = 6
REFERENCE_DRAWING_CHARACTERS = 1500


def _clean_illustration(raw_format: str, raw_body) -> tuple:
    """Validates one illustrator output into (format, cleaned_body), or (None, '') if unusable."""
    chosen_format = str(raw_format or "svg").strip().lower()
    if chosen_format not in ILLUSTRATOR_FORMATS:
        chosen_format = "svg"
    if chosen_format == "svg":
        raw_text = str(raw_body or "")
        cleaned = svg_clean.sanitize_svg(raw_text) if raw_text.lstrip().lower().startswith("<svg") else ""
        return ("svg", cleaned) if cleaned else (None, "")
    if chosen_format in ("vega-lite", "plot"):
        if isinstance(raw_body, dict):
            return chosen_format, json.dumps(raw_body, ensure_ascii=False)
        cleaned = re.sub(r"^```[A-Za-z0-9_-]*\s*\n|\n?```$", "", str(raw_body or "").strip()).strip()
        try:
            parsed = json.loads(cleaned)
        except ValueError:
            return None, ""
        return (chosen_format, json.dumps(parsed, ensure_ascii=False)) if isinstance(parsed, dict) else (None, "")
    cleaned = re.sub(r"^```[A-Za-z0-9_-]*\s*\n|\n?```$", "", str(raw_body or "").strip()).strip()
    return (chosen_format, cleaned) if cleaned else (None, "")


def add_illustrations(lecture: dict, reference_drawing: str | None = None) -> dict:
    """Asks for drawings or declarative diagrams for the text-only steps that need them most."""
    steps = [step for page in lecture["pages"] for step in page["steps"]]
    pictures = sum(step["format"] in PICTURE_FORMATS for step in steps)
    wanted = -(-len(steps) * PICTURE_SHARE_TENTHS // 10)  # rounded up
    count = min(MAX_DRAWINGS_PER_PASS, max(0, wanted - pictures))
    if count <= 0:
        return lecture
    if reference_drawing is None:
        reference_drawing = next((step["body"] for step in steps if step["format"] == "svg"), "")
    reference_drawing = reference_drawing[:REFERENCE_DRAWING_CHARACTERS]
    listing = "\n".join(
        f"[{index}] ({step['format']}) Net-san says: {step['dialogue'][:160]} | board: {step['body'][:350]}"
        for index, step in enumerate(steps) if step["format"] not in PICTURE_FORMATS)
    prompt = prompt_text("illustrator", title=lecture["title"], count=count, stock_characters=get_stock_characters(),
                         reference_drawing=reference_drawing, steps=listing)
    try:
        message = llm_call(messages=[{"role": "user", "content": prompt}], json_mode=True)
        drawings = parse_json(message.content).get("drawings", [])
    except Exception as error:
        print(f"Illustration pass failed: {error}")
        return lecture
    for drawing in drawings:
        try:
            step = steps[int(drawing["index"])]
            chosen_format, cleaned_body = _clean_illustration(drawing.get("format", "svg"), drawing.get("body"))
            if step["format"] not in PICTURE_FORMATS and chosen_format and cleaned_body:
                step.update(format=chosen_format, body=cleaned_body, caption=drawing.get("caption") or step.get("caption"), action="replace")
        except (KeyError, ValueError, IndexError, TypeError):
            continue
    return lecture
