"""
The student's library: Subject > Chapter > Concept > lessons, plus TL;DR notes for every concept.

On disk:
    teacher-memory/sessions/<session id>.json                 one file per lesson / review / test
    teacher-memory/materials/library.json                     the manifest: order and placement of everything
    teacher-memory/materials/<Subject>/<Chapter>/<Concept>.md Net-san's TL;DR notes for one concept

The manifest is the source of truth for WHERE a session is filed and in WHICH ORDER.
Each session's lecture also carries `subject` / `chapter` / `concept` names, which are kept
in sync so the lesson player and the prompts always show the current filing.

Manifest shape (version 2):
{
  "version": 2,
  "subjects": [
    {"id": "s...", "name": "Computer Networking",
     "chapters": [
        {"id": "c...", "name": "Transport Layer",
         "concepts": [
            {"id": "k...", "name": "TCP Flow Control",
             "lessons": ["<session id>", ...],
             "notes": {"updated": <unix time>, "lessons": ["<session ids the notes were written from>"]} or null}
         ]}
     ],
     "studies": ["<session ids of reviews and tests on this subject>"]}
  ]
}

Concepts planned from lecture slides also carry
    "source": {"deck": "d...", "slides": [[first, last], ...], "sections": ["1.1 Intro", ...]}
and stay "not built" (no lessons) until the student opens them. Slide decks belong to a subject:
    subject["decks"] = [{"id": "d...", "title", "file", "slide_count", "language", "added"}]
    teacher-memory/materials/<Subject>/Slides/<file>               the original PDF / HTML
    teacher-memory/materials/<Subject>/Slides/<file>.slides.json   its text, one string per slide

Empty subjects (no chapters, studies or decks) and empty chapters (no concepts) are removed
automatically. Empty concepts stay, because they may still hold notes or slides to build from;
the student deletes those explicitly.
"""
from __future__ import annotations

import json
import logging
import re
import shutil
import threading
import time
from pathlib import Path
from typing import Optional

from core import files, paths

LIBRARY_VERSION = 2
LEGACY_NOTES_FILENAME = "TLDR.md"  # version 1 kept one notes file per chapter folder

SESSION_ID_PATTERN = re.compile(r"[0-9]{10,}")
STUDY_KINDS = ("review", "test")

SUBJECT_ICONS = (
    "computer",
    "code",
    "graph",
    "math",
    "atom",
    "flask",
    "leaf",
    "globe",
    "palette",
    "book",
    "music",
    "language",
)
DEFAULT_SUBJECT_ICON = "book"

# Ordered word-start rules so specific subjects ("Machine Learning", "Algorithms", "Computer Networking")
# land on distinct icons without accidental mid-word collisions ("Geography" vs "graph", "Earth" vs "art").
_SUBJECT_ICON_RULES = (
    ("code", ("algorithm", "programming", "coding", "data structure", "compiler", "software eng", "functional")),
    ("graph", ("machine learning", "deep learning", "neural", "data science", "statistic", "probabil", "econom", "finance", "analytic", "graph", "chart", "artificial intelligence", "ai\\b")),
    ("computer", ("computer", "network", "operating system", "database", "security", "cyber", "hardware", "linux", "web", "system", "distributed", "software", "cloud", "computing")),
    ("math", ("math", "calcul", "algebra", "geometr", "trigon", "number theory", "discrete", "combinator", "linear")),
    ("flask", ("chem", "biochem", "organic", "pharmac", "material", "stoichiometr")),
    ("atom", ("physic", "thermo", "quantum", "mechanic", "electr", "astro", "optic", "engineer", "robot", "circuit", "signal")),
    ("leaf", ("biolog", "medicin", "anatom", "genet", "neuro", "ecolog", "botan", "psycholog", "health", "physiology", "zoolog", "earth")),
    ("book", ("literature", "philosoph", "law\\b", "ethic", "poetry", "novel", "reading")),
    ("globe", ("histor", "geograph", "politic", "sociolog", "anthropolog", "civic", "world", "culture", "diplomac", "government")),
    ("palette", ("art\\b", "arts\\b", "paint", "design", "draw", "architect", "photo", "film", "cinema", "sculpt", "illustrat")),
    ("music", ("music", "piano", "guitar", "melod", "harmon", "acoust", "audio", "sing", "compos")),
    ("language", ("language", "japanese", "english", "french", "spanish", "german", "chinese", "korean", "latin", "linguist", "grammar", "rhetoric")),
)


def suggest_subject_icon(subject_name: str) -> str:
    """Picks a fitting default subject icon from the subject's name."""
    lowered = re.sub(r"\s+", " ", str(subject_name or "")).strip().lower()
    for icon_name, keywords in _SUBJECT_ICON_RULES:
        for keyword in keywords:
            if re.search(rf"\b{keyword}", lowered):
                return icon_name
    return DEFAULT_SUBJECT_ICON


