"""
The final question of a lesson: Net-san writes it (with her own answer and a marking scheme, both
hidden from the student) and marks the student's answer point by point. The model only judges each
point (met / partly / not); the marks and stars are added up here. Storage: finals.py.
Prompts: prompt_texts/final_question.md and prompt_texts/grading.md.
"""
from __future__ import annotations

import json

from ai.agent import ask_with_calculator, parse_json
from lessons.finals import stars_from_marks
from lessons.lesson_digest import lecture_digest
from core.prompt_text import prompt_text
from ai.prompts import get_available_expressions, voice_rules

FINAL_QUESTION_TOTAL_MARKS = 10
MAX_SCHEME_POINTS = 5
VERDICT_SHARE = {"met": 1.0, "partly": 0.5, "not": 0.0}   # share of a point's marks for each verdict
GRADING_LESSON_CHARACTERS = 4500


def make_final_question(lecture: dict, avoid: list[str] | None = None) -> dict:
    """One open final question with Net-san's own worked answer and a marking scheme (both hidden
    from the student until they have answered)."""
    avoid_text = ("\nDo NOT repeat or lightly reword these earlier questions: " + json.dumps(avoid, ensure_ascii=False)) if avoid else ""
    prompt = prompt_text("final_question", avoid=avoid_text, lesson=lecture_digest(lecture),
                         total_marks=FINAL_QUESTION_TOTAL_MARKS, voice_rules=voice_rules())
    question = parse_json(ask_with_calculator(prompt, max_tokens=1800))
    scheme = []
    for entry in question.get("scheme") or []:
        if isinstance(entry, dict) and str(entry.get("point", "")).strip():
            try:
                marks = max(1, min(4, int(entry.get("marks") or 1)))
            except (TypeError, ValueError):
                marks = 1
            scheme.append({"point": str(entry["point"])[:300], "marks": marks})
    if not str(question.get("prompt", "")).strip() or not scheme:
        raise ValueError("The model returned an unusable question.")
    return {"ask": str(question.get("ask") or question["prompt"]), "prompt": str(question["prompt"]),
            "answer": str(question.get("answer") or ""), "scheme": scheme[:MAX_SCHEME_POINTS]}


def grade_answer(lecture: dict, final: dict, answer: str) -> dict:
    """Marks the student's answer point by point; the score is added up here, not by the model."""
    scheme = final.get("scheme") or []
    numbered_scheme = "\n".join(f"{index}. ({point['marks']} marks) {point['point']}" for index, point in enumerate(scheme))
    prompt = prompt_text("grading", lesson=lecture_digest(lecture, GRADING_LESSON_CHARACTERS), question=final["prompt"],
                         model_answer=final.get("answer") or "(none)", scheme=numbered_scheme, student_answer=answer,
                         voice_rules=voice_rules(), expressions=" | ".join(get_available_expressions()))
    marking = parse_json(ask_with_calculator(prompt, max_tokens=2000))
    verdicts = {}
    for entry in marking.get("points") or []:
        try:
            verdicts[int(entry.get("index"))] = (str(entry.get("verdict") or "not").lower(), str(entry.get("reason") or ""))
        except (TypeError, ValueError, AttributeError):
            continue
    points, marks_awarded = [], 0.0
    for index, point in enumerate(scheme):
        verdict, reason = verdicts.get(index, ("not", ""))
        verdict = verdict if verdict in VERDICT_SHARE else "not"
        awarded = point["marks"] * VERDICT_SHARE[verdict]
        marks_awarded += awarded
        points.append({"point": point["point"], "marks": point["marks"], "awarded": awarded, "verdict": verdict, "reason": reason})
    total = sum(point["marks"] for point in scheme) or 1
    if not verdicts:
        raise ValueError("The model returned no marks.")

    def short_list(key):
        return [str(item) for item in (marking.get(key) or []) if str(item).strip()][:8]

    # What was right and what is missing come from the point verdicts themselves, so they can
    # never disagree with the marks (the model used to write them as separate lists).
    correct = [point["point"] for point in points if point["verdict"] == "met"]
    missing = [point["point"] for point in points if point["verdict"] != "met"]
    return {"marks": marks_awarded, "total": total, "score": stars_from_marks(marks_awarded, total), "points": points,
            "correct": correct, "incorrect": short_list("incorrect"), "missing": missing,
            "feedback": str(marking.get("feedback") or ""), "expression": str(marking.get("expression") or "casual")}
