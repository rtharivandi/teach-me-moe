"""
The visual check: every SVG figure is looked at before the student sees it.

A model writing SVG cannot see what it drew, so labels overlap and arrows miss what they point at.
Here each figure is drawn the way the blackboard draws it (headless Chrome: the board's colour, the
chalk font, the cast's pictures), shown to the model as an image together with its code, and
replaced by the model's fix when it spots a problem (a single pass by default, MAX_LOOKS = 1).
Prompt: prompt_texts/figure_check.md.

It needs a model that can see images (DeepSeek, Claude, GPT-4o, ...). A model that cannot is noticed
from the provider refusing the first picture; the check is then skipped for that model until the
server restarts (Settings tells the student such models may draw wonky figures). Without Chrome the
check is skipped too. FIGURE_CHECK=off turns it off.
"""
from __future__ import annotations

import base64
import html
import os
import re
import shutil
import subprocess
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from ai import llm
from core import paths
from ai.agent import parse_json
from core.prompt_text import prompt_text
from visuals import svg_clean

MAX_LOOKS = 1                 # single visual check and fix pass (a second look adds latency without clear gain)
PARALLEL_FIGURES = 4
RENDER_WIDTH = 960            # twice the 480x270 drawing area, so small text is still readable
RENDER_HEIGHT = 540
RENDER_TIMEOUT_SECONDS = 40
MAX_SVG_CHARACTERS = 8000
MIN_FIX_LENGTH_RATIO = 0.4    # reject "fixes" that gut a detailed drawing
MIN_SIZE_FOR_RATIO_CHECK = 200
STOCK_SPRITE_HREF = re.compile(r"/sprites/stock_characters/[A-Za-z0-9_\-]+\.png")
BOARD_COLOUR = "#2a5444"      # --board in frontend/css/tokens.css
CHALK_COLOUR = "#f7f7ef"
CHALK_FONT_URL = "https://fonts.googleapis.com/css2?family=Klee+One:wght@400;600&display=block"
BOARD_CONTENT_SECURITY_POLICY = (
    "default-src 'none'; img-src data:; "
    "style-src 'unsafe-inline' https://fonts.googleapis.com; "
    "font-src https://fonts.gstatic.com data:;"
)
STOCK_HREF_ATTRIBUTE = re.compile(r"""((?:xlink:)?href=)(['"])(/sprites/stock_characters/([A-Za-z0-9_\-]+)\.png)\2""")
CHROME_CANDIDATES = (
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "chrome",
)
IMAGE_REFUSED_STATUSES = (400, 415, 422)   # what a provider answers when the model cannot take images

_models_without_vision: set = set()
_sprite_data_uri_cache: dict = {}
_lock = threading.Lock()


def enabled() -> bool:
    return os.environ.get("FIGURE_CHECK", "on").lower() not in ("off", "0", "false", "no")


# ---------------------------------------------------------------- drawing a figure like the board does
def _chrome() -> str | None:
    if os.environ.get("CHROME"):
        return os.environ["CHROME"]
    for candidate in CHROME_CANDIDATES:
        found = candidate if os.path.isabs(candidate) and os.path.exists(candidate) else shutil.which(candidate)
        if found:
            return found
    return None


def _stock_sprite_data_uri(sprite_stem: str) -> str:
    """Inlines one stock character PNG as a data URI so Chrome never needs file:// access."""
    stock_root = paths.STOCK_CHARACTERS_DIR.resolve()
    sprite_path = (stock_root / f"{sprite_stem}.png").resolve()
    if not sprite_path.is_relative_to(stock_root) or not sprite_path.is_file():
        return ""
    try:
        modified = sprite_path.stat().st_mtime
        cache_key = (str(sprite_path), modified)
        cached = _sprite_data_uri_cache.get(cache_key)
        if cached:
            return cached
        encoded = base64.b64encode(sprite_path.read_bytes()).decode("ascii")
        data_uri = f"data:image/png;base64,{encoded}"
        _sprite_data_uri_cache[cache_key] = data_uri
        return data_uri
    except OSError:
        return ""


