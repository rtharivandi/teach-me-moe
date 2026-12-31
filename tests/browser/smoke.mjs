/* smoke.mjs — opens every page of the app in headless Chrome and uses the main features, against
   tests/browser/server.py (the real app with the fake model and a temporary memory folder).
   Fails if a check fails or the page logs an error.

     node tests/browser/smoke.mjs            (starts and stops the test server itself)
     SCREENSHOTS=/some/folder node tests/browser/smoke.mjs   (also saves a screenshot per page) */
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openChrome, sleep } from './chrome.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PORT = 8766;
const BASE = `http://127.0.0.1:${PORT}/`;

const results = [];
function check(name, passed, detail = '') {
  results.push({ name, passed: Boolean(passed), detail });
}

async function startServer() {
  const server = spawn(join(ROOT, '.venv/bin/python'), [join(ROOT, 'tests/browser/server.py'), String(PORT)], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  server.stdout.on('data', (chunk) => (output += chunk));
  server.stderr.on('data', (chunk) => (output += chunk));
  for (let attempt = 0; attempt < 120; attempt++) {
    try {
      await fetch(BASE + 'api/library');
      return server;
    } catch {
      await sleep(250);
    }
  }
  server.kill();
  throw new Error('test server did not start:\n' + output);
}

async function run(page) {
  const shot = async (name) => process.env.SCREENSHOTS && page.screenshot(join(process.env.SCREENSHOTS, name + '.png'));
  const text = (selector) => page.evaluate(`(document.querySelector(${JSON.stringify(selector)}) || {}).textContent || ''`);
  const visible = (selector) =>
    page.evaluate(`(() => { const element = document.querySelector(${JSON.stringify(selector)});
      return !!element && !element.hidden && element.getClientRects().length > 0; })()`);
  const click = (selector) => page.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const state = (expression) => page.evaluate(`(async () => { const { state } = await import('/js/state.js'); return ${expression}; })()`);
  const pageErrors = (where) => {
    const errors = page.errors();
    check(`${where}: no errors in the page`, errors.length === 0, errors.join(' | '));
  };

  const waitFor = async (expression, timeoutMs = 15000) => {
    for (let waited = 0; waited < timeoutMs; waited += 250) {
      if (await page.evaluate(expression)) return true;
      await sleep(250);
    }
    return false;
  };

  /* drag `source` onto `target` with real drag events (selectors, or code that finds the elements) */
  const dragOnto = (sourceCode, targetCode) =>
    page.evaluate(`(() => {
      const source = ${sourceCode}, target = ${targetCode};
      if (!source || !target) return false;
      const transfer = new DataTransfer();
      const fire = (node, type) => node.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer }));
      fire(source, 'dragstart'); fire(target, 'dragover'); fire(target, 'drop'); fire(source, 'dragend');
      return true;
    })()`);

  // ---- Home (the first load also waits for the app to finish starting)
  await page.goto(BASE + '#/home', 500);
  check('app starts', await waitFor(`document.querySelectorAll('#hrecent > *').length > 0 && document.getElementById('hgreet').textContent.includes('Mika')`));
  check('home: interrupted preparation shows the next stage',
    await waitFor("document.querySelector('#saved-generations')?.textContent.includes('Add diagrams')"));
  check('home: greets the student by name', (await text('#hgreet')).includes('Mika'), await text('#hgreet'));
  check('home: recent lessons listed', (await page.evaluate(`document.querySelectorAll('#hrecent > *').length`)) > 0);
  await click('.review-more');
  check('home: see all reveals a second missed point', await visible('.review-slip:nth-child(2)'));
  await click('.review-more');
  check('home: missed point links to practice', (await text('.review-slip')).includes('Computes 50%'));
  check('home: revisit card highlights <=3 star lesson', await visible('#hrevisit'));
  await click('#htab-recent');
  check('home: recent lessons tab shows recent cards', await visible('#hrecentwrap'));
  await click('#htab-revisit');
  check('home: Net-san is drawn', (await page.evaluate(`document.getElementById('hsprite').src`)).includes('/sprites/net-san/'));
  /* a line with its own face ("(pouting) Hmph!..." in the test lines), then back to her resting pose */
  const drawingOf = (expression) => page.evaluate(`(async () => (await import('/js/ui.js')).expressionUrl('${expression}'))()`);
  await waitFor(`document.querySelector('#v-home .bubble').textContent.length > 0`, 5000); /* her greeting comes first */
  await click('#hsprite');
  await sleep(400);
  check("home: a line's own face is shown", (await page.evaluate(`document.getElementById('hsprite').src`)).endsWith(await drawingOf('pouting')));
  check('home: the face is not in the words', (await text('#v-home .bubble')).startsWith('Hmph!'), await text('#v-home .bubble'));
  const expectedResting = await page.evaluate(`(async () => (await import('/js/ui.js')).restingExpression())()`);
  check('home: she settles back to her resting pose', await waitFor(`document.getElementById('hsprite').src.endsWith(${JSON.stringify(await drawingOf(expectedResting))})`, 12000));
  const sleepyCheck = await page.evaluate(`(async () => {
    const ui = await import('/js/ui.js');
    const settings = await import('/js/settings.js');
    const nightOk =
      !ui.isLateNight(new Date(2026, 0, 1, 21, 59)) &&
      ui.isLateNight(new Date(2026, 0, 1, 22, 0)) &&
      ui.isLateNight(new Date(2026, 0, 1, 3, 30)) &&
      !ui.isLateNight(new Date(2026, 0, 1, 5, 0));
    const saved = { ...settings.pomodoroState };
    settings.pomodoroState.running = true;
    settings.pomodoroState.mode = 'break';
    const breakIsSleepy = ui.restingExpression() === 'sleepy';
    ui.settleToResting(true);
    const restedOnSleepy = document.getElementById('hsprite').src.endsWith('/sprites/net-san/sleepy.webp');
    document.querySelectorAll('.bubble').forEach((el) => el.classList.remove('show'));
    const fidgetStarted = ui.triggerSleepyFidget(true);
    await new Promise((resolve) => setTimeout(resolve, 120));
    const fidgetSrc = document.getElementById('hsprite').src;
    const fidgetFrameOk = fidgetSrc.endsWith('/sprites/net-san/sleepy_rubbing_eyes.webp') || fidgetSrc.endsWith('/sprites/net-san/yawning.webp');
    const fidgetSilent = !document.querySelector('#v-home .bubble.show');
    Object.assign(settings.pomodoroState, saved);
    ui.settleToResting(true);
    return { nightOk, breakIsSleepy, restedOnSleepy, fidgetStarted, fidgetFrameOk, fidgetSilent };
  })()`);
  check('sleepy: 22:00-05:00 night window is detected accurately', sleepyCheck.nightOk);
  check('sleepy: rests calmly on sleepy.webp during night/break', sleepyCheck.breakIsSleepy && sleepyCheck.restedOnSleepy);
  check('sleepy: silent fidget plays rubbing-eyes or yawning with no bubble', sleepyCheck.fidgetStarted && sleepyCheck.fidgetFrameOk && sleepyCheck.fidgetSilent);
  check('library rail: subject shown', (await text('aside')).includes('Physics'));
  check('library rail: subject starts with auto-picked atom icon', (await page.evaluate(`document.querySelector('.subj-pill .dot')?.dataset.subjectIcon`)) === 'atom');
  await click('.subj-pill .dot');
  check('library rail: clicking subject badge opens 12-icon picker', (await page.evaluate(`document.querySelectorAll('.icon-picker .icon-picker-opt').length`)) === 12);
  await click('.icon-picker .icon-picker-opt[data-subject-icon="computer"]');
  check('library rail: choosing a subject icon saves and updates the badge', await waitFor(`document.querySelector('.subj-pill .dot')?.dataset.subjectIcon === 'computer' && !document.querySelector('.icon-picker')`, 4000));
  await click('.subj-pill .dot');
  await click('.icon-picker .icon-picker-opt[data-subject-icon="atom"]');
  await waitFor(`document.querySelector('.subj-pill .dot')?.dataset.subjectIcon === 'atom'`, 4000);
  await click('#railhide');
  check('library rail: desktop sidebar collapses to slim strip', await waitFor(`document.body.classList.contains('rail-collapsed') && document.querySelector('main > aside').getBoundingClientRect().width < 70`, 2000));
  check('library: collapsed subject has a name and a colour', await page.evaluate(`(() => {
    const tab = document.querySelector('#subject-tabs button');
    return tab.getAttribute('aria-label') === 'Physics' && !!tab.style.backgroundColor;
  })()`));
  await click('#quick-organise');
  check('library: organiser opens from the narrow strip', await visible('#library-book .drawer-scroll'));
  await click('#book-close');
  await waitFor("document.querySelector('aside #hist')");
  await click('#subject-tabs button');
  check('library: subject shortcut expands to its chapters', await visible('aside .chap-nav-item'));
  await click('#railhide');
  await click('#railtoggle');
  check('library rail: desktop sidebar expands back', await waitFor(`!document.body.classList.contains('rail-collapsed') && document.querySelector('main > aside').getBoundingClientRect().width > 200`, 2000));
  await click('#libsorttoggle');
  await page.evaluate(`(() => { const select = document.getElementById('libsort'); select.value = 'score-asc'; select.dispatchEvent(new Event('change')); })()`);
  check('library rail: sort selector updates hint', (await text('#libhint')).includes('Lowest score first'));
  await page.evaluate(`(() => { const select = document.getElementById('libsort'); select.value = 'custom'; select.dispatchEvent(new Event('change')); })()`);
  await click('#libsorttoggle');
  await click('#hist .subj-pill');
  check('library: subject index has a creation action', (await text('#hist .chap-nav-add')).includes('New subject'));
  await click('#hist .subj-pill');
  const classroomWidth = await page.evaluate("document.querySelector('#v-home').clientWidth");
  await click('#hist .chap-nav-item');
  check('library: lessons replace the chapter list in place', await visible('aside .compact-lesson') && !(await visible('#hist')));
  check('library: no width change on Home', classroomWidth === await page.evaluate("document.querySelector('#v-home').clientWidth"));
  // Force overflow even with the tiny sandbox chapter.
  await page.evaluate(`(() => {
    const styles = document.createElement('style');
    styles.id = 'scroll-test';
    styles.textContent = 'aside .drawer-scroll {max-height: 48px} aside .compact-lesson {min-height: 240px}';
    document.head.append(styles);
    document.querySelector('aside .drawer-scroll').scrollTop = 80;
  })()`);
  await click('#organise');
  check('notebook: chapters and lessons together with flags and notes',
    await visible('#library-book .chap-nav-item') && await visible('#library-book .lecture-flag svg') && await visible('#library-book .drawer-mini-notes'));
  await click('#book-close');
  check('notebook: closes to the same chapter', await waitFor("document.querySelector('aside .compact-lesson')"));
  check('notebook: restores the sidebar scroll position',
    await page.evaluate("document.querySelector('aside .drawer-scroll').scrollTop === 80"));
  await page.evaluate("document.getElementById('scroll-test').remove()");
  await page.evaluate(`(() => {
    const title = document.querySelector('#chapter-drawer .lecture-card-title');
    title.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
  })()`);
  check('library drawer: double-clicking lesson title opens inline editor', await waitFor(`!!document.querySelector('#chapter-drawer .lecture-card .rename-input')`, 2000));
  await page.evaluate(`(() => {
    const input = document.querySelector('#chapter-drawer .lecture-card .rename-input');
    input.value = 'Heat Engines: Hot & Cold Reservoirs';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  })()`);
  // The drawer updates optimistically. Wait for the saved list before opening another inline editor.
  const savedTitle = (title) => waitFor(`import('/js/state.js').then(({state}) =>
    state.sessions.some((session) => session.title === ${JSON.stringify(title)}))`, 4000);
  check('library drawer: renaming lesson persists new title', await savedTitle('Heat Engines: Hot & Cold Reservoirs'));
  await page.evaluate(`(() => {
    const title = document.querySelector('#chapter-drawer .lecture-card-title');
    title.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
  })()`);
  await waitFor(`!!document.querySelector('#chapter-drawer .lecture-card .rename-input')`, 2000);
  await page.evaluate(`(() => {
    const input = document.querySelector('#chapter-drawer .lecture-card .rename-input');
    input.value = 'Hot Reservoir, Cold Reservoir';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  })()`);
  await savedTitle('Hot Reservoir, Cold Reservoir');
  await click('#chapter-drawer .drawer-close');
  await page.evaluate(`(() => { const input = document.getElementById('libfilter'); input.value = 'Aiko steam'; input.dispatchEvent(new Event('input')); })()`);
  check('library drawer: deep search finds text inside a lesson body', await waitFor(`document.querySelectorAll('#chapter-drawer .matchsnip mark').length > 0`, 4000));
  await click('#libfilterclear');
  check('library: clearing deep search restores chapter list', await visible('#hist .chap-nav-item'));
  await sleep(200);
  await shot('home');
  pageErrors('home');

  await click('.review-slip');
  check('home: focused practice opens', await waitFor("document.querySelector('.practice-slip:not([hidden]) textarea')"));
  await click('#fback');
  await page.goto(BASE + '#/home', 500);
  // ---- Lesson
  const lessonId = await page.evaluate(`fetch('/api/sessions').then((r) => r.json()).then((list) => list.find((s) => s.kind === 'lesson').id)`);
  await page.goto(BASE + '#/lesson/' + lessonId, 3000);
  check('lesson: board has content', (await page.evaluate(`document.getElementById('board').children.length`)) > 0);
  await click('#board .pin-step');
  check('lesson: chalk number matches the line', (await text('#linenumber')).includes('01'));
  await click('#board .read-line');
  check('lesson: line preview keeps board in place', (await text('#linetext')).includes('Aiko') && await state('state.stepIndex === 0'));
  await click('#linepreview button');
  check('lesson: dialogue typed', (await text('#dlg')).length > 0);
  check('lesson: the pages she looked up are listed', await waitFor(`!document.getElementById('sources').hidden && document.querySelectorAll('#sources a').length > 0`));
  await click('#sources summary');
  check('lesson: the list opens', await visible('#sources .sourcelist'));
  await shot('lesson-sources');
  await click('#sources summary');
  const pictureStep = await state(`state.steps.findIndex((step) => step.format === 'image')`);
  await page.evaluate(`(async () => { const L = await import('/js/lesson.js'); L.show(${pictureStep}, false); })()`);
  await sleep(300);
  check('lesson: a real picture is pinned on the board', (await page.evaluate(`(document.querySelector('#board .photo img') || {}).src || ''`)).startsWith('https://upload.wikimedia.org/'));
  check('lesson: its author and licence are credited', (await text('#board .photo figcaption')).includes('Public domain'), await text('#board .photo figcaption'));
  // Simulate a late picture resize after scrolling up to reread the earlier line.
  await page.evaluate("document.querySelector('#board .photo img').style.cssText = 'min-height:1300px'");
  await sleep(250);
  await page.evaluate("document.querySelector('#board').scrollTop = 0");
  await sleep(250);
  await page.evaluate("document.querySelector('#board .photo img').style.minHeight = '1500px'");
  await sleep(250);
  check('board: late picture keeps the reading position', await visible('#boardjump') && await page.evaluate("document.querySelector('#board').scrollTop === 0"));
  await click('#boardjump');
  check('board: jump returns to latest chalk', await page.evaluate("document.querySelector('#board').scrollTop > 0"));
  const svgStep = await state(`state.steps.findIndex((step) => step.format === 'svg')`);
  await page.evaluate(`(async () => { const L = await import('/js/lesson.js'); L.show(${svgStep}, false); })()`);
  await sleep(250);
  check('lesson: SVG figure shows Redraw button', await visible('#board .svg-redraw'));
  check('lesson: subway map drawn', (await page.evaluate(`document.querySelectorAll('#subway circle').length`)) >= 5);
  await page.evaluate(`(async () => { const L = await import('/js/lesson.js'); L.show(0, false); })()`);
  await sleep(300);
  for (let press = 0; press < 6 && !(await visible('#qcard')); press++) {
    await click('#next');
    await sleep(700);
  }
  check('lesson: a question card appears', await visible('#qcard'));
  const answerIndex = await state(`state.steps[state.stepIndex].question.answer`);
  const optionCount = await state(`state.steps[state.stepIndex].question.options.length`);
  await click(`#qopts button:nth-child(${((answerIndex + 1) % optionCount) + 1})`);
  await sleep(400);
  check('lesson: a wrong pick gives a hint', (await text('#qfeed')).length > 0, await text('#qfeed'));
  await click(`#qopts button:nth-child(${answerIndex + 1})`);
  await sleep(400);
  check('lesson: the right pick unlocks Next', !(await page.evaluate(`document.getElementById('next').disabled`)));
  check('lesson: raised-hand branch present', (await state(`state.steps.filter((step) => step._detour).length`)) > 0);
  await shot('lesson');
  pageErrors('lesson');

  // ---- Raise a hand
  await page.evaluate(`document.getElementById('q').value = 'What is a reservoir?'; document.getElementById('askf').requestSubmit()`);
  await sleep(2500);
  check('raise hand: answer shown as a detour', await visible('#qabadge'));
  const boardItemsOfThisAnswer = `state.steps.filter((step, index) => index <= state.stepIndex
    && step._detourId === state.steps[state.stepIndex]._detourId && (step.body || step.engine)).length`;
  check('raise hand: the answer gets its own board',
    (await page.evaluate(`document.querySelectorAll('#board > .item').length`)) === (await state(boardItemsOfThisAnswer)));
  const firstAnswerStepId = await state(`state.steps[state.stepIndex]._id`);
  await page.evaluate(`document.getElementById('q').value = 'And why is it hot?'; document.getElementById('askf').requestSubmit()`);
  await sleep(2500);
  check('raise hand: a question inside an answer branches off that answer',
    (await state(`state.steps[state.stepIndex]._after`)) === firstAnswerStepId && (await state(`state.steps[state.stepIndex]._depth`)) === 2);
  check('raise hand: the map draws it on a lower row',
    await page.evaluate(`Math.max(...[...document.querySelectorAll('#subway circle.qa')].map((circle) => +circle.getAttribute('cy'))) > 31`));
  check('raise hand: its own board again',
    (await page.evaluate(`document.querySelectorAll('#board > .item').length`)) === (await state(boardItemsOfThisAnswer)));
  /* the first answer has one step, already seen: Back continues the lesson after it */
  check('raise hand: Back names where it goes', (await text('#rejoin')).includes('the lesson'), await text('#rejoin'));
  await click('#qabadge');
  check('questions: nested question is marked', (await text('#questionrows [aria-current]')).includes('And why is it hot?'));
  await click('#questionlist form button');
  await page.goto(BASE + '#/home', 500);
  check('home: resume names the question', (await text('#tcont')).includes('And why is it hot?'));
  await click('#tcont');
  await sleep(900);
  check('home: bookmark opens the nested answer', await state('state.steps[state.stepIndex]._depth === 2'));
  await shot('lesson-nested');
  await click('#rejoin');
  await sleep(400);
  check('raise hand: Back continues after the first answer', (await state(`state.steps.findIndex((step) => step._id === '${firstAnswerStepId}') < state.stepIndex && !state.steps[state.stepIndex]._detour`)));
  check('map: answers you are not in are folded into bubbles', (await page.evaluate(`document.querySelectorAll('#subway circle.folded').length`)) > 0);
  await page.evaluate(`(async () => { const L = await import('/js/lesson.js'); L.show(0, false); })()`);
  await sleep(300);
  check('map: steps seen after the current one stay open', (await page.evaluate(`document.querySelectorAll('#subway circle.dot.done:not(.folded):not(.here)').length`)) > 1);
  const anchorOfFirstAnswer = await state(`state.steps.findIndex((step) => step._id === state.steps.find((answer) => answer._id === '${firstAnswerStepId}')._after)`);
  await page.evaluate(`(async () => { const L = await import('/js/lesson.js'); L.show(${anchorOfFirstAnswer}, false); })()`);
  await sleep(300);
  await click('#next');
  await sleep(300);
  check('lesson: Next plays the lesson, not the answers', !(await state(`state.steps[state.stepIndex]._detour`)));
  await page.evaluate(`document.querySelector('#subway circle.folded').dispatchEvent(new MouseEvent('click'))`);
  await sleep(300);
  check('map: a bubble opens its answer', await state(`state.steps[state.stepIndex]._detour === true`));
  pageErrors('raise hand');

  // ---- Final question
  await page.evaluate(`(async () => { const F = await import('/js/final-question.js'); await F.openFinal(false); })()`);
  await sleep(1200);
  check('final: question card open', await visible('#fcard'));
  await page.evaluate(`(async () => { const F = await import('/js/final-question.js'); await F.openFinal(true); })()`);
  await sleep(1200);
  check('final: a new question is not answered yet', !(await page.evaluate(`(async () => (await import('/js/final-question.js')).finalAnswered())()`)));
  await page.evaluate(`document.querySelector('#fin').value = 'My unfinished answer';
    document.querySelector('#fin').dispatchEvent(new Event('input'))`);
  await page.evaluate(`document.getElementById('q').value = 'What counts as a reservoir?'; document.getElementById('askf').requestSubmit()`);
  await sleep(2500);
  check('final: a question asked from it leads back to it', (await text('#rejoin')).includes('final question'), await text('#rejoin'));
  await page.evaluate(`document.getElementById('q').value = 'And what if it cools?';
    document.getElementById('askf').requestSubmit()`);
  check('final: a nested detour remembers its destination', await waitFor("document.querySelector('#questionrows') && document.querySelector('#q').value === '' && document.querySelector('#rejoin').textContent.includes('final question')"));
  await click('#rejoin');
  check('final: back at the final question', await waitFor(`document.getElementById('fcard').classList.contains('show') && !document.getElementById('fin').disabled`, 5000));
  check('final: draft survives the detour', await page.evaluate("document.querySelector('#fin').value === 'My unfinished answer'"));
  await page.evaluate(`document.getElementById('fin').value = 'The Carnot limit is 50%, so 60% is impossible.'`);
  await click('#fsubmit');
  await sleep(2500);
  check('final: answer graded', (await text('#fres')).length > 0, (await text('#fres')).slice(0, 80));
  const scoreBeforePractice = await state('state.bestScore');
  await click('#fres .try-point');
  await page.evaluate(`document.querySelector('.practice-slip:not([hidden]) textarea').value = 'Half means 50 percent.'`);
  await click('.practice-slip:not([hidden]) .check-point');
  check('final: one-point practice leaves score intact',
    await waitFor("document.querySelector('.practice-status').textContent.includes('Got it')") && await state('state.bestScore') === scoreBeforePractice);
  await click('#fres .fcard-btn');
  check('final: missed points can be turned into flashcards', await waitFor(`document.querySelector('#fres .fcard-msg').textContent.includes('Added') || document.querySelector('#fres .fcard-msg').textContent.includes('Already saved')`, 5000));
  await shot('final');
  await page.evaluate(`document.querySelector('#subway circle.dot.done:not(.qa)').dispatchEvent(new MouseEvent('click'))`);
  await sleep(300);
  check('final: clicking a subway dot closes final question and jumps to lesson', !(await visible('#fcard')) && !(await state(`state.finalOpen`)) && (await state(`state.stepIndex === 0`)));
  pageErrors('final');

  // ---- Library: drag a lesson onto another concept in the two-page organiser
  await page.evaluate(`(async () => {
    const tree = await fetch('/api/library').then((r) => r.json());
    await fetch('/api/library/concepts', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Cooling', chapter_id: tree.subjects[0].chapters[0].id }) });
    (await import('/js/library.js')).loadLibrary();
  })()`);
  await sleep(1200);
  if (!(await page.evaluate(`document.body.classList.contains('drawer-open')`))) {
    await click('#hist .chap-nav-item');
    await sleep(300);
  }
  await click('#organise');
  check('notebook: organiser keeps lesson step', await state('state.stepIndex === 0') && await visible('#book-tabs button'));
  const dragged = await dragOnto(
    `document.querySelector('#chapter-drawer .lecture-card[draggable=true]')`,
    `[...document.querySelectorAll('#chapter-drawer .drawer-concept-head')].find((head) => head.textContent.includes('Cooling'))`,
  );
  await sleep(1500);
  const movedLesson = await page.evaluate(`fetch('/api/library').then((r) => r.json()).then((tree) =>
    tree.subjects[0].chapters[0].concepts.find((concept) => concept.name === 'Cooling').lessons.length)`);
  check('library: dragging a lesson onto a concept moves it', dragged && movedLesson === 1, `dragged=${dragged}, lessons in Cooling=${movedLesson}`);
  await click('#book-close');
  await waitFor("document.querySelector('aside #hist')");
  pageErrors('library drag and drop');

  // ---- Notes
  const firstChapter = await page.evaluate(`fetch('/api/library').then((r) => r.json()).then((tree) => ({
    chapterId: tree.subjects[0].chapters[0].id,
    conceptId: tree.subjects[0].chapters[0].concepts[0].id,
  }))`);
  await page.goto(BASE + '#/notes/' + firstChapter.chapterId + '/' + firstChapter.conceptId, 2500);
  check('notes: pin survives leaving the lesson', await visible('.note-pin'));
  check('notes: notes rendered', (await text('#v-notes')).includes('The big idea'));
  check('notes: jumping to a concept keeps header pinned at top of viewport', await page.evaluate(`(() => {
    const header = document.querySelector('header');
    return document.body.scrollTop === 0 && document.documentElement.scrollTop === 0 && header && header.getBoundingClientRect().top >= 0;
  })()`));
  await click('#ncards');
  check('notes: Make cards adds flashcards from chapters', await waitFor(`!document.getElementById('ncardsmsg').hidden`, 5000));
  await shot('notes');
  await click('.note-pin');
  await sleep(1000);
  check('notes: pin opens the saved board and line', await state("state.view === 'lesson' && state.stepIndex === 0"));
  await page.goto(BASE + '#/notes/' + firstChapter.chapterId + '/' + firstChapter.conceptId, 800);
  pageErrors('notes');

  // ---- Slides, Engines
  await page.goto(BASE + '#/slides', 1500);
  check('slides: drop zone shown', await visible('#sdrop'));
  await click('#sdropmode button[data-mode=single]');
  check('slides: drop zone mode toggle switches to one big lecture', (await text('#sdropstep3')).includes('one big lecture'));
  await click('#sdropmode button[data-mode=split]');
  const deck = '<section><h1>Lecture 4: Entropy</h1></section><section><h2>4.1 Entropy</h2><p>Microstates.</p></section><section><h2>4.1 Second law</h2><p>ΔS ≥ 0.</p></section>';
  await page.evaluate(`(() => { const transfer = new DataTransfer();
    transfer.items.add(new File([${JSON.stringify(deck)}], 'entropy.html', { type: 'text/html' }));
    const input = document.getElementById('sfile'); input.files = transfer.files; input.dispatchEvent(new Event('change')); })()`);
  check('slides: Net-san plans the deck', await waitFor(`document.querySelectorAll('#splan .sconcept').length > 0`, 20000));
  await click('#sreviewmode button[data-mode=single]');
  await sleep(200);
  check('slides: review toggle combines into one big lecture',
    (await page.evaluate(`document.querySelectorAll('#splan .sconcept.swhole').length`)) === 1 &&
    (await text('#sapprove')).includes('1 big lecture'));
  await click('#sreviewmode button[data-mode=split]');
  await sleep(200);
  await page.evaluate(`document.querySelector('#splan .sconcept .shandle').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`);
  const planDragged = await dragOnto(`document.querySelector('#splan .sconcept')`, `document.querySelector('#splan .schaphead')`);
  await sleep(400);
  check('slides: dragging inside the plan works', planDragged && (await page.evaluate(`document.querySelectorAll('#splan .sconcept').length`)) === 1);
  await shot('slides-plan');
  pageErrors('slides');
  await page.goto(BASE + '#/engines', 2500);
  check('engines: gallery shows an engine', (await page.evaluate(`document.querySelectorAll('#elist iframe').length`)) > 0);
  const engineSandboxCheck = await page.evaluate(`(async () => {
    const { mountEngine } = await import('/js/engines.js');
    const host = document.createElement('div');
    document.body.appendChild(host);
    let met = false;
    await mountEngine(host, 'carnot-limit', { cold: 120 }, {
      challenge: { check: 'state.efficiency >= 0.75' },
      onChallengeMet: () => { met = true; },
    });
    for (let tick = 0; tick < 30 && !met; tick++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const frameCspHasNoEval = !(host.querySelector('iframe')?.srcdoc || '').includes('unsafe-eval');
    host.remove();
    return { met, frameCspHasNoEval };
  })()`);
  check('engines: safe challenge evaluator fires challenge-met without unsafe-eval', engineSandboxCheck.met && engineSandboxCheck.frameCspHasNoEval);
  await shot('engines');
  pageErrors('engines');


  // ---- Chat
  await page.goto(BASE + '#/chat', 1500);
  const messagesBefore = await page.evaluate(`document.querySelectorAll('#clog .msg').length`);
  await page.evaluate(`document.getElementById('cin').value = 'Hello again!'; document.getElementById('cform').requestSubmit()`);
  await sleep(2000);
  check('chat: Net-san replies', (await page.evaluate(`document.querySelectorAll('#clog .msg').length`)) >= messagesBefore + 2);
  check('chat: a picture she showed is under her reply', (await page.evaluate(`document.querySelectorAll('#clog .photo img').length`)) > 0);
  check('chat: the pages she checked are linked', (await page.evaluate(`document.querySelectorAll('#clog .csources a[target=_blank]').length`)) > 0);
  check('chat: avatar shown', (await page.evaluate(`(document.querySelector('#clog .msg .av') || {}).src || ''`)).includes('avatar'));
  await shot('chat');
  pageErrors('chat');

  // ---- Cards
  await page.goto(BASE + '#/cards', 2000);
  check('cards: deck listed', (await text('#kdecks')).includes('heat'));
  await page.evaluate(`[...document.querySelectorAll('#v-cards button')].find((button) => button.textContent.trim() === 'Study').click()`);
  await sleep(1200);
  check('cards: a card is shown', await visible('#kcard'));
  check('cards: study column has no horizontal scrollbar', await page.evaluate(`(() => {
    const main = document.querySelector('#v-cards .kmain');
    return main && main.scrollWidth <= main.clientWidth;
  })()`));
  await click('#kflip');
  await sleep(500);
  check('cards: flipping shows the rating', await visible('#krate'));
  await click('#kquick');
  await sleep(1500);
  check('cards: quick explain answers', (await text('#knote')).length > 0);
  const quietBefore = await text('#kquiet');
  await click('#kquiet');
  await sleep(300);
  check('cards: focus button toggles', (await text('#kquiet')) !== quietBefore);
  await click('#kquiet');
  await click('#kperform');
  await sleep(1500);
  check('cards: a skit starts on request', await page.evaluate(`(async () => (await import('/js/state.js')).hooks.skit.busy())()`));
  await shot('cards');
  pageErrors('cards');

  // ---- Settings and the pomodoro
  await page.goto(BASE + '#/settings', 1500);
  check('settings: name field filled', (await page.evaluate(`document.getElementById('sname').value`)) === 'Mika');
  const navLeftBefore = await page.evaluate(`document.querySelector('header nav').getBoundingClientRect().left`);
  await click('#pgo');
  await sleep(600);
  const navLeftAfter = await page.evaluate(`document.querySelector('header nav').getBoundingClientRect().left`);
  check('pomodoro: starts and shows a note', (await page.evaluate(`document.getElementById('pomo').classList.contains('running')`)) && (await text('#pnote')).length > 0);
  check('pomodoro: expanding note does not shift header nav pill', Math.abs(navLeftAfter - navLeftBefore) < 0.5, `before=${navLeftBefore}, after=${navLeftAfter}`);
  await click('#pgo');
  await sleep(300);
  check('pomodoro: pauses', !(await page.evaluate(`document.getElementById('pomo').classList.contains('running')`)));
  check('settings: provider tabs shown', (await page.evaluate(`document.querySelectorAll('#ptabs button').length`)) === 6);
  await page.evaluate(`[...document.querySelectorAll('#ptabs button')].find((tab) => tab.textContent.startsWith('Gemini')).click()`);
  check("settings: Gemini models are listed", await waitFor(`[...document.querySelectorAll('#cmodel option')].some((option) => option.value === 'gemini-test-model')`));
  await page.evaluate(`[...document.querySelectorAll('#ptabs button')].find((tab) => tab.textContent.startsWith('Anthropic')).click()`);
  check("settings: a provider's models are listed", await waitFor(`[...document.querySelectorAll('#cmodel option')].some((option) => option.value === 'anthropic-test-model')`));
  await click('#csave');
  check('settings: save & use switches the provider', await waitFor(`document.getElementById('smsg').textContent.includes('Anthropic')`),
    await text('#smsg'));
  check('settings: looking things up is on', await page.evaluate(`document.getElementById('wsearch').checked`));
  /* the sounds, rendered silently (offline) and measured: [from, to] seconds -> the loudest sample there */
  const loudest = (drawer, seconds, from, to) => page.evaluate(`(async () => {
    const sounds = await import('/js/sounds.js');
    const context = new OfflineAudioContext(1, Math.ceil(44100 * ${seconds}), 44100);
    sounds.${drawer}(context, 0);
    const samples = (await context.startRendering()).getChannelData(0);
    let peak = 0;
    for (let index = Math.floor(${from} * 44100); index < Math.floor(${to} * 44100); index++) peak = Math.max(peak, Math.abs(samples[index]));
    return peak;
  })()`);
  check('sounds: the top buttons have a short click', (await loudest('drawClick', 0.3, 0, 0.05)) > 0.05 && (await loudest('drawClick', 0.3, 0.1, 0.3)) < 0.005);
  const bellStrikes = [await loudest('drawBell', 2.6, 0, 0.03), await loudest('drawBell', 2.6, 0.34, 0.37), await loudest('drawBell', 2.6, 0.68, 0.71)];
  check('sounds: the pomodoro bell goes CLING-CLING-CLING', bellStrikes.every((peak) => peak > 0.05) && (await loudest('drawBell', 2.6, 2.3, 2.6)) < 0.01, bellStrikes.join(', '));
  check('settings: button clicks can be turned off', await page.evaluate(`document.getElementById('pclicks').checked`));
  check('sounds: voice barks play when enabled and mute when turned off', await page.evaluate(`(async () => {
    const sounds = await import('/js/sounds.js');
    await sounds.loadVoices();
    const playedOn = sounds.playVoice('happy', { force: true });
    const toggle = document.getElementById('pvoice');
    toggle.checked = false;
    toggle.dispatchEvent(new Event('change'));
    const playedOff = sounds.playVoice('happy', { force: true });
    toggle.checked = true;
    toggle.dispatchEvent(new Event('change'));
    const cueChecks =
      sounds.matchVoiceCue('Gets better by the second steep, ne~') === 'ne' &&
      sounds.matchVoiceCue('Much scarier, desho?') === 'desho' &&
      sounds.matchVoiceCue('Yokatta~! You got it!') === 'yokatta' &&
      sounds.matchVoiceCue('Neon (Ne) heads NE on the map.') === '' &&
      sounds.startupGreetingNames(new Date(2026, 0, 1, 8, 0))[0] === 'ohayo' &&
      sounds.startupGreetingNames(new Date(2026, 0, 1, 14, 0))[0] === 'konnichiwa' &&
      sounds.startupGreetingNames(new Date(2026, 0, 1, 22, 0))[0] === 'konbanwa' &&
      sounds.startupGreetingNames(new Date(2026, 0, 1, 2, 0))[0] === 'konbanwa';
    return playedOn === true && playedOff === false && sounds.voiceOn() === true && cueChecks;
  })()`));
  check('settings: study usage readout loads', await waitFor(`!document.getElementById('usagesummary').textContent.includes('Loading')`, 5000));
  await shot('settings');
  pageErrors('settings');

  // ---- FIH mode: 4-frame putting-on animatic -> fish suit -> talks with open mouth -> changes back
  await click('#fih');
  await page.goto(BASE + '#/home', 300);
  check(
    'fih: frame 1 shows slouch + "The fish suit? Again?"',
    await waitFor(
      `document.getElementById('hsprite').src.includes('fih_puton_1') && (document.querySelector('.view.active .bubble') || {}).textContent.includes('The fish suit? Again?')`,
      4000,
    ),
  );
  await shot('fih-puton-1');
  check(
    'fih: frame 2 shows sigh + "Sigh... Fine..."',
    await waitFor(
      `document.getElementById('hsprite').src.includes('fih_puton_2') && (document.querySelector('.view.active .bubble') || {}).textContent.includes('Sigh... Fine...')`,
      4000,
    ),
  );
  await shot('fih-puton-2');
  check('fih: frame 3 pulls the fish head up', await waitFor(`document.getElementById('hsprite').src.includes('fih_puton_3')`, 4000));
  await shot('fih-puton-3');
  check(
    'fih: frame 4 pulls the fish head down while shaking',
    await waitFor(
      `document.getElementById('hsprite').src.includes('fih_puton_4') && document.getElementById('hsprite').classList.contains('fihshake')`,
      4000,
    ),
  );
  await shot('fih-puton-4');
  check(
    'fih: lands in fih_closed with shake cleared',
    await waitFor(
      `document.getElementById('hsprite').src.includes('fih_closed') && !document.getElementById('hsprite').classList.contains('fihshake')`,
      4000,
    ),
  );
  await sleep(600);
  await click('#hsprite'); /* a poke makes her say something */
  check('fih: she talks with the open mouth', await waitFor(`document.getElementById('hsprite').src.includes('fih_open')`, 3000));
  check('fih: and closes it when done', await waitFor(`document.getElementById('hsprite').src.includes('fih_closed')`, 4000));
  await shot('fih-home');
  await page.goto(BASE + '#/settings', 600);
  await click('#fih');
  await page.goto(BASE + '#/home', 300);
  check(
    'fih: taking off starts by shaking fih_closed',
    await waitFor(
      `document.getElementById('hsprite').src.includes('fih_closed') && document.getElementById('hsprite').classList.contains('fihshake')`,
      4000,
    ),
  );
  check(
    'fih: taking off shows frame 4 + "Finally off this thing..."',
    await waitFor(
      `document.getElementById('hsprite').src.includes('fih_puton_4') && (document.querySelector('.view.active .bubble') || {}).textContent.includes('Finally off this thing...')`,
      4000,
    ),
  );
  await shot('fih-takeoff-4');
  check(
    'fih: off again, she returns to normal Net-san',
    await waitFor(
      `document.getElementById('hsprite').src.includes('/sprites/net-san/') && !document.getElementById('hsprite').src.includes('fih_') && !document.getElementById('hsprite').classList.contains('fihshake')`,
      6000,
    ),
  );
  pageErrors('fih');

  const iconState = await page.evaluate(`({
    remaining: document.querySelectorAll('[data-icon]').length,
    rendered: document.querySelectorAll('.uicon svg').length,
  })`);
  check('icons: every static placeholder hydrated into a pastel SVG', iconState.remaining === 0 && iconState.rendered >= 15, `remaining=${iconState.remaining}, rendered=${iconState.rendered}`);

  /* clean() + render.js: tricks that got past it before the security audit (all must be stripped),
     attribute-breakout math placeholders, DOM clobbering, and ordinary drawings that must survive it. */
  const cleaning = await page.evaluate(`(async () => {
    const { clean } = await import('/js/util.js');
    const { markdownToFragment, markdownToHtml } = await import('/js/render.js');
    const tricks = [
      '<a href="java&#9;script:alert(1)">x</a>',
      '<a href="java&#10;script:alert(1)">x</a>',
      '<svg><a><set attributeName="href" to="javascript:alert(1)"/></a></svg>',
      '<svg><a><animate attributeName="href" values="javascript:alert(1)"/></a></svg>',
      '<form action="javascript:alert(1)"><button>x</button></form>',
      '<div><button formaction="javascript:alert(1)">x</button></div>',
      '<base href="https://evil.example/">',
      '<xmp><img src=x onerror=alert(1)></xmp>',
      '<math><mtext><noembed><img src=x onerror=alert(1)></noembed></mtext></math>',
    ];
    const survivors = tricks.filter((html) => /script:|<base|<form|<set|<animate|<xmp|<noembed|<math|onerror/i.test(clean(html).replace(/\\s/g, '')));
    const drawing = clean('<svg><defs><marker id="arrow"><path d="M0,0 L4,2"/></marker></defs><a href="https://en.wikipedia.org/"><circle r="4"><animate attributeName="opacity" values="0;1"/></circle></a></svg>');
    const clobberAttempt = clean('<div id="topic" name="katex"><img src="https://evil.example/pixel.png"><img src="/sprites/stock_characters/aiko.png"></div>');
    const clobberBlocked = !clobberAttempt.includes('id="topic"') && !clobberAttempt.includes('name=') && !clobberAttempt.includes('evil.example') && clobberAttempt.includes('/sprites/stock_characters/aiko.png');

    /* V-02 regression: math delimiters inside an HTML attribute must never break out into live elements */
    const holder = document.createElement('div');
    holder.replaceChildren(markdownToFragment('<p title="\\\\(x\\\\)<img src=x onerror=alert(1)>">Formula $x + 1$ works</p>'));
    const breakoutImgCount = holder.querySelectorAll('img').length;
    const katexRenderedInText = holder.querySelectorAll('.katex').length === 1;
    const stringHtmlSafe = !markdownToHtml('<p title="$x$<b class=escaped>bad</b>">ok</p>').includes('<b class="escaped">');

    return {
      survivors,
      drawingKept: drawing.includes('wikipedia.org') && drawing.includes('<animate') && drawing.includes('opacity') && drawing.includes('id="arrow"'),
      clobberBlocked,
      mathSafe: breakoutImgCount === 0 && katexRenderedInText && stringHtmlSafe,
    };
  })()`);
  check('clean: strips hidden script links, <base>, forms, rawtext/math mXSS tags and href animations', cleaning.survivors.length === 0, cleaning.survivors.join(' | '));
  check('clean: keeps ordinary links, SVG marker ids and animations', cleaning.drawingKept);
  check('clean: blocks DOM-clobbering app ids and external tracking images', cleaning.clobberBlocked);
  check('render: KaTeX renders in text nodes without breaking out of HTML attributes', cleaning.mathSafe);
  const diagramOk = await page.evaluate(`(async () => {
    const diagrams = await import('/js/diagrams.js');
    const host = document.createElement('div');
    diagrams.renderDiagram(host, 'packet', 'Version: 4 | Traffic Class: 8 | Flow Label: 20\\nPayload Length: 16 | Next Header: 8 | Hop Limit: 8');
    const spans = [...host.querySelectorAll('.packet-cell')].map((cell) => cell.style.gridColumn);
    const badHost = document.createElement('div');
    diagrams.renderDiagram(badHost, 'vega-lite', '{broken json');
    const hasFallback = !!badHost.querySelector('.diagram-fallback');
    return spans.join(',') === 'span 4,span 8,span 20,span 16,span 8,span 8' && hasFallback;
  })()`);
  check('diagrams: packet renders exact bit spans and bad JSON falls back cleanly', diagramOk);

  await page.goto(BASE + '#/home', 500);
  await waitFor("document.querySelector('#saved-generations button')?.textContent === 'Resume'");
  await click('#saved-generations button');
  check('home: resume opens the finished lesson',
    await waitFor("location.hash.startsWith('#/lesson/') && !document.body.classList.contains('busy')"));
  check('home: successful recovery clears the checkpoint',
    await waitFor("fetch('/api/generations').then(response => response.json()).then(jobs => jobs.length === 0)"));
  pageErrors('recovery');
}

const server = await startServer();
const page = await openChrome({ width: 1440, height: 900 });
try {
  await run(page);
} catch (error) {
  check('the smoke test itself ran to the end', false, error.message);
} finally {
  await page.close();
  server.kill();
}

const failed = results.filter((result) => !result.passed);
for (const result of results) console.log(`${result.passed ? '✓' : '✗'} ${result.name}${result.passed || !result.detail ? '' : '  —  ' + result.detail}`);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
