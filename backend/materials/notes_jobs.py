"""
Writing a concept's TL;DR notes (agent.write_concept_notes) in the background, after a lesson, a
graded answer, a raised hand or new slides.

Only one write per concept runs at a time. A concept is "claimed" while its notes are being
written; if it changes meanwhile (another lesson lands), the write runs once more afterwards. The
library and the notes page show "writing…" for claimed concepts and the last error if one failed.
"""
from __future__ import annotations

import threading
from concurrent.futures import ThreadPoolExecutor

from materials import library
from materials import slides
from materials.notes_writer import write_concept_notes

LOCK = threading.Lock()
IN_PROGRESS: set = set()   # concept ids whose notes are being written right now
RERUN: set = set()         # concepts that changed while their notes were being written
ERRORS: dict = {}          # concept id -> last error message, shown on the notes page
PARALLEL_WRITES = 3        # notes written at once after a slide deck is added


def is_writing(concept_id: str) -> bool:
    return concept_id in IN_PROGRESS


def last_error(concept_id: str):
    return ERRORS.get(concept_id)


def claim(concept_id: str) -> bool:
    """True if the caller may write this concept's notes now (it must then release() it)."""
    with LOCK:
        if concept_id in IN_PROGRESS:
            RERUN.add(concept_id)
            return False
        IN_PROGRESS.add(concept_id)
        ERRORS.pop(concept_id, None)
        return True


def release(concept_id: str) -> None:
    with LOCK:
        IN_PROGRESS.discard(concept_id)
        RERUN.discard(concept_id)


def concept_slide_text(tree: dict, concept: dict, character_limit: int = 12000) -> str:
    """The text of a concept's lecture slides with slide-number markers, or '' if it has none."""
    found = library.concept_slides(tree, concept)
    if not found or not found["slides"]:
        return ""
    return slides.format_slides(found["slides"], found["ranges"], character_limit)


def write_now(concept_id: str) -> None:
    """Rebuilds one concept's TL;DR from all of its lessons and its slides. Caller must hold the claim."""
    with library.LIBRARY_LOCK:
        tree = library.load_library()
        subject, chapter, concept = library.find_concept(tree, concept_id)
        lesson_ids = list(concept["lessons"])
        names = (subject["name"], chapter["name"], concept["name"])
        slide_text = concept_slide_text(tree, concept)
    lesson_records = [record for record in map(library.read_session, lesson_ids) if record]
    markdown = write_concept_notes(*names, lesson_records, slide_text=slide_text)
    library.save_notes(concept_id, markdown, lesson_ids)


def write_claimed(concept_id: str) -> None:
    """Writes (and, if the concept changed meanwhile, rewrites) notes the caller already claimed."""
    try:
        while True:
            try:
                write_now(concept_id)
            except Exception as error:
                print(f"Notes for concept {concept_id} failed: {error}")
                ERRORS[concept_id] = str(error)[:300]
            with LOCK:
                if concept_id not in RERUN:
                    break
                RERUN.discard(concept_id)
    finally:
        with LOCK:
            IN_PROGRESS.discard(concept_id)


def refresh(concept_id: str) -> None:
    """Background task after a new lesson. Never raises: a failure is kept for the notes page."""
    if claim(concept_id):
        write_claimed(concept_id)


def write_all_claimed(claimed_concept_ids: list) -> None:
    """Background task after slides are added: TL;DR notes from the slides, a few at a time."""
    with ThreadPoolExecutor(max_workers=PARALLEL_WRITES) as pool:
        list(pool.map(write_claimed, claimed_concept_ids))
