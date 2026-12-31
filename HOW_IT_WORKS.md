# How teachme.moe works

A map of the code for when you want to change something and don't know where to look.
Read **1. The big picture** once. After that, jump straight to **11. "I want to change…"**: it
lists the most common changes and the exact file (and function) to open.

---

## 1. The big picture

```
 ┌───────────────────────────┐   fetch('/api/…')   ┌──────────────────────────────┐   API call   ┌──────────────┐
 │  Browser: frontend/       │ ──────────────────▶ │  Server: backend/            │ ───────────▶ │ The language │
 │  index.html + js/ + css/  │ ◀────────────────── │  (FastAPI, Python)           │ ◀─────────── │ model (e.g.  │
 │  draws everything,        │      JSON           │  builds prompts, calls the   │    text      │ Claude)      │
 │  never talks to the model │                     │  model, checks its answers,  │              └──────────────┘
 └───────────────────────────┘                     │  saves everything to files   │
                                                   └──────────────┬───────────────┘
                                                                  │ reads / writes
                                ┌─────────────────────────────────▼────────────────────────────────┐
                                │ Files (no database):                                               │
                                │  teacher-memory/       lessons, library, notes, her memory, identity│
                                │  backend/prompt_texts/ what Net-san is told (one .md per prompt)   │
                                │  NETSAN_LINES.md       her hand-written lines                       │
                                │  sprites/              her drawings + the stock characters          │
                                │  .env.secret           provider in use, a key + model per provider  │
                                └────────────────────────────────────────────────────────────────────┘
```

Three rules explain most of the code:

1. **The browser never talks to the model.** Everything the model does goes through the server. The
   browser only asks the server for JSON and draws it.
2. **The model writes JSON, and the server checks it.** A lesson is a JSON document (pages → steps).
   The server cleans it up (`lesson_pipeline.normalize_lecture`), has a second request check its
   numbers and quizzes (`lesson_review.review_lecture`), and only then saves it.
3. **Everything is a file.** Every lesson is one JSON file, the library is one JSON file, notes are
   Markdown files, and every prompt is a Markdown file in `backend/prompt_texts/`. You can open any of
   them in an editor to see exactly what the app sees.

### After you change something

| You changed… | To see it… |
|---|---|
| A Python file in `backend/` | restart the server: `../.venv/bin/uvicorn server:app --port 8000` (from `backend/`) |
| A prompt in `backend/prompt_texts/` | nothing: prompts are read fresh for every request |
| `teacher-memory/IDENTITY.md` | nothing: it's read fresh for every prompt |
| Anything in `frontend/` (JS, CSS, HTML) | reload the page (the server tells the browser not to cache JS/CSS) |
| `NETSAN_LINES.md` | reload the page |
| A drawing in `sprites/net-san_expressions/` or its `sprites.json`, or the fish suit in `sprites/fih/` | run `python3 scripts/build_sprites.py`, then reload |
| Anything at all | run `./run_tests.sh` (section 10) |

---

## 2. Where everything lives

