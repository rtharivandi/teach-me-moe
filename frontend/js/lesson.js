/* lesson.js — playing a lesson: loading it (with the raised-hand answers in place), showing a step
   (board, question card, typed dialogue, Net-san's expression), moving through it, raising a hand,
   and starting new lessons. The pieces of the screen have their own modules: board.js (the
   blackboard), questions.js (questions and challenges), final-question.js, test-results.js,
   subway.js (the progress map). */
import { clearBoardMemory, paintBoard, welcome } from './board.js';
import { bestFirstAttemptScore, closeFinal, openFinal } from './final-question.js';
import { icon, setLabelWithIcon } from './icons.js';
import { plainDialogue, renderDialogue } from './keywords.js';
import { findLessonFiling, loadLibrary, revealLesson, setLessonDeletedHandler } from './library.js';
import { startPreparing, stopPreparing, updatePreparing } from './prepare.js';
import { updateQuestionList } from './question-list.js';
import { locked, renderQuestion, shakeQuestionCard } from './questions.js';
import { playVoice } from './sounds.js';
import { state, store } from './state.js';
import { pageLabel, renderSubway } from './subway.js';
import { closeTestResults, openTestResults } from './test-results.js';
import { bubbleLine, say, setBusy, setSprite, showMessage } from './ui.js';
import { $, api, element, nav, post, postStream, sourceLinks } from './util.js';

const TYPING_MS_PER_CHARACTER = 28;
const FIRST_HAND_LINE_CHANCE = 0.4; /* her "first raised hand" line: not every lesson, so it never becomes a routine */
const LATE_NIGHT_HOURS = [1, 2, 3, 4];
const FINAL_QUESTION = 'final'; /* a destination of Next / Back-out: the lesson's final question card */

/* ---------- the buttons under the board ---------- */
export function updateNav() {
  const isLocked = locked();
  const ahead = state.stepIndex < 0 ? -1 : nextIndex(state.stepIndex);
  const atEnd = ahead === -1 || ahead === FINAL_QUESTION;
  $('back').disabled = state.stepIndex < 0 || previousIndex(state.stepIndex) < 0 || state.finalOpen;
  $('next').disabled = state.stepIndex < 0 || state.finalOpen;
  $('next').classList.toggle('locked', isLocked);
  if (isLocked) {
    setLabelWithIcon($('next'), 'lock', state.steps[state.stepIndex].challenge ? 'Solve it first' : 'Answer first');
  } else if (atEnd) {
    $('next').textContent = 'Final question ✎' + (state.bestScore ? ` (best ${state.bestScore}/5)` : '');
  } else {
    $('next').textContent = 'Next ▶';
  }
  $('ask').disabled = state.loading || state.stepIndex < 0;
  $('first').disabled = state.stepIndex <= 0 || state.finalOpen;
  const current = state.steps[state.stepIndex];
  $('rejoin').hidden = !(current && current._detour) || state.finalOpen;
  if (current && current._detour) $('rejoin').textContent = wayOutLabel(wayOut(state.stepIndex));
  $('prog').textContent = state.stepIndex < 0 ? '' : pageLabel(state.steps, state.stepIndex);
  drawSubway();
}

/* ---------- the lesson map ---------- */
/* Every step seen stays open on the map (also ones after the current step); the rest stay locked,
   so the map can never skip a question that has not been answered. */
function markVisited(step) {
  if (state.visited.has(step._id)) return;
  state.visited.add(step._id);
  store.set('seen:' + state.sessionId, [...state.visited]);
}
/* Lessons from before the visited list remembered only the furthest step: everything up to it was seen. */
function loadVisited(record) {
  state.visited = new Set(store.get('seen:' + record.id, []));
  const furthestIndex = state.steps.findIndex((step) => step._id === store.get('far:' + record.id, null));
  state.steps.slice(0, furthestIndex + 1).forEach((step) => state.visited.add(step._id));
}
function drawSubway() {
  const isVisited = (index) => state.visited.has(state.steps[index]._id);
  renderSubway($('subway'), state.steps, state.stepIndex, isVisited, (index) => {
    if (state.finalOpen) closeFinal({ restoreStep: false });
    if (state.testResultsOpen) closeTestResults();
    show(index);
  });
}
window.addEventListener('resize', () => {
  if (state.view === 'lesson' && state.stepIndex >= 0) drawSubway();
});
$('first').onclick = () => {
  if (!state.finalOpen) show(0);
};

/* ---------- moving: the lesson's own steps, and the raised-hand answers ----------
   Every step is on a line: the lesson's, or one answer's. Next and Back stay on the current line,
   so going through the lesson again plays its pages, not the answers (the map opens those). At
   the end of an answer, Next leads back out of it (wayOut). */