def subject_icon(subject: dict) -> str:
    stored = subject.get("icon")
    if stored in SUBJECT_ICONS:
        return stored
    return suggest_subject_icon(subject.get("name") or "")

# Every read-modify-write of the manifest (and of session files it renames) holds this lock.
# FastAPI runs sync endpoints and background tasks on a thread pool, so writes can overlap.
LIBRARY_LOCK = threading.RLock()


class LibraryError(ValueError):
    """A request that conflicts with the library's current state (shown to the user as-is)."""


# ---------------------------------------------------------------- paths
def library_file() -> Path:
    return paths.MATERIALS_DIR / "library.json"


def session_path(session_id: str) -> Path:
    if not SESSION_ID_PATTERN.fullmatch(session_id or ""):
        raise LibraryError("bad session id")
    return paths.SESSIONS_DIR / f"{session_id}.json"


def safe_folder_name(name: str) -> str:
    """A display name turned into a file/folder name that cannot escape materials/ or break a filesystem."""
    cleaned = re.sub(r'[\\/:*?"<>|\x00-\x1f]', " ", name)
    cleaned = re.sub(r"\s+", " ", cleaned).strip().lstrip(".").strip()
    return cleaned[:80] or "Untitled"


def subject_dir(subject: dict) -> Path:
    return paths.MATERIALS_DIR / safe_folder_name(subject["name"])


def chapter_dir(subject: dict, chapter: dict) -> Path:
    return subject_dir(subject) / safe_folder_name(chapter["name"])


def notes_path(subject: dict, chapter: dict, concept: dict) -> Path:
    return chapter_dir(subject, chapter) / f"{safe_folder_name(concept['name'])}.md"


def _move_path(old_path: Path, new_path: Path) -> None:
    """Moves a notes file or a folder. If the target folder exists, merges without overwriting."""
    if old_path == new_path or not old_path.exists():
        return
    new_path.parent.mkdir(parents=True, exist_ok=True)
    if not new_path.exists():
        shutil.move(str(old_path), str(new_path))
        return
    if old_path.is_dir() and new_path.is_dir():
        for item in old_path.iterdir():
            target = new_path / item.name
            if not target.exists():
                shutil.move(str(item), str(target))
        _remove_if_empty(old_path)


def _remove_if_empty(folder: Path) -> None:
    try:
        folder.rmdir()
    except OSError:
        pass  # not empty or already gone: never delete files we did not write


# ---------------------------------------------------------------- session files
def read_session(session_id: str) -> Optional[dict]:
    path = session_path(session_id)
    if not path.exists():
        return None
    return json.loads(path.read_text(encoding="utf-8"))


def write_session(record: dict) -> None:
    files.write_json(session_path(record["id"]), record)


def update_session(session_id: str, change) -> dict:
    """Read-modify-write of one session file under the library lock, so a change (a grade, a raised
    hand) can never be lost to a rename or move happening at the same time. `change(record)` edits
    the record in place."""
    with LIBRARY_LOCK:
        record = read_session(session_id)
        if record is None:
            raise LibraryError("That lesson no longer exists.")
        change(record)
        write_session(record)
        return record


def saved_session_ids() -> list[str]:
    if not paths.SESSIONS_DIR.exists():
        return []
    return sorted(path.stem for path in paths.SESSIONS_DIR.glob("*.json") if SESSION_ID_PATTERN.fullmatch(path.stem))


def lecture_chapter(lecture: dict) -> str:
    """Older lessons called the chapter `topic` (or `concept` in the very first version)."""
    return str(lecture.get("chapter") or lecture.get("topic") or "").strip()


def lecture_concept(lecture: dict) -> str:
    """Lessons from before the 3-level library had no concept: their chapter was the concept."""
    return str(lecture.get("concept") or lecture_chapter(lecture)).strip()


def _set_session_filing(session_id: str, subject_name: str, chapter_name: Optional[str] = None,
                        concept_name: Optional[str] = None) -> None:
    """Writes the current filing into a session file. None = leave that level as it is."""
    record = read_session(session_id)
    if not record:
        return
    lecture = record.setdefault("lecture", {})
    lecture["subject"] = subject_name
    if chapter_name is not None:
        lecture["chapter"] = chapter_name
        lecture.pop("topic", None)
    if concept_name is not None:
        lecture["concept"] = concept_name
    write_session(record)


# ---------------------------------------------------------------- manifest load / save
def _new_id(prefix: str) -> str:
    time.sleep(0.001)  # ids are millisecond timestamps; never hand out the same one twice
    return f"{prefix}{int(time.time() * 1000)}"


