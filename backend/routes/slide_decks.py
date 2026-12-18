"""Lecture slides: upload a deck, Net-san's plan for it (slides_planner.py), the student's approval
adds the concepts to the library and writes their notes from the slides."""
from __future__ import annotations

from typing import Optional
from urllib.parse import unquote

from fastapi import APIRouter, BackgroundTasks, HTTPException, Request
from pydantic import BaseModel, Field

from materials import library
from materials import notes_jobs
from materials import slides
from routes.library_notes import get_library
from materials.slides_planner import plan_slides

router = APIRouter()

MAX_PLAN_CHARACTERS = 60000  # the planner reads the whole deck in one call


def _plan_key(prefix: str, number: int) -> str:
    return f"{prefix}{number}"


def _collapse_to_single_lecture(chapters: list[dict], deck_title: str) -> list[dict]:
    """Guarantees one chapter and one concept covering every section when single-lecture mode is chosen."""
    first_chapter = chapters[0]
    all_sections = []
    summaries = []
    for chapter in chapters:
        for concept in chapter["concepts"]:
            all_sections.extend(concept["sections"])
            if concept.get("summary"):
                summaries.append(concept["summary"])
    single_concept = {
        "key": _plan_key("k", 1),
        "name": (first_chapter["concepts"][0]["name"] if len(chapters) == 1 and len(first_chapter["concepts"]) == 1
                 else deck_title)[:80],
        "summary": " · ".join(dict.fromkeys(summaries))[:200],
        "include": True,
        "whole_deck": True,
        "sections": all_sections,
    }
    return [{"key": _plan_key("c", 1), "name": first_chapter["name"], "include": True, "concepts": [single_concept]}]


def _normalize_plan(raw: dict, slide_count: int, tree: dict, single_lecture: bool = False) -> dict:
    """The model's plan made safe and complete for the review screen: every item gets a key and an
    `include` flag, slide numbers are clamped to the deck, and the subject suggestion is matched
    against the student's existing subjects."""
    def slide_pair(value) -> list:
        try:
            first, last = sorted((int(value[0]), int(value[1])))
        except (TypeError, ValueError, IndexError):
            return [1, 1]
        return [max(1, min(slide_count, first)), max(1, min(slide_count, last))]

    counter = 0
    chapters = []
    for raw_chapter in raw.get("chapters") or []:
        concepts = []
        for raw_concept in raw_chapter.get("concepts") or []:
            sections = [{"title": str(section.get("title") or "Section")[:120], "slides": slide_pair(section.get("slides"))}
                        for section in raw_concept.get("sections") or [] if isinstance(section, dict)]
            if not sections:
                continue
            counter += 1
            concepts.append({"key": _plan_key("k", counter), "name": str(raw_concept.get("name") or "Concept")[:80],
                             "summary": str(raw_concept.get("summary") or "")[:200],
                             "include": raw_concept.get("include", True) is not False, "sections": sections})
        if concepts:
            counter += 1
            chapters.append({"key": _plan_key("c", counter), "name": str(raw_chapter.get("name") or "Chapter")[:80],
                             "include": raw_chapter.get("include", True) is not False, "concepts": concepts})
    if not chapters:
        raise ValueError("Net-san's plan came back empty.")
    skipped = [{"title": str(item.get("title") or "Slides")[:120], "slides": slide_pair(item.get("slides")),
                "reason": str(item.get("reason") or "")[:120]}
               for item in raw.get("skipped") or [] if isinstance(item, dict)]

    deck_title = str(raw.get("deck_title") or "Lecture slides")[:80]
    if single_lecture:
        chapters = _collapse_to_single_lecture(chapters, deck_title)

    subject_value = raw.get("subject")
    suggested_name = str((subject_value.get("name") if isinstance(subject_value, dict) else subject_value) or "General")[:80]
    existing = next((subject for subject in tree["subjects"]
                     if library.safe_folder_name(subject["name"]).casefold() == library.safe_folder_name(suggested_name).casefold()),
                    None)
    return {"deck_title": deck_title,
            "language": str(raw.get("language") or "")[:40],
            "subject": {"id": existing["id"] if existing else None, "name": existing["name"] if existing else suggested_name},
            "chapters": chapters, "skipped": skipped}


def _upload_response(record: dict) -> dict:
    return {"id": record["id"], "filename": record["filename"], "slide_count": len(record["slides"]),
            "plan": record.get("plan")}


@router.post("/api/slides")
async def upload_slides(request: Request):
    if int(request.headers.get("content-length") or 0) > slides.MAX_UPLOAD_BYTES:
        raise HTTPException(413, "File too large (max 50 MB).")
    data = await request.body()
    if not data or len(data) > slides.MAX_UPLOAD_BYTES:
        raise HTTPException(400, "Empty or too large upload.")
    filename = unquote(request.headers.get("x-filename") or "slides.pdf")[:200]
    return _upload_response(slides.create_upload(data, filename))


@router.get("/api/slides/{upload_id}")
def get_slides_upload(upload_id: str):
    return _upload_response(slides.load_upload(upload_id))


class PlanRequest(BaseModel):
    feedback: str = Field(default="", max_length=1000)
    plan: Optional[dict] = None   # the student's edited plan, for "redo with my feedback"
    mode: str = Field(default="split", pattern="^(split|single)$")  # "single" = one large lecture for the whole deck


@router.post("/api/slides/{upload_id}/plan")
def make_slides_plan(upload_id: str, request: PlanRequest):
    record = slides.load_upload(upload_id)
    tree = library.load_library()
    slide_text = slides.format_slides(record["slides"], character_limit=MAX_PLAN_CHARACTERS)
    feedback = request.feedback.strip()
    single_lecture = request.mode == "single"
    try:
        raw_plan = plan_slides(slide_text, record["filename"], len(record["slides"]), library.taxonomy(),
                               feedback=feedback, previous_plan=request.plan if feedback else None,
                               single_lecture=single_lecture)
        record["plan"] = _normalize_plan(raw_plan, len(record["slides"]), tree, single_lecture=single_lecture)
    except Exception as error:
        raise HTTPException(502, f"Net-san could not plan these slides: {error}")
    slides.save_upload(record)
    return _upload_response(record)


class ApproveRequest(BaseModel):
    plan: dict
    subject_id: Optional[str] = Field(default=None, max_length=40)
    subject_name: Optional[str] = Field(default=None, max_length=80)


@router.post("/api/slides/{upload_id}/approve")
def approve_slides(upload_id: str, request: ApproveRequest, background_tasks: BackgroundTasks):
    record = slides.load_upload(upload_id)
    if not request.subject_id and not (request.subject_name or "").strip():
        raise HTTPException(400, "Pick a subject for these slides.")
    added = library.add_slide_deck(request.plan, slides.uploaded_file(record), record["slides"],
                                   subject_id=request.subject_id, subject_name=request.subject_name)
    slides.delete_upload(upload_id)
    # Claimed now, not when the background task starts: the library and notes page the student
    # opens next must already show "writing", or the notes page would start a second write.
    claimed = [concept_id for concept_id in added["concept_ids"] if notes_jobs.claim(concept_id)]
    background_tasks.add_task(notes_jobs.write_all_claimed, claimed)
    return {**added, "library": get_library()}


@router.delete("/api/slides/{upload_id}")
def cancel_slides(upload_id: str):
    slides.delete_upload(upload_id)
    return {"ok": True}
