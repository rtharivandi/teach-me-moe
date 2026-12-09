"""
Short answers in Net-san's voice: a clicked [[keyword]] in a lesson (prompt_texts/keyword.md) and
"💡 Quick explain" on a flashcard (prompt_texts/card_explain.md).
"""
from __future__ import annotations

import re

from ai.agent import parse_json, strip_markdown_fence
from ai.llm import llm_call
from core.prompt_text import prompt_text
from ai.prompts import get_available_expressions, voice_rules

CARD_SIDE_CHARACTERS = 1500
MIN_EXPLANATION_CHARACTERS = 20


def _plain_card_text(html: str) -> str:
    """A card side without its HTML tags (Anki cards are HTML)."""
    return re.sub(r"<[^>]+>", " ", html.replace("<br>", "\n"))[:CARD_SIDE_CHARACTERS]


def explain_card(deck: str, front: str, back: str, question: str = "") -> dict:
    """Bite-sized explanation of a flashcard answer. The student may add a question of their own."""
    student_question = f"\nThe student also asks: {question}" if question.strip() else ""
    prompt = prompt_text("card_explain", deck=deck or "(none)", front=_plain_card_text(front), back=_plain_card_text(back),
                         student_question=student_question, voice_rules=voice_rules(),
                         expressions=" | ".join(get_available_expressions()))
    message = llm_call(messages=[{"role": "user", "content": prompt}], json_mode=True, max_tokens=700, thinking=False)
    answer = parse_json(message.content)
    reply = str(answer.get("reply") or "").strip()
    if not reply:
        raise ValueError("Empty explanation.")
    return {"reply": reply, "expression": str(answer.get("expression") or "relaxed")}


def explain_keyword(term: str, subject: str, sentence: str) -> str:
    """A 2-4 sentence explanation of a term Net-san marked in a lesson (Markdown)."""
    prompt = prompt_text("keyword", term=term, subject=subject or "general", sentence=sentence[:400], voice_rules=voice_rules())
    text = strip_markdown_fence(llm_call(messages=[{"role": "user", "content": prompt}], max_tokens=500, thinking=False).content or "")
    if len(text) < MIN_EXPLANATION_CHARACTERS:
        raise ValueError("Empty explanation.")
    return text