const lineOf = (step) => step._detourId || '';
const anchorOf = (index) => state.steps.findIndex((step) => step._id === state.steps[index]._after);

function nextOnLine(index) {
  const line = lineOf(state.steps[index]);
  for (let candidate = index + 1; candidate < state.steps.length; candidate++) {
    if (lineOf(state.steps[candidate]) === line) return candidate;
  }
  return -1;
}
function previousOnLine(index) {
  const line = lineOf(state.steps[index]);
  for (let candidate = index - 1; candidate >= 0; candidate--) {
    if (lineOf(state.steps[candidate]) === line) return candidate;
  }
  return -1;
}

/* Where Next goes from step `index`: a step index, FINAL_QUESTION, or -1 at the end of the lesson. */
function nextIndex(index) {
  const following = nextOnLine(index);
  if (following >= 0 || !state.steps[index]._detour) return following;
  return wayOut(index);
}
/* Where Back goes: the previous step on the line; from an answer's first step, where the hand went up. */
function previousIndex(index) {
  const before = previousOnLine(index);
  if (before >= 0 || !state.steps[index]._detour) return before;
  return anchorOf(index);
}
/* Leaving the answer that step `index` is in: back to an unanswered final question it was asked
   from, back to the step where the hand went up if that question card is still unanswered, else on
   to the step after it (which, from an answer inside an answer, can lead out of that one too). */
function wayOut(index) {
  if (state.steps[index]._fromFinal) return FINAL_QUESTION;
  const anchorIndex = anchorOf(index);
  if (anchorIndex < 0) return -1;
  const anchor = state.steps[anchorIndex];
  if ((anchor.question || anchor.challenge) && !state.solved.has(anchor._id)) return anchorIndex;
  const after = nextIndex(anchorIndex);
  return after === -1 ? anchorIndex : after;
}
function wayOutLabel(destination) {
  if (destination === FINAL_QUESTION) return '↩ Back to the final question';
  const step = state.steps[destination];
  if (!step) return '↩ Back to the lesson';
  const isEarlier = destination < state.stepIndex; /* where the hand went up, not a new card ahead */
  if (isEarlier && (step.question || step.challenge) && !state.solved.has(step._id)) return '↩ Back to the question';
  return step._detour ? '↩ Back to the earlier answer' : '↩ Back to the lesson';
}
function go(destination) {
  if (destination === FINAL_QUESTION) {
    // The branch that started at a final can be several raised hands above this answer.
    let origin = state.stepIndex;
    while (origin >= 0 && !state.steps[origin]._fromFinal) origin = anchorOf(origin);
    openFinal(false, state.steps[origin]?._fromFinal);
  } else if (destination >= 0) {
    show(destination);
  }
}
$('rejoin').onclick = () => {
  if (!state.finalOpen) go(wayOut(state.stepIndex));
};

/* ---------- playback ---------- */
export function show(index, animate = true) {
  if (index < 0 || index >= state.steps.length) return;
  state.stepIndex = index;
  const step = state.steps[index];
  $('ptitle').textContent = step._detour ? (step._pageTitle || '').replace(/^Q&A: /, '') : step._pageTitle || '';
  markVisited(step);
  updateQuestionList(show, () => {
    const destination = wayOut(state.stepIndex);
    const target = state.steps[destination];
    if (!target) return wayOutLabel(destination);
    return `${wayOutLabel(destination)} · ${target._question || target._pageTitle} · ${target._number}`;
  }, () => go(wayOut(state.stepIndex)));
  paintBoard(index, animate);
  renderQuestion();
  clearInterval(state.typingTimer);
  state.typing = true;
  $('dlg').textContent = '';
  document.body.classList.add('talk');
  const text = plainDialogue(step.dialogue);
  let typedCount = 0;
  const finishTyping = () => {
    clearInterval(state.typingTimer);
    state.typing = false;
    document.body.classList.remove('talk');
    renderDialogue($('dlg'), step.dialogue);
    setSprite(step.expression, false);
  };
  if (!text || !animate) {
    finishTyping();
  } else {
    playVoice(step.expression, { text });
    state.typingTimer = setInterval(() => {
      typedCount += 1;
      $('dlg').textContent = text.slice(0, typedCount);
      setSprite(step.expression, true); /* mouth open while the line is typed out */
      if (typedCount >= text.length) finishTyping();
    }, TYPING_MS_PER_CHARACTER);
  }
  updateNav();
  saveStepBookmark();
  if (state.sessionId && !step._detour) store.set('pos:' + state.sessionId, step._id);
}

