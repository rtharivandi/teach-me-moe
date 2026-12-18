"""
Net-san reads an uploaded slide deck and proposes how to file it: Subject > Chapter > Concepts, one
lesson per concept (prompts: prompt_texts/slides_plan.md, slides_plan_redo.md). The student then
edits the plan in the browser (frontend/js/slides.js) before anything is added to the library.
"""
from __future__ import annotations

import json

from ai.agent import parse_json
from ai.llm import llm_call
from core.prompt_text import prompt_text

SLIDES_PER_LESSON = 6               # about one lesson per 6 slides (title/outline slides included)
CHARACTERS_PER_LESSON = 6000        # web-page "slides" can each be a whole chapter, so text counts too
PLAN_LIBRARY_CHARACTERS = 4000
REDO_PLAN_CHARACTERS = 8000


SINGLE_LECTURE_NOTE = (
    "\nThe student chose ONE LARGE LECTURE for this entire deck: put ALL content slides into ONE chapter "
    "and ONE single concept (do not split into multiple concepts). Keep every content section listed under "
    "that one concept's `sections` array in slide order; only omit pure title/admin/outline slides in `skipped`.\n"
)


def plan_slides(slide_text: str, filename: str, slide_count: int, library_tree: dict,
                feedback: str = "", previous_plan: dict | None = None,
                single_lecture: bool = False) -> dict:
    """Net-san reads a whole deck and proposes Subject > Chapter > Concept, each concept = one lesson."""
    # Models love one lesson per section; a concrete cap works where a ratio does not.
    if single_lecture:
        max_concepts = 1
    else:
        max_concepts = max(1, round(slide_count / SLIDES_PER_LESSON), round(len(slide_text) / CHARACTERS_PER_LESSON))
    redo = ""
    if previous_plan:
        redo = prompt_text("slides_plan_redo", previous_plan=json.dumps(previous_plan, ensure_ascii=False)[:REDO_PLAN_CHARACTERS],
                           feedback=feedback[:1000])
    if single_lecture:
        redo = SINGLE_LECTURE_NOTE + redo
    prompt = prompt_text("slides_plan", filename=filename, slide_count=slide_count, slides=slide_text,
                         library=json.dumps(library_tree, ensure_ascii=False)[:PLAN_LIBRARY_CHARACTERS],
                         redo=redo, max_concepts=max_concepts)
    message = llm_call(messages=[{"role": "user", "content": prompt}], json_mode=True, max_tokens=4000, thinking=False)
    return parse_json(message.content)