```
backend/
  server.py            THE ENTRY POINT, but small: sets up the app and includes every route module.
  routes/              The API (/api/...), one file per feature (see the table in section 5).
  prompt_texts/        THE PROSE OF EVERY PROMPT, one Markdown file each (section 6).

  core/                -- shared groundwork --
    paths.py           Every file and folder the app reads or writes, in one place.
    prompt_text.py     Loads a prompt_texts/*.md file and fills in its {{slots}}.
    lines.py           Reading NETSAN_LINES.md.

  ai/                  -- talking to the model --
    llm.py             The model call itself (llm_call) and the settings from .env.secret: the providers
                       (OpenAI, Anthropic, Gemini, OpenRouter, DeepSeek, Custom), one key + model each, their model lists.
                       Helper calls pass thinking=False (sends thinking: disabled on DeepSeek, low effort on Claude/Gemini);
                       when DeepSeek thinking is on, requests get at least 32,000 max_tokens.
    anthropic_messages.py  Claude through Anthropic's own SDK (reused client): translates the app's OpenAI-format
                       conversation to the Messages API and back (Claude's thinking blocks go back unchanged), sets
                       prompt caching (split before the volatile tail of lesson/chat prompts + rolling conversation
                       cache; skipped on one-shot calls), and lowers effort on helper passes.
    gemini_messages.py Gemini through Google's native REST API (v1beta generateContent + /v1beta/models via httpx
                       with x-goog-api-key): translates OpenAI messages/tools/images to Gemini parts, echoes raw
                       provider_blocks back so thoughtSignature tokens survive tool turns, and adapts thinkingConfig
                       by Gemini family (thinkingLevel for 3/4, thinkingBudget for 2.5).
    agent.py           The conversation with the model: the tool loop for lessons, the chat, parse_json. Echoes
                       Claude/Gemini provider_blocks and DeepSeek's reasoning_content back across tool-call turns.
    tools.py           The tools the model may call (calculate, read notes, remember facts, look things up...).
    calculator.py      The safe calculator behind the `calculate` tool.
    prompts.py         Builds the lesson and chat prompts: fills the slots of prompt_texts/lesson.md, chat.md.
    student_memory.py  MEMORY_MODE=tree: the learning profile condensed from MEMORY.md, the notes opened for a
                       request, the open_note tool and its budget (section 7).
    usage_log.py       Tokens of every model request, appended to teacher-memory/usage.jsonl (no content),
                       plus daily/weekly/per-model aggregation for Settings' Study usage readout.
    quick_answers.py   Keyword cards, flashcard explanations.

  lessons/             -- making and running lessons --
    lesson_pipeline.py From the model's lesson JSON to a checked, saved lesson (the steps are in section 3).
    lesson_review.py   The co-teacher pass that checks a new lesson.
    checkpoints.py     The next stage and saved work for a streamed lesson, in generations/<id>.json.
    lesson_requests.py The request text for lessons from slides and for Explain / Test me.
    lesson_digest.py   A lesson turned into short text for other prompts.
    session_store.py   Lesson records for the API: ids, summaries for lists (cached).
    finals.py          Final questions stored in a lesson: attempts, best score, stars.
    grading.py         The final question and grading answers (the marks are added up here, not by the model).

  visuals/             -- what goes on the board besides text --
    illustrator.py     The pass that adds SVG drawings to text-only steps.
    svg_clean.py       Server-side SVG allowlist sanitizer before Chrome renders or sessions store a figure.
    figure_check.py    The visual check: each SVG drawn like the board (headless Chrome, data-URI cast sprites,
                       strict CSP, no file:// access), shown to the model as a picture, fixed when it looks wrong.
                       Also handles one-click "✎ Redraw" (`redraw_svg_step`).
    picture_pass.py    After a lesson: real pictures where it is about real things (history, science...): plans
                       the spots, searches, lets the model choose, inserts picture steps. Maths/CS get none.
    engines.py         Storing and checking engines (interactive pictures).
    engine_builder.py  Writing the code of engines: build, repair, improve.
    challenge_check.py Validates engine `challenge.check` expressions against a safe non-eval grammar.

  materials/           -- the student's own material --
    library.py         The library (Subject > Chapter > Concept > lessons): library.json, notes files, moving things.
    uploads.py         Bounded upload readers and background parsers for slides and Anki.
    slides.py          Reading PDF/HTML decks into text.    slides_planner.py  Her plan for an uploaded deck.
    anki.py            Importing Anki decks.             card_maker.py      Generates flashcards from chapters or missed final points.
    notes_writer.py    A concept's TL;DR notes.             notes_jobs.py      When notes get (re)written.
    search.py          In-memory mtime-cached keyword search across lessons (dialogue, board, SVG text, Q&A, finals), TL;DR notes, and uploaded slides.

  internet/            -- looking things up online --
    web_lookup.py      The web_search / read_web_page tools: Wikipedia, or Tavily with a key; with Claude,
                       Anthropic's own web search replaces them. Collects the pages used as "sources".
    web_images.py      Real pictures (the find_image tool): Wikipedia articles' main pictures and Commons search,
                       free Commons files only; a picture is shown by its file name and looked up by the server.
                       Requests to Wikimedia go one at a time (it refuses parallel searches with 429).

  Imports name the folder: `from core import paths`, `from ai.agent import parse_json`. Each folder's
  __init__.py says what belongs in it; a new module goes in the folder whose job it shares.
```

---

## 3. The life of a lesson (the main flow)

You type "How does TCP detect packet loss?" on Home and press **Teach me!**

