"""
The illustration pass after a lesson is written: turns text-only steps into SVG drawings until
about 60% of the steps are pictures (prompt: prompt_texts/illustrator.md).
"""
from __future__ import annotations

from ai.agent import parse_json
from ai.llm import llm_call
from core.prompt_text import prompt_text
from ai.prompts import get_stock_characters
from visuals import svg_clean

PICTURE_SHARE_TENTHS = 6     # aim: 6 in 10 steps are pictures (an engine counts as one)
MAX_DRAWINGS_PER_PASS = 6
REFERENCE_DRAWING_CHARACTERS = 1500


def add_illustrations(lecture: dict, reference_drawing: str | None = None) -> dict:
    """Asks for drawings for the text-only steps that need them most and puts them on the board."""
    steps = [step for page in lecture["pages"] for step in page["steps"]]
    pictures = sum(step["format"] in ("svg", "engine", "image") for step in steps)
    wanted = -(-len(steps) * PICTURE_SHARE_TENTHS // 10)  # rounded up
    count = min(MAX_DRAWINGS_PER_PASS, max(0, wanted - pictures))
    if count <= 0:
        return lecture
    if reference_drawing is None:
        reference_drawing = next((step["body"] for step in steps if step["format"] == "svg"), "")
    reference_drawing = reference_drawing[:REFERENCE_DRAWING_CHARACTERS]
    listing = "\n".join(
        f"[{index}] ({step['format']}) Net-san says: {step['dialogue'][:160]} | board: {step['body'][:350]}"
        for index, step in enumerate(steps) if step["format"] not in ("svg", "engine", "image"))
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
            raw_body = str(drawing["body"])
            cleaned_body = svg_clean.sanitize_svg(raw_body) if raw_body.lstrip().lower().startswith("<svg") else ""
            if step["format"] not in ("svg", "engine", "image") and cleaned_body:
                step.update(format="svg", body=cleaned_body, caption=drawing.get("caption") or step.get("caption"), action="replace")
        except (KeyError, ValueError, IndexError, TypeError):
            continue
    return lecture
