"""
The real-picture pass after a lesson is written: portraits, paintings, photos and maps from Wikipedia
and Wikimedia Commons (web_images.py), where the lesson talks about real things.

  1. one request picks the steps that would gain most from a real picture, with a search for each
     (prompt_texts/pictures_plan.md; maths and computer science lessons usually get none);
  2. the searches run here, several at once;
  3. a second request picks the candidate that truly shows each one (prompt_texts/pictures_choose.md);
  4. each picture becomes a new step right after the step it illustrates ("append": the text stays on
     the board, the photo is pinned under it), with Net-san's line about it.

It runs only while looking things up is on (Settings), and never breaks a lesson: on any failure the
lesson simply has fewer pictures.
"""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor

from internet import web_images
from internet import web_lookup
from ai.agent import parse_json
from ai.llm import llm_call
from core.prompt_text import prompt_text

MAX_PICTURES = 5
PARALLEL_SEARCHES = 1         # one after another: Wikimedia refuses quick bursts (see web_images._wait_for_turn)
LISTED_BOARD_CHARACTERS = 160


def _listing(steps: list) -> str:
    lines = []
    for index, step in enumerate(steps):
        if step["format"] == "svg":
            board = "(a drawing)"
        elif step["format"] == "engine":
            board = "(an interactive picture)"
        elif step["format"] == "image":
            board = "(already a real picture: " + step["image"]["description"][:80] + ")"
        else:
            board = step["body"][:LISTED_BOARD_CHARACTERS].replace("\n", " ")
        lines.append(f"[{index}] Net-san says: {step['dialogue'][:200]} | board: {board}")
    return "\n".join(lines)


def _plan(lecture: dict, steps: list) -> list:
    prompt = prompt_text("pictures_plan", title=lecture["title"], subject=lecture.get("subject", ""),
                         count=MAX_PICTURES, steps=_listing(steps))
    planned = parse_json(llm_call(messages=[{"role": "user", "content": prompt}], json_mode=True, thinking=False).content).get("pictures") or []
    spots = []
    for spot in planned[:MAX_PICTURES]:
        try:
            index = int(spot["index"])
            query = str(spot["query"]).strip()
        except (KeyError, TypeError, ValueError):
            continue
        if 0 <= index < len(steps) and query and steps[index]["format"] != "image" and index not in [taken["index"] for taken in spots]:
            spots.append({"index": index, "query": query[:200], "caption": str(spot.get("caption") or "")[:160],
                          "dialogue": str(spot.get("dialogue") or "")[:400]})
    return spots


def _search(query: str) -> list:
    try:
        return web_images.search_images(query)
    except Exception as error:
        print(f"Picture search failed for {query!r}: {error}")
        return []


def _choose(lecture: dict, spots: list) -> dict:
    """spot number -> the chosen picture."""
    listed = []
    for number, spot in enumerate(spots, 1):
        lines = [f"[spot {number}] at a step where Net-san says: {spot['dialogue'] or '(no line)'}",
                 f"  wanted: {spot['caption'] or spot['query']}"]
        lines += [f"  - {picture['file']} ({picture['width']}x{picture['height']}): {picture['description']}" for picture in spot["candidates"]]
        listed.append("\n".join(lines))
    prompt = prompt_text("pictures_choose", title=lecture["title"], spots="\n\n".join(listed))
    chosen = parse_json(llm_call(messages=[{"role": "user", "content": prompt}], json_mode=True, thinking=False).content).get("chosen") or []
    pictures = {}
    for choice in chosen:
        try:
            number = int(choice["spot"])
        except (KeyError, TypeError, ValueError):
            continue
        if not 1 <= number <= len(spots) or not choice.get("file"):
            continue
        by_file = {picture["file"]: picture for picture in spots[number - 1]["candidates"]}
        picture = by_file.get(web_images.file_name(choice["file"]))
        if picture:
            pictures[number] = picture
    return pictures


def add_pictures(lecture: dict) -> int:
    """Puts real pictures into the lesson where they help. Returns how many were added."""
    if not web_lookup.enabled():
        return 0
    try:
        places = [(page, position) for page in lecture["pages"] for position in range(len(page["steps"]))]
        steps = [page["steps"][position] for page, position in places]
        spots = _plan(lecture, steps)
        if not spots:
            return 0
        with ThreadPoolExecutor(max_workers=PARALLEL_SEARCHES) as pool:
            for spot, candidates in zip(spots, pool.map(lambda spot: _search(spot["query"]), spots)):
                spot["candidates"] = candidates
        spots = [spot for spot in spots if spot["candidates"]]
        if not spots:
            return 0
        pictures = _choose(lecture, spots)
    except Exception as error:
        print(f"Picture pass failed: {error}")
        return 0
    # from the last spot to the first, so the earlier positions stay valid while inserting
    for number in sorted(pictures, key=lambda chosen: spots[chosen - 1]["index"], reverse=True):
        spot = spots[number - 1]
        page, position = places[spot["index"]]
        page["steps"].insert(position + 1, {
            "question": None, "expression": "pointing", "dialogue": spot["dialogue"] or spot["caption"],
            "caption": spot["caption"] or None, "action": "append", "format": "image", "body": "",
            "image": pictures[number]})
    print(f"Picture pass: {len(pictures)} real pictures added ({len(spots)} spots searched)")
    return len(pictures)