```
frontend  lesson.js  startLesson(topic) → generateSession('/api/lecture', {topic})
            shows the "preparing" scene (prepare.js) while it waits
backend   routes/lessons.py  lecture() → lesson_pipeline.generate_lecture(topic, mode="lecture")
            1. agent.run_teacher_agent()        the model writes the lesson JSON
                 • its instructions: prompts.build_system_prompt("lecture")
                     = prompt_texts/lesson.md with its slots filled: who she is (IDENTITY.md),
                       voice_rules.md, what she knows about the student (student.json, MEMORY.md),
                       the cast, her engines, the library, and lesson_output.md (the JSON format)
                 • it may call tools while writing (tools.py): calculate, read notes, remember…
                 • if its JSON is broken or cut off, it is asked again (shorter)
            2. normalize_lecture()              keeps only well-formed steps, questions, challenges
            3. (in parallel)
                 • lesson_review.review_lecture()  a second request re-checks numbers, quizzes and challenges
                 • build_new_engines()             code is written for engines she declared
               then apply_review_fixes() and resolve_engine_steps() (drops invalid engine challenges)
            4. (in parallel)
                 • figure_check.check_figures()    visual check of the SVGs Net-san already drew
                 • picture_pass.add_pictures() → illustrator.add_illustrations()  real photos + extra SVGs
               then figure_check.check_figures() on any newly added SVGs
          back in routes/lessons.py:
            5. library.file_lesson()            the lesson goes into Subject > Chapter > Concept
            6. saved as teacher-memory/sessions/<id>.json
            7. (in the background) notes_jobs.refresh() rewrites that concept's TL;DR notes
frontend  lesson.js loadSession(record) → show(0), show(1), …
            show(i):  board.js paintBoard()       draws the board items of this page up to step i
                      questions.js renderQuestion()  the question card, if the step has one (blocks "Next")
                      types the dialogue letter by letter; ui.js setSprite() picks her drawing
                      updateNav()                 buttons, page label, the subway map (subway.js)
```

### What a lesson looks like (the JSON the model writes)

```json
{
  "subject": "Computer Networking", "chapter": "Transport Layer", "concept": "TCP Loss Detection",
  "title": "…",
  "pages": [
    { "title": "Blackboard header",
      "steps": [
        { "expression": "pointing",               // which drawing of Net-san (section 8)
          "dialogue": "What she says. [[keyword]] becomes clickable.",
          "action": "replace | append",           // replace = clear the board first
          "format": "markdown | latex | svg | engine",
          "body": "what is written/drawn on the board",
          "caption": "small label under it",
          "question": { "prompt": "…", "options": ["…"], "answer": 0,
                        "hints": ["per wrong option"], "hint": "…", "explanation": "…" },
          "engine": { "name": "normal-distribution", "params": { "mean": 0 } },
          "challenge": { "prompt": "…", "check": "JS condition", "hint": "…", "explanation": "…" }
        } ] } ],
  "new_engines": [ … ]
}
```

The exact format the model is told to follow is `backend/prompt_texts/lesson_output.md`. Whatever it
sends, `lesson_pipeline.normalize_step()` decides what survives.

### The kinds of lesson

The same pipeline, with a different `mode`. Reviews, tests and slide lessons add their own rules
(`prompt_texts/mode_review.md`, `mode_test.md`, `mode_slides.md`) before the JSON format:

| mode | started by | endpoint (in routes/lessons.py) | extra input |
|---|---|---|---|
| `lecture` | Home → Teach me! | `/api/lecture` | just the topic |
| `slides` | building a concept from uploaded slides | `/api/concepts/{id}/build` | the slide text |
| `review` | Notes page → 📖 Explain these | `/api/study` | her notes on those chapters |
| `test` | Notes page → ✎ Test me! | `/api/study` | her notes; almost every step is a question |
| `interrupt` | raising your hand in a lesson | `/api/interrupt` | the lesson so far; `prompt_texts/interrupt_output.md` |

---

## 4. The other flows

**Raising your hand (a question in the middle of a lesson)**
`lesson.js` `raiseHand()` → `POST /api/interrupt` (`routes/lessons.py`) → `run_teacher_agent(mode="interrupt")`.
She also gets the lesson so far, so she uses its cast and numbers. The answer (≤3 steps) is saved in
the same session under `detours` (`after` = the step id where the hand went up) and shown on a clean
board of its own, as a branch on the subway map. A question asked inside an answer branches off that
answer. Next and Back stay on the line you are on (the lesson's, or one answer's), so replaying a
lesson plays its pages, not the answers; the map opens those (folded into bubbles above the step
they were asked at). At an answer's end, or with "↩ Back", you leave it (`wayOut` in `lesson.js`):
back to an unanswered question card or final question it was asked from, else on after the step
where the hand went up. Every step seen stays clickable on the map (`seen:<lesson id>`). Clicking a **[[keyword]]**
opens a small card (`keywords.js` → `/api/keyword` → `quick_answers.explain_keyword`); its
"✋ Explain more" raises a hand for you.

