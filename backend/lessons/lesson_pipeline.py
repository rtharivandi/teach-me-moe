"""
Making a lesson, from the model's JSON to what is saved and shown:

    generate_lecture(request, mode)
      1. agent.run_teacher_agent      Net-san writes the lesson (with her tools)
      2. normalize_lecture            keeps only well-formed pages, steps, questions and challenges
      3. lesson_review.review_lecture a second request checks numbers and quizzes;
         apply_review_fixes           its corrections are applied
      4. build_new_engines            code is written for engines she declared (or used undeclared)
         resolve_engine_steps         engine steps keep only known engines and parameters
      5. picture_pass.add_pictures     real pictures (Wikipedia/Commons) where the lesson is about real things
         illustrator.add_illustrations  text-only steps get SVG drawings
      6. figure_check.check_figures   every drawing is looked at as an image and fixed if it looks wrong

Raised-hand answers reuse normalize_step, resolve_engine_steps and check_figures (see routes/lessons.py).
"""
from __future__ import annotations

import json
import random
import re
from concurrent.futures import ThreadPoolExecutor
from typing import Callable, Optional

from visuals import challenge_check
from visuals import engines
from visuals import svg_clean
from materials import library
from core import paths
from internet import web_images
from ai.agent import run_teacher_agent
from visuals.engine_builder import build_engine, declare_missing_engine
from visuals.figure_check import check_figures
from visuals.illustrator import add_illustrations
from visuals.picture_pass import apply_pictures, find_pictures
from lessons.lesson_review import review_lecture
from lessons.session_store import pretty_name

STEP_FORMATS = ("latex", "markdown", "svg", "mermaid", "packet", "vega-lite", "plot", "engine", "image")
JSON_DIAGRAM_FORMATS = ("vega-lite", "plot")
TEXT_DIAGRAM_FORMATS = ("mermaid", "packet")
ENGINE_BUILD_WORKERS = 3
MAX_NEW_ENGINES_PER_LESSON = 2


# ---------------------------------------------------------------- cleaning the model's JSON
def normalize_question(question) -> Optional[dict]:
    """Keep only well-formed multiple-choice questions; a malformed one must never lock the student out.
    `hints` has one entry per option: what to tell a student who picked that (wrong) option."""
    try:
        options = [str(option) for option in question["options"]]
        answer_index = int(question["answer"])
        if len(options) < 2 or not 0 <= answer_index < len(options) or not str(question["prompt"]).strip():
            return None
        raw_hints = question.get("hints") if isinstance(question.get("hints"), list) else []
        hints = [str(raw_hints[index]) if index < len(raw_hints) and raw_hints[index] else "" for index in range(len(options))]
        hints[answer_index] = ""
        order = list(range(len(options)))
        random.shuffle(order)  # models love putting the right answer in the same slot
        return {"type": "choice", "prompt": str(question["prompt"]),
                "options": [options[index] for index in order], "answer": order.index(answer_index),
                "hints": [hints[index] for index in order],
                "hint": str(question.get("hint") or "Think about it once more~"),
                "explanation": str(question.get("explanation") or "")}
    except (KeyError, TypeError, ValueError):
        return None


def normalize_challenge(raw) -> Optional[dict]:
    """A gated task on an engine step: the student must make `check` true with the controls."""
    if not isinstance(raw, dict) or not str(raw.get("check") or "").strip() or not str(raw.get("prompt") or "").strip():
        return None
    return {"prompt": str(raw["prompt"])[:400], "check": str(raw["check"])[:300],
            "hint": str(raw.get("hint") or "Try moving the controls a little at a time~")[:300],
            "explanation": str(raw.get("explanation") or "")[:500]}


def _strip_code_fence(text: str) -> str:
    cleaned = (text or "").strip()
    match = re.match(r"^```[A-Za-z0-9_-]*\s*\n([\s\S]*?)\n?```$", cleaned)
    return match.group(1).strip() if match else cleaned


def normalize_diagram_body(step_format: str, raw_body) -> Optional[str]:
    """Cleans a mermaid/packet/vega-lite/plot step body; returns None when empty or invalid JSON."""
    if step_format in JSON_DIAGRAM_FORMATS:
        if isinstance(raw_body, dict):
            return json.dumps(raw_body, ensure_ascii=False)
        cleaned = _strip_code_fence(str(raw_body or ""))
        if not cleaned:
            return None
        try:
            parsed = json.loads(cleaned)
        except ValueError:
            return None
        return json.dumps(parsed, ensure_ascii=False) if isinstance(parsed, dict) else None
    cleaned = _strip_code_fence(str(raw_body or ""))
    return cleaned or None