def _same_name(first: str, second: str) -> bool:
    return safe_folder_name(first).casefold() == safe_folder_name(second).casefold()


def _blank_library() -> dict:
    return {"version": LIBRARY_VERSION, "subjects": []}


def _migrate_from_version_1(library: dict) -> None:
    """Version 1 was Subject > Chapter > lessons with <Subject>/<Chapter>/TLDR.md notes.
    Each old chapter becomes a chapter holding one concept of the same name, notes included."""
    for subject in library["subjects"]:
        for chapter in subject["chapters"]:
            if "concepts" in chapter:
                continue
            concept = {"id": _new_id("k"), "name": chapter["name"],
                       "lessons": chapter.pop("lessons", []), "notes": chapter.pop("notes", None)}
            chapter["concepts"] = [concept]
            _move_path(chapter_dir(subject, chapter) / LEGACY_NOTES_FILENAME, notes_path(subject, chapter, concept))
            for session_id in concept["lessons"]:
                _set_session_filing(session_id, subject["name"], chapter["name"], concept["name"])
    library["version"] = LIBRARY_VERSION


def _read_manifest() -> tuple[dict, bool]:
    """Returns (library, needs_saving). Needs saving when it was missing, broken or migrated."""
    path = library_file()
    if not path.exists():
        return _blank_library(), True
    try:
        library = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        # Keep the broken file for the user and rebuild from the sessions.
        path.rename(path.with_suffix(f".broken-{int(time.time())}.json"))
        return _blank_library(), True
    library.setdefault("subjects", [])
    for subject in library["subjects"]:
        subject.setdefault("chapters", [])
        subject.setdefault("studies", [])
        subject.setdefault("decks", [])
    migrated = library.get("version", 1) < LIBRARY_VERSION
    if migrated:
        _migrate_from_version_1(library)
    for subject in library["subjects"]:
        for chapter in subject["chapters"]:
            chapter.setdefault("concepts", [])
            for concept in chapter["concepts"]:
                concept.setdefault("lessons", [])
                concept.setdefault("notes", None)
    return library, migrated


def save_library(library: dict) -> None:
    paths.MATERIALS_DIR.mkdir(parents=True, exist_ok=True)
    library["version"] = LIBRARY_VERSION
    files.write_json(library_file(), library)


def _all_concepts(library: dict):
    for subject in library["subjects"]:
        for chapter in subject["chapters"]:
            for concept in chapter["concepts"]:
                yield subject, chapter, concept


def _filed_session_ids(library: dict) -> set[str]:
    filed = set()
    for subject in library["subjects"]:
        filed.update(subject["studies"])
    for _, _, concept in _all_concepts(library):
        filed.update(concept["lessons"])
    return filed


def _reconcile(library: dict, rebuilding: bool = False) -> bool:
    """Drop entries whose session file is gone; file sessions the manifest does not know yet
    (lessons made before the manifest existed, or files copied in by hand). Returns True if changed."""
    on_disk = set(saved_session_ids())
    changed = False

    filed_studies = set()
    for subject in library["subjects"]:
        for identifier in subject["studies"]:
            if identifier in filed_studies:
                logging.warning("Study %s is filed more than once", identifier)
            filed_studies.add(identifier)
        kept_studies = [session_id for session_id in subject["studies"] if session_id in on_disk]
        changed |= kept_studies != subject["studies"]
        subject["studies"] = kept_studies
    for subject in list(library["subjects"]):
        for chapter in list(subject["chapters"]):
            for concept in list(chapter["concepts"]):
                kept_lessons = [session_id for session_id in concept["lessons"] if session_id in on_disk]
                had_lessons = bool(concept["lessons"])
                changed |= kept_lessons != concept["lessons"]
                concept["lessons"] = kept_lessons
                # Drop concepts emptied by deleted lessons (or already orphaned with stale notes),
                # while keeping unbuilt slide concepts (`source`) and freshly created empty concepts.
                if not concept["lessons"] and not concept.get("source") and (had_lessons or concept.get("notes_written_from")):
                    _drop_concept(subject, chapter, concept)
                    changed = True

    for session_id in sorted(on_disk - _filed_session_ids(library)):
        try:
            record = read_session(session_id) or {}
        except (OSError, ValueError):
            logging.warning("Cannot reconcile lesson %s", session_id)
            continue
        lecture = record.get("lecture") or {}
        subject_name = str(lecture.get("subject") or "General").strip()
        if record.get("kind") in STUDY_KINDS:
            subject_id = (record.get("scope") or {}).get("subject_id")
            if subject_id:
                try:
                    destination = find_subject(library, subject_id)
                except LibraryError:
                    if not rebuilding:
                        logging.warning("Study %s has a missing subject", session_id)
                        continue
                    # Rebuilding a lost manifest creates new IDs for every subject.
                    destination = _find_or_add_subject(library, subject_name)
            else:
                destination = _find_or_add_subject(library, subject_name)
            destination["studies"].append(session_id)
        else:
            chapter_name = lecture_chapter(lecture) or "Miscellaneous"
            concept_name = lecture_concept(lecture) or chapter_name
            _, _, concept = _find_or_add_concept(library, subject_name, chapter_name, concept_name)
            concept["lessons"].append(session_id)
        changed = True

    if changed:
        _prune_empty(library)
    return changed


