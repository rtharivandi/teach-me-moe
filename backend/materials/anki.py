"""Imports Anki exports (.apkg / .zip with a collection, or plain-text exports) into simple flashcard sets."""
from __future__ import annotations
import csv
import html
import io
import json
import re
import sqlite3
import tempfile
import zipfile
from html.parser import HTMLParser
from pathlib import Path

MAX_NOTES = 20000
MAX_MEDIA_FILE = 8 * 1024 * 1024
MAX_MEDIA_TOTAL = 150 * 1024 * 1024
MAX_COLLECTION = 400 * 1024 * 1024
IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".gif", ".webp"}
ALLOWED_TAGS = {"b", "strong", "i", "em", "u", "sub", "sup", "ul", "ol", "li", "br", "table", "tr", "td", "th", "code"}


class _SafeHtml(HTMLParser):
    """Keeps a tiny safe subset of Anki's HTML; images are resolved through `resolve(src) -> url|None`."""
    def __init__(self, resolve):
        super().__init__(convert_charrefs=True)
        self.out: list[str] = []
        self.resolve = resolve
        self.stack: list[str | None] = []

    def handle_starttag(self, tag, attrs):
        attributes = dict(attrs)
        if tag in ALLOWED_TAGS:
            self.out.append(f"<{tag}>")
        elif tag in ("div", "p") and self.out and self.out[-1] != "<br>":
            self.out.append("<br>")
        elif tag == "img":
            url = self.resolve(attributes.get("src") or "")
            if url:
                self.out.append(f"<img src='{url}' alt=''>")
        elif tag == "span":
            keep = "cloze" in (attributes.get("class") or "")
            self.stack.append("span" if keep else None)
            if keep:
                self.out.append("<span class='cloze'>")

    def handle_startendtag(self, tag, attrs):
        if tag in ("br", "img", "hr"):
            self.handle_starttag("br" if tag == "hr" else tag, attrs)

    def handle_endtag(self, tag):
        if tag in ALLOWED_TAGS and tag != "br":
            self.out.append(f"</{tag}>")
        elif tag in ("div", "p") and self.out and self.out[-1] != "<br>":
            self.out.append("<br>")
        elif tag == "span" and self.stack:
            if self.stack.pop():
                self.out.append("</span>")

    def handle_data(self, data):
        self.out.append(html.escape(data))


def clean_html(field: str, resolve) -> str:
    """A card field reduced to safe HTML (sounds dropped, images resolved through `resolve`)."""
    field = re.sub(r"\[sound:[^\]]*\]", "", field)
    parser = _SafeHtml(resolve)
    try:
        parser.feed(field)
        parser.close()
    except Exception:
        return html.escape(re.sub(r"<[^>]+>", " ", field))
    out = "".join(parser.out)
    out = re.sub(r"(<br>\s*){3,}", "<br><br>", out)
    return re.sub(r"^(<br>)+|(<br>)+$", "", out).strip()


CLOZE = re.compile(r"\{\{c\d+::(.*?)(?:::(.*?))?\}\}", re.S)


def _cloze(text: str, reveal: bool) -> str:
    """{{c1::answer::hint}} as [hint] (front) or the answer (back)."""
    if reveal:
        return CLOZE.sub(lambda match: f"<span class='cloze'>{match.group(1)}</span>", text)
    return CLOZE.sub(lambda match: f"<span class='cloze'>[{match.group(2) or '…'}]</span>", text)


def _card_from_fields(fields: list[str], resolve) -> tuple[str, str] | None:
    if not fields or not fields[0].strip():
        return None
    if CLOZE.search(fields[0]):
        front = clean_html(_cloze(fields[0], False), resolve)
        extra = "<br><br>".join(clean_html(field, resolve) for field in fields[1:] if field.strip())
        back = clean_html(_cloze(fields[0], True), resolve) + (("<br><br>" + extra) if extra else "")
    else:
        front = clean_html(fields[0], resolve)
        back = "<br><br>".join(clean_html(field, resolve) for field in fields[1:] if field.strip())
    if not front or not back:
        return None
    return front, back


def _read_sqlite(database_bytes: bytes, resolve, warnings: list) -> list[dict]:
    """The cards of an Anki collection (an SQLite database)."""
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / "collection.db"
        path.write_bytes(database_bytes)
        connection = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
        try:
            decks: dict = {}
            try:
                row = connection.execute("select decks from col").fetchone()
                decks = {str(deck_id): deck.get("name", "") for deck_id, deck in json.loads(row[0]).items()}
            except Exception:
                try:
                    decks = {str(deck_id): name for deck_id, name in connection.execute("select id, name from decks")}
                except Exception:
                    pass
            note_deck: dict = {}
            try:
                for note_id, deck_id in connection.execute("select nid, did from cards order by ord"):
                    note_deck.setdefault(note_id, deck_id)
            except Exception:
                pass
            cards = []
            for note_id, field_text, tags in connection.execute("select id, flds, tags from notes order by id limit ?", (MAX_NOTES + 1,)):
                if len(cards) >= MAX_NOTES:
                    warnings.append(f"Only the first {MAX_NOTES} notes were imported.")
                    break
                card = _card_from_fields(str(field_text).split("\x1f"), resolve)
                if card:
                    deck = (decks.get(str(note_deck.get(note_id))) or "").replace("\x1f", " › ").replace("::", " › ")
                    cards.append({"id": str(note_id), "front": card[0], "back": card[1], "deck": deck, "tags": str(tags).strip()})
            return cards
        finally:
            connection.close()


