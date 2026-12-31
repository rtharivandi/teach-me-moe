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

### On the Voices

Visual novels use this technique where, instead of fully dubbing all the lines, they rely on a few "voice barks" (that's apparently what they're called). So instead of having a voice actor read out the line, "I believe there are monsters in this world born to human parents," the voice goes, "Hm... Hm...!"

Now, that was the intent. When I was planning this out with Gemini, let's just say... It got a *bit* too excited on the lines.

> When students solve a quiz: "There you go... You got it—"

There's certainly a time for that, but this is not where I want to have anything like that in here.

### 2026-12-17

I wanted to make Net-san's personality much sharper, by giving her some "hardcoded reactions" to things. Like for example, "If the user is being very inappropriate (for testing purposes, 'CREAMCHEESE'), ..."