def normalize_step(raw_step: dict) -> dict:
    raw_body = raw_step.get("body")
    step_format = raw_step.get("format") if raw_step.get("format") in STEP_FORMATS else "markdown"
    step = {
        "question": normalize_question(raw_step.get("question")) if raw_step.get("question") else None,
        "expression": str(raw_step.get("expression") or "casual"),
        "dialogue": str(raw_step.get("dialogue") or ""),
        "caption": raw_step.get("caption") or None,
        "action": "replace" if raw_step.get("action") == "replace" else "append",
        "format": step_format,
        "body": "" if raw_body is None else (json.dumps(raw_body, ensure_ascii=False) if isinstance(raw_body, dict) else str(raw_body)),
    }
    if step["format"] == "svg":
        cleaned_svg = svg_clean.sanitize_svg(step["body"])
        if cleaned_svg:
            step["body"] = cleaned_svg
        else:
            step["format"] = "markdown"
            step["body"] = f"*{step['caption']}*" if step["caption"] else ""
    elif step["format"] in TEXT_DIAGRAM_FORMATS or step["format"] in JSON_DIAGRAM_FORMATS:
        cleaned_diagram = normalize_diagram_body(step["format"], raw_body)
        if cleaned_diagram:
            step["body"] = cleaned_diagram
        else:
            step["format"] = "markdown"
            step["body"] = f"*{step['caption']}*" if step["caption"] else ""
    if step["format"] == "engine":
        reference = raw_step.get("engine") if isinstance(raw_step.get("engine"), dict) else {}
        step["engine"] = {"name": str(reference.get("name") or ""),
                          "params": reference.get("params") if isinstance(reference.get("params"), dict) else {}}
        step["body"] = ""
        challenge = normalize_challenge(raw_step.get("challenge"))
        if challenge:
            step["challenge"] = challenge
            step["question"] = None  # one gate per step
    if step["format"] == "image":
        # the picture is looked up by its file name, never taken from an address the model wrote
        picture = web_images.describe_file(raw_step.get("image"))
        if picture:
            step["image"] = picture
            step["body"] = ""
        else:
            step["format"] = "markdown"
            step["body"] = step["body"] or (f"*{step['caption']}*" if step["caption"] else "")
    return step


def repair_cast(lecture: dict) -> dict:
    """If the model invented a stock sprite (e.g. satoshi.png), swap in a real character and rename it everywhere."""
    known = [path.stem for path in paths.STOCK_CHARACTERS_DIR.glob("*.png")] if paths.STOCK_CHARACTERS_DIR.exists() else []
    if not known:
        return lecture
    text = json.dumps(lecture, ensure_ascii=False)
    found = set(re.findall(r"/sprites/stock_characters/([A-Za-z0-9_\-]+)\.png", text))
    invented = [name for name in found if name not in known]
    if not invented:
        return lecture
    used = {name for name in found if name in known}
    for name in invented:
        replacement = ([candidate for candidate in known if candidate not in used] or known)[0]
        used.add(replacement)
        text = text.replace(f"/stock_characters/{name}.png", f"/stock_characters/{replacement}.png")
        text = re.sub(rf"\b{re.escape(name)}(?:-(?:kun|chan|san))?\b", replacement.title(), text, flags=re.I)
    return json.loads(text)


def normalize_lecture(raw_lecture: dict) -> dict:
    pages = []
    for number, raw_page in enumerate(raw_lecture.get("pages") or [], 1):
        steps = [normalize_step(raw_step) for raw_step in (raw_page.get("steps") or []) if isinstance(raw_step, dict)]
        if steps:
            pages.append({"page": number, "title": str(raw_page.get("title") or f"Page {number}"), "steps": steps})
    if not pages:
        raise ValueError("The model returned a lecture with no steps.")
    chapter = pretty_name(library.lecture_chapter(raw_lecture))
    lecture = repair_cast({"subject": pretty_name(raw_lecture.get("subject")) or "General",
                           "chapter": chapter or "Miscellaneous",
                           "concept": pretty_name(raw_lecture.get("concept")) or chapter or "Miscellaneous",
                           "title": str(raw_lecture.get("title") or "Lecture"), "pages": pages})
    if raw_lecture.get("sources"):
        lecture["sources"] = raw_lecture["sources"]  # the web pages she looked up (agent.run_teacher_agent)
    return lecture


def all_steps(lecture: dict) -> list:
    return [step for page in lecture["pages"] for step in page["steps"]]


