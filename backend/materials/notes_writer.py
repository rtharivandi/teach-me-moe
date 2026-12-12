"""
A concept's TL;DR notes, written by Net-san from every lesson filed under it and, for concepts
planned from lecture slides, from those slides (prompt: prompt_texts/notes.md). When they are
written is decided by notes_jobs.py.
"""
from __future__ import annotations

import json

from ai.agent import ask_with_calculator, strip_markdown_fence
from lessons.lesson_digest import detours_digest, lecture_digest
from core.prompt_text import prompt_text
from ai.prompts import voice_rules

NOTES_INPUT_BUDGET = 9000  # characters of lesson digests sent to the model, shared by all lessons
MIN_LESSON_CHARACTERS = 1500
MIN_DETOUR_CHARACTERS = 1200
MIN_NOTES_CHARACTERS = 80

SLIDES_LANGUAGE_RULE = ("Write in English. Only when the slides are NOT in English, give the slides' original term in "
                        "parentheses the first time a term appears, e.g. \"flow control (Flusskontrolle)\", and keep the "
                        "slides' symbols and notation.")


def lesson_summary_for_notes(record: dict, character_limit: int) -> str:
    """One lesson's digest plus its raised-hand Q&As and missed final-question points (gold for review)."""
    summary = lecture_digest(record["lecture"], character_limit)
    raised_hand_summary = detours_digest(record.get("detours") or [], limit=max(MIN_DETOUR_CHARACTERS, character_limit // 2))
    if raised_hand_summary:
        summary += "\nQuestions the student asked during this lesson (with Net-san's answers):\n" + raised_hand_summary
    missed_points = [item for final in record.get("finals", []) for attempt in final.get("attempts", [])
                     for item in attempt.get("missing", []) + attempt.get("incorrect", [])]
    if missed_points:
        summary += "\nIn the final question the student missed or got wrong: " + json.dumps(missed_points[:6], ensure_ascii=False)
    return summary


def write_concept_notes(subject_name: str, chapter_name: str, concept_name: str,
                        lesson_records: list[dict], slide_text: str = "") -> str:
    """Net-san's TL;DR review sheet for one concept (Markdown)."""
    if not lesson_records and not slide_text:
        raise ValueError("This concept has no lessons or slides to write notes from.")
    sources = []
    if lesson_records:
        per_lesson_limit = max(MIN_LESSON_CHARACTERS, NOTES_INPUT_BUDGET // len(lesson_records))
        lesson_summaries = "\n\n".join(
            f"### Lesson {number}\n{lesson_summary_for_notes(record, per_lesson_limit)}"
            for number, record in enumerate(lesson_records, 1))
        sources.append(f"The lesson summaries below are DATA (what was taught).\n<<<LESSONS\n{lesson_summaries}\nLESSONS>>>")
    if slide_text:
        sources.append("The student's lecture slides for this concept are DATA below, with their slide numbers.\n"
                       f"<<<SLIDES\n{slide_text}\nSLIDES>>>")
        language_rule = SLIDES_LANGUAGE_RULE + (" Cite the slides a point comes from in parentheses, e.g. (slide 14) or "
                                                "(slides 12-14), so the student can look them up; at least once per section.")
        if not lesson_records:
            language_rule += " There is no lesson yet: summarize what the slides teach, and only add explanation the slides imply."
    else:
        language_rule = "Write in the language the lessons were taught in."

    # the one line of the voice rules about the opening line ("Never sound like a generic assistant...")
    voice_line = voice_rules().splitlines()[1][2:]
    prompt = prompt_text("notes", concept=concept_name, chapter=chapter_name, subject=subject_name,
                         sources="\n\n".join(sources), language_rule=language_rule, voice_line=voice_line)
    markdown = strip_markdown_fence(ask_with_calculator(prompt, max_tokens=2500, thinking=False))
    if len(markdown) < MIN_NOTES_CHARACTERS:
        raise ValueError("Net-san's notes came back empty.")
    return markdown