def load_library() -> dict:
    with LIBRARY_LOCK:
        library, needs_saving = _read_manifest()
        if _reconcile(library, rebuilding=needs_saving) or needs_saving:
            save_library(library)
        return library


# ---------------------------------------------------------------- lookups
def find_subject(library: dict, subject_id: str) -> dict:
    for subject in library["subjects"]:
        if subject["id"] == subject_id:
            return subject
    raise LibraryError("That subject no longer exists.")


def find_chapter(library: dict, chapter_id: str) -> tuple[dict, dict]:
    for subject in library["subjects"]:
        for chapter in subject["chapters"]:
            if chapter["id"] == chapter_id:
                return subject, chapter
    raise LibraryError("That chapter no longer exists.")


def find_concept(library: dict, concept_id: str) -> tuple[dict, dict, dict]:
    for subject, chapter, concept in _all_concepts(library):
        if concept["id"] == concept_id:
            return subject, chapter, concept
    raise LibraryError("That concept no longer exists.")


def find_lesson(library: dict, session_id: str) -> tuple[dict, Optional[dict], Optional[dict]]:
    """Returns (subject, chapter, concept) for a lesson, or (subject, None, None) for a review/test."""
    for subject in library["subjects"]:
        if session_id in subject["studies"]:
            return subject, None, None
    for subject, chapter, concept in _all_concepts(library):
        if session_id in concept["lessons"]:
            return subject, chapter, concept
    raise LibraryError("That lesson is not in the library.")


def _find_or_add_subject(library: dict, subject_name: str) -> dict:
    for subject in library["subjects"]:
        if _same_name(subject["name"], subject_name):
            return subject
    subject = {
        "id": _new_id("s"),
        "name": subject_name,
        "icon": suggest_subject_icon(subject_name),
        "chapters": [],
        "studies": [],
        "decks": [],
    }
    library["subjects"].append(subject)
    return subject


def _find_or_add_chapter_in(subject: dict, chapter_name: str) -> dict:
    for chapter in subject["chapters"]:
        if _same_name(chapter["name"], chapter_name):
            return chapter
    chapter = {"id": _new_id("c"), "name": chapter_name, "concepts": []}
    subject["chapters"].append(chapter)
    return chapter


def _find_or_add_concept_in(chapter: dict, concept_name: str) -> dict:
    for concept in chapter["concepts"]:
        if _same_name(concept["name"], concept_name):
            return concept
    concept = {"id": _new_id("k"), "name": concept_name, "lessons": [], "notes": None}
    chapter["concepts"].append(concept)
    return concept


def _find_or_add_concept(library: dict, subject_name: str, chapter_name: str,
                         concept_name: str) -> tuple[dict, dict, dict]:
    subject = _find_or_add_subject(library, subject_name)
    chapter = _find_or_add_chapter_in(subject, chapter_name)
    return subject, chapter, _find_or_add_concept_in(chapter, concept_name)


def _insert_before(items: list, item, before_item=None) -> None:
    """Insert `item` in front of `before_item`, or at the end when there is none."""
    if before_item is not None and before_item in items:
        items.insert(items.index(before_item), item)
    else:
        items.append(item)


def _by_id(items: list, item_id: Optional[str]):
    return next((item for item in items if item["id"] == item_id), None)


def _clean_name(name: str) -> str:
    name = re.sub(r"\s+", " ", str(name or "")).strip()
    if not name:
        raise LibraryError("The name cannot be empty.")
    return name[:80]


def _drop_concept(subject: dict, chapter: dict, concept: dict) -> None:
    """Removes an empty concept and its stale notes file."""
    notes_path(subject, chapter, concept).unlink(missing_ok=True)
    chapter["concepts"].remove(concept)


def _prune_empty(library: dict) -> None:
    """Chapters without concepts and subjects without chapters, studies or decks hold nothing worth keeping."""
    for subject in list(library["subjects"]):
        for chapter in list(subject["chapters"]):
            if not chapter["concepts"]:
                subject["chapters"].remove(chapter)
                _remove_if_empty(chapter_dir(subject, chapter))
        if not subject["chapters"] and not subject["studies"] and not subject["decks"]:
            library["subjects"].remove(subject)
            _remove_if_empty(subject_dir(subject))