def apply_review_fixes(lecture: dict, fixes: list) -> int:
    """Applies the co-teacher's fixes (see lesson_review.review_lecture). Returns how many were applied."""
    steps = all_steps(lecture)
    applied = 0
    for fix in fixes:
        if not 0 <= fix["step"] < len(steps):
            continue
        step = steps[fix["step"]]
        for field in ("dialogue", "caption"):
            if isinstance(fix.get(field), str) and fix[field].strip():
                step[field] = fix[field]
                applied += 1
        if isinstance(fix.get("body"), str) and fix["body"].strip() and step["format"] in ("markdown", "latex"):
            step["body"] = fix["body"]
            applied += 1
        if isinstance(fix.get("question"), dict) and not step.get("challenge"):
            question = normalize_question(fix["question"])
            if question:
                step["question"] = question
                applied += 1
    return applied


# ---------------------------------------------------------------- engines inside lessons
def build_new_engines(raw_lecture: dict, steps: list) -> None:
    """Writes the code for engines Net-san declared in `new_engines` and actually used."""
    used_names = set()
    for step in steps:
        if step["format"] == "engine":
            try:
                used_names.add(engines.engine_name(step["engine"]["name"]))
            except engines.EngineError:
                continue
    specs = []
    for raw_spec in raw_lecture.get("new_engines") or []:
        if not isinstance(raw_spec, dict):
            continue
        try:
            spec = engines.normalize_spec(raw_spec)
        except engines.EngineError:
            continue
        if spec["name"] in used_names and engines.load(spec["name"]) is None:
            specs.append(spec)

    # Engines used but neither existing nor declared: ask Net-san once to declare them,
    # instead of silently turning the step into a bare caption.
    declared = {spec["name"] for spec in specs}
    for name in sorted(used_names - declared):
        if engines.load(name) is not None:
            continue
        uses = [f"{step['dialogue']} / caption: {step.get('caption') or ''}" for step in steps
                if step["format"] == "engine" and step["engine"]["name"] and engines.engine_name(step["engine"]["name"]) == name]
        print(f"Engine {name} was used without being declared; asking for its declaration")
        raw_spec = declare_missing_engine(name, uses)
        try:
            specs.append({**engines.normalize_spec(raw_spec or {}), "name": name})
        except engines.EngineError:
            print(f"Engine {name} stays undeclared; its steps show their caption only")

    def build(spec: dict) -> None:
        try:
            written = build_engine(spec)
            engines.save({**spec, "code": written["code"], "libraries": engines.safe_libraries(written["libraries"])})
            print(f"Built engine {spec['name']}")
        except Exception as error:
            print(f"Engine {spec['name']} could not be built: {error}")

    with ThreadPoolExecutor(max_workers=ENGINE_BUILD_WORKERS) as pool:
        list(pool.map(build, specs[:MAX_NEW_ENGINES_PER_LESSON]))


def _challenge_valid_for_engine(challenge: dict, engine: dict) -> bool:
    """True when challenge.check is a pure safe comparison expression over this engine's state/params."""
    check = str(challenge.get("check") or "")
    param_names = {param["name"] for param in engine.get("schema") or [] if isinstance(param, dict) and param.get("name")}
    known_keys = set(engine.get("state") or []) | param_names
    return challenge_check.validate_challenge_expression(check, known_keys)


def resolve_engine_steps(steps: list) -> None:
    """Engine steps keep only known engines, known params, and valid challenges; the rest become plain captions."""
    for step in steps:
        if step["format"] != "engine":
            continue
        engine = None
        try:
            engine = engines.load(engines.engine_name(step["engine"]["name"]))
        except engines.EngineError:
            pass
        if not engine:
            step.update(format="markdown", body=step.get("caption") or "", engine=None)
            step.pop("challenge", None)
            continue
        step["engine"] = {"name": engine["name"], "params": engines.normalize_params(engine["schema"], step["engine"]["params"])}
        challenge = step.get("challenge")
        if challenge and not _challenge_valid_for_engine(challenge, engine):
            print(f"Dropped invalid challenge on engine {engine['name']}: {challenge.get('check')!r}")
            step.pop("challenge", None)


def _report(on_progress: Optional[Callable[[str, str, str], None]], stage: str, label: str, sprite: str) -> None:
    if not on_progress:
        return
    try:
        on_progress(stage, label, sprite)
    except Exception:
        pass


