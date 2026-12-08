"""The final question of a lesson: writing one (or a fresh one) and grading the student's answers.
The model work is in grading.py; storing questions and attempts in finals.py."""
from __future__ import annotations

from fastapi import APIRouter, BackgroundTasks, HTTPException
from pydantic import BaseModel, Field

from lessons import finals
from materials import library
from materials import notes_jobs
from lessons import session_store
from lessons.grading import grade_answer, make_final_question

router = APIRouter()


class FinalQuestionRequest(BaseModel):
    fresh: bool = False   # True = a new question (keeps the earlier ones and their attempts)


class AnswerRequest(BaseModel):
    answer: str = Field(min_length=1, max_length=4000)


def _final_response(record: dict) -> dict:
    current = finals.current_final(record)
    return {**finals.public_final(current), "history": finals.public_finals(record)[:-1],
            "best": finals.best_score(record)}


@router.post("/api/sessions/{session_id}/final")
def final_question(session_id: str, request: FinalQuestionRequest):
    record = session_store.read_session_or_404(session_id)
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
    current = finals.current_final(record)
    if current is None:
        raise HTTPException(400, "no final question yet")
    answer = request.answer.strip()
    try:
        result = grade_answer(record["lecture"], current, answer)
    except Exception as error:
        raise HTTPException(502, f"Grading failed: {error}")
    attempt = {}

    def add_attempt(latest):
        attempt.update(finals.record_attempt(latest, answer, result))

    record = library.update_session(session_id, add_attempt)
    concept_id = session_store.concept_of_session(session_id)
    if concept_id:
        background_tasks.add_task(notes_jobs.refresh, concept_id)  # notes learn what was missed
    return {**{key: attempt.get(key) for key in finals.PUBLIC_ATTEMPT_KEYS},
            "best": finals.best_score(record), "attempts": len(current["attempts"]) + 1}
