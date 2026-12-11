"""
Sanitizes model-written blackboard SVGs on the server before headless Chrome renders them or session
files store them. Keeps only static SVG geometry, text, filters, subtle non-link animations, and the
known stock character sprites, stripping scripts, event handlers, HTML embeds, and external/file URLs.
"""
from __future__ import annotations

import html
import re
from html.parser import HTMLParser
from typing import Optional

STOCK_SPRITE_PATH = re.compile(r"^/sprites/stock_characters/[A-Za-z0-9_\-]+\.png$")
LOCAL_FRAGMENT_REF = re.compile(r"^#[A-Za-z0-9_.\-]+$")
SAFE_URL_FUNCTION = re.compile(r"url\(\s*([^)]*?)\s*\)", re.IGNORECASE)
UNSAFE_STYLE_CONTENT = re.compile(r"url\s*\(|@import|expression\s*\(|javascript:|vbscript:|-moz-binding", re.IGNORECASE)
CONTROL_WHITESPACE = re.compile(r"[\x00-\x20]+")

# HTMLParser lowercases tag and attribute names; map allowed SVG elements back to exact SVG casing.
CANONICAL_SVG_TAGS = {
    tag.lower(): tag
    for tag in (
        "svg", "g", "defs", "symbol", "use",
        "path", "rect", "circle", "ellipse", "line", "polyline", "polygon",
        "text", "tspan", "image", "marker", "clipPath", "mask", "pattern",
        "linearGradient", "radialGradient", "stop",
        "filter", "feBlend", "feColorMatrix", "feComponentTransfer", "feComposite",
        "feConvolveMatrix", "feDiffuseLighting", "feDisplacementMap", "feDropShadow",
        "feFlood", "feFuncA", "feFuncB", "feFuncG", "feFuncR", "feGaussianBlur",
        "feMerge", "feMergeNode", "feMorphology", "feOffset", "feSpecularLighting",
        "feTile", "feTurbulence",
        "animate", "animateTransform", "animateMotion", "mpath",
        "title", "desc",
    )
}

ANIMATION_TAGS = {"animate", "animateTransform", "animateMotion"}

# Tags that remain open/close pairs even when empty (<svg></svg>, <text></text>, <g></g>).
NON_VOID_EMPTY_TAGS = {"svg", "g", "defs", "text", "tspan", "title", "desc", "marker", "clipPath", "mask", "filter"}

CANONICAL_SVG_ATTRIBUTES = {
    attribute.lower(): attribute
    for attribute in (
        "id", "class", "style", "xmlns", "xmlns:xlink", "xml:space",
        "viewBox", "preserveAspectRatio",
        "x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "r", "rx", "ry",
        "width", "height", "d", "points", "pathLength", "transform",
        "fill", "fill-opacity", "fill-rule",
        "stroke", "stroke-width", "stroke-opacity", "stroke-linecap",
        "stroke-linejoin", "stroke-miterlimit", "stroke-dasharray", "stroke-dashoffset",
        "opacity", "color", "display", "visibility", "overflow", "vector-effect",
        "paint-order", "shape-rendering",
        "font-family", "font-size", "font-weight", "font-style", "font-variant",
        "text-anchor", "dominant-baseline", "alignment-baseline", "baseline-shift",
        "letter-spacing", "word-spacing", "text-decoration", "dx", "dy", "rotate",
        "textLength", "lengthAdjust",
        "href", "xlink:href",
        "marker-start", "marker-mid", "marker-end",
        "markerWidth", "markerHeight", "markerUnits", "refX", "refY", "orient",
        "clip-path", "clip-rule", "clipPathUnits",
        "mask", "maskUnits", "maskContentUnits",
        "filter", "filterUnits", "primitiveUnits",
        "gradientUnits", "gradientTransform", "spreadMethod", "offset",
        "stop-color", "stop-opacity", "fx", "fy", "fr",
        "patternUnits", "patternContentUnits", "patternTransform",
        "in", "in2", "result", "mode", "type", "values", "operator",
        "k1", "k2", "k3", "k4", "scale", "xChannelSelector", "yChannelSelector",
        "baseFrequency", "numOctaves", "seed", "stitchTiles", "stdDeviation",
        "flood-color", "flood-opacity", "slope", "intercept", "amplitude", "exponent",
        "attributeName", "attributeType", "from", "to", "by", "dur", "begin", "end",
        "min", "max", "restart", "repeatCount", "repeatDur", "calcMode",
        "keyTimes", "keySplines", "keyPoints", "additive", "accumulate", "path",
    )
}