def chapter_lesson_ids(chapter: dict) -> list[str]:
    return [session_id for concept in chapter["concepts"] for session_id in concept["lessons"]]


# ---------------------------------------------------------------- filing new sessions
def file_lesson(session_id: str, subject_name: str, chapter_name: str, concept_name: str) -> dict:
    """Puts a freshly generated lesson at the end of its concept (created if needed).
    Returns the ids and the names actually used, which may be existing spellings of the model's names."""
    with LIBRARY_LOCK:
        library = load_library()
        subject, chapter, concept = _find_or_add_concept(
            library, _clean_name(subject_name), _clean_name(chapter_name), _clean_name(concept_name))
        if session_id not in concept["lessons"]:
            # The reconcile inside load_library may already have filed it from the session file.
            for _, _, other in _all_concepts(library):
                if session_id in other["lessons"]:
                    other["lessons"].remove(session_id)
            concept["lessons"].append(session_id)
        _prune_empty(library)
        save_library(library)
        return {"subject_id": subject["id"], "chapter_id": chapter["id"], "concept_id": concept["id"],
                "subject": subject["name"], "chapter": chapter["name"], "concept": concept["name"]}


def save_study(record: dict) -> None:
    """Resolve the destination after generation, before reconciliation can see the new file."""
    with LIBRARY_LOCK:
        library = load_library()
        subject = find_subject(library, record["scope"]["subject_id"])
        record["lecture"]["subject"] = subject["name"]
        write_session(record)
        subject["studies"].append(record["id"])
        save_library(library)


def remove_session(session_id: str) -> None:
    """Deletes the session file and its place in the library; concepts emptied by it are pruned."""
    with LIBRARY_LOCK:
        session_path(session_id).unlink(missing_ok=True)
        library = load_library()  # reconciling drops the id and any emptied concept
        _prune_empty(library)
        save_library(library)


def create_concept(concept_name: str, chapter_id: Optional[str] = None, chapter_name: Optional[str] = None,
                   subject_name: Optional[str] = None) -> dict:
    """A concept in an existing chapter, or in a chapter (and subject) found or created by name.
    If a concept with that name already exists there, that one is returned."""
    with LIBRARY_LOCK:
        concept_name = _clean_name(concept_name)
        library = load_library()
        if chapter_id:
            subject, chapter = find_chapter(library, chapter_id)
            concept = _find_or_add_concept_in(chapter, concept_name)
        else:
            subject, chapter, concept = _find_or_add_concept(
                library, _clean_name(subject_name), _clean_name(chapter_name), concept_name)
        save_library(library)
        return {"subject_id": subject["id"], "chapter_id": chapter["id"], "concept_id": concept["id"]}


def add_lesson_to_concept(session_id: str, concept_id: str) -> dict:
    """Files a lesson built for a specific concept (e.g. from its slides). Returns ids and names."""
    with LIBRARY_LOCK:
        library = load_library()
        subject, chapter, concept = find_concept(library, concept_id)
        for _, _, other in _all_concepts(library):  # the reconcile may have filed it by name already
            if session_id in other["lessons"]:
                other["lessons"].remove(session_id)
        concept["lessons"].append(session_id)
        _prune_empty(library)
        save_library(library)
        return {"subject_id": subject["id"], "chapter_id": chapter["id"], "concept_id": concept["id"],
                "subject": subject["name"], "chapter": chapter["name"], "concept": concept["name"]}


# ---------------------------------------------------------------- lecture slide decks
def slides_dir(subject: dict) -> Path:
    return subject_dir(subject) / "Slides"


def find_deck(library: dict, deck_id: str) -> tuple[dict, dict]:
    for subject in library["subjects"]:
        for deck in subject["decks"]:
            if deck["id"] == deck_id:
                return subject, deck
    raise LibraryError("Those slides are no longer in the library.")


def read_deck_slides(subject: dict, deck: dict) -> list[str]:
    path = slides_dir(subject) / f"{deck['file']}.slides.json"
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else []


def _normalize_ranges(ranges: list, slide_count: int) -> list[list[int]]:
    """Clamps [first, last] pairs to the deck, sorts them and joins overlapping or touching ones."""
    cleaned = []
    for pair in ranges:
        try:
            first, last = sorted((int(pair[0]), int(pair[1])))
        except (TypeError, ValueError, IndexError):
            continue
        first, last = max(1, first), min(slide_count, last)
        if first <= last:
            cleaned.append([first, last])
    merged: list[list[int]] = []
    for first, last in sorted(cleaned):
        if merged and first <= merged[-1][1] + 1:
            merged[-1][1] = max(merged[-1][1], last)
        else:
            merged.append([first, last])
    return merged


