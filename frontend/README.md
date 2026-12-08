# frontend/

The UI is plain HTML + CSS + ES modules. **No build step**: the browser loads `js/main.js` as a
module and it imports the rest. Edit a file, refresh. (What each module does, and the flows through
them, are in `../HOW_IT_WORKS.md`, section 9; the rules for changing them in `../AGENTS.md`.)

```
index.html   markup only: every page is a <section class="view" id="v-…">; links the stylesheets and js/main.js
css/         one file per page or concern, loaded in the order listed in index.html
js/          one module per page or concern; each starts with a comment saying what it does
fonts/ icons/   served at /fonts and /icons (Net-san's drawings come from /sprites, see ../sprites);
                fonts/ holds only optional local fonts (see fonts/README.md): the free Mochiy Pop One and
                BIZ UDPGothic come from Google Fonts
```

## CSS — `css/`

| file | holds |
|---|---|
| `tokens.css` | `@font-face` + every `:root` custom property (colours, `--s1…--s8` spacing, radii, elevation, type scale) |
| `base.css` | reset, body background, `button`, `.card`, form controls |
| `layout.css` | app shell: header/logo, nav, `main` grid, library rail, views |
| `components.css` | the pomodoro pill, the `<dialog>`s |
| `home.css` `lesson.css` `notes.css` `slides.css` `engines.css` `chat.css` `cards.css` `settings.css` | one per page |
| `fih.css` | FIH mode: her walk off-screen and back, the fish suit's size |
| `responsive.css` | breakpoints: **must stay last** so its rules beat the ones above |

One declaration per line. New spacing/size values use the tokens instead of raw `rem`/`px`; a
page's tweak goes in that page's file.

## JS — `js/`

| module | responsibility |
|---|---|
| `main.js` | entry point: sparkles, Net-san's drawings and lines, then the first route |
| `router.js` | `#/…` → which view is shown (`setView`, `route`) |
| `state.js` | **the only shared mutable state**: `state` (open lesson, step, view…), `store` (localStorage), `EXAMPLES`, `hooks` |
| `util.js` | `$`, `api`, `post`, `clean`, `nav`, `element` |
| `ui.js` | Net-san (drawing, bubble, dialogue line, her lines, idle chatter, pokes, focus mode), dialogs, busy message |
| `lines.js` | her hand-written lines from `NETSAN_LINES.md` |
| `lesson.js` `board.js` `questions.js` `final-question.js` `test-results.js` `subway.js` `prepare.js` `keywords.js` | the lesson screen |
| `render.js` | Markdown + KaTeX |
| `library.js` `drag-and-drop.js` | the My Library rail |
| `home.js` `notes.js` `slides.js` `gallery.js` `chat.js` `settings.js` | one per page |
| `cards.js` `card-schedule.js` `skits.js` | the Cards page |
| `fih.js` | FIH mode (Settings): Net-san in the fish suit (`sprites/fih/`) |
| `sounds.js` | the click on the top buttons and the pomodoro's CLING-CLING-CLING, made with Web Audio (no files) |
| `engines.js` | engines (interactive pictures) in a sandboxed frame; `engine-host.js` runs *inside* that frame |

### Conventions

**Shared state lives in `state`.** Anything more than one module needs is a property of `state`
in `state.js`; modules import `{ state }` and read/write `state.something`. No bare globals.

**Import cycles are fine if nothing runs early.** Modules only *use* what they import inside
functions and event handlers, never while the modules are still loading, so `lesson.js` and
`questions.js` may import each other. `hooks` (in `state.js`) remains for `ui.js`, which asks
`hooks.locked()`, `hooks.pomodoro()` and `hooks.skit` without importing those modules.

### Adding a page

1. Add `<section class="view" id="v-thing">` markup in `index.html`.
2. Add `css/thing.css` + a `<link>` (before `responsive.css`).
3. Add `js/thing.js` exporting `openThing()`, with its event handlers at module level.
4. Register it in `js/router.js` (`VIEWS` + a branch in `route()`/`setView`).
5. State it shares goes on `state` in `js/state.js`.
6. Add a check to `tests/browser/smoke.mjs`.
