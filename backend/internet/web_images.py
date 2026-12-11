"""
Real pictures from Wikipedia and Wikimedia Commons: portraits, paintings, photos, maps.

The `find_image` tool (offered with the other look-it-up tools, so Settings → Looking things up turns
it on and off) searches for candidates; Net-san shows one by naming its file: a lesson step with
"format": "image", "image": "File:...", or "image" in a chat reply. The server then looks the file up
itself (`describe_file`), so a picture always comes from Wikimedia with its real licence and author,
never from an address the model wrote.

Only files kept on Wikimedia Commons are used: Commons accepts nothing but free licences (public
domain, CC0, CC BY, CC BY-SA), unlike Wikipedia's own non-free "fair use" files. The author and
licence are shown under every picture (attribution, which CC BY and CC BY-SA ask for).

Candidates: first the main pictures of the Wikipedia articles that match the search (the portrait of
a person, the famous painting of an event), then a Commons search to fill up.
"""
from __future__ import annotations

import re
import threading
import time

import httpx

from internet import web_lookup

WIKIPEDIA_API = "https://en.wikipedia.org/w/api.php"
COMMONS_API = "https://commons.wikimedia.org/w/api.php"
IMAGE_HOSTS = ("https://upload.wikimedia.org/", "https://thumb.wikimedia.org/")   # where Wikimedia serves pictures
PICTURE_TYPES = ("image/jpeg", "image/png", "image/webp", "image/gif", "image/svg+xml")   # SVG diagrams come as PNG thumbnails
SHOWN_WIDTH = 640              # thumbnails this wide (sharp on the board, ~50-150 KB)
MIN_WIDTH = 250                # smaller files are icons and stamps
MAX_CANDIDATES = 6
MAX_REMEMBERED = 300
DESCRIPTION_CHARACTERS = 200
SHORTER_QUERY_WORDS = 3        # a search that finds nothing is tried once more with its first words
BUSY_RETRIES = 3               # Wikimedia answers 429 "too many requests" when searched too quickly
BUSY_WAIT_SECONDS = 5
SECONDS_BETWEEN_REQUESTS = 0.3  # the gap between the server's Wikimedia requests (one at a time)
AUTHOR_CHARACTERS = 48         # the author field sometimes carries a whole description after the name

# Commons keeps translated copies of diagrams and maps side by side ("Map Europe 1914-sr.svg",
# "Spindle apparatus-es.svg"); a copy labelled in another language is skipped.
OTHER_LANGUAGES = {"ar", "bg", "ca", "cs", "da", "de", "el", "eo", "es", "et", "eu", "fa", "fi", "fr", "gl", "he", "hi", "hr", "hu",
                   "id", "it", "ja", "ka", "ko", "lt", "lv", "mk", "ms", "nl", "no", "pl", "pt", "ptbr", "pt-br", "ro", "ru", "sk", "sl",
                   "sq", "sr", "sv", "ta", "th", "tr", "uk", "ukr", "vi", "zh", "zh-hans", "zh-hant"}
LANGUAGE_SUFFIX = re.compile(r"[-_]([a-z]{2,4}(?:-[a-z]{2,4})?)\.[a-z]{3,4}$", re.IGNORECASE)

_described: dict = {}          # file name -> picture, from searches (so showing one needs no second request)
_lock = threading.Lock()
_pace_lock = threading.Lock()  # held for a whole request: one Wikimedia request at a time
_last_request_at = 0.0


def _plain(html_text: str, limit: int = DESCRIPTION_CHARACTERS) -> str:
    text = re.sub(r"<[^>]+>", " ", html_text or "")
    return re.sub(r"\s+", " ", text).strip()[:limit]


def in_another_language(file: str) -> bool:
    """True for a translated copy of a diagram or map, e.g. "Map Europe alliances 1914-sr.svg"."""
    match = LANGUAGE_SUFFIX.search(file)
    return bool(match) and match.group(1).lower() in OTHER_LANGUAGES


def file_name(name: str) -> str:
    name = str(name or "").strip()
    name = name[len("File:"):] if name.lower().startswith("file:") else name
    return "File:" + name.replace("_", " ").strip()


def _remember(picture: dict) -> None:
    with _lock:
        if len(_described) >= MAX_REMEMBERED:
            _described.clear()
        _described[picture["file"]] = picture


def _picture_from(page: dict) -> dict | None:
    """A picture ({file, url, page, width, height, description, author, license}) from an imageinfo
    page, or None when it is not a free Commons picture big enough to show."""
    if page.get("imagerepository") not in ("shared", "local") or not page.get("imageinfo"):
        return None
    info = page["imageinfo"][0]
    metadata = info.get("extmetadata") or {}
    from_commons = page.get("imagerepository") == "shared" or "commons.wikimedia.org" in info.get("descriptionurl", "")
    non_free = str((metadata.get("NonFree") or {}).get("value", "")).lower() in ("true", "1")
    if not from_commons or non_free or info.get("mime") not in PICTURE_TYPES or info.get("width", 0) < MIN_WIDTH:
        return None
    url = str(info.get("thumburl") or info.get("url") or "").split("?")[0]
    if not url.startswith(IMAGE_HOSTS) or (info.get("mime") == "image/svg+xml" and not url.endswith(".png")):
        return None
    author = _plain((metadata.get("Artist") or {}).get("value"), 200) or "unknown author"
    author = re.sub(r"^(Unknown author)+$", "unknown author", author, flags=re.IGNORECASE)
    author = re.split(r":\s", author)[0].strip()   # "Name (1876–1937): Lenin. Collection of ..." -> the name
    if len(author) > AUTHOR_CHARACTERS:
        author = author[:AUTHOR_CHARACTERS - 1].rstrip() + "…"
    return {"file": file_name(page["title"]), "url": url, "page": info.get("descriptionurl", ""),
            "width": info.get("thumbwidth") or info.get("width"), "height": info.get("thumbheight") or info.get("height"),
            "description": _plain((metadata.get("ImageDescription") or {}).get("value")) or file_name(page["title"])[5:],
            "author": author, "license": _plain((metadata.get("LicenseShortName") or {}).get("value"), 40) or "free licence"}