export function saveStepBookmark() {
  const step = state.steps[state.stepIndex];
  if (!step || !state.sessionId) return;
  store.set('bookmark:' + state.sessionId, {
    type: step._detour ? 'answer' : 'step',
    id: step._id,
    label: step._question || `${step._pageTitle} · ${step._number}`,
  });
}

/* "Next": finishes the typing first, refuses while a gate is open, and after the last step opens the
   final question (or the results of a test). `fromButton` = the Next button, not a click on the dialogue. */
export function next(fromButton) {
  if (state.finalOpen) return;
  if (state.typing) {
    const step = state.steps[state.stepIndex];
    say(step.dialogue, step.expression);
    return;
  }
  if (locked()) {
    shakeQuestionCard();
    $('qfeed').className = 'no';
    $('qfeed').textContent = state.steps[state.stepIndex].challenge ? "Solve Net-san's challenge first! ✎" : "Answer Net-san's question first! ✎";
    return;
  }
  const destination = nextIndex(state.stepIndex);
  if (destination >= 0) show(destination);
  else if (fromButton !== true) return;
  else if (destination === FINAL_QUESTION) go(destination);
  else if (state.session && state.session.kind === 'test' && !state.testResultsOpen) openTestResults();
  else openFinal(false);
}
export function back() {
  if (state.finalOpen || state.stepIndex < 0) return;
  go(previousIndex(state.stepIndex));
}

/* A raised-hand answer ({id, title, question, steps}) as lesson steps hanging off `anchor`, the step
   where the hand went up. Its own board (board.js), and one level deeper than the anchor: a question
   asked inside an answer branches off that answer. */
function answerSteps(answer, anchor) {
  return answer.steps.map((answerStep, index) => ({
    ...answerStep,
    action: 'append',
    _id: `${answer.id}.${index}`,
    _after: anchor._id,
    _number: String(index + 1).padStart(2, '0'),
    _question: answer.question,
    _fromFinal: answer.final_id,
    _detourId: answer.id,
    _depth: (anchor._depth || 0) + 1,
    _pageTitle: 'Q&A: ' + (answer.title || answer.question.slice(0, 40)),
    _page: anchor._page,
    _detour: true,
  }));
}

/* The index right after steps[anchorIndex] and every answer already hanging off it (and their own
   branches): where the next answer to a question asked there goes, and where "Back" returns to. */
function afterBranches(steps, anchorIndex) {
  const anchorDepth = steps[anchorIndex]._depth || 0;
  let index = anchorIndex + 1;
  while (index < steps.length && (steps[index]._depth || 0) > anchorDepth) index++;
  return index;
}

/* The lesson's steps in playing order: its own steps, each raised-hand answer right after the step
   where the hand went up. Steps get ids like "2.3" (page 2, step 3) or "d123.0" (an answer). */
function lessonSteps(record) {
  const steps = [];
  record.lecture.pages.forEach((page) =>
    page.steps.forEach((step, stepIndex) =>
      steps.push({ ...step, _number: String(stepIndex + 1).padStart(2, '0'), _id: `${page.page}.${stepIndex}`, _pageTitle: page.title, _page: page.page }),
    ),
  );
  /* answers are saved in the order they were asked, so an answer's anchor is always placed before it */
  (record.detours || []).forEach((detour) => {
    let anchorIndex = steps.findIndex((step) => step._id === detour.after);
    /* if the step it was asked at no longer exists, show the answer at the end, not at the start */
    if (anchorIndex < 0) anchorIndex = steps.map((step) => !step._detour).lastIndexOf(true);
    steps.splice(afterBranches(steps, anchorIndex), 0, ...answerSteps(detour, steps[anchorIndex]));
  });
  return steps;
}

/* "🔎 Looked up": the web pages Net-san checked for this lesson and its raised-hand answers. */
let raisedHandSources = [];
function renderSources() {
  const record = state.session || {};
  const fromDetours = (record.detours || []).flatMap((detour) => detour.sources || []);
  const all = [...((record.lecture && record.lecture.sources) || []), ...fromDetours, ...raisedHandSources];
  const unique = all.filter((source, index) => all.findIndex((other) => other.url === source.url) === index);
  const box = $('sources');
  box.querySelectorAll('ul').forEach((list) => list.remove());
  box.hidden = !unique.length;
  box.open = false;
  setLabelWithIcon(box.querySelector('summary'), 'search', `Looked up (${unique.length})`);
  box.appendChild(sourceLinks(unique));
}

