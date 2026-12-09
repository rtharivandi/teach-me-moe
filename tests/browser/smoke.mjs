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
  check('home: greets the student by name', (await text('#hgreet')).includes('Mika'), await text('#hgreet'));
  check('home: recent lessons listed', (await page.evaluate(`document.querySelectorAll('#hrecent > *').length`)) > 0);
  check('home: revisit card highlights <=3 star lesson', await visible('#hrevisit'));
  check('home: Net-san is drawn', (await page.evaluate(`document.getElementById('hsprite').src`)).includes('/sprites/net-san/'));
  /* a line with its own face ("(pouting) Hmph!..." in the test lines), then back to her resting pose */
  const drawingOf = (expression) => page.evaluate(`(async () => (await import('/js/ui.js')).expressionUrl('${expression}'))()`);
  await waitFor(`document.querySelector('#v-home .bubble').textContent.length > 0`, 5000); /* her greeting comes first */
  await click('#hsprite');
  await sleep(400);
  check("home: a line's own face is shown", (await page.evaluate(`document.getElementById('hsprite').src`)).endsWith(await drawingOf('pouting')));
  check('home: the face is not in the words', (await text('#v-home .bubble')).startsWith('Hmph!'), await text('#v-home .bubble'));
  check('home: she settles back to her casual pose', await waitFor(`document.getElementById('hsprite').src.endsWith(${JSON.stringify(await drawingOf('casual'))})`, 12000));
  check('library rail: subject shown', (await text('aside')).includes('Physics'));
  await click('#railhide');
  check('library rail: desktop sidebar collapses to slim strip', await page.evaluate(`document.body.classList.contains('rail-collapsed') && document.querySelector('main > aside').getBoundingClientRect().width < 70`));
  await click('#railtoggle');
  check('library rail: desktop sidebar expands back', await page.evaluate(`!document.body.classList.contains('rail-collapsed') && document.querySelector('main > aside').getBoundingClientRect().width > 200`));
  await page.evaluate(`(() => { const select = document.getElementById('libsort'); select.value = 'score-asc'; select.dispatchEvent(new Event('change')); })()`);
  check('library rail: sort selector updates hint', (await text('#libhint')).includes('Lowest score first'));
  await page.evaluate(`(() => { const select = document.getElementById('libsort'); select.value = 'custom'; select.dispatchEvent(new Event('change')); })()`);
  await page.evaluate(`(() => { const input = document.getElementById('libfilter'); input.value = 'Aiko steam'; input.dispatchEvent(new Event('input')); })()`);
  check('library rail: deep search finds text inside a lesson body', await waitFor(`document.querySelectorAll('#hist .matchsnip mark').length > 0`, 4000));
  await click('#libfilterclear');
  await sleep(200);
  await shot('home');
  pageErrors('home');

  // ---- Lesson
  const lessonId = await page.evaluate(`fetch('/api/sessions').then((r) => r.json()).then((list) => list.find((s) => s.kind === 'lesson').id)`);
  await page.goto(BASE + '#/lesson/' + lessonId, 3000);
  check('lesson: board has content', (await page.evaluate(`document.getElementById('board').children.length`)) > 0);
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
  await page.evaluate(`document.getElementById('q').value = 'What counts as a reservoir?'; document.getElementById('askf').requestSubmit()`);
  await sleep(2500);
  check('final: a question asked from it leads back to it', (await text('#rejoin')).includes('final question'), await text('#rejoin'));
  await click('#rejoin');
  check('final: back at the final question', await waitFor(`document.getElementById('fcard').classList.contains('show') && !document.getElementById('fin').disabled`, 5000));
  await page.evaluate(`document.getElementById('fin').value = 'The Carnot limit is 50%, so 60% is impossible.'`);
  await click('#fsubmit');
  await sleep(2500);
  check('final: answer graded', (await text('#fres')).length > 0, (await text('#fres')).slice(0, 80));
  await click('#fres .fcard-btn');
  check('final: missed points can be turned into flashcards', await waitFor(`document.querySelector('#fres .fcard-msg').textContent.includes('Added') || document.querySelector('#fres .fcard-msg').textContent.includes('Already saved')`, 5000));
  await shot('final');
  pageErrors('final');

  // ---- Library: drag a lesson onto another concept
  await page.evaluate(`(async () => {
    const tree = await fetch('/api/library').then((r) => r.json());
    await fetch('/api/library/concepts', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Cooling', chapter_id: tree.subjects[0].chapters[0].id }) });
    (await import('/js/library.js')).loadLibrary();
  })()`);
  await sleep(1200);
  await page.evaluate(`document.querySelectorAll('#hist details').forEach((folder) => (folder.open = true))`);
  const dragged = await dragOnto(
    `document.querySelector('#hist .hist[draggable=true]')`,
    `[...document.querySelectorAll('#hist summary')].find((summary) => summary.textContent.includes('Cooling'))`,
  );
  await sleep(1500);
  const movedLesson = await page.evaluate(`fetch('/api/library').then((r) => r.json()).then((tree) =>
    tree.subjects[0].chapters[0].concepts.find((concept) => concept.name === 'Cooling').lessons.length)`);
  check('library: dragging a lesson onto a concept moves it', dragged && movedLesson === 1, `dragged=${dragged}, lessons in Cooling=${movedLesson}`);
  pageErrors('library drag and drop');

  // ---- Notes
  const chapterId = await page.evaluate(`fetch('/api/library').then((r) => r.json()).then((tree) => tree.subjects[0].chapters[0].id)`);
  await page.goto(BASE + '#/notes/' + chapterId, 2500);
  check('notes: notes rendered', (await text('#v-notes')).includes('The big idea'));
  await click('#ncards');
  check('notes: Make cards adds flashcards from chapters', await waitFor(`!document.getElementById('ncardsmsg').hidden`, 5000));
  await shot('notes');
  pageErrors('notes');

  // ---- Slides, Engines
  await page.goto(BASE + '#/slides', 1500);
  check('slides: drop zone shown', await visible('#sdrop'));
  const deck = '<section><h1>Lecture 4: Entropy</h1></section><section><h2>4.1 Entropy</h2><p>Microstates.</p></section><section><h2>4.1 Second law</h2><p>ΔS ≥ 0.</p></section>';
  await page.evaluate(`(() => { const transfer = new DataTransfer();
    transfer.items.add(new File([${JSON.stringify(deck)}], 'entropy.html', { type: 'text/html' }));
    const input = document.getElementById('sfile'); input.files = transfer.files; input.dispatchEvent(new Event('change')); })()`);
  check('slides: Net-san plans the deck', await waitFor(`document.querySelectorAll('#splan .sconcept').length > 0`, 20000));
  await page.evaluate(`document.querySelector('#splan .sconcept .shandle').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`);
  const planDragged = await dragOnto(`document.querySelector('#splan .sconcept')`, `document.querySelector('#splan .schaphead')`);
  await sleep(400);
  check('slides: dragging inside the plan works', planDragged && (await page.evaluate(`document.querySelectorAll('#splan .sconcept').length`)) === 1);
  await shot('slides-plan');
  pageErrors('slides');
  await page.goto(BASE + '#/engines', 2500);
  check('engines: gallery shows an engine', (await page.evaluate(`document.querySelectorAll('#elist iframe').length`)) > 0);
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
  await click('#pgo');
  await sleep(600);
  check('pomodoro: starts and shows a note', (await page.evaluate(`document.getElementById('pomo').classList.contains('running')`)) && (await text('#pnote')).length > 0);
  await click('#pgo');
  await sleep(300);
  check('pomodoro: pauses', !(await page.evaluate(`document.getElementById('pomo').classList.contains('running')`)));
  check('settings: provider tabs shown', (await page.evaluate(`document.querySelectorAll('#ptabs button').length`)) === 5);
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
  check('settings: study usage readout loads', await waitFor(`!document.getElementById('usagesummary').textContent.includes('Loading')`, 5000));
  await shot('settings');
  pageErrors('settings');

  // ---- FIH mode: she walks off, comes back as the fish suit, and talks with its open mouth
  await click('#fih');
  await page.goto(BASE + '#/home', 300);
  check('fih: she walks off to change', await waitFor(`document.getElementById('hsprite').classList.contains('walkoff')`, 4000));
  check('fih: she comes back as the fish', await waitFor(`document.getElementById('hsprite').src.includes('fih_')`, 4000));
  await shot('fih-walkin');
  check('fih: she has finished walking in', await waitFor(`!document.getElementById('hsprite').classList.contains('walkin')`, 4000));
  await click('#hsprite'); /* a poke makes her say something */
  check('fih: she talks with the open mouth', await waitFor(`document.getElementById('hsprite').src.includes('fih_open')`, 3000));
  check('fih: and closes it when done', await waitFor(`document.getElementById('hsprite').src.includes('fih_closed')`, 4000));
  await shot('fih-home');
  await page.goto(BASE + '#/settings', 600);
  await click('#fih');
  await page.goto(BASE + '#/home', 300);
  check('fih: off again, she changes back', await waitFor(`document.getElementById('hsprite').src.includes('/sprites/net-san/') && !document.getElementById('hsprite').src.includes('fih_')`, 6000));
  pageErrors('fih');

  /* clean(): tricks that got past it before the December 2026 pentest (all must be stripped),
     and ordinary drawings that must survive it. */
  const cleaning = await page.evaluate(`(async () => {
    const { clean } = await import('/js/util.js');
    const tricks = [
      '<a href="java&#9;script:alert(1)">x</a>',
      '<a href="java&#10;script:alert(1)">x</a>',
      '<svg><a><set attributeName="href" to="javascript:alert(1)"/></a></svg>',
      '<svg><a><animate attributeName="href" values="javascript:alert(1)"/></a></svg>',
      '<form action="javascript:alert(1)"><button>x</button></form>',
      '<div><button formaction="javascript:alert(1)">x</button></div>',
      '<base href="https://evil.example/">',
    ];
    const survivors = tricks.filter((html) => /script:|<base|<form|<set|<animate/i.test(clean(html).replace(/\\s/g, '')));
    const drawing = clean('<svg><a href="https://en.wikipedia.org/"><circle r="4"><animate attributeName="opacity" values="0;1"/></circle></a></svg>');
    return { survivors, drawingKept: drawing.includes('wikipedia.org') && drawing.includes('<animate') && drawing.includes('opacity') };
  })()`);
  check('clean: strips hidden script links, <base>, forms and href animations', cleaning.survivors.length === 0, cleaning.survivors.join(' | '));
  check('clean: keeps ordinary links and animations', cleaning.drawingKept);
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
