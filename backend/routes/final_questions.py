"""The final question of a lesson: writing one (or a fresh one) and grading the student's answers.
The model work is in grading.py; storing questions and attempts in finals.py."""
from __future__ import annotations

import time
from typing import Optional

from fastapi import APIRouter, BackgroundTasks, HTTPException
from pydantic import BaseModel, Field

from lessons import finals
from materials import library
from materials import notes_jobs
from lessons import session_store
from lessons.grading import grade_answer, make_final_question

router = APIRouter()


class FinalQuestionRequest(BaseModel):
    question_id: Optional[str] = None
    fresh: bool = False   # True = a new question (keeps the earlier ones and their attempts)


class AnswerRequest(BaseModel):
    question_id: str
    latest_id: str
    answer: str = Field(min_length=1, max_length=4000)


def selected_question(record: dict, question_id: str, latest_id: str) -> dict:
    # An explicitly reopened question can be older. A silent change in another tab needs confirmation.
    latest = finals.current_final(record)
    if not latest or latest["id"] != latest_id:
        raise HTTPException(409, "The question changed. Reopen your question to continue.")
    for question in finals.finals_of(record):
        if question["id"] == question_id:
            return question
    raise HTTPException(404, "This question is no longer available.")


def _final_response(record: dict, question_id=None) -> dict:
    latest = finals.current_final(record)
    if not latest:
        raise HTTPException(404, "Question unavailable.")
    latest_id = latest["id"]
    current = selected_question(record, question_id or latest_id, latest_id)
    history = [item for item in finals.public_finals(record) if item["id"] != current["id"]]
    return {**finals.public_final(current), "history": history, "latest_id": latest_id,
            "final_index": finals.finals_of(record).index(current), "best": finals.best_score(record)}


@router.post("/api/sessions/{session_id}/final")
def final_question(session_id: str, request: FinalQuestionRequest):
    record = session_store.read_session_or_404(session_id)
    if request.question_id:
        return _final_response(record, request.question_id)
    if request.fresh or finals.current_final(record) is None:
        try:
            question = make_final_question(record["lecture"], avoid=finals.asked_prompts(record) or None)
        except Exception as error:
            raise HTTPException(502, f"Could not write the final question: {error}")
        record = library.update_session(session_id, lambda latest: finals.add_final(latest, question))
    return _final_response(record)


@router.post("/api/sessions/{session_id}/final/grade")
def grade_final(session_id: str, request: AnswerRequest, background_tasks: BackgroundTasks):
    record = session_store.read_session_or_404(session_id)
    current = selected_question(record, request.question_id, request.latest_id)
    answer = request.answer.strip()
    try:
        result = grade_answer(record["lecture"], current, answer)
    except Exception as error:
        raise HTTPException(502, f"Grading failed: {error}")
    attempt = {}

    def add_attempt(latest):
        question = selected_question(latest, request.question_id, request.latest_id)
        attempt.update(finals.record_attempt(latest, answer, result, question=question))

    record = library.update_session(session_id, add_attempt)
    concept_id = session_store.concept_of_session(session_id)
    if concept_id:
        background_tasks.add_task(notes_jobs.refresh, concept_id)  # notes learn what was missed
    return {**{key: attempt.get(key) for key in finals.PUBLIC_ATTEMPT_KEYS},
            "best": finals.best_score(record), "attempts": len(current["attempts"]) + 1}


class PracticeRequest(AnswerRequest):
    point_index: int = Field(ge=0)


@router.post("/api/sessions/{session_id}/final/practice")
def practise_point(session_id: str, request: PracticeRequest):
    """Check only the chosen criterion. Never append a partial reply to the full-answer attempts."""
    record = session_store.read_session_or_404(session_id)
    question = selected_question(record, request.question_id, request.latest_id)
    index = request.point_index
    attempts = question["attempts"]
    points = (attempts[-1].get("points") or []) if attempts else []
    if index >= len(points) or index >= len(question.get("scheme", [])) or points[index]["verdict"] == "met":
        raise HTTPException(400, "Choose a missed point from your latest answer.")
    answer = request.answer.strip()
    if not answer:
        raise HTTPException(400, "Write your reason first.")
    focused = {**question, "scheme": [question["scheme"][index]]}
    try:
        result = grade_answer(record["lecture"], focused, answer)
    except Exception as error:
        raise HTTPException(502, f"Could not check that reason: {error}")
    point = result["points"][0]
    check = {"index": index, "answer": answer, "time": time.time(),
             "verdict": point["verdict"], "reason": point["reason"] or result["feedback"]}

    def save_check(latest):
        target = selected_question(latest, request.question_id, request.latest_id)
        if len(target["attempts"]) != len(attempts):
            raise HTTPException(409, "Your answer changed. Reopen the question to practise.")
        target.setdefault("practice", []).append(check)

    library.update_session(session_id, save_check)
    return check