def _request_in_turn(url: str, params: dict):
    """Wikimedia refuses (429) searches that run at the same time from one address, so the server's
    requests go one at a time (lessons and chats searching at once take turns), with a short gap."""
    global _last_request_at
    with _pace_lock:
        wait = _last_request_at + SECONDS_BETWEEN_REQUESTS - time.monotonic()
        if wait > 0:
            time.sleep(wait)
        try:
            return httpx.get(url, headers={"User-Agent": web_lookup.USER_AGENT}, timeout=web_lookup.TIMEOUT_SECONDS, params=params)
        finally:
            _last_request_at = time.monotonic()


def _get(url: str, params: dict) -> dict:
    """One Wikimedia API request, in turn; when it still says it is busy (429), wait and ask again."""
    for attempt in range(BUSY_RETRIES + 1):
        response = _request_in_turn(url, params)
        if response.status_code != 429 or attempt == BUSY_RETRIES:
            break
        waited = response.headers.get("retry-after", "")
        time.sleep(min(10, int(waited)) if waited.isdigit() else BUSY_WAIT_SECONDS * (attempt + 1))
    response.raise_for_status()
    return response.json()


def _image_info(titles: list) -> list:
    """Pictures for these file names, in the same order (the ones that are free and big enough)."""
    if not titles:
        return []
    answer = _get(WIKIPEDIA_API, {"action": "query", "format": "json", "titles": "|".join(titles[:20]), "prop": "imageinfo",
                                  "iiprop": "url|extmetadata|size|mime", "iiurlwidth": SHOWN_WIDTH})
    pages = list(((answer.get("query") or {}).get("pages") or {}).values())
    by_name = {file_name(page.get("title", "")): page for page in pages}
    found = []
    for title in titles:
        page = by_name.get(file_name(title))
        picture = _picture_from(page) if page else None
        if picture:
            found.append(picture)
    return found


def _search_once(query: str) -> list:
    articles = _get(WIKIPEDIA_API, {"action": "query", "format": "json", "generator": "search", "gsrsearch": query, "gsrlimit": 5,
                                    "prop": "pageimages", "piprop": "name", "pilicense": "free"})
    pages = sorted(((articles.get("query") or {}).get("pages") or {}).values(), key=lambda page: page.get("index", 0))
    titles = ["File:" + page["pageimage"] for page in pages if page.get("pageimage")]
    commons = _get(COMMONS_API, {"action": "query", "format": "json", "list": "search", "srsearch": f"{query} filetype:bitmap|drawing",
                                 "srnamespace": 6, "srlimit": MAX_CANDIDATES})
    titles += [result["title"] for result in (commons.get("query") or {}).get("search", [])]
    unique_titles = [title for title in dict.fromkeys(file_name(title) for title in titles) if not in_another_language(title)]
    return _image_info(unique_titles)[:MAX_CANDIDATES]


def search_images(query: str) -> list:
    """Up to MAX_CANDIDATES free pictures for the query: Wikipedia articles' main pictures, then Commons.
    A long search that finds nothing is tried again with its first few words."""
    found = _search_once(query)
    words = query.split()
    if not found and len(words) > SHORTER_QUERY_WORDS:
        found = _search_once(" ".join(words[:SHORTER_QUERY_WORDS]))
    return found


def find_image(query: str) -> str:
    """The find_image tool: numbered candidates, each with the file name to show it by."""
    if not web_lookup.enabled():
        return "Error: Web lookup is turned off in Settings."
    query = (query or "").strip()[:200]
    if not query:
        return "Error: empty query."
    try:
        pictures = search_images(query)
    except Exception as error:
        return f"Picture search failed: {error}"
    if not pictures:
        return "No free pictures found. Try a more specific name (a person, an event, a painting's title), or draw it instead."
    for picture in pictures:
        _remember(picture)
    listed = "\n".join(f"[{number}] {picture['file']} ({picture['width']}x{picture['height']}): {picture['description']}"
                       for number, picture in enumerate(pictures, 1))
    return (f"{web_lookup.DATA_NOTICE}\nFree pictures (show one by its file name, exactly as written):\n{listed}")


def describe_file(name) -> dict | None:
    """The picture to show for a file name the model chose (None when it is not a free Commons picture)."""
    if isinstance(name, dict):
        name = name.get("file") or name.get("name") or ""
    file = file_name(name)
    if file == "File:":
        return None
    with _lock:
        known = _described.get(file)
    if known:
        return known
    if not web_lookup.enabled():
        return None
    try:
        found = _image_info([file])
    except Exception as error:
        print(f"Picture lookup failed for {file}: {error}")
        return None
    if found:
        _remember(found[0])
        return found[0]
    return None