**The final question**
`final-question.js` `openFinal()` → `POST /api/sessions/{id}/final` (`routes/final_questions.py`) →
`grading.make_final_question()`: the model writes the question, its own answer and a marking scheme
(hidden from the browser). Submitting → `/final/grade` → `grading.grade_answer()`: the model judges
each scheme point (met / partly / not), the **code** adds up the marks and turns them into stars
(`finals.stars_from_marks`). Only first attempts count for the best score. A "Test me" ends with
`test-results.js` instead.

**TL;DR notes**
After every lesson, graded answer or raised hand, `notes_jobs.refresh()` rewrites that concept's notes
in the background (`notes_writer.write_concept_notes`). They are saved as
`materials/<Subject>/<Chapter>/<Concept>.md` and shown by `notes.js`. "♻ Rewrite" forces it.

**Slides**
`slides.js`: you drop a deck → `/api/slides` (text per slide, `slides.py`) → `/plan`
(`slides_planner.plan_slides` proposes Subject › Chapter › Concepts) → you edit the plan in the
browser → `/approve` files the concepts (unbuilt, shown with ○) (`routes/slide_decks.py`).
Building one → `/api/concepts/{id}/build` → the lesson pipeline in `slides` mode.

**Chat**
`chat.js` → `POST /api/chat` (`routes/chat_settings.py`) with the whole conversation →
`agent.run_chat()` with `prompts.build_chat_prompt()`. She can call tools during the chat, e.g.
`remember_about_student` (name, age, …) or `remember_name_i_gave`. The conversation itself only lives
in the browser (localStorage), not on the server.

**Flashcards**
`cards.js`: Anki import (`anki.py`, `routes/flashcards.py`), generating cards from chapters or missed
final-question points (`card_maker.py`, saved into a per-subject deck under `teacher-memory/anki/`),
spaced repetition in the browser (`card-schedule.js`), "💡 Quick explain" (`quick_answers.explain_card`).
Her skits are in `skits.js`.

**Engines (interactive pictures)**
She declares an engine in a lesson; `engine_builder.build_engine` writes its JavaScript and
`engines.py` stores it in `teacher-memory/engines/`. The browser runs it **inside a sandboxed frame**
(`engines.js`, with the helper kit `engine-host.js`), so engine code can never touch the app.
🧪 Engines (`gallery.js`, `routes/engines_gallery.py`) lists them all.

---

## 5. The API, file by file

| File in `backend/routes/` | Endpoints |
|---|---|
| `lessons.py` and `generation_stream.py` | List saved preparations at `GET /api/generations`, join or resume with `POST /api/generations/{id}/resume`, and dismiss or discard with `DELETE /api/generations/{id}`. See [recovery behaviour](BACKEND_IDEAS.md). |
| `lessons.py` | `/api/lecture`, `/api/sessions` (list, open, delete, `/redraw`), `/api/study`, `/api/concepts/{id}/build` (all three support `?stream=1` SSE progress), `/api/interrupt`, `/api/keyword` |
| `final_questions.py` | `/api/sessions/{id}/final`, `/api/sessions/{id}/final/grade` |
| `library_notes.py` | `/api/library` (+ `/move`, `/rename`, `/subject-icon`, `/concepts`, deleting), `/api/search`, `/api/chapters/{id}/notes`, `/api/concepts/{id}/notes` |
| `slide_decks.py` | `/api/slides` (upload, plan, approve, cancel) |
| `engines_gallery.py` | `/api/engines` (list, improve, repair, delete) |
| `chat_settings.py` | `/api/chat`, `/api/student`, `/api/lines`, `/api/sprites`, `/api/config` (+ `/models`, `/test`), `/api/usage` |
| `flashcards.py` | `/api/anki` (import, list, open, delete, explain, `/from-chapters`, `/from-final`) |

---

## 6. Net-san's personality: what comes from where

Her behaviour is put together from several layers. When she says something you don't like, find the
layer first:

| Layer | File | Who writes it | What it controls |
|---|---|---|---|
| Identity | `teacher-memory/IDENTITY.md` | **you** | who she is, how she sounds, boundaries, the teaching style |
| Voice rules | `prompt_texts/voice_rules.md` | you / code | rules for every prompt: no assistant phrases, "Haiii" only at the start, never scold, stay in her world |
| Lesson rules | `prompt_texts/lesson.md` | you / code | questions every 3-4 steps, option rules, calculator use, drawing rules, engines |
| Mode rules | `prompt_texts/mode_*.md`, `interrupt_output.md` | you / code | what a review, test, slide lesson or raised hand does differently |
| Chat rules | `prompt_texts/chat.md` (+ `chat_ask_name.md`, `chat_exam_eve.md`) | you / code | short replies, remembering facts, asking your name once, exam-eve line |
| Other tasks | `prompt_texts/grading.md`, `notes.md`, `final_question.md`, `keyword.md`, `card_explain.md`, `make_cards.md`, `redraw_figure.md`, `review.md`, `illustrator.md`, `slides_plan.md`, `engine_*.md` | you / code | each one-off job she does |
| Student facts | `teacher-memory/student.json` | she saves; you edit in Settings | your name, age, studies… |
| Learning notes | `teacher-memory/MEMORY.md` | she appends | what you struggle with, what you've covered (a dated log) |
| Learning profile | `teacher-memory/LEARNING_PROFILE.md` | rebuilt from the log (MEMORY_MODE=tree) | the short version that goes into her prompts |
| Her own memory | `teacher-memory/netsan.json` | she saves | the fake full names she already gave |
| Fixed lines | `NETSAN_LINES.md` | **you** | everything she says that is NOT written by the model (below) |

**Editing a prompt file.** Each file in `backend/prompt_texts/` starts with a `<!-- comment -->`
saying when it is used and which `{{slots}}` it has (filled in by the code: her identity, the
student's facts, the library…). The comment is never sent. Keep every `{{slot}}` that is listed (the
app refuses a missing or unknown slot, so a typo fails loudly). Everything else is plain text you can
reword freely; it applies to the next request. Because the tests compare prompts word for word, run
`UPDATE_GOLDEN=1 .venv/bin/python -m unittest tests.backend.test_scenario` once after a deliberate
change (section 10).

**Which lines are hand-written and which come from the model?** Everything in a lesson's dialogue,
chat replies, grading feedback, notes and keyword cards comes from the model. Reactions and small
moments come from `NETSAN_LINES.md`:
- right/wrong answers and challenge reactions;
- greetings, late night, back after days, sign-off;
- pokes, idle chatter, focus mode;
- final-score reactions, test results.

A line may start with the face she makes while saying it, `- (pouting) Hmph.`; otherwise she uses the
face the situation calls for. Outside lessons she goes back to her `casual` pose a few seconds later.

Each `## slot` there is used by one call in the JS, `sayLine('slot')` (dialogue box) or
`bubbleLine('slot')` (speech bubble); search the JS for the slot name to see exactly when it fires.
Lines marked `[TEMP]` are used only until you write your own. The flashcard reactions
(`CARD_LINES` in `cards.js`) and the skit lines (`skits.js`) are still in the code.

---

## 7. Memory, privacy and safety nets