export function loadSession(record, target = null) {
  if (state.view !== 'lesson') nav('#/lesson/' + record.id);
  state.sessionId = record.id;
  state.session = record;
  state.finalQuestion = null;
  clearBoardMemory();
  state.finalOpen = false;
  closeTestResults();
  document.body.classList.remove('final');
  document.body.classList.add('lesson-open');
  document.body.classList.remove('show-start');
  nudgeIfLateNight();
  state.firstTry = store.get('firsttry:' + record.id, {});
  $('fcard').classList.remove('show');
  state.bestScore = bestFirstAttemptScore(record);
  state.solved = new Set(store.get('solved:' + state.sessionId, []));
  state.steps = lessonSteps(record);
  loadVisited(record);
  $('topic').value = '';
  updateCrumb();
  raisedHandSources = [];
  renderSources();
  const savedPosition = store.get('pos:' + state.sessionId, null);
  const pinned = target?.type === 'step' && state.visited.has(target.id);
  const position = pinned ? target.id : savedPosition;
  const startIndex = typeof position === 'string' ? state.steps.findIndex((step) => step._id === position) : 0;
  show(startIndex < 0 ? 0 : startIndex, !target);
  if (target?.type === 'final' && record.finals?.some((question) => question.id === target.id)) {
    openFinal(false, target.id, target.point);
  }
  store.set('last', state.sessionId);
  revealLesson();
}

/* "Subject › Chapter › Concept" above the board; links to the concept's TL;DR notes. Re-run
   when the library changes, because the open lesson may just have been moved or renamed. */
export function updateCrumb() {
  const crumb = $('crumb');
  const lecture = state.session && state.session.lecture;
  if (!lecture) {
    crumb.textContent = '';
    crumb.removeAttribute('href');
    return;
  }
  const filing = findLessonFiling(state.sessionId);
  if (filing && filing.concept) {
    crumb.replaceChildren(`${filing.subject.name} › ${filing.chapter.name} › ${filing.concept.name} `, icon('notes'));
    crumb.href = `#/notes/${filing.chapter.id}/${filing.concept.id}`;
    crumb.title = 'Open the TL;DR notes for this concept';
  } else {
    /* reviews and tests, or a lesson the library has not loaded yet */
    const subjectName = filing ? filing.subject.name : lecture.subject;
    crumb.textContent = `${subjectName} › ${lecture.concept || lecture.chapter || lecture.topic}`;
    crumb.removeAttribute('href');
    crumb.title = '';
  }
}
window.addEventListener('library-changed', async () => {
  updateCrumb();
  /* the home page lists sessions with their subject › chapter, which a move just changed */
  state.sessions = await api('/api/sessions').catch(() => state.sessions);
  window.dispatchEvent(new Event('sessions-changed'));
});

function nudgeIfLateNight() {
  const now = new Date();
  const tonight = now.toDateString();
  if (!LATE_NIGHT_HOURS.includes(now.getHours()) || store.get('lateNightNudge', '') === tonight) return;
  store.set('lateNightNudge', tonight);
  setTimeout(() => bubbleLine('late_night', 5000, 'sleepy'), 2500);
}

export function resetLesson() {
  const wasOnLesson = state.view === 'lesson';
  state.sessionId = null;
  state.session = null;
  state.steps = [];
  state.stepIndex = -1;
  state.finalOpen = false;
  state.testResultsOpen = false;
  document.body.classList.remove('lesson-open', 'has-card', 'portrait', 'final', 'testresult');
  say('Hello~ what shall we learn today?', 'casual');
  clearBoardMemory();
  welcome();
  updateCrumb();
  $('ptitle').textContent = '';
  $('qabadge').hidden = true;
  $('sources').hidden = true;
  $('qcard').classList.remove('show');
  $('fcard').classList.remove('show');
  $('tcard').classList.remove('show');
  updateNav();
  if (wasOnLesson) nav('#/home');
}
setLessonDeletedHandler(resetLesson);

/* ---------- the library (rail) and the flat session list (home page) ---------- */
export async function refreshHistory() {
  const [sessions] = await Promise.all([api('/api/sessions').catch(() => []), loadLibrary()]);
  state.sessions = sessions;
  updateCrumb();
  window.dispatchEvent(new Event('sessions-changed'));
}
export async function openSession(id, target = null) {
  if (state.loading) return;
  try {
    const record = await api('/api/sessions/' + id);
    if (state.view !== 'lesson' || !['#/lesson/' + id, '#lesson=' + id].includes(location.hash)) return;
    loadSession(record, target);
    showMessage('');
  } catch (error) {
    showMessage(error.message, true);
  }
}

