"""
Lessons turned into short plain text for prompts: a digest (for final questions, grading, notes,
raised hands and study requests) and a step-numbered listing (for the lesson review).
"""
from __future__ import annotations

import json
import re

from materials import library


def _step_digest_lines(step: dict, dialogue_prefix: str = "- ") -> list[str]:
    """One step's spoken line, board summary, engine params, and quiz answer."""
    lines = []
    dialogue = (step.get("dialogue") or "").strip()
    if dialogue:
        lines.append(dialogue_prefix + dialogue[:240])
    if step.get("format") != "svg" and step.get("body"):
        lines.append("  board: " + step["body"][:220].replace("\n", " "))
    if step.get("engine"):
        lines.append(f"  board: interactive engine {step['engine']['name']} with {json.dumps(step['engine'].get('params', {}))}")
    question = step.get("question")
    if question:
        lines.append(f"  (quiz: {question['prompt']} -> {question['options'][question['answer']]})")
    return lines


def lecture_digest(lecture: dict, limit: int = 6000) -> str:
    """What was taught, page by page: her lines, the board, engines and quiz answers."""
    lines = [f"Title: {lecture.get('title')} ({lecture.get('subject')} > {library.lecture_chapter(lecture)} > {library.lecture_concept(lecture)})"]
    for page in lecture["pages"]:
        lines.append(f"## {page['title']}")
        for step in page["steps"]:
            lines.extend(_step_digest_lines(step))
    return "\n".join(lines)[:limit]


def detours_digest(detours: list[dict], limit: int = 2400) -> str:
    """Raised-hand Q&As from a lesson: each student question paired with Net-san's answer."""
    lines = []
    for detour in detours:
        if not isinstance(detour, dict):
            continue
        question = (detour.get("question") or "").strip()
        if not question:
            continue
        lines.append(f"- Q: {question}")
        for step in detour.get("steps") or []:
            if isinstance(step, dict):
                lines.extend(_step_digest_lines(step, dialogue_prefix="  A: "))
    return "\n".join(lines)[:limit]


def svg_text_labels(svg: str) -> str:
    """The text labels inside an SVG drawing (what the reviewer can check without seeing it)."""
    return " | ".join(label.strip() for label in re.findall(r"<text[^>]*>([^<]{1,80})</text>", svg) if label.strip())[:300]


def lecture_for_review(lecture: dict) -> str:
    """Every step numbered, with its board, question, options and hints, for the co-teacher's check."""
    lines = [f"Lecture: {lecture.get('title')} ({lecture.get('subject')} > {library.lecture_concept(lecture)})"]
    index = 0
    for page in lecture["pages"]:
        lines.append(f"\n## Page: {page['title']}")
        for step in page["steps"]:
            lines.append(f"[step {index}] dialogue: {step['dialogue']}")
            if step.get("caption"):
                lines.append(f"  caption: {step['caption']}")
            if step["format"] == "svg":
                labels = svg_text_labels(step["body"])
                lines.append(f"  board: (a drawing){' with labels: ' + labels if labels else ''}")
            elif step["format"] == "engine" and step.get("engine"):
                lines.append(f"  board: interactive engine {step['engine']['name']} {json.dumps(step['engine'].get('params', {}))}")
                challenge = step.get("challenge")
                if challenge:
                    lines.append(f"  CHALLENGE: {challenge['prompt']} (check: {challenge['check']})")
                    if challenge.get("explanation"):
                        lines.append(f"    explanation: {challenge['explanation']}")
            elif step["format"] == "image" and step.get("image"):
                lines.append(f"  board: a picture, {step['image']['file']}: {step['image']['description']}")
            elif step.get("body"):
                lines.append(f"  board ({step['format']}): {step['body'][:900]}")
            question = step.get("question")
            if question:
                lines.append(f"  QUESTION: {question['prompt']}")
                for option_index, option in enumerate(question["options"]):
                    marker = "  <- marked correct" if option_index == question["answer"] else ""
                    hint = (question.get("hints") or [None] * len(question["options"]))[option_index]
                    lines.append(f"    option {option_index}: {option}{marker}{'  (hint if picked: ' + hint + ')' if hint else ''}")
                lines.append(f"    explanation: {question.get('explanation', '')}")
            index += 1
    return "\n".join(lines)