def _unique_file_name(folder: Path, filename: str) -> str:
    candidate, counter = filename, 2
    while (folder / candidate).exists():
        candidate = f"{Path(filename).stem} ({counter}){Path(filename).suffix}"
        counter += 1
    return candidate


def add_slide_deck(plan: dict, uploaded_file: Path, slides: list[str], subject_id: Optional[str] = None,
                   subject_name: Optional[str] = None) -> dict:
    """Stores a reviewed slide deck under its subject and creates the planned chapters and concepts
    (existing ones with the same name are reused). Returns the subject id, the chapter ids in plan
    order and the ids of the concepts that got slides."""
    with LIBRARY_LOCK:
        library = load_library()
        if subject_id:
            subject = find_subject(library, subject_id)
        else:
            subject = _find_or_add_subject(library, _clean_name(subject_name))

        folder = slides_dir(subject)
        folder.mkdir(parents=True, exist_ok=True)
        stored_name = _unique_file_name(folder, uploaded_file.name)
        shutil.copyfile(uploaded_file, folder / stored_name)
        (folder / f"{stored_name}.slides.json").write_text(json.dumps(slides, ensure_ascii=False), encoding="utf-8")
        deck = {"id": _new_id("d"), "title": _clean_name(plan.get("deck_title") or Path(stored_name).stem),
                "file": stored_name, "slide_count": len(slides),
                "language": str(plan.get("language") or "")[:40], "added": time.time()}
        subject["decks"].append(deck)

        chapter_ids, concept_ids = [], []
        for planned_chapter in plan.get("chapters") or []:
            planned_concepts = [concept for concept in planned_chapter.get("concepts") or [] if concept.get("include", True)]
            if not planned_chapter.get("include", True) or not planned_concepts:
                continue
            chapter = _find_or_add_chapter_in(subject, _clean_name(planned_chapter.get("name")))
            chapter_ids.append(chapter["id"])
            for planned_concept in planned_concepts:
                sections = [section for section in planned_concept.get("sections") or [] if isinstance(section, dict)]
                ranges = _normalize_ranges([section.get("slides") or [] for section in sections], len(slides))
                if not ranges:
                    continue
                concept = _find_or_add_concept_in(chapter, _clean_name(planned_concept.get("name")))
                source = {"deck": deck["id"], "slides": ranges,
                          "sections": [str(section.get("title") or "")[:120] for section in sections]}
                if planned_concept.get("whole_deck"):
                    source["whole_deck"] = True
                concept["source"] = source
                concept_ids.append(concept["id"])
        if not concept_ids:
            raise LibraryError("Pick at least one concept to add.")
        save_library(library)
        return {"subject_id": subject["id"], "chapter_ids": list(dict.fromkeys(chapter_ids)),
                "concept_ids": concept_ids, "deck_id": deck["id"]}


def concept_slides(library: dict, concept: dict) -> Optional[dict]:
    """{"deck": deck, "slides": [texts of the whole deck], "ranges": [[first, last], ...]} or None."""
    source = concept.get("source")
    if not source:
        return None
    try:
        subject, deck = find_deck(library, source["deck"])
    except LibraryError:
        return None
    return {"deck": deck, "slides": read_deck_slides(subject, deck), "ranges": source["slides"]}


# ---------------------------------------------------------------- rearranging
def move_lesson(session_id: str, concept_id: str, before_session_id: Optional[str] = None) -> None:
    with LIBRARY_LOCK:
        library = load_library()
        old_subject, old_chapter, old_concept = find_lesson(library, session_id)
        if old_concept is None:
            raise LibraryError("Reviews and tests stay with their subject; only lessons can be moved.")
        new_subject, new_chapter, new_concept = find_concept(library, concept_id)
        if before_session_id == session_id:
            return
        old_concept["lessons"].remove(session_id)
        _insert_before(new_concept["lessons"], session_id, before_session_id)
        _set_session_filing(session_id, new_subject["name"], new_chapter["name"], new_concept["name"])
        if old_concept is not new_concept and not old_concept["lessons"] and not old_concept.get("source"):
            _drop_concept(old_subject, old_chapter, old_concept)
            _prune_empty(library)
        save_library(library)