URL_BEARING_PAINT_ATTRIBUTES = {
    "fill", "stroke", "filter", "clip-path", "mask", "marker-start", "marker-mid", "marker-end",
}


def _has_only_local_url_refs(value: str) -> bool:
    """Allows paint/filter values like `url(#chalk)` or `#ffe066`, rejecting external/file `url(...)`."""
    stripped = CONTROL_WHITESPACE.sub("", value)
    if "javascript:" in stripped.lower() or "vbscript:" in stripped.lower() or "data:" in stripped.lower():
        return False
    for target in SAFE_URL_FUNCTION.findall(value):
        if not LOCAL_FRAGMENT_REF.fullmatch(target.strip().strip("'\"")):
            return False
    return True


def _clean_href(canonical_tag: str, raw_value: str) -> Optional[str]:
    candidate = raw_value.strip()
    if canonical_tag == "image":
        return candidate if STOCK_SPRITE_PATH.fullmatch(candidate) else None
    if canonical_tag in ("use", "mpath", "linearGradient", "radialGradient", "pattern", "filter"):
        return candidate if LOCAL_FRAGMENT_REF.fullmatch(candidate) else None
    return None


def _clean_attributes(canonical_tag: str, raw_attributes: list[tuple[str, Optional[str]]]) -> Optional[list[tuple[str, str]]]:
    """Filters and normalizes one SVG element's attributes; returns None if the whole element must be dropped."""
    cleaned: list[tuple[str, str]] = []
    seen_names: set[str] = set()

    if canonical_tag in ANIMATION_TAGS:
        for raw_name, raw_value in raw_attributes:
            if (raw_name or "").lower() == "attributename":
                target_attribute = CONTROL_WHITESPACE.sub("", str(raw_value or "")).lower()
                if "href" in target_attribute or target_attribute.startswith("on"):
                    return None

    for raw_name, raw_value in raw_attributes:
        lowered_name = (raw_name or "").lower()
        if not lowered_name or lowered_name.startswith("on"):
            continue
        canonical_name = CANONICAL_SVG_ATTRIBUTES.get(lowered_name)
        if not canonical_name and lowered_name.startswith("aria-"):
            canonical_name = lowered_name
        if not canonical_name or canonical_name in seen_names:
            continue

        value = "" if raw_value is None else str(raw_value)
        if canonical_name in ("href", "xlink:href"):
            safe_href = _clean_href(canonical_tag, value)
            if safe_href is None:
                if canonical_tag == "image":
                    return None
                continue
            value = safe_href
        elif canonical_name == "style":
            if UNSAFE_STYLE_CONTENT.search(value):
                continue
        elif canonical_name.lower() in URL_BEARING_PAINT_ATTRIBUTES:
            if not _has_only_local_url_refs(value):
                continue
        else:
            compact = CONTROL_WHITESPACE.sub("", value).lower()
            if "javascript:" in compact or "vbscript:" in compact:
                continue

        seen_names.add(canonical_name)
        cleaned.append((canonical_name, value))

    return cleaned


