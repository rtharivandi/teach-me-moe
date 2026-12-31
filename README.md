![logo](teachmemoelogo.png)

# teach-me.moe: Learn with Net-san!

[![Watch the teachme.moe 720p showcase (1:02)](docs/showcase-poster.webp)](https://cdn.jsdelivr.net/gh/rtharivandi/teach-me-moe@main/teachme-moe-showcase.mp4)

[Watch in browser (720p, 1:02)](https://cdn.jsdelivr.net/gh/rtharivandi/teach-me-moe@main/teachme-moe-showcase.mp4) · [Download MP4 (7.1 MB)](teachme-moe-showcase.mp4) · [Changelog](CHANGELOG.md)

## What the heck is this?
This code provides a harness + front end for an LLM with the main purpose of explaining topics in a very digestable (and/or highly technical!) way in the style of a visual novel. 

LLMs can be pretty good at explaining things. You know what else it's pretty good at? Playing the role of something else. The aim of this is simple: make LLMs teach you things in a less LaTex page and more RenPy kind of thing.

So wouldn't this just be my lecture slides RenPy'd, then? Well, you could make it be like that, if you'd like to. But LLMs can do what your lecture slides can't: answering things, explaining things in more detail, adapting to your learning behaviors, and testing your knowledge (whether it actually helped you or whether you were just looking at the sprites).

This codebase has been designed to be modular. Pick it apart, add new things such as how you would like to be taught, add new sprites—anything. Go wild—this is open source anyway.

## Features

| | |
| :---: | :--- |
| <img src="docs/features/lesson-quiz.webp" width="1500" alt="Chalkboard lesson with gated quiz"> | **Visual-novel lessons & gated questions.** Net-san teaches step by step on a chalkboard using animated SVGs, her stock cast (Aiko, Bunta & Chiaki), real Wikimedia photos, and clickable `[[keywords]]`. Gated checks lock progression until you pick the right option (with per-option hints), and raising your hand mid-lesson branches off into a detour on the subway progress map. |
| <img src="docs/features/engines.webp" width="1500" alt="Interactive chalkboard simulation engine"> | **Interactive chalkboard engines.** When a concept hinges on parameters or an algorithm, Net-san writes a live sandboxed simulation right onto the board—complete with sliders, live readouts, and optional interactive challenges—and reuses it across future lessons from the Engines gallery. |
| <img src="docs/features/final-grade.webp" width="1500" alt="Graded final question with rubric and flashcards"> | **Graded finals & one-click flashcards.** Wrap up any lesson with an open-ended final question marked against a colour-coded point rubric (1–5 stars, calculated in code so the math never drifts), then turn any missed points straight into flashcards with one click. |
| <img src="docs/features/home.webp" width="1500" alt="Home desk and textbook library sidebar"> | **Cozy study desk, textbook library & slides planner.** Every lesson is auto-filed under `Subject > Chapter > Concept` with customizable subject icons, deep search across lessons/notes/slides, drag-and-drop sorting, inline double-click renaming, auto-generated TL;DR review notes, and a PDF/HTML lecture-slides planner. |
| <img src="docs/features/cards-skits.webp" width="1500" alt="Anki flashcards and Net-san tea skit"> | **Anki flashcards & animated skits.** Import `.apkg`, `.zip`, or plain-text decks with SM-2 spaced repetition, ask Net-san for a quick explanation on any card, and watch her pass the time with frame-by-frame skits (tea break, paper planes, juggling, soap bubbles)—or toggle *Trying to focus here…* for quiet study. |
| <img src="docs/features/chat.webp" width="1500" alt="Casual chat with Net-san"> | **Casual chat, persistent memory & any LLM provider.** Hang out between lessons with web lookups and sources, a built-in Pomodoro timer, persistent Markdown memory (`IDENTITY.md` + `MEMORY.md`), and one-click switching between Anthropic, OpenAI, OpenRouter, DeepSeek, or any Custom OpenAI-compatible API. |
| <img src="docs/features/fih.webp" width="1500" alt="FIH mode fish suit"> | **FIH mode.** Toggle FIH mode in Settings and watch Net-san begrudgingly pull a photorealistic fish head over herself—complete with putting-on and taking-off animatics and mouth-flapping dialogue. *Blub. Blub. Blub.* |

Some mandatory explanation for the codebase:


```
teach-me-moe
├── README.md
├── HOW_IT_WORKS.md                 # How the code works, and "I want to change X → open Y"
├── AGENTS.md                       # Rules and conventions for changing the code
├── NETSAN_LINES.md                 # Net-san's hand-written lines (reactions, greetings, idle chatter)
├── run_tests.sh                    # Runs every test
├── backend
│   ├── server.py                   # FastAPI app: run with uvicorn server:app (sets up the app only)
│   ├── routes/                     # The API, one file per feature (lessons, library, slides, chat...)
│   ├── prompt_texts/               # What Net-san is told: one Markdown file per prompt
│   ├── core/                       # Every file and folder the app uses, loading prompts, her lines
│   ├── ai/                         # The model (llm.py), the agent loop and chat (agent.py), her tools,
│   │                               #   the calculator, and the prompts filled with her identity and the student
│   ├── lessons/                    # From the model's lesson to a checked, saved lesson; grading, finals
│   ├── visuals/                    # SVG illustrations, real pictures, the visual check, engines
│   ├── materials/                  # Subject > Chapter > Concept library, notes, slide decks, Anki
│   └── internet/                   # Looking things up (web search, Wikipedia) and Wikimedia pictures
├── frontend
│   ├── README.md
│   ├── index.html
│   ├── css
│   ├── fonts                       # Optional local fonts (see frontend/fonts/README.md)
│   └── js
├── scripts
│   └── build_sprites.py            # Turns Net-san's drawings into the small web copies the app uses
├── sprites
│   ├── net-san_expressions/        # Net-san's drawings (the source) + sprites.json (which is which)
│   ├── net-san/                    # The web copies (built by scripts/build_sprites.py)
│   ├── stock_characters/           # Aiko, Bunta, and Chiaki (stock characters for illustrative purposes)
│   ├── fih/                        # The fish suit for FIH mode
│   └── chibi/                      # Chibi Net-sans (not used by the app)
├── teacher-memory
│   ├── IDENTITY.md                 # Defines Net-san's personality and cadence.
│   │                               # Everything below is created when the app starts (and is git-ignored):
│   ├── MEMORY.md                   # Net-san's learning notes about the student (a dated log, only grows)
│   ├── LEARNING_PROFILE.md         # The short profile condensed from it (MEMORY_MODE=tree)
│   ├── usage.jsonl                 # Tokens used by every model request (no content)
│   ├── student.json                # What the student told her (name, age, ...), editable in Settings
│   ├── anki                        # Anki cards (if added)
│   ├── anki_media                  # Anki media
│   ├── materials                   # The library: library.json (Subject > Chapter order) and
│   │                               #   <Subject>/<Chapter>/<Concept>.md TL;DR notes, <Subject>/Slides/ lecture decks
│   ├── engines                     # Engines Net-san built (code runs only in a sandboxed frame)
│   ├── sessions                    # Lessons, reviews and tests (one JSON file each)
│   └── uploads                     # Slide decks waiting for you to approve Net-san's plan
├── tests                           # Automated tests (backend, frontend, browser)
├── requirements.txt
└── teachmoeicon.ico
```

## Agent Loop:

### LLM Fundamentals
As you all may know, you might have an inkling of how LLMs work: It does the same thing the autocomplete on your phone keyboard does—just in a much, much larger scale.

Neither Claude, or ChatGPT or Gemini, nor Net-san is a real sentient being (duh). But humans do tend to anthrophomorphize non-human things once they sort of "communicate" with you—or, at least, give the illusion of communication. We view cats and dogs as companions because they communicate with us—they meow and bark, nuzzle, look at you with contempt, etc. I'm not one to judge what one keeps as a pet, but I imagine the average person does not perceive, say, a grasshopper or a goldfish to be as sentient as a dog or a cat. I'm not a psychologist or an animal-expert, but maybe a big part of it is because they don't communicate with you as a dog or cat or human (or LLM) would.

Maybe it's charming, maybe it's a fault. Who knows?

Whether current AI models have achieved sentience is a can-of-worms in itself. An interesting one, that is; but I digress. The illusion of the sentience does begin to break down once you put on your magnifying glasses and look at how the chat actually works. You can see this in `./backend/ai/llm.py`, more specifically `llm_call()`. The code uses OpenAI's library (`client.chat.completions.create(**kwargs)`), but essentially, each time we call or "say something" the LLM, like any API call to a database or something, we give it:

```
{
    "model": (current model used),
    "messages": (ALL OF THE MESSAGES UP TO THIS POINT) + new_message,
    "stream": (this is an option to let the text stream, disabled by default),
    "max_tokens": ...,
    ...
}
```

And then the LLM replies (the raw reply) with:

```
{
    "choices": [
        {
            "message": {
                "role": "assistant",
                "content": (what it says),
                "tool_calls": (the tools it wants to use, if any)
            },
            "finish_reason": "stop"
        }
    ],
    "usage": (how many tokens this cost),
    ...
}
```

An implementation of a "simple chat" (basically the ChatGPT interface) the user can engage in with Net-san is seen in `backend/ai/agent.py > run_chat(history: list[dict]) -> dict`

Simple, right? Seems simple enough. But then, how does Net-san know what she is and how she's supposed to talk and such? Well, the answer to that is, we simply put the description of her personality (`teacher-memory/IDENTITY.md`) as the very first message, the "system prompt", together with what she remembers about you and your library. That's `build_chat_prompt()` in `backend/ai/prompts.py`, and the text itself is `backend/prompt_texts/chat.md`.

### Tools

Currently, the LLM has the following tools by default (`backend/ai/tools.py`):

- `calculate`: runs the maths in Python, so the numbers in a lesson are never made up
- `list_materials` and `read_material`: look at your library and read its notes
- `remember_about_student`: saves (or updates) a fact you told her about yourself
- `update_student`: saves a note about your level, goals or misconceptions
- `remember_name_i_gave`: remembers the made-up "full name" she gave you, so she can tease you about it later
- `web_search` and `read_web_page`: look things up (with Claude, Anthropic's own web search is used instead)
- `find_image`: finds real pictures (portraits, paintings, maps, ...) on Wikipedia and Wikimedia Commons
- `open_note` (only with `MEMORY_MODE=tree`): opens one entry of the learning profile to read the notes behind it, within a strict budget per request


## Structure of the Lectures
The lectures are defined within a `.json` file in `teacher-memory/sessions/<id>.json`. It's structured like this:

```
{
  "id": "...",
  "topic": "...",
  "created": ...,
  "lecture": {
    "subject": "...",
    "chapter": "...",
    "concept": "...",
    "title": "...",
    "pages": [
      {
        "page": 1,
        "title": "The Sorted Shelf Problem",
        "steps": [
          {
            "question": null,
            "expression": "relaxed",
            "dialogue": "...",
            "caption": "...",
            "action": "append" or "replace",
            "format": "markdown", "latex", "svg", "engine" or "image",
            "body": "..."
          },
  ...
  "detours": (the questions you asked during the lesson, with Net-san's answers),
  "finals": (the final questions and how you did)
}
```
Think of it as animated slides built on LaTex. A single page can contain animations. 

## Get Started
### 1. Set up venv
```
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
```

### 2. Run it
Run `cd backend && ../.venv/bin/uvicorn server:app --port 8000`, open http://localhost:8000, and in
**Settings → Who teaches** pick a provider (OpenAI, Anthropic, OpenRouter, DeepSeek or Custom), paste its
API key, pick a model and press *Save & use*. Everything is written to `.env.secret`:
```
PROVIDER=anthropic
ANTHROPIC_API_KEY=...      # one key per provider: OPENAI_, OPENROUTER_, DEEPSEEK_, CUSTOM_
ANTHROPIC_MODEL=...        # one model per provider
CUSTOM_BASE_URL=...        # only for Custom (any OpenAI-compatible API)
WEB_SEARCH=off             # only to stop Net-san looking things up online (Settings → Looking things up)
FIGURE_CHECK=off           # only to skip the visual check of her drawings (it needs Google Chrome and a model that can see images)
TAVILY_API_KEY=...         # optional: web search for non-Claude providers (otherwise Wikipedia)
```

Google Chrome is optional: without it, the visual check of her drawings is simply skipped. The fonts are Klee One, Mochiy Pop One and BIZ UDPGothic from Google Fonts (see `frontend/fonts/README.md` to use your own).

Run `./run_tests.sh` to run every test.

## Developer's Notes
Please read `docs/devlog.md` to see more details and a bit of hilarity on the whole development process.

## Credits
- Net-san's sprites were generated with AI (Anima + ComfyUI + some LoRAs), as placeholders before hand-drawn ones.
- Aiko, Bunta and Chiaki are drawn by me.
- The fish suit was generated with AI.
- The chibis were made with Picrew's ["Buddy Maker"](https://picrew.me/en/image_maker/1827173).

## Important note
teach-me-moe uses AI and AI makes mistakes. Net-san's performance depends heavily on the model used. No guarantee of correctness.