- `student.json`: one entry per fact, overwritten on correction. Shown in Settings ("What Net-san
  remembers about you") with ✕ to delete. Your name there is used for "Welcome back, …!".
- `MEMORY.md`: learning notes, one dated line each, appended by the `update_student` tool. It only grows;
  nothing deletes or rewrites a line, so a line number always points to the same note.
- With `MEMORY_MODE=full` (the default, in `.env.secret` or the environment) the whole log goes into every
  lesson, raised-hand and chat prompt. With `MEMORY_MODE=tree` (`ai/student_memory.py`) it is a tree:
  - `LEARNING_PROFILE.md`: a short profile (how you learn, what you're solid on, struggles, where you're
    heading). Every entry has an ID and names the log lines it sums up: `- (P3) Define symbols first. [log 18, 19]`.
    Prompts get the profile, the log lines not condensed yet, and the full lines behind the entries that
    match the request (at most 3 entries / 3,000 characters, picked by shared words).
  - `open_note("P3")`: Net-san may open more entries herself, at most 2 per lesson or raised hand and 1 per
    chat reply (3,000 characters). Entries already shown don't count; more are refused. Rules in
    `prompt_texts/open_note_rules.md`.
  - The condensing pass (`prompt_texts/condense_profile.md`) rebuilds the profile from the WHOLE log after a
    lesson or raised hand, once 5 new lines have come in. A new profile replaces the old one only if it is
    under 3,000 characters, cites only real lines and accounts for at least 75% of them; the previous one is
    kept as `LEARNING_PROFILE.prev.md`, the progress in `learning_profile.json`. Until the first pass, the
    whole log is used.
- `usage.jsonl`: the tokens of every model request (input, output, cache hits, reasoning) and which code
  asked. No content.
- The chat history stays in your browser. Lessons, notes and memory files are on your disk only. The
  only thing that leaves your computer is the prompt sent to the model provider.

Why some code exists:
- **Calculator** (`calculator.py`): the model must compute numbers with the `calculate` tool instead
  of guessing. It only does arithmetic, so text from slides can't make it run anything.
- **Review pass** (`lesson_review.py`): a second request re-derives numbers and checks every quiz
  and engine challenge before you see the lesson.
- **Challenge & figure guardrails**: `lesson_pipeline.resolve_engine_steps` drops challenges whose
  `state.<key>` doesn't match the engine's declared state/params (so a typo can't lock you out),
  and `figure_check._preserves_figure` rejects SVG "fixes" that drop cast sprites, strip all text
  labels, or gut the drawing.
- **Prompt caching** (`anthropic_messages.py`): lesson and chat system prompts put volatile slots
  (`library`, `recent_openings`, `name_rest`, `output_format`) at the end and split before them, so
  the stable prefix stays cached across tool rounds, raised hands, and consecutive lessons; unique
  one-shot calls skip caching to avoid write surcharges.
- **Engine sandbox** (`engines.js`): engine code runs in an isolated frame with no access to the app.
- **Hidden answers**: final-question answers and marking schemes never reach the browser
  (`finals.public_final`).
- **One lock for the library** (`library.LIBRARY_LOCK`, `library.update_session`): background jobs
  and requests can't overwrite each other's changes.

---

## 8. Net-san's drawings

```
sprites/net-san_expressions/*.png  +  sprites.json      ← you edit these
sprites/fih/fih_open.* + fih_closed.*                   ← FIH mode's fish suit
        │  python3 scripts/build_sprites.py
        ▼
sprites/net-san/*.webp  +  manifest.json                ← what the app loads (GET /api/sprites)
```

- `sprites.json` → `expressions`: every expression with its drawing(s) and a `when` line. The `when`
  lines are given to the model, so they decide when she picks each expression
  (`prompts.expression_guide()`). `"model": false` hides one from the model (e.g. `marking`).
- Several `frames` play once in order; `"loop": true` repeats them, but only while she is busy
  waiting. A `talking` pair `[closed, open]` shows the open mouth while a line is said.
- `skits` (Cards page), `props` (the paper plane), `avatar` (the round chat picture).
- In the browser, `ui.js` does all of it: `setSprite(expression, isTalking)`, `startThinking()`,
  `showSkitFrame()`, `flapSprite()` (bubbles/chat).
- Fixed moments use fixed expressions in the JS, e.g. `sayLine('quiz_right', 'happy')`,
  `bubbleLine('poke_3', …, 'pouting')`, `setSprite('marking', …)` while grading. To change which
  drawing a moment uses, change that second argument.

---

## 9. The frontend, module by module

Every page is a `<section class="view" id="v-…">` in `index.html`; `router.js` shows one according to
the URL and the module for that page fills it in. Shared state is the `state` object in `state.js`.
More detail (conventions, adding a page): `frontend/README.md`.

| File | Page / job |
|---|---|
| `main.js` | startup: loads her drawings and lines, then routes |
| `router.js` | `#/…` URL → which view is visible; greets on Home |
| `state.js` | `state` (shared state: the open lesson, the step, the view…), `store` (localStorage), `hooks` |
| `util.js` | `$`, `api()` / `post()`, `clean()` (HTML sanitising), `nav()`, `element()` |
| `icons.js` | the hand-crafted pastel 24×24 SVG UI icons (`icon()`, `setLabelWithIcon()`, `hydrateIcons()` for `data-icon` spans) |
| `ui.js` | Net-san: her drawing, speech bubble, dialogue (`say`), her lines, idle chatter, pokes, focus mode; dialogs |
| `lines.js` | `line('slot')`: picks one of your lines from NETSAN_LINES.md |
| `home.js` | Home: greeting, suggestions, Continue learning, recent lessons |
| `lesson.js` | playing a lesson: loading, `show`, `next`/`back`, raising a hand, starting new lessons |
| `board.js` | the blackboard: one block per step, built up step by step |
| `questions.js` | questions and engine challenges that block "Next"; the stage mode |
| `final-question.js` | the final question card and its grade |
| `test-results.js` | the end of a "Test me" |
| `subway.js` | the progress "subway map", drawn like a git graph: the open answer's lane, the others folded into bubbles |
| `prepare.js` | the "Net-san is preparing your lesson" scene |
| `keywords.js` | clickable [[keywords]] in her dialogue |
| `render.js` | Markdown + maths (KaTeX) for the board and notes |
| `generations.js` | Home controls for reconnecting to preparation, resuming a saved stage and opening the finished lesson |
| `library.js` | My Library navigation, search, editing and menus shared by the sidebar and notebook |
| `library-book.js` | Coloured subject tabs, scroll positions and moving the library pages into and out of the notebook dialog. See `css/library.css` for both layouts. |
| `drag-and-drop.js` | dragging to rearrange (the rail and the slides plan) |
| `notes.js` | the notes page of a chapter; Explain / Test me |
| `slides.js` | Bring your slides: upload, plan review, approve |
| `engines.js` / `engine-host.js` | running engines in the sandbox / the kit inside the sandbox |
| `gallery.js` | 🧪 Engines page |
| `chat.js` | Chat page |
| `cards.js` | Cards page: decks, import, studying |
| `card-schedule.js` | when a card is due again (spaced repetition), the deck tree |
| `skits.js` | Net-san's skits on the Cards page and the focus button |
| `fih.js` | FIH mode: the fish suit that replaces her drawings, and her walk off-screen to change (`fih.css`) |
| `sounds.js` | the top buttons' click and the pomodoro bell, made with Web Audio (no sound files); Settings turns them off |
| `settings.js` | the pomodoro, Settings page (timer, focus mode, your name/facts, API settings) |

CSS: `tokens.css` holds the colours, spacing (`--s1…--s8`) and fonts. Each page has its own file
(`lesson.css`, `chat.css`, …); `responsive.css` holds the narrow-screen rules and must stay last.

---

## 10. Tests

`./run_tests.sh` runs everything (about a minute); `./run_tests.sh fast` skips the browser part.
None of the tests touch your data or call the real model.

| Part | Where | What it checks |
|---|---|---|
| The whole app | `tests/backend/test_scenario.py` | 65 requests through the real API (lessons, raised hands, grading, notes, library, slides, chat, cards, engines, errors) with a **fake model** (`fake_model.py`), on a temporary data folder. Every response **and every prompt sent to the model** is compared with a recording (`golden/scenario.json`). |
| Small helpers | `tests/backend/test_units.py` | calculator, stars, the lines file, slide reading, folder names |
| Progress map | `tests/frontend/subway.test.mjs` | the subway map's layout |
| Every page | `tests/browser/smoke.mjs` | headless Chrome on the real app with the fake model: every page, a lesson with questions, raising a hand, the final question, notes, slides, drag and drop, chat, cards and skits, settings and the pomodoro; fails on any error in the page |

**When the scenario test fails**, it prints the step that changed and a diff. If the change was a
mistake, fix it. If it was on purpose (you reworded a prompt, added a field), look at the diff, then
record the new behaviour: `UPDATE_GOLDEN=1 .venv/bin/python -m unittest tests.backend.test_scenario`.

---

## 11. "I want to change…"

| I want to… | Open | Look for |
|---|---|---|
| change her personality, backstory, how she talks | `teacher-memory/IDENTITY.md` | (prose; just edit) |
| stop her saying a certain phrase everywhere | `backend/prompt_texts/voice_rules.md` | |
| change how lessons are structured (length, questions, story, drawings) | `backend/prompt_texts/lesson.md` | "Visual Novel Teaching Rules", "Teaching Personality", "Illustration Rules" |
| change the lesson JSON format she is told | `backend/prompt_texts/lesson_output.md` | (then `lesson_pipeline.normalize_step` if you add a field) |
| change what a Review / Test / Slides lesson does differently | `backend/prompt_texts/mode_review.md`, `mode_test.md`, `mode_slides.md` | |
| change the raised-hand answer style | `backend/prompt_texts/interrupt_output.md` | |
| change how she chats | `backend/prompt_texts/chat.md` | |
| change how final answers are graded | `backend/prompt_texts/grading.md`, `final_question.md` | marks/stars: `backend/lessons/grading.py`, `finals.stars_from_marks` |
| change the notes format | `backend/prompt_texts/notes.md` | |
| change how a slide deck is split into concepts | `backend/prompt_texts/slides_plan.md` | the lesson cap: `slides_planner.SLIDES_PER_LESSON` |
| change a reaction, greeting or idle line | `NETSAN_LINES.md` | the `## slot` |
| make a line show at a new moment | the JS file for that moment | add `sayLine('new_slot', 'expression')` and a `## new_slot` in NETSAN_LINES.md |
| change which drawing she shows at a fixed moment | the JS file (`questions.js`, `final-question.js`, `ui.js`, `cards.js`…) | the expression argument of `sayLine` / `bubbleLine` / `setSprite` |
| add or redraw an expression | `sprites/net-san_expressions/` + `sprites.json` | then `python3 scripts/build_sprites.py` |
| change FIH mode's fish suit | `sprites/fih/fih_open.*` (talking) + `fih_closed.*` | then `python3 scripts/build_sprites.py`; the swap is `showDrawing` in `ui.js`, the walk is `fih.js` + `fih.css` |
| change when the model picks an expression | `sprites/net-san_expressions/sprites.json` | that expression's `"when"` (then rebuild) |
| change the stock cast (Aiko, Bunta, Chiaki) | `backend/ai/prompts.py` + `sprites/stock_characters/` | `STOCK_PERSONALITY` |
| change the model, API key, max tokens | the app's Settings page (writes `.env.secret`) | `backend/ai/llm.py` |
| when she shows real pictures, and which | `backend/prompt_texts/pictures_plan.md`, `pictures_choose.md` (the pass after a lesson), `web_lookup.md` (her own find_image) | `backend/internet/web_images.py`; the photo look: `.photo` in `frontend/css/components.css` |
| how figures are checked (what counts as wrong) | `backend/prompt_texts/figure_check.md` | `backend/visuals/figure_check.py` (`MAX_LOOKS`, rendering) |
| when/how she looks things up online | `backend/prompt_texts/web_lookup.md` (the rules), Settings → Looking things up (on/off, Tavily key) | `backend/internet/web_lookup.py`, `tools.WEB_TOOLS` |
| add a provider | `PROVIDERS` in `backend/ai/llm.py` (OpenAI-compatible: a base URL is enough) | `backend/ai/anthropic_messages.py` or `gemini_messages.py` for one with its own API |
| add a new tool the model can use | `backend/ai/tools.py` | add the function to `TOOL_HANDLERS` and describe it in `TOOLS` with `_tool(...)` |
| add a new API endpoint | the matching file in `backend/routes/` | copy any `@router.post(...)` function (a new file: add it to `routes/__init__.py`) |
| change how the board / question card looks | `frontend/css/lesson.css` | `#board`, `.side`, `#qcard` |
| change colours or fonts everywhere | `frontend/css/tokens.css` | the `--…` variables |
| change or add a pastel UI icon | `frontend/js/icons.js` | `ICON_MARKUP` (and `.uicon` in `frontend/css/components.css`) |
| change a page's layout | `frontend/index.html` (the `<section id="v-…">`) + that page's CSS | |
| change her idle chatter frequency or focus mode | `frontend/js/ui.js` | `maybeIdleChat`, `isQuiet` |
| change a Cards skit | `frontend/js/skits.js` | `skTea`, `skPlanes`, `skJuggle`, `skBubbles` (beats = [ms, drawing, line]) |
| change flashcard scheduling | `frontend/js/card-schedule.js` | `schedule` |
| change the progress bar | `frontend/js/subway.js` | `renderSubway` |
| see exactly what the model is asked | `backend/prompt_texts/` | or `../.venv/bin/python -c "import prompts; print(prompts.build_system_prompt('lecture'))"` in `backend/` |

---

## 12. Debugging tips

- **The server log** (the terminal running uvicorn) prints every tool the model calls
  (`Turn 2: tool calculate(…)`), the review fixes, and any JSON it had to retry.
- **A lesson looks wrong?** Open its file in `teacher-memory/sessions/`: that's exactly what the
  browser got. Its id is in the URL (`#/lesson/<id>`).
- **The page looks wrong?** Open the browser's DevTools console (⌥⌘J). Most modules can be poked from
  there: `(await import('/js/state.js')).state` shows the current state.
- **Backend change not showing?** The server needs a restart; it does not reload by itself.
- **Something about the library is off?** `teacher-memory/materials/library.json` is the source of
  truth for what goes where.
- **Not sure a change broke nothing?** `./run_tests.sh`.