class _SvgNode:
    def __init__(self, tag: str, attributes: list[tuple[str, str]], self_closing: bool = False):
        self.tag = tag
        self.attributes = attributes
        self.children: list[_SvgNode | str] = []
        self.self_closing = self_closing

    def serialize(self) -> str:
        formatted_attributes = "".join(
            f" {name}='{html.escape(value, quote=True)}'"
            for name, value in self.attributes
        )
        if not self.children and (self.self_closing or self.tag not in NON_VOID_EMPTY_TAGS):
            return f"<{self.tag}{formatted_attributes}/>"
        inner = "".join(
            child.serialize() if isinstance(child, _SvgNode) else html.escape(child, quote=False)
            for child in self.children
        )
        return f"<{self.tag}{formatted_attributes}>{inner}</{self.tag}>"


HTML_VOID_TAGS = {
    "area", "base", "br", "col", "embed", "hr", "img",
    "input", "link", "meta", "param", "source", "track", "wbr",
}


class _SafeSvgParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.root: Optional[_SvgNode] = None
        self.stack: list[_SvgNode] = []
        self.skipped_tags: list[str] = []
        self.finished_root = False

    def handle_starttag(self, tag: str, attrs: list[tuple[str, Optional[str]]]) -> None:
        self._open_element(tag, attrs, self_closing=False)

    def handle_startendtag(self, tag: str, attrs: list[tuple[str, Optional[str]]]) -> None:
        if self._open_element(tag, attrs, self_closing=True):
            self._close_current()

    def _skip_tag(self, lowered_tag: str, self_closing: bool) -> None:
        if not self_closing and lowered_tag not in HTML_VOID_TAGS:
            self.skipped_tags.append(lowered_tag)

    def _open_element(self, tag: str, attrs: list[tuple[str, Optional[str]]], self_closing: bool) -> bool:
        if self.finished_root:
            return False
        lowered_tag = tag.lower()
        if self.skipped_tags:
            self._skip_tag(lowered_tag, self_closing)
            return False

        canonical_tag = CANONICAL_SVG_TAGS.get(lowered_tag)
        if self.root is None:
            if canonical_tag != "svg":
                return False
        elif canonical_tag is None or canonical_tag == "svg":
            self._skip_tag(lowered_tag, self_closing)
            return False

        cleaned_attributes = _clean_attributes(canonical_tag, attrs)
        if cleaned_attributes is None:
            self._skip_tag(lowered_tag, self_closing)
            return False

        node = _SvgNode(canonical_tag, cleaned_attributes, self_closing=self_closing)
        if self.root is None:
            self.root = node
        else:
            self.stack[-1].children.append(node)
        self.stack.append(node)
        return True

    def handle_endtag(self, tag: str) -> None:
        if self.finished_root:
            return
        lowered_tag = tag.lower()
        if self.skipped_tags:
            for index in range(len(self.skipped_tags) - 1, -1, -1):
                if self.skipped_tags[index] == lowered_tag:
                    del self.skipped_tags[index:]
                    return
            return
        canonical_tag = CANONICAL_SVG_TAGS.get(lowered_tag)
        if not canonical_tag or not self.stack:
            return
        for index in range(len(self.stack) - 1, -1, -1):
            if self.stack[index].tag == canonical_tag:
                del self.stack[index:]
                if not self.stack:
                    self.finished_root = True
                return

    def _close_current(self) -> None:
        if self.stack:
            self.stack.pop()
            if not self.stack and self.root is not None:
                self.finished_root = True

    def handle_data(self, data: str) -> None:
        if self.finished_root or self.skipped_tags or not self.stack:
            return
        self.stack[-1].children.append(data)


def sanitize_svg(raw_svg: str) -> str:
    """Returns a clean, self-contained `<svg ...>...</svg>` string, or `""` if no valid SVG root exists."""
    text = str(raw_svg or "").strip()
    if "<svg" not in text.lower():
        return ""
    parser = _SafeSvgParser()
    try:
        parser.feed(text)
        parser.close()
    except Exception:
        return ""
    if parser.root is None:
        return ""
    return parser.root.serialize()
