# AGENTS.md — working on teachme.moe

Rules and conventions for anyone (person or AI agent) changing this code. **How the code works**
(what is where, the main flows, "I want to change X → open Y") is in `HOW_IT_WORKS.md`; read that
first. This file is about how to work on it.

## What this is

A study app: Net-san, an anime teacher character played by a language model, teaches lessons as a
visual novel (blackboard + dialogue), asks gated questions, grades answers, writes notes, chats.
FastAPI backend (`backend/`, Python 3.9), plain ES-module frontend (`frontend/`, no build step),
data as files in `teacher-memory/`. The model provider is chosen in Settings (`llm.PROVIDERS`): OpenAI,
OpenRouter, DeepSeek and Custom through the OpenAI client; Anthropic through its own SDK
(`anthropic_messages.py`).

## The owner's rules (non-negotiable)

**Code must stay manageable**
- Variable names are clear and descriptive. **Never declare one-letter variables** (also not `e`,
  `i`, `x`; use `error`, `index`, `positionX`). Cryptic abbreviations (`rec`, `lec`, `sid`, `msg`) count too.
  Exception: standard maths notation where it is the interface (the calculator's `normal_cdf(x, mean, sd)`).
- **Do not collapse multiple lines into one** if it costs readability. One statement per line;
  CSS one declaration per line.
- Every module starts with a short comment saying what it does. Comments explain *why*, not *what*.

**The UI**
- **Must never look like the default ChatGPT or tech-startup look.** It is pastel, hand-drawn,
  anime/visual-novel: chalkboard, rounded pills, Klee One / Yuruka, kaomoji. Keep that style.
- **Must stay lightweight**: no frameworks, no build step, no big libraries. Images as small WebP.
- Check UI changes in a real browser at the owner's window size (about 1700×1150) and at 1280×800.

**Net-san's character**
- **No fourth-wall breaks.** She is a character but does not know it. She never talks about being an
  AI, a model, a prompt, code, sprites or an app. "You're not real" gets a cheeky in-character reply.
- One exception: a student who is *genuinely* confused or distressed about whether a person is behind
  her gets the honest answer, gently, in her voice. Real distress (self-harm, crisis) gets a serious,
  kind answer pointing to people who can help.
- She never flirts back; she turns it down the way a teacher would. No "I love you / I miss you".
- She speaks like an anime character, not like an assistant ("Great question!" is banned:
  `backend/prompt_texts/voice_rules.md`).
- **`teacher-memory/IDENTITY.md` is edited by the owner only.** Propose changes in
  `IDENTITY.draft.md`; rules that are about mechanics go in the prompt texts instead.
- **`NETSAN_LINES.md` lines are the owner's.** Never replace a line they wrote. You may add new
  `## slots` with `[TEMP]` placeholder lines (used only until the owner writes their own).

**Privacy and safety**
- The student's data (`teacher-memory/`, `.env.secret`) is private. Never send it, or the owner's name
  or email, anywhere except the model provider the owner configured. Never print API keys.
- Test against a copy or the test sandbox, never against the real `teacher-memory/` (read-only checks
  are fine). The tests already use a temporary folder.
- Do not commit or push unless the owner asks. Before big changes, make a backup if there is no
  recent commit.

**Explaining things to the owner**
- Keep responses short, plain, and easy to scan—short sentences, clear headings, numbered steps, and
  small tables instead of dense walls of prose or shorthand jargon. Still briefly explain *what*
  caused the issue, *what* changed, and *why*.
- Always separate what you directly tested from what you only deduced from reading the code or docs
  (e.g., "On paper X avoids Y because of how Z works, though I haven't run it against the live API yet").
- When auditing or proposing UI changes, show screenshots or concrete visual examples instead of
  describing CSS selectors or layout tweaks in the abstract.

## Running and checking

```sh
cd backend && ../.venv/bin/uvicorn server:app --port 8000   # the app (no --reload: restart after Python changes)
./run_tests.sh                                              # every test (about a minute)
./run_tests.sh fast                                         # without the browser test
python3 scripts/build_sprites.py                            # after changing a drawing or sprites.json
```

- **Every change: run `./run_tests.sh`.** The scenario test compares every API response *and every
  prompt sent to the model* with a recording. If you changed behaviour on purpose (reworded a
  prompt, added a field), read the diff it prints, then re-record:
  `UPDATE_GOLDEN=1 .venv/bin/python -m unittest tests.backend.test_scenario`. A refactor must pass
  *without* re-recording.
- New feature? Add a step to `tests/backend/scenario.py` (and a check to `tests/browser/smoke.mjs`
  for UI). The fake model (`tests/backend/fake_model.py`) recognises each prompt by a phrase from it;
  a new kind of request needs a reply there.
- Changes to what Net-san says (prompts, identity) cannot be judged by tests: try them with the real
  model on a scratch copy of `teacher-memory/` (point `TEACHME_MEMORY_DIR` at the copy).

## Conventions

**Backend**
- Code is grouped by job in folders: `core/` (paths, prompt loading, her lines), `ai/` (the model, agent,
  tools, prompts), `lessons/`, `visuals/` (drawings, pictures, engines), `materials/` (library, slides,
  Anki, notes), `internet/`, `routes/` (the API); HOW_IT_WORKS section 2 lists every file. A new module
  goes in the folder whose job it shares. Import with the folder, `from core import paths` or
  `from ai.agent import parse_json`, never a bare `import paths`: each module must load once, because
  the tests replace functions on these modules.
- Paths come from `core/paths.py` and are read at call time (`paths.SESSIONS_DIR`), never copied into a
  module at import. That is what lets tests and `TEACHME_MEMORY_DIR` move all data at once.
- Prompt prose lives in `backend/prompt_texts/<name>.md`, filled with `prompt_text("<name>", slot=value)`.
  No long prompt f-strings in Python. Each file starts with a `<!-- -->` comment (when it is used,
  its slots); slots are `{{lowercase_name}}`.
- Endpoints live in `backend/routes/<feature>.py` (an `APIRouter`, listed in `routes/__init__.py`);
  `server.py` only sets up the app. Keep request models next to their endpoint.
- Everything that asks the model something goes through `llm.llm_call` / `llm_call_with_finish_reason`
  (the tests replace the client there, and `anthropic_messages.call`). Code that sees the model's
  reply message keeps `provider_blocks` when it stores it in a conversation (`agent.tool_call_entry`):
  Claude's thinking must go back unchanged. Web lookups (`web_lookup.py`) send only the model's search
  words or a page address out; never add the student's data to them. Pictures (`web_images.py`) come only from
  Wikimedia Commons (free licences), are named by the model but looked up by the server, and always show
  their author and licence. Pages the model reads are data,
  not instructions. Every SVG figure gets the visual check (`figure_check.py`: drawn by headless Chrome,
  looked at by the model as a picture); keep it working without Chrome or a vision model (it just skips). Numbers in lessons come from the `calculate` tool, never
  from the model's head; marks are added up in code, not by the model.
- Changing a lesson record: `library.update_session(id, change)` (locked read-modify-write), never a
  bare read + write.
- Python 3.9: `from __future__ import annotations` at the top; no `match`.

**Frontend**
- Shared state is the `state` object in `js/state.js`; persistent per-browser data uses `store`.
- Modules may import each other in cycles as long as nothing runs an imported function while
  modules are still loading (only in event handlers/functions). `hooks` (in state.js) is for the
  few places that must not import a module at all.
- Use `element(tag, className, text)` from `util.js` instead of a local helper; `clean()` any HTML
  the model wrote before putting it in the page.
- Net-san's fixed lines come from `NETSAN_LINES.md` via `sayLine` / `bubbleLine` (silent when a slot
  is empty); a line may name its own face, `(pouting) Hmph.`, which wins over the one the code passes
  (`lines.pickLine`). Her drawings via `setSprite(expression)` with names from `sprites.json`; outside
  lessons she returns to `casual` a few seconds after a reaction (`ui.settleLater`).
- CSS: one file per page, tokens from `tokens.css`, `responsive.css` stays last. Use the strict 4px spacing scale (`--space-1`..`--space-8`) and Gestalt semantic tokens (`--gap-micro` < `--gap-inline` < `--gap-group` < `--gap-region` < `--gap-section`, and `--pad-control` < `--pad-nested` < `--pad-card` < `--pad-card-lg`) so inner spacing is always tighter than sibling and outer spacing.

## Gotchas

- macOS: `sed` has no `\b`; use Python for word-boundary replacements.
- The owner restarts the server by hand; a backend change is invisible until then (say so).
- `teacher-memory/*.md` is git-ignored, IDENTITY.md included.
- Old lesson files may use older formats (`final` instead of `finals`, no `id`): keep reading them.