def move_concept(concept_id: str, chapter_id: Optional[str] = None, before_concept_id: Optional[str] = None,
                 new_chapter_name: Optional[str] = None, subject_name: Optional[str] = None) -> None:
    """Moves a concept (notes and lessons) to another chapter, or to a new chapter of `subject_name`."""
    with LIBRARY_LOCK:
        library = load_library()
        old_subject, old_chapter, concept = find_concept(library, concept_id)
        if chapter_id:
            new_subject, new_chapter = find_chapter(library, chapter_id)
        else:
            new_subject = _find_or_add_subject(library, _clean_name(subject_name))
            new_chapter = _find_or_add_chapter_in(new_subject, _clean_name(new_chapter_name))
        if before_concept_id == concept_id:
            return
        if new_chapter is not old_chapter:
            if any(_same_name(other["name"], concept["name"]) for other in new_chapter["concepts"]):
                raise LibraryError(f'"{new_chapter["name"]}" already has a concept called "{concept["name"]}".')
            _move_path(notes_path(old_subject, old_chapter, concept), notes_path(new_subject, new_chapter, concept))
            for session_id in concept["lessons"]:
                _set_session_filing(session_id, new_subject["name"], new_chapter["name"])
        old_chapter["concepts"].remove(concept)
        _insert_before(new_chapter["concepts"], concept, _by_id(new_chapter["concepts"], before_concept_id))
        _prune_empty(library)
        save_library(library)


def move_chapter(chapter_id: str, subject_id: Optional[str] = None, before_chapter_id: Optional[str] = None,
                 subject_name: Optional[str] = None) -> None:
    """Moves a chapter within or between subjects; `subject_name` files it under a (new) subject by name."""
    with LIBRARY_LOCK:
        library = load_library()
        old_subject, chapter = find_chapter(library, chapter_id)
        if subject_id:
            new_subject = find_subject(library, subject_id)
        else:
            new_subject = _find_or_add_subject(library, _clean_name(subject_name))
        if before_chapter_id == chapter_id:
            return
        if new_subject is not old_subject:
            if any(_same_name(other["name"], chapter["name"]) for other in new_subject["chapters"]):
                raise LibraryError(f'"{new_subject["name"]}" already has a chapter called "{chapter["name"]}".')
            _move_path(chapter_dir(old_subject, chapter), chapter_dir(new_subject, chapter))
            for session_id in chapter_lesson_ids(chapter):
                _set_session_filing(session_id, new_subject["name"])
        old_subject["chapters"].remove(chapter)
        _insert_before(new_subject["chapters"], chapter, _by_id(new_subject["chapters"], before_chapter_id))
        _prune_empty(library)
        save_library(library)


def move_subject(subject_id: str, before_subject_id: Optional[str] = None) -> None:
    with LIBRARY_LOCK:
        library = load_library()
        subject = find_subject(library, subject_id)
        if before_subject_id == subject_id:
            return
        library["subjects"].remove(subject)
        _insert_before(library["subjects"], subject, _by_id(library["subjects"], before_subject_id))
        save_library(library)


def rename_subject(subject_id: str, new_name: str) -> None:
    with LIBRARY_LOCK:
        new_name = _clean_name(new_name)
        library = load_library()
        subject = find_subject(library, subject_id)
        for other in library["subjects"]:
            if other is not subject and _same_name(other["name"], new_name):
                raise LibraryError(f'There is already a subject called "{other["name"]}".')
        old_folder = subject_dir(subject)
        subject["name"] = new_name
        _move_path(old_folder, subject_dir(subject))
        for chapter in subject["chapters"]:
            for session_id in chapter_lesson_ids(chapter):
                _set_session_filing(session_id, new_name)
        for session_id in subject["studies"]:
            _set_session_filing(session_id, new_name)
        save_library(library)


def rename_chapter(chapter_id: str, new_name: str) -> None:
    with LIBRARY_LOCK:
        new_name = _clean_name(new_name)
        library = load_library()
        subject, chapter = find_chapter(library, chapter_id)
        for other in subject["chapters"]:
            if other is not chapter and _same_name(other["name"], new_name):
                raise LibraryError(f'"{subject["name"]}" already has a chapter called "{other["name"]}".')
        old_folder = chapter_dir(subject, chapter)
        chapter["name"] = new_name
        _move_path(old_folder, chapter_dir(subject, chapter))
        for session_id in chapter_lesson_ids(chapter):
            _set_session_filing(session_id, subject["name"], new_name)
        save_library(library)


def set_subject_icon(subject_id: str, icon_name: str) -> dict:
    """Stores a user-chosen icon on one subject in library.json."""
    cleaned = str(icon_name or "").strip().lower()
    if cleaned not in SUBJECT_ICONS:
        raise LibraryError(f'Unknown subject icon "{icon_name}".')
    with LIBRARY_LOCK:
        library = load_library()
        subject = find_subject(library, subject_id)
        subject["icon"] = cleaned
        save_library(library)
        return subject


def rename_lesson(session_id: str, new_title: str) -> None:
    """Renames one lesson's title in its session file."""
    cleaned = re.sub(r"\s+", " ", str(new_title or "")).strip()[:140]
    if not cleaned:
        raise LibraryError("The title cannot be empty.")
    update_session(session_id, lambda record: record.setdefault("lecture", {}).__setitem__("title", cleaned))