SEPARATOR_NAMES = {"tab": "\t", "comma": ",", "semicolon": ";", "space": " ", "pipe": "|"}


def _read_text(raw: bytes, warnings: list) -> list[dict]:
    """Cards from a plain-text export: one card per line, front and back split by a separator."""
    text = raw.decode("utf-8-sig", errors="replace")
    lines = [line for line in text.splitlines() if line.strip()]
    separator = None
    for line in lines:
        if line.startswith("#separator:"):
            value = line.split(":", 1)[1].strip().lower()
            separator = SEPARATOR_NAMES.get(value, value[:1] or None)
    body = [line for line in lines if not line.startswith("#")]
    if not body:
        return []
    separator = separator or ("\t" if "\t" in body[0] else ",")
    cards = []
    for number, row in enumerate(csv.reader(body, delimiter=separator), 1):
        card = _card_from_fields(row, lambda source: None)
        if card:
            cards.append({"id": str(number), "front": card[0], "back": card[1], "deck": "", "tags": ""})
    return cards


def import_file(data: bytes, filename: str, media_dir: Path, media_url: str) -> dict:
    """Returns {"name", "cards", "warnings"}. Media (images) are saved under media_dir and served from media_url."""
    warnings: list[str] = []
    stem = Path(filename).stem or "Anki deck"

    def parse(raw: bytes, depth: int = 0) -> list[dict]:
        if not zipfile.is_zipfile(io.BytesIO(raw)):
            return _read_text(raw, warnings)
        archive = zipfile.ZipFile(io.BytesIO(raw))
        names = {entry.filename: entry for entry in archive.infolist() if not entry.is_dir()}
        for collection in ("collection.anki21b", "collection.anki21", "collection.anki2"):
            if collection not in names:
                continue
            if names[collection].file_size > MAX_COLLECTION:
                raise ValueError("The collection inside the file is too large.")
            database = archive.read(collection)
            if collection.endswith("21b"):
                try:
                    import zstandard
                except ImportError:
                    raise ValueError("This export needs the 'zstandard' package (pip install zstandard).")
                database = zstandard.ZstdDecompressor().decompress(database, max_output_size=MAX_COLLECTION)
            # media map (old exports: JSON {"0": "file.jpg"}; new ones use protobuf, then images are skipped)
            media_map: dict = {}
            if "media" in names:
                try:
                    media_map = json.loads(archive.read("media").decode("utf-8"))
                except Exception:
                    warnings.append("Images in this export use a newer format and were skipped.")
            archive_name_of = {file_name: archive_name for archive_name, file_name in media_map.items()}
            saved: dict[str, str | None] = {}
            media_bytes = [0]  # a list so resolve() can add to it

            def resolve(src: str):
                src = html.unescape(src).split("?")[0]
                file_name = Path(src).name
                if file_name in saved:
                    return saved[file_name]
                url = None
                extension = Path(file_name).suffix.lower()
                archive_name = archive_name_of.get(file_name)
                if archive_name is not None and extension in IMAGE_EXTENSIONS and str(archive_name) in names:
                    entry = names[str(archive_name)]
                    if entry.file_size <= MAX_MEDIA_FILE and media_bytes[0] + entry.file_size <= MAX_MEDIA_TOTAL:
                        safe_name = re.sub(r"[^A-Za-z0-9._-]", "_", file_name)[:100]
                        media_dir.mkdir(parents=True, exist_ok=True)
                        (media_dir / safe_name).write_bytes(archive.read(entry))
                        media_bytes[0] += entry.file_size
                        url = f"{media_url}/{safe_name}"
                saved[file_name] = url
                return url

            return _read_sqlite(database, resolve, warnings)
        if depth < 2:
            for name in names:
                if name.lower().endswith((".apkg", ".zip")):
                    return parse(archive.read(name), depth + 1)
            for name in names:
                if name.lower().endswith((".txt", ".tsv", ".csv")):
                    return _read_text(archive.read(name), warnings)
        raise ValueError("No Anki collection or text export found in this file.")

    cards = parse(data)
    if not cards:
        raise ValueError("No usable cards found (cards need both a front and a back).")
    decks = {card["deck"] for card in cards if card["deck"]}
    top_level_decks = {deck.split(" › ")[0] for deck in decks}
    if len(top_level_decks) == 1:
        name = next(iter(decks)) if len(decks) == 1 else next(iter(top_level_decks))
    else:
        name = stem
    return {"name": name, "cards": cards, "warnings": warnings}
