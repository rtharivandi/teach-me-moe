"""
Turns Net-san's drawings into the small files the app shows.

  source: sprites/net-san_expressions/*.png + sprites.json (which drawing is which)
          sprites/fih/fih_open.* + fih_closed.* (FIH mode's fish suit, any picture shape)
  output: sprites/net-san/*.webp + manifest.json (read by the server and the page)

The source drawings are ~1 MB each; the web copies are a fraction of that, so pages stay light.
Run it again whenever a drawing or sprites.json changes:  python3 scripts/build_sprites.py
"""
from __future__ import annotations

import json
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SOURCE_DIR = ROOT / "sprites" / "net-san_expressions"
OUTPUT_DIR = ROOT / "sprites" / "net-san"
SUIT_DIR = ROOT / "sprites" / "fih"
SUIT_PICTURE_TYPES = (".png", ".webp", ".jpg", ".jpeg")
WEB_HEIGHT = 900          # the tallest she is ever shown is ~560 CSS px; this stays sharp on 2x screens up to ~450
AVATAR_SIZE = 192         # the round picture next to her chat messages
PROP_WIDTH = 160          # props (the paper plane) are cut out of their canvas and shown small
SUIT_SIZE = 900           # the fish suit fits in this square, whatever its shape
WEBP_QUALITY = 84


def source_path(name: str, renamed: dict) -> Path:
    return SOURCE_DIR / f"{renamed.get(name, name)}.png"


def save_web_copy(name: str, renamed: dict) -> dict:
    drawing = Image.open(source_path(name, renamed)).convert("RGBA")
    width = round(drawing.width * WEB_HEIGHT / drawing.height)
    drawing.resize((width, WEB_HEIGHT), Image.LANCZOS).save(OUTPUT_DIR / f"{name}.webp", quality=WEBP_QUALITY, method=6)
    return {"width": width, "height": WEB_HEIGHT}


def suit_picture(name: str) -> Path | None:
    for picture_type in SUIT_PICTURE_TYPES:
        path = SUIT_DIR / f"{name}{picture_type}"
        if path.exists():
            return path
    return None


def save_suit(sizes: dict) -> dict | None:
    """FIH mode's fish suit: {"open": drawing, "closed": drawing}, or None without one.
    One picture alone serves as both. A wide picture (a fish facing right) is stood up on its tail,
    head up, because Net-san is in it. Both are cut to the same box, so the suit doesn't jump when
    the mouth opens."""
    paths = {mouth: suit_picture(f"fih_{mouth}") for mouth in ("open", "closed")}
    if not any(paths.values()):
        return None
    pictures = {mouth: Image.open(path or paths["closed"] or paths["open"]).convert("RGBA")
                for mouth, path in paths.items()}
    for mouth, picture in pictures.items():
        if picture.width > picture.height:
            pictures[mouth] = picture.rotate(90, expand=True)  # counter-clockwise: the head (right) goes up
    boxes = [picture.getchannel("A").getbbox() for picture in pictures.values()]
    same_canvas = pictures["open"].size == pictures["closed"].size and all(boxes)
    shared_box = (min(box[0] for box in boxes), min(box[1] for box in boxes),
                  max(box[2] for box in boxes), max(box[3] for box in boxes)) if same_canvas else None
    for mouth, picture in pictures.items():
        box = shared_box or picture.getchannel("A").getbbox()
        if box:
            picture = picture.crop(box)
        picture.thumbnail((SUIT_SIZE, SUIT_SIZE), Image.LANCZOS)
        name = f"fih_{mouth}"
        picture.save(OUTPUT_DIR / f"{name}.webp", quality=WEBP_QUALITY, method=6)
        sizes[name] = {"width": picture.width, "height": picture.height}
        print(f"  {name}.webp  {(OUTPUT_DIR / f'{name}.webp').stat().st_size // 1024} KB  (FIH mode)")
    suit_entry: dict = {"open": "fih_open", "closed": "fih_closed"}
    puton_frames = []
    step_number = 1
    while True:
        puton_name = f"fih_puton_{step_number}"
        puton_path = suit_picture(puton_name)
        if not puton_path:
            break
        frame = Image.open(puton_path).convert("RGBA")
        width = round(frame.width * WEB_HEIGHT / frame.height)
        frame.resize((width, WEB_HEIGHT), Image.LANCZOS).save(
            OUTPUT_DIR / f"{puton_name}.webp", quality=WEBP_QUALITY, method=6
        )
        sizes[puton_name] = {"width": width, "height": WEB_HEIGHT}
        puton_frames.append(puton_name)
        print(f"  {puton_name}.webp  {(OUTPUT_DIR / f'{puton_name}.webp').stat().st_size // 1024} KB  (FIH animatic)")
        step_number += 1
    if puton_frames:
        suit_entry["puton"] = puton_frames
    return suit_entry


def main() -> None:
    config = json.loads((SOURCE_DIR / "sprites.json").read_text(encoding="utf-8"))
    renamed = config.get("files", {})
    OUTPUT_DIR.mkdir(exist_ok=True)
    
    names = set()
    for expression in config["expressions"].values():
        names.update(expression["frames"])
        names.update(expression.get("talking", []))
    for frames in config.get("skits", {}).values():
        names.update(frames)
    props = set(config.get("props", {}).values())

    sizes = {}
    for name in sorted(props):
        prop = Image.open(source_path(name, renamed)).convert("RGBA")
        prop = prop.crop(prop.getchannel("A").getbbox())
        height = round(prop.height * PROP_WIDTH / prop.width)
        prop.resize((PROP_WIDTH, height), Image.LANCZOS).save(OUTPUT_DIR / f"{name}.webp", quality=WEBP_QUALITY, method=6)
        sizes[name] = {"width": PROP_WIDTH, "height": height}
    for name in sorted(names):
        sizes[name] = save_web_copy(name, renamed)
        print(f"  {name}.webp  {(OUTPUT_DIR / f'{name}.webp').stat().st_size // 1024} KB")

    avatar = config.get("avatar")
    if avatar:
        picture = Image.open(source_path(avatar["from"], renamed)).convert("RGBA")
        if avatar.get("box"):  # a square cut out of a bigger drawing: "box": [left, top, right, bottom]
            head = picture.crop(tuple(avatar["box"]))
        else:  # a picture of its own: its visible part, squared around the centre
            picture = picture.crop(picture.getchannel("A").getbbox())
            side = min(picture.size)
            left, top = (picture.width - side) // 2, (picture.height - side) // 2
            head = picture.crop((left, top, left + side, top + side))
        head.resize((AVATAR_SIZE, AVATAR_SIZE), Image.LANCZOS).save(OUTPUT_DIR / "avatar.webp", quality=WEBP_QUALITY, method=6)

    manifest = {key: value for key, value in config.items() if key not in ("_about", "files", "avatar")}
    manifest["avatar"] = "avatar" if avatar else None
    manifest["fih"] = save_suit(sizes)
    manifest["sizes"] = sizes
    (OUTPUT_DIR / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=1), encoding="utf-8")
    total = sum(path.stat().st_size for path in OUTPUT_DIR.glob("*.webp")) // 1024
    print(f"{len(sizes)} drawings + avatar -> {OUTPUT_DIR.relative_to(ROOT)} ({total} KB in all)")


if __name__ == "__main__":
    main()