def rename_concept(concept_id: str, new_name: str) -> None:
    with LIBRARY_LOCK:
        new_name = _clean_name(new_name)
        library = load_library()
        subject, chapter, concept = find_concept(library, concept_id)
        for other in chapter["concepts"]:
            if other is not concept and _same_name(other["name"], new_name):
                raise LibraryError(f'"{chapter["name"]}" already has a concept called "{other["name"]}".')
        old_notes = notes_path(subject, chapter, concept)
        concept["name"] = new_name
        _move_path(old_notes, notes_path(subject, chapter, concept))
        for session_id in concept["lessons"]:
            _set_session_filing(session_id, subject["name"], chapter["name"], new_name)
        save_library(library)


def delete_concept(concept_id: str) -> None:
    """Only concepts without lessons can be deleted, so a click can never throw lessons away."""
    with LIBRARY_LOCK:
        library = load_library()
        subject, chapter, concept = find_concept(library, concept_id)
        if concept["lessons"]:
            raise LibraryError("Move or delete this concept's lessons first.")
        _drop_concept(subject, chapter, concept)
        _prune_empty(library)
        save_library(library)


def delete_chapter(chapter_id: str) -> None:
    """Only chapters without lessons can be deleted (their empty concepts and notes go with them)."""
    with LIBRARY_LOCK:
        library = load_library()
        subject, chapter = find_chapter(library, chapter_id)
        if chapter_lesson_ids(chapter):
            raise LibraryError("Move or delete this chapter's lessons first.")
        for concept in chapter["concepts"]:
            notes_path(subject, chapter, concept).unlink(missing_ok=True)
        _remove_if_empty(chapter_dir(subject, chapter))
        subject["chapters"].remove(chapter)
        _prune_empty(library)
        save_library(library)


# ---------------------------------------------------------------- TL;DR notes
def notes_state(concept: dict) -> str:
    """none = never written, stale = lessons were added/moved/deleted since, fresh = up to date."""
    notes = concept.get("notes")
    if not notes:
        return "none"
    if sorted(notes.get("lessons") or []) != sorted(concept["lessons"]):
        return "stale"
    return "fresh"


def read_notes_markdown(subject: dict, chapter: dict, concept: dict) -> str:
    path = notes_path(subject, chapter, concept)
    return path.read_text(encoding="utf-8") if path.exists() else ""


def save_notes(concept_id: str, markdown: str, written_from: list[str]) -> None:
    """`written_from` is the concept's lesson list at the moment the notes were started; if a lesson
    was moved in or out while Net-san was writing, the notes correctly show up as out of date."""
    with LIBRARY_LOCK:
        library = load_library()
        subject, chapter, concept = find_concept(library, concept_id)
        path = notes_path(subject, chapter, concept)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(markdown, encoding="utf-8")
        concept["notes"] = {"updated": time.time(), "lessons": list(written_from)}
        save_library(library)


# ---------------------------------------------------------------- views for prompts / tools
def taxonomy() -> dict:
    """Subject -> chapter -> concept names, in the student's order, so new lessons are filed consistently."""
    library = load_library()
    return {subject["name"]: {chapter["name"]: [concept["name"] for concept in chapter["concepts"]]
                              for chapter in subject["chapters"]}
            for subject in library["subjects"]}


def _describe_ranges(ranges: list) -> str:
    return ", ".join(f"{first}-{last}" if last != first else f"{first}" for first, last in ranges)


def describe_for_agent() -> str:
    """A plain-text tree of the library for Net-san's `list_materials` tool."""
    library = load_library()
    if not library["subjects"]:
        return "The library is empty."
    lines = []
    for subject in library["subjects"]:
        lines.append(f"{subject['name']}/")
        for chapter in subject["chapters"]:
            lines.append(f"  {chapter['name']}/")
            for concept in chapter["concepts"]:
                path = notes_path(subject, chapter, concept)
                notes_hint = f"  notes: {path.relative_to(paths.MATERIALS_DIR)}" if path.exists() else "  (no notes yet)"
                source = concept.get("source")
                slides_hint = f"  [lecture slides {_describe_ranges(source['slides'])}]" if source else ""
                lines.append(f"    {concept['name']} ({len(concept['lessons'])} lessons){notes_hint}{slides_hint}")
    notes_files = {notes_path(subject, chapter, concept) for subject, chapter, concept in _all_concepts(library)}
    extra_files = sorted(
        str(path.relative_to(paths.MATERIALS_DIR)) for path in paths.MATERIALS_DIR.rglob("*")
        if path.is_file() and path not in notes_files and path.name != "library.json" and not path.name.startswith(".")
    )
    if extra_files:
        lines.append("Other files (lecture slides live in <Subject>/Slides/; the .slides.json files hold their text, "
                     "one entry per slide): " + json.dumps(extra_files, ensure_ascii=False))
    return "\n".join(lines)