def _board_page(svg: str) -> str:
    """The figure on a page that looks like the blackboard. Sanitized first and stock sprites inlined
    as data URIs so headless Chrome runs with scripts and local file access disabled."""
    cleaned_svg = svg_clean.sanitize_svg(svg)

    def inline_stock_sprite(match) -> str:
        attribute_prefix, quote_char, _, sprite_stem = match.groups()
        data_uri = _stock_sprite_data_uri(sprite_stem)
        return f"{attribute_prefix}{quote_char}{data_uri}{quote_char}"

    inlined_svg = STOCK_HREF_ATTRIBUTE.sub(inline_stock_sprite, cleaned_svg)
    return f"""<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="{html.escape(BOARD_CONTENT_SECURITY_POLICY, quote=True)}">
<link rel="stylesheet" href="{html.escape(CHALK_FONT_URL)}">
<style>
  html, body {{ margin: 0; background: {BOARD_COLOUR}; color: {CHALK_COLOUR}; font-family: "Klee One", cursive; }}
  svg {{ display: block; width: {RENDER_WIDTH}px; height: {RENDER_HEIGHT}px; }}
  svg text {{ font-family: "Klee One", cursive !important; font-weight: 600; }}
</style></head><body>{inlined_svg}</body></html>"""


def render_figure(svg: str) -> bytes | None:
    """A PNG of the figure as the student will see it, or None when there is no Chrome to draw it."""
    cleaned_svg = svg_clean.sanitize_svg(svg)
    if not cleaned_svg:
        return None
    chrome = _chrome()
    if not chrome:
        return None
    folder = Path(tempfile.mkdtemp(prefix="figure-check-"))
    try:
        page = folder / "figure.html"
        picture = folder / "figure.png"
        page.write_text(_board_page(cleaned_svg), encoding="utf-8")
        command = [chrome, "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run",
                   "--no-default-browser-check", "--disable-extensions",
                   f"--user-data-dir={folder / 'profile'}",
                   f"--window-size={RENDER_WIDTH},{RENDER_HEIGHT}", "--virtual-time-budget=4000",
                   f"--screenshot={picture}", page.as_uri()]
        try:
            chrome_process = subprocess.Popen(command, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        except OSError:
            return None
        try:
            return _wait_for_picture(picture, chrome_process)
        finally:
            # Chrome often stays open after writing the screenshot: stop it once the picture is there
            chrome_process.kill()
            chrome_process.wait()
    finally:
        _remove_folder(folder)


def _remove_folder(folder: Path) -> None:
    """Chrome's helper processes can still be writing into its profile for a moment after it is
    stopped, so the folder is removed tolerantly (and once more a second later)."""
    shutil.rmtree(folder, ignore_errors=True)
    if folder.exists():
        time.sleep(1)
        shutil.rmtree(folder, ignore_errors=True)


def _wait_for_picture(picture: Path, chrome_process) -> bytes | None:
    """The screenshot's bytes once Chrome has finished writing it, or None (Chrome gave up, or too slow)."""
    deadline = time.monotonic() + RENDER_TIMEOUT_SECONDS
    last_size = -1
    while time.monotonic() < deadline:
        size = picture.stat().st_size if picture.exists() else -1
        if size > 0 and size == last_size:
            return picture.read_bytes()
        if size < 0 and chrome_process.poll() is not None:
            return None
        last_size = size
        time.sleep(0.25)
    return None


# ---------------------------------------------------------------- asking the model to look
def _model_key() -> tuple:
    settings = llm.current()
    return settings["provider"], settings["model"]


def _image_refused(error: Exception) -> bool:
    """True when the provider says the model cannot take an image (not a timeout or a busy server)."""
    return getattr(error, "status_code", None) in IMAGE_REFUSED_STATUSES


def _usable_svg(svg) -> bool:
    raw_text = str(svg or "").strip()
    if not raw_text.lower().startswith("<svg") or not raw_text.lower().endswith("</svg>"):
        return False
    cleaned = svg_clean.sanitize_svg(raw_text)
    return bool(cleaned) and len(cleaned) <= MAX_SVG_CHARACTERS


def _preserves_figure(original: str, fixed: str) -> bool:
    """Guardrail against over-eager fixes that drop cast sprites, strip all labels, or gut the drawing."""
    original_sprites = set(STOCK_SPRITE_HREF.findall(original))
    if original_sprites and not original_sprites.issubset(set(STOCK_SPRITE_HREF.findall(fixed))):
        return False
    if "<text" in original.lower() and "<text" not in fixed.lower():
        return False
    if len(original) >= MIN_SIZE_FOR_RATIO_CHECK and len(fixed) < len(original) * MIN_FIX_LENGTH_RATIO:
        return False
    return True


def _look(step: dict, title: str, picture: bytes, look_number: int) -> dict:
    prompt = prompt_text("figure_check", title=title, dialogue=step.get("dialogue", ""),
                         caption=f' Caption under it: "{step["caption"]}".' if step.get("caption") else "",
                         look=("This is a corrected version: check it just as strictly." if look_number > 1 else ""),
                         svg=step["body"])
    image_url = "data:image/png;base64," + base64.b64encode(picture).decode()
    message = llm.llm_call(messages=[{"role": "user", "content": [
        {"type": "text", "text": prompt},
        {"type": "image_url", "image_url": {"url": image_url}},
    ]}], json_mode=True)
    return parse_json(message.content)


def check_figure(step: dict, title: str) -> bool:
    """Looks at one SVG step and puts the model's fix on the board when it found a problem.
    Returns whether the figure was changed."""
    initial_clean = svg_clean.sanitize_svg(step.get("body", ""))
    if not initial_clean:
        return False
    step["body"] = initial_clean
    changed = False
    for look_number in range(1, MAX_LOOKS + 1):
        with _lock:
            if _model_key() in _models_without_vision:
                return changed
        picture = render_figure(step["body"])
        if picture is None:
            return changed
        try:
            verdict = _look(step, title, picture, look_number)
        except Exception as error:
            if _image_refused(error):
                with _lock:
                    _models_without_vision.add(_model_key())
                print(f"Figure check skipped: {_model_key()[1]} did not accept a picture ({error})")
            else:
                print(f"Figure check failed: {error}")
            return changed
        if verdict.get("ok") is not False:
            return changed
        if not _usable_svg(verdict.get("svg")):
            return changed
        candidate = svg_clean.sanitize_svg(verdict["svg"])
        if not _preserves_figure(step["body"], candidate):
            print(f"Figure check: rejected regression fix for {title!r}")
            return changed
        step["body"] = candidate
        changed = True
    return changed


def _check_safely(step: dict, title: str) -> bool:
    """check_figure that can never break the lesson: anything unexpected leaves the figure as it is."""
    try:
        return check_figure(step, title)
    except Exception as error:
        print(f"Figure check skipped a figure: {error}")
        return False


def check_figures(steps: list, title: str) -> int:
    """The visual check for every SVG step (several at once). Returns how many figures were fixed."""
    figures = [step for step in steps if step.get("format") == "svg" and step.get("body")]
    if not figures or not enabled():
        return 0
    # the first one alone: a model that cannot see pictures is found out with a single request
    fixed = int(_check_safely(figures[0], title))
    with ThreadPoolExecutor(max_workers=PARALLEL_FIGURES) as pool:
        fixed += sum(pool.map(lambda step: _check_safely(step, title), figures[1:]))
    print(f"Figure check: {len(figures)} figures looked at, {fixed} fixed")
    return fixed


def redraw_svg_step(step: dict, title: str, feedback: str = "") -> str:
    """Redraws a single SVG step on student request (with an optional note describing what looks off).
    Attaches a rendered screenshot of the current figure when Chrome + vision are available; falls back
    cleanly to text-only SVG repair otherwise."""
    feedback_text = str(feedback or "").strip()
    feedback_block = (
        f"\nStudent's note on what looks off: \"{feedback_text}\"\n"
        if feedback_text
        else "\nThe student asked for a cleaner, easier-to-read version of this figure.\n"
    )
    prompt = prompt_text(
        "redraw_figure",
        title=title,
        dialogue=step.get("dialogue", ""),
        caption=f' Caption under it: "{step["caption"]}".' if step.get("caption") else "",
        feedback_block=feedback_block,
        svg=step.get("body", ""),
    )
    with _lock:
        can_send_image = _model_key() not in _models_without_vision
    picture = render_figure(step.get("body", "")) if (can_send_image and enabled()) else None
    message = None
    if picture is not None:
        image_url = "data:image/png;base64," + base64.b64encode(picture).decode()
        try:
            message = llm.llm_call(
                messages=[{"role": "user", "content": [
                    {"type": "text", "text": prompt},
                    {"type": "image_url", "image_url": {"url": image_url}},
                ]}],
                json_mode=True,
                thinking=False,
            )
        except Exception as error:
            if _image_refused(error):
                with _lock:
                    _models_without_vision.add(_model_key())
                message = None
            else:
                raise
    if message is None:
        message = llm.llm_call(
            messages=[{"role": "user", "content": prompt}],
            json_mode=True,
            thinking=False,
        )
    parsed = parse_json(message.content or "")
    raw_candidate = str(parsed.get("svg") or "").strip() if isinstance(parsed, dict) else ""
    if not _usable_svg(raw_candidate):
        raise ValueError("The model did not return a valid SVG.")
    candidate = svg_clean.sanitize_svg(raw_candidate)
    updated_step = {**step, "body": candidate}
    if enabled():
        _check_safely(updated_step, title)
    return updated_step["body"]
