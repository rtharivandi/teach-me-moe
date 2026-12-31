# Changelog

Notable user-facing updates and improvements to **teachme.moe**.

## 2026-12-31

### Added
- **Google Gemini native REST provider:** Added first-class Gemini `v1beta` REST support in Settings (`backend/ai/gemini_messages.py`), including live model listing, thinking mode, reasoning effort, and token/cost usage logging.
- **Revamped Library sidebar & Organiser Book:** Replaced the nested folder list with a slim numbered chapter rail, an in-flow shifting chapter drawer, hand-drawn sticky-note mastery flags, `＋ New section` / `＋ Group` actions, a quick-shortcut rail, and a full `<dialog>` Library Book organiser (`library-book.js`).
- **Classroom & chalkboard tools:**
  - Numbered chalkboard step frames with **Read line**, **Pin this step**, and **Redraw** controls (`board-tools.js`).
  - Raised-hand **My questions** drawer (`question-list.js`) grouped by page with quick jump-back.
  - **Targeted mini-practice** (`practice.js`) for drilling individual missed criteria on Final Questions, plus draft autosave and discard controls.
  - **Inline KaTeX** rendered inside Net-san's dialogue box, multiple-choice question cards, and Chat bubbles, plus prompt guardrails preventing raw ASCII `^`/`_` math inside SVG `<text>` tags.
- **Reliable background lesson generation & safer uploads:** Reconnectable streamed generation workers (`generation_stream.py`), atomic lesson checkpoints (`checkpoints.py`), Home recovery cards (`generations.js`) so refreshing never triggers a duplicate paid request, upload size limits, off-loop document parsing (`uploads.py`), and a new reliability test suite (`test_reliability.py`).
- **Expressive Chat bursts & animated typing indicator:** Net-san can now naturally double- and triple-text (1–3 bubbles with per-bubble expression shifts and consecutive-role history merging for Anthropic/Gemini/DeepSeek), with 60-message context and wave-bouncing `•••` typing dots.
- **Live spinning tool & internet activity badge:** Added `GET /api/activity` (`activity.py`) and a floating spinning pastel halo badge above Net-san's head (`Looking it up…`, `Checking the math…`, `Jotting that down…`, `Finding a picture…`) whenever she uses a tool or searches the web (including Anthropic's streamed server-side web search).
- **Net-san voice clips & startup greetings:** Auto-discovered voice barks (`/api/voices`) with time-of-day startup greetings (`ohayo`, `konnichiwa`, `konbanwa`, `net_san_desu`), keyword-matched barks (`ne`, `desho`, `yokatta`), and a Settings toggle (`Net-san's voice`).
- **1080p 60fps showcase video:** Added [teachme-moe-showcase.mp4](teachme-moe-showcase.mp4) and moved development notes to [docs/devlog.md](docs/devlog.md).

### Fixed
- **Evening Dark Mode contrast polish:** Fixed the waiting room (`#prepare`) radial gradient spotlight, restored bright chalk-yellow `--butter` inside `#board` (headings, bullets, table headers, and inline `<code>` pills), styled the Final Question card (`#fcard`, `#fin`, sticky score row, rubric items, history cards), and made `#subway` page-divider ticks clearly visible on dark plum.
- **Mermaid diagram clipping:** Fixed wide Mermaid nodes getting clipped by the `#chalk` SVG filter and improved font-ready diagram sizing.
- **Stuck status pill:** Ensured temporary `#msg` bubbles clear reliably after library actions.

## 2026-12-21

### Added
- **Evening Pastel-Plum Dark Mode (`d1fd4fe`):** Added a zero-flash `☀️ / 🌙` theme toggle pill in the header with a full twilight pastel-plum palette (`dark.css`).

## 2026-12-16 – 2026-12-20

### Added
- **Pipeline & memory performance (`ad59960`):** Overlapped Wikimedia picture pass with lesson review, defaulted to tree-structured learning memory (`MEMORY_MODE=tree`), and slimmed chat context.
- **Rich chalkboard diagram formats (`83c3a58`):** Added Mermaid flowcharts/sequences, bit-field Packet headers, Vega-Lite charts, and Function Plot curves directly on the green chalkboard.
- **One-big-lecture mode & chat tuning (`a1a616a`):** Added single comprehensive lecture generation from full slide decks and tightened chat voice/memory rules.
- **Net-san living stillness & mood system (`911362d`, `d2fc932`):** Added subtle ambient stillness/poses, emotional momentum across turns, a floating hover/peek mood pill beside Net-san, and mood-aware chat replies and greetings.