# ---------------------------------------------------------------- the whole pipeline
def generate_lecture(request_text: str, mode: str, tools: Optional[list] = None, illustrate: bool = True,
                     on_progress: Optional[Callable[[str, str, str], None]] = None, checkpoint=None) -> dict:
    """Net-san writes a lecture; review and engine builds run in parallel, then initial SVG checks run
    in parallel with real pictures and extra illustrations before checking any newly added drawings."""
    saved = checkpoint.data if checkpoint else {}
    stage = saved.get("stage", "drafting")
    lecture = saved.get("lecture")
    if stage == "drafting":
        _report(on_progress, "drafting", "Drafting the lesson & checking every number…", "thinking")
        raw_lecture = run_teacher_agent(request_text, mode=mode, tools=tools)
        lecture = normalize_lecture(raw_lecture)
        declarations = raw_lecture.get("new_engines") or []
        if checkpoint:
            checkpoint.advance("reviewing", lecture, declarations=declarations)
        stage = "reviewing"
    else:
        declarations = saved.get("declarations", [])

    if stage == "reviewing":
        _review(lecture, {"new_engines": declarations}, illustrate, mode, on_progress)
        if checkpoint:
            checkpoint.advance("visuals", lecture)
        stage = "visuals"

    if stage == "visuals":
        added = _illustrate(lecture, illustrate, on_progress)
        if checkpoint:
            checkpoint.advance("polishing", lecture, added=added)
        stage = "polishing"
    else:
        added = saved.get("added", [])

    if stage == "polishing":
        steps = all_steps(lecture)
        added_svgs = [steps[index] for index in added]
        if added_svgs:
            _report(on_progress, "polishing", "Inspecting the new drawings & tidying the chalk…", "chalk")
            check_figures(added_svgs, lecture["title"])
        if checkpoint:
            checkpoint.advance("saving", lecture)
    _report(on_progress, "saving", "Filing your lesson & opening the board…", "relaxed")
    return lecture


def _review(lecture, raw_lecture, illustrate, mode, on_progress):
    steps = all_steps(lecture)

    has_engine_work = any(
        step["format"] == "engine" and step.get("engine", {}).get("name")
        for step in steps
    ) or bool(raw_lecture.get("new_engines"))
    review_label = (
        "Building interactive diagrams & double-checking the lesson…"
        if has_engine_work
        else "A co-teacher is checking the math & quizzes…"
    )
    _report(on_progress, "reviewing", review_label, "marking")

    # Batch 1: review_lecture, build_new_engines, and find_pictures all read `lecture` without mutating it,
    # so picture planning and Wikimedia search overlap with review instead of blocking the illustrator later.
    want_pictures = illustrate and mode != "slides"  # a lesson from slides sticks to the slides
    with ThreadPoolExecutor(max_workers=3) as pool:
        review_future = pool.submit(review_lecture, lecture)
        engines_future = pool.submit(build_new_engines, raw_lecture, steps)
        pictures_future = pool.submit(find_pictures, lecture) if want_pictures else None
        fixes = review_future.result()
        engines_future.result()
        planned_pictures = pictures_future.result() if pictures_future else []

    print(f"Lesson review: {apply_review_fixes(lecture, fixes)} fixes applied ({len(fixes)} proposed)")
    resolve_engine_steps(steps)
    apply_pictures(lecture, planned_pictures)


def _illustrate(lecture, illustrate, on_progress):
    steps = all_steps(lecture)
    # Batch 2: initial SVGs already have their reviewed dialogue/caption; checking them overlaps directly
    # with illustrating the remaining text-only steps (pictures are already inserted above).
    initial_svgs = [step for step in steps if step["format"] == "svg" and step.get("body")]
    initial_svg_ids = {id(step) for step in initial_svgs}
    reference_drawing = initial_svgs[0]["body"] if initial_svgs else ""

    if illustrate or initial_svgs:
        visuals_label = (
            "Adding diagrams & checking drawings on the board…"
            if illustrate
            else "Inspecting the blackboard figures…"
        )
        _report(on_progress, "visuals", visuals_label, "chalk")

    def run_illustrations() -> None:
        if illustrate:
            add_illustrations(lecture, reference_drawing=reference_drawing)

    if initial_svgs and illustrate:
        with ThreadPoolExecutor(max_workers=2) as pool:
            check_future = pool.submit(check_figures, initial_svgs, lecture["title"])
            illustrations_future = pool.submit(run_illustrations)
            check_future.result()
            illustrations_future.result()
    else:
        run_illustrations()
        if initial_svgs:
            check_figures(initial_svgs, lecture["title"])

    # Positions survive JSON round trips. Object identities are only useful within this pass.
    return [index for index, step in enumerate(all_steps(lecture))
            if step["format"] == "svg" and step.get("body") and id(step) not in initial_svg_ids]
