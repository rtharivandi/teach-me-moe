"""
Final questions of a lesson: several per lesson, each with its own attempts.

A session record keeps them as
    record["finals"] = [
      {"id": "f...", "ask": Net-san's line, "prompt": the full question,
       "answer": Net-san's own worked answer (hidden), "scheme": [{"point": ..., "marks": 2}, ...] (hidden),
       "attempts": [{"answer", "time", "scored", "marks", "total", "score", "points", "correct",
                     "incorrect", "missing", "feedback", "expression"}]},
      ...
    ]
The last one is the current question. Only the FIRST attempt at each question counts towards the
lesson's best score ("scored"); answering the same question again after its feedback is practice,
because the feedback already told the student what was missing.

Older lessons stored a single `final` (with a list-of-strings `rubric`) and one flat `attempts` list;
`finals_of()` converts those on first use.
"""
from __future__ import annotations

import time

STAR_THRESHOLDS = ((0.9, 5), (0.7, 4), (0.5, 3), (0.25, 2))  # share of marks -> stars, else 1
PUBLIC_ATTEMPT_KEYS = ("answer", "time", "scored", "marks", "total", "score", "points",
                       "correct", "incorrect", "missing", "feedback", "expression")


def stars_from_marks(marks: float, total: float) -> int:
    share = marks / total if total else 0
    for threshold, stars in STAR_THRESHOLDS:
        if share >= threshold:
            return stars
    return 1


def _new_id() -> str:
    return f"f{int(time.time() * 1000)}"


def finals_of(record: dict) -> list:
    """The record's final questions, converting the old single-question format in place."""
    if "finals" in record:
        for index, question in enumerate(record["finals"]):
            if not question.get("id"):
                question["id"] = f"legacy-{index}"
        return record["finals"]
    finals = []
    by_prompt = {}
    for attempt in record.pop("attempts", []) or []:
        prompt = attempt.get("question") or ""
        if prompt not in by_prompt:
            by_prompt[prompt] = {"id": f"legacy-{len(finals)}", "ask": prompt, "prompt": prompt,
                                 "answer": "", "scheme": [], "attempts": []}
            finals.append(by_prompt[prompt])
        attempt = {key: value for key, value in attempt.items() if key != "question"}
        attempt["scored"] = not by_prompt[prompt]["attempts"]
        by_prompt[prompt]["attempts"].append(attempt)
    old_final = record.pop("final", None)
    if old_final:
        scheme = [{"point": str(point), "marks": 1} for point in old_final.get("rubric") or []]
        existing = by_prompt.get(old_final.get("prompt"))
        if existing:
            existing.update(ask=old_final.get("ask") or existing["ask"], scheme=scheme)
            finals.remove(existing)
            finals.append(existing)  # the old current question stays the current one
        else:
            finals.append({"id": f"legacy-{len(finals)}", "ask": old_final.get("ask", ""), "prompt": old_final.get("prompt", ""),
                           "answer": "", "scheme": scheme, "attempts": []})
    record["finals"] = finals
    return finals


def current_final(record: dict):
    finals = finals_of(record)
    return finals[-1] if finals else None


def add_final(record: dict, question: dict) -> dict:
    final = {"id": _new_id(), "ask": question["ask"], "prompt": question["prompt"],
             "answer": question.get("answer", ""), "scheme": question["scheme"], "attempts": []}
    questions = finals_of(record)
    while any(existing["id"] == final["id"] for existing in questions):
        final["id"] += "-next"
    questions.append(final)
    return final


def record_attempt(record: dict, answer: str, result: dict, *, question=None) -> dict:
    final = question if question is not None else current_final(record)
    attempt = {"answer": answer, "time": time.time(), "scored": not final["attempts"], **result}
    final["attempts"].append(attempt)
    return attempt


def best_score(record: dict):
    """Best stars over the first attempt of every question (practice retries don't count)."""
    scores = [attempt["score"] for final in finals_of(record) for attempt in final["attempts"]
              if attempt.get("scored", True) and attempt.get("score") is not None]
    return max(scores) if scores else None


def asked_prompts(record: dict) -> list:
    return [final["prompt"] for final in finals_of(record) if final.get("prompt")]


def public_final(final: dict) -> dict:
    """What the student may see: never the worked answer or the marking scheme before answering."""
    attempts = [{key: attempt.get(key) for key in PUBLIC_ATTEMPT_KEYS} for attempt in final["attempts"]]
    return {"practice": final.get("practice", []), "id": final["id"], "ask": final.get("ask", ""), "prompt": final.get("prompt", ""), "attempts": attempts}


def public_finals(record: dict) -> list:
    return [public_final(final) for final in finals_of(record)]


def practice_summary(record: dict) -> dict:
    """Expose one review candidate per missed point. Home applies the clock after reading its cache."""
    suggestions = []
    last_success = 0
    for question in reversed(finals_of(record)):
        attempts = question.get("attempts") or []
        if not attempts:
            continue
        latest = attempts[-1]
        successes = {}
        for check in question.get("practice", []):
            if check["verdict"] == "met":
                successes[check["index"]] = check["time"]
        if len(attempts) > 1 and latest.get("score", 0) >= 4:
            last_success = max(last_success, latest.get("time", 0))
        for index, point in enumerate(latest.get("points") or []):
            if point.get("verdict") == "met":
                continue
            success = successes.get(index, 0)
            if success < latest.get("time", 0):
                success = 0
            suggestions.append({"id": question["id"], "prompt": question["prompt"], "index": index,
                                "point": point["point"], "success": success})
    return {"points": suggestions, "success": last_success} if suggestions or last_success else {}
