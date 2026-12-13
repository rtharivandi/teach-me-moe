![logo](teachmemoelogo.png)

# teach-me.moe: Learn with Net-san!

![display](display.png)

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

## Developer's notes

First and foremost, this is a personal project of mine with the aim of *really* understanding how AI agents work. So not a lot of established agent frameworks are being used here, since that'd beat the point.

Maybe in future development, some other libraries *will* be used, but for the time being, the very simple harness should work just fine.

I built the foundational agentic loop, which is laughably simple ([*"A rudimentary implant!"*](https://www.youtube.com/watch?v=e_E1Pn0ks1Y)), in all honesty. The "job-market-collapsing"-AI agents we all know is a simple Python loop with a bunch of hidden prompts inside. You can see the function `run_teacher_agent()` in `backend/ai/agent.py`. Much of the backend is still coded by me. The frontend, with which I don't have a lot of experience in, was handled by Claude, with guiding for art and UI direction by yours truly.

As for the name, as you can see, it used to be `teach-me-ai`. Which is fine by itself, but in the case the idea of making this a service pops up in my head, the domain for `teachme.ai` isn't exactly a possibility for poor 'ol me, eh? The domain `.moe` in itself has always been so fascinating to me, because who and how did it even get made in the first place?

Also, `teachme.moe` does how a nice ring to it.

### On the Models

Of course, the better model you use, the better the learning experience (and more accurate!) will be. Personally, I like to use Claude. But you can just go ahead and change the API key of the LLM of your liking. ChatGPT, Gemini, GLM, Deepseek, qwen3.8-27b-abliterated-fable5.2-distilled-heretic—hey, you know your toys better than I do.

The good thing about having an IDENTITY.MD and MEMORY.MD is that, regardless of the LLM of your choice, it will "remember the Net-san you've always known." Since those MD files will simply be inserted into the context of the LLM. During delevopment, I mostly used deepseek-v4-flash. It's very cheap; several lectures only cost me a few cents of token usage. And it was relatively reliable. DeepSeek's most recent model, unfortunately, doesn't quite hold a candle to the frontier models. v4-flash, albeit not the *Deepseek's best* model, only barely matches Claude Haiku 5.5.

One thing Deepseek struggles so much with is SVGs. Claude, especially Sonnet 5.5, absolutely *excels* at SVGs. And since the lectures are always structured around SVGs and/or **engines**, I strongly recommend using Claude as the LLM. Funny thing is, besides that, Claude also seems to make Net-san more expressive, by choosing a much larger variety in the expression it chooses Net-san to have.

### On the Pipeline

LLMs err, and there doesn't seem to be a way to get around that. They say wrong things confidently and mess up calculations all the time. So the code here isn't simply a prompt that says, "Make a JSON like this for the question {students_prompt}".

So here's what's been implemented (the whole pipeline is `generate_lecture()` in `backend/lessons/lesson_pipeline.py`):

1. **Double check**: There are two rounds of the LLM-call for one lecture request. The first is the initial generation, and the second is calling another LLM to check for any mistakes. The second LLM has little to no context other than, "Check for mistakes in this." It checks the numbers and the quizzes and sends back corrections, which the code then applies to the lesson.
2. **Math tools**: Whenever math is involved, instead of winging it, the LLM will call a tool to run some maths in Python.
3. **SVG Double Checks**: Initially, the LLM was simply winging it to make a good SVG. But of course, that's often not the case. Since some models do have vision, a "see how it was rendered, fix things if necessary," feature was added.
4. **Grounding**: The LLM can look up the internet to, well, look up the internet. For new facts and docs reading and such. Go ask it how the Riemann hypothesis was solved and stuff.
5. **Real pictures**: SVGs are great for maths and compsci, not so much for history. So for lessons about real things, Net-san pulls up real pictures (portraits, paintings, maps) from Wikimedia Commons, always with their author and licence.

### On Security

The codebase's pretty big—so it gets pretty darn hard to ensure the security of the entire app. That being said, teach-me-moe is meant to run on your own computer, for one student: there are no accounts and no passwords, and the server only listens on `localhost`. 

Still, Net-san reads things you don't control (web pages, your slides, Anki decks, Wikimedia descriptions), and anything she reads can try to tell her what to write. So the app treats whatever the model writes as untrusted:

- **Her HTML and SVG are cleaned** before they reach the page (`clean()` in `frontend/js/util.js`): no scripts, no event handlers, no `javascript:` links (even split up with spaces or tabs), no `<base>`, `<form>` or SVG animations that rewrite links.
- **Engines run in a sandboxed frame** with no access to the app, its data or the network; they can only load libraries from three CDNs.
- **Files stay in their folders**: lesson, deck and engine names are checked against fixed patterns, and `read_material` can't leave `teacher-memory/materials/`.
- **Her web lookups can't reach your computer or home network**, and never include your data in a search.
- **Only `localhost` is answered** (`TrustedHostMiddleware` in `backend/server.py`), so a website can't point its own domain at your computer (DNS rebinding) to read your lessons or change your provider.
- **Your API key never leaves the server**: the Settings page only ever sees its last 4 characters.

A quick pentest in December 2026 found two holes, both fixed and covered by tests: the cleaner let `<base href>` and tab-split `javascript:` links through, and the server answered any host name. Known leftovers, small enough to accept for a local app: another website can still send a form that uploads slides or an Anki deck, and a drawing can still load an image from another site (which only tells that site you opened the page).

If you put this on a server for other people, add a login first. Everything above assumes the only person who can reach the app is you.

The security audit and fixes were done by Claude Opus 5.5. No guarantee.

### Credits
- Net-san's sprites were generated with AI (Anima + ComfyUI + some LoRAs), as placeholders before hand-drawn ones.
- Aiko, Bunta and Chiaki are drawn by me.
- The fish suit was generated with AI.
- The chibis were made with Picrew's ["Buddy Maker"](https://picrew.me/en/image_maker/1827173).

### Important note
teach-me-moe uses AI and AI makes mistakes. Net-san's performance depends heavily on the model used. No guarantee of correctness.
