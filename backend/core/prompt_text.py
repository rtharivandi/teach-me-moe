"""
The prose of Net-san's prompts lives in backend/prompt_texts/<name>.md. This fills in their slots.

A slot is written {{name}} in the file and filled with prompt_text("<file name>", name=value).
Every slot must get a value and every value must have a slot, so a typo fails loudly instead of
silently sending "{{nmae}}" to the model. A <!-- comment --> at the top of a file (when it is used,
which slots it has) is for people and is removed before the text is sent.

The files are read on every call: edit one and the next request uses it, no restart needed.
"""
from __future__ import annotations

import re
from pathlib import Path

PROMPT_TEXTS_DIR = Path(__file__).resolve().parents[1] / "prompt_texts"   # backend/prompt_texts
SLOT = re.compile(r"\{\{([a-z_]+)\}\}")
HEADER_COMMENT = re.compile(r"\A<!--.*?-->\n", re.DOTALL)


def prompt_text(template_name: str, /, **values) -> str:
    """The text of prompt_texts/<template_name>.md with its {{slots}} filled from `values`."""
    template = (PROMPT_TEXTS_DIR / f"{template_name}.md").read_text(encoding="utf-8")
    template = HEADER_COMMENT.sub("", template, count=1)
    if template.endswith("\n"):  # editors add a final newline; the prompt itself does not end with one
        template = template[:-1]
    slots = set(SLOT.findall(template))
    missing, unused = slots - values.keys(), values.keys() - slots
    if missing or unused:
        raise KeyError(f"prompt_texts/{template_name}.md: no value for {sorted(missing)}, no slot for {sorted(unused)}")
    return SLOT.sub(lambda match: str(values[match.group(1)]), template)
