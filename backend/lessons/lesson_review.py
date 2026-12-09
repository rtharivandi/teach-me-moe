"""
The co-teacher pass: before the student sees a new lesson, a second request recomputes its numbers,
checks every quiz and fixes slips (prompt: prompt_texts/review.md). The fixes are applied by
lesson_pipeline.apply_review_fixes.
"""
from __future__ import annotations

import json

from ai.agent import ask_with_calculator, parse_json
from lessons.lesson_digest import lecture_for_review
from core.prompt_text import prompt_text


def review_lecture(lecture: dict) -> list[dict]:
    """Returns fixes: [{"step": index, "dialogue"/"caption"/"body"/"question": new value}]."""
    prompt = prompt_text("review", lesson=lecture_for_review(lecture))
    try:
        result = parse_json(ask_with_calculator(prompt, max_tokens=4000, max_rounds=6, thinking=False))
    except (json.JSONDecodeError, ValueError) as error:
        print(f"Lesson review returned no usable fixes: {error}")
        return []
    return [fix for fix in result.get("fixes") or [] if isinstance(fix, dict) and isinstance(fix.get("step"), int)]
