"""The library (Subject > Chapter > Concept > lessons): showing, moving, renaming, creating and
deleting things, and the notes page of a chapter with its concepts' TL;DR notes."""
from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from materials import library
from materials import notes_jobs
from materials import search
from lessons import session_store
from materials import slides

router = APIRouter()


def _has_text(value: Optional[str]) -> bool:
    return bool((value or "").strip())


def source_summary(tree: dict, concept: dict) -> Optional[dict]:
    """{"deck": deck title, "slides": "3–9, 12"} for concepts planned from lecture slides."""
    source = concept.get("source")
    if not source:
        return None
    try:
        _, deck = library.find_deck(tree, source["deck"])
        deck_title = deck["title"]
    except library.LibraryError:
        deck_title = "slides (removed)"
    return {"deck": deck_title, "slides": slides.describe_ranges(source["slides"])}


@router.get("/api/library")
def get_library():
    tree = library.load_library()
    subjects = []
    for subject in tree["subjects"]:
        chapters = []
        for chapter in subject["chapters"]:
            concepts = [{"id": concept["id"], "name": concept["name"],
                         "notes": library.notes_state(concept),
                         "writing": notes_jobs.is_writing(concept["id"]),
                         "source": source_summary(tree, concept),
                         "lessons": session_store.summaries(concept["lessons"])}
                        for concept in chapter["concepts"]]
            chapters.append({"id": chapter["id"], "name": chapter["name"], "concepts": concepts})
        subjects.append({"id": subject["id"], "name": subject["name"], "icon": library.subject_icon(subject),
                         "chapters": chapters, "studies": session_store.summaries(subject["studies"])})
    return {"subjects": subjects}


@router.get("/api/search")
def search_library(q: str = ""):
    """Keyword search across lesson content, TL;DR notes, and uploaded slides."""
    return search.search_library(q)


class MoveRequest(BaseModel):
    kind: str = Field(pattern="^(lesson|concept|chapter|subject)$")
    id: str = Field(min_length=1, max_length=40)
    to: Optional[str] = Field(default=None, max_length=40)        # parent id: concept / chapter / subject
    before: Optional[str] = Field(default=None, max_length=40)    # sibling to land in front of; None = end
    new_chapter: Optional[str] = Field(default=None, max_length=80)   # concept only: into a new chapter...
    subject_name: Optional[str] = Field(default=None, max_length=80)  # ...of this subject (found or created)


@router.post("/api/library/move")
def move_in_library(request: MoveRequest):
    if request.kind == "lesson":
        if not request.to:
            raise HTTPException(400, "Pick a concept to move the lesson to.")
        library.move_lesson(request.id, request.to, request.before)
    elif request.kind == "concept":
        if not request.to and not (_has_text(request.new_chapter) and _has_text(request.subject_name)):
            raise HTTPException(400, "Pick a chapter to move the concept to.")
        library.move_concept(request.id, request.to, request.before, new_chapter_name=request.new_chapter,
                             subject_name=request.subject_name)
    elif request.kind == "chapter":
        if not request.to and not _has_text(request.subject_name):
            raise HTTPException(400, "Pick a subject to move the chapter to.")
        library.move_chapter(request.id, request.to, request.before, subject_name=request.subject_name)
    else:
        library.move_subject(request.id, request.before)
    session_store.SUMMARY_CACHE.clear()  # moved lessons were re-filed inside their session files
    return get_library()


class RenameRequest(BaseModel):
    kind: str = Field(pattern="^(lesson|concept|chapter|subject)$")
    id: str = Field(min_length=1, max_length=40)
    name: str = Field(min_length=1, max_length=140)


RENAMERS = {
    "lesson": library.rename_lesson,
    "concept": library.rename_concept,
    "chapter": library.rename_chapter,
    "subject": library.rename_subject,
}


@router.post("/api/library/rename")
def rename_in_library(request: RenameRequest):
    RENAMERS[request.kind](request.id, request.name)
    session_store.SUMMARY_CACHE.clear()
    return get_library()


class SubjectIconRequest(BaseModel):
    id: str = Field(min_length=1, max_length=40)
    icon: str = Field(min_length=1, max_length=30)


@router.post("/api/library/subject-icon")
def change_subject_icon(request: SubjectIconRequest):
    library.set_subject_icon(request.id, request.icon)
    return get_library()


class ConceptRequest(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    chapter_id: Optional[str] = Field(default=None, max_length=40)        # an existing chapter, or...
    chapter_name: Optional[str] = Field(default=None, max_length=80)      # ...a chapter found or created
    subject_name: Optional[str] = Field(default=None, max_length=80)      # ...in this subject


@router.post("/api/library/concepts")
def create_concept(request: ConceptRequest):
    if not request.chapter_id and not (_has_text(request.chapter_name) and _has_text(request.subject_name)):
        raise HTTPException(400, "Pick a chapter for the new concept.")
    return library.create_concept(request.name, chapter_id=request.chapter_id, chapter_name=request.chapter_name,
                                  subject_name=request.subject_name)


@router.delete("/api/library/concepts/{concept_id}")
def delete_concept(concept_id: str):
    library.delete_concept(concept_id)
    return get_library()


@router.delete("/api/library/chapters/{chapter_id}")
def delete_chapter(chapter_id: str):
    library.delete_chapter(chapter_id)
    return get_library()


# ---------------------------------------------------------------- the notes page: a chapter's concepts and their TL;DRs
def _concept_notes(tree: dict, subject: dict, chapter: dict, concept: dict) -> dict:
    markdown = library.read_notes_markdown(subject, chapter, concept)
    return {"id": concept["id"], "name": concept["name"], "source": source_summary(tree, concept),
            "updated": (concept.get("notes") or {}).get("updated"),
            "markdown": markdown, "state": library.notes_state(concept) if markdown else "none",
            "writing": notes_jobs.is_writing(concept["id"]), "error": notes_jobs.last_error(concept["id"]),
            "lessons": session_store.summaries(concept["lessons"])}


@router.get("/api/chapters/{chapter_id}/notes")
def chapter_notes(chapter_id: str):
    tree = library.load_library()
    subject, chapter = library.find_chapter(tree, chapter_id)
    return {"subject": {"id": subject["id"], "name": subject["name"],
                        "chapters": [{"id": other["id"], "name": other["name"],
                                      "lessons": len(library.chapter_lesson_ids(other)),
                                      "studyable": any(concept["lessons"] or concept.get("source")
                                                       for concept in other["concepts"])}
                                     for other in subject["chapters"]]},
            "chapter": {"id": chapter["id"], "name": chapter["name"]},
            "concepts": [_concept_notes(tree, subject, chapter, concept) for concept in chapter["concepts"]]}


@router.post("/api/concepts/{concept_id}/notes")
def rewrite_concept_notes(concept_id: str):
    """Writes the notes right now (the student pressed the button, or opened a page without notes)."""
    if not notes_jobs.claim(concept_id):
        raise HTTPException(409, "Net-san is already writing these notes~ give her a moment!")
    try:
        notes_jobs.write_now(concept_id)
    except library.LibraryError:
        raise
    except Exception as error:
        notes_jobs.ERRORS[concept_id] = str(error)[:300]
        raise HTTPException(502, f"Net-san could not write the notes: {error}")
    finally:
        notes_jobs.release(concept_id)
    tree = library.load_library()
    subject, chapter, concept = library.find_concept(tree, concept_id)
    return _concept_notes(tree, subject, chapter, concept)