/* ---------- starting lessons ---------- */
/* Asks the server for a new lesson / review / test, then plays it. */
export async function generateSession(url, body, busyMessage, topicLabel = '') {
  if (state.loading) return;
  nav('#/lesson');
  setBusy(true, busyMessage);
  showMessage('');
  startPreparing(busyMessage.replace(/….*$/, '').replace(/\(.*\)/, '').trim(), topicLabel);
  try {
    const record = await postStream(url, body, (progress) => {
      updatePreparing(progress.label, progress.sprite);
    });
    stopPreparing();
    setBusy(false);
    state.sessionId = record.id; /* so the rail highlights it as soon as it is drawn */
    await refreshHistory();
    loadSession(record);
    nav('#/lesson/' + record.id);
    if (record.generationId) {
      // A missed acknowledgement leaves an Open shortcut. The lesson is already safely filed.
      api('/api/generations/' + record.generationId, { method: 'DELETE' }).catch(() => {});
    }
  } catch (error) {
    stopPreparing();
    setBusy(false);
    showMessage(error.message, true);
    const home = element('a');
    home.href = '#/home';
    home.textContent = 'Check saved progress on Home';
    $('msg').append(' ', home);
  }
}
export function startLesson(topic) {
  topic = (topic || '').trim();
  if (!topic) return;
  document.body.classList.remove('show-start');
  generateSession('/api/lecture', { topic }, 'Net-san is preparing your lesson… (this can take a minute or two)', topic);
}
/* while a lesson is open, the topic bar hides behind "＋ New lesson" */
$('newlesson').onclick = () => {
  document.body.classList.toggle('show-start');
  if (document.body.classList.contains('show-start')) $('topic').focus();
};
$('start').onsubmit = (event) => {
  event.preventDefault();
  startLesson($('topic').value);
};
$('hform').onsubmit = (event) => {
  event.preventDefault();
  const topic = $('htopic').value;
  $('htopic').value = '';
  startLesson(topic);
};

/* ---------- raising a hand: an answer branching off the current step ---------- */
async function raiseHand(question) {
  if (!question || state.loading || state.finalBusy || state.stepIndex < 0) return;
  const fromFinal = state.finalOpen ? state.finalQuestion?.id : null; /* its way out leads back to that question */
  if (state.finalOpen) closeFinal();
  if (state.testResultsOpen) closeTestResults();
  const step = state.steps[state.stepIndex];
  const context = `Lecture: ${state.session?.lecture?.title || ''}. Current page: ${step._pageTitle}. Net-san just said: "${plainDialogue(step.dialogue)}"`;
  setBusy(true, 'Net-san is thinking about your question…');
  if (!state.handRaisedIn.has(state.sessionId)) {
    state.handRaisedIn.add(state.sessionId);
    if (Math.random() < FIRST_HAND_LINE_CHANCE) bubbleLine('first_hand_raise', 3500, 'relaxed');
  }
  try {
    const reply = await post('/api/interrupt', {
      question,
      context,
      session_id: state.sessionId,
      after_id: step._id,
      final_id: fromFinal || null,
    });
    $('q').value = '';
    if (reply.sources && reply.sources.length) {
      raisedHandSources.push(...reply.sources);
      renderSources();
    }
    const insertAt = afterBranches(state.steps, state.stepIndex);
    const inserted = answerSteps({ ...reply, question, final_id: fromFinal }, step);
    state.steps.splice(insertAt, 0, ...inserted);
    setBusy(false);
    show(insertAt);
  } catch (error) {
    setBusy(false);
    showMessage(error.message, true);
  }
}
$('askf').onsubmit = (event) => {
  event.preventDefault();
  raiseHand($('q').value.trim());
};
window.addEventListener('raise-hand', (event) => raiseHand(event.detail));

/* ---------- controls: buttons, a click on the dialogue, the keyboard ---------- */
$('next').onclick = () => next(true);
$('back').onclick = back;
$('dlg').onclick = () => next();
document.addEventListener('keydown', (event) => {
  if (document.querySelector('dialog[open]') || event.target.closest('aside')) return;
  const tag = event.target.tagName || '';
  if (state.view !== 'lesson' || /INPUT|TEXTAREA|SELECT/.test(tag)) return;
  if (locked() && /^[1-4]$/.test(event.key)) {
    const optionButton = $('qopts').children[+event.key - 1];
    if (optionButton && !optionButton.disabled) optionButton.click();
    return;
  }
  if (event.key === 'ArrowRight' || event.key === ' ' || event.key === 'Enter') {
    if (tag === 'BUTTON') return;
    event.preventDefault();
    next();
  } else if (event.key === 'ArrowLeft') {
    back();
  }
});
