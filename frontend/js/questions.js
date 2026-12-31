/* questions.js — the gates of a lesson: multiple-choice questions and engine challenges ("set the
   sliders so that..."). The student cannot go on until the step's gate is solved. Also decides the
   stage mode (whether the side column shows a card and Net-san shrinks into a portrait). */
import { setLabelWithIcon } from './icons.js';
import { updateNav } from './lesson.js';
import { inlineMathToFragment } from './render.js';
import { hooks, state, store } from './state.js';
import { playAnimation, say, sayLine } from './ui.js';
import { $ } from './util.js';

/* has-card: a question/challenge card is in the side column. portrait: Net-san shrinks into a small
   portrait (card up, final question, test results, or an engine that needs the room). */
export function updateStageMode() {
  const step = state.steps[state.stepIndex];
  const hasCard = !state.finalOpen && !state.testResultsOpen && !!step && !!(step.question || step.challenge);
  const engineStep = !!step && step.format === 'engine';
  document.body.classList.toggle('has-card', hasCard);
  document.body.classList.toggle('portrait', hasCard || engineStep || state.finalOpen || state.testResultsOpen);
}

/* True while the current step has a gate the student has not solved yet. */
export const locked = () => {
  const step = state.stepIndex >= 0 && state.steps[state.stepIndex];
  return !!step && !!(step.question || step.challenge) && !state.solved.has(step._id);
};
hooks.locked = locked;

function markSolved(step) {
  state.solved.add(step._id);
  store.set('solved:' + state.sessionId, [...state.solved]);
}

export function shakeQuestionCard() {
  const card = $('qcard');
  card.classList.remove('shake');
  void card.offsetWidth; /* restart the animation */
  card.classList.add('shake');
}

/* ---------- challenges on engine steps ---------- */
const HINT_AFTER_INTERACTIONS = 6;
const HINT_AFTER_MS = 40000;
const challengeInteractions = new Map(); /* step id -> number of control changes */
let hintTimer = null;

/* What mountEngine needs for a step with a challenge (check, and what to do on each event). */
export function engineOptions(step) {
  if (!step.challenge) return {};
  return {
    challenge: { check: step.challenge.check },
    onInteraction: () => {
      const count = (challengeInteractions.get(step._id) || 0) + 1;
      challengeInteractions.set(step._id, count);
      if (count === HINT_AFTER_INTERACTIONS) showChallengeHint(step);
    },
    onChallengeMet: () => challengeSolved(step),
    onBroken: () => {
      /* a broken engine must never lock the student in */
      if (state.solved.has(step._id)) return;
      markSolved(step);
      if (state.steps[state.stepIndex] === step) {
        renderQuestion();
        updateNav();
        sayLine('engine_broke', 'bowing');
      }
    },
  };
}

function showChallengeHint(step) {
  if (state.solved.has(step._id) || state.steps[state.stepIndex] !== step) return;
  $('qfeed').className = 'no';
  setLabelWithIcon($('qfeed'), 'bulb', 'Hint: ' + step.challenge.hint);
  say('Psst~ ' + step.challenge.hint, 'determined');
}

function challengeSolved(step) {
  if (state.solved.has(step._id)) return;
  markSolved(step);
  if (state.steps[state.stepIndex] !== step) return;
  clearTimeout(hintTimer);
  $('qfeed').className = 'ok';
  $('qfeed').replaceChildren(inlineMathToFragment('✓ You got it! ' + (step.challenge.explanation || '')));
  sayLine('challenge_solved', 'happy'); /* the explanation is in the card */
  playAnimation('hop');
  updateNav();
}

function renderChallenge(step) {
  const card = $('qcard');
  const done = state.solved.has(step._id);
  $('qtag').textContent = '✎ Challenge from Net-san';
  $('qprompt').replaceChildren(inlineMathToFragment(step.challenge.prompt));
  $('qopts').innerHTML = '';
  $('qfeed').className = done ? 'ok' : '';
  $('qfeed').replaceChildren(
    inlineMathToFragment(
      done
        ? '✓ ' + (step.challenge.explanation || 'You got it!')
        : 'Use the controls on the board above to make it happen ♪',
    ),
  );
  clearTimeout(hintTimer);
  if (!done) hintTimer = setTimeout(() => showChallengeHint(step), HINT_AFTER_MS);
  void card.offsetWidth;
  card.classList.add('show');
}

/* ---------- multiple-choice questions ---------- */
const wrongPicks = new Map(); /* step id -> wrong options picked so far */

/* The card for the current step (question or challenge), or no card. */
export function renderQuestion() {
  const step = state.steps[state.stepIndex];
  const question = step && step.question;
  const card = $('qcard');
  card.classList.remove('show', 'shake');
  clearTimeout(hintTimer);
  updateStageMode();
  if (step && step.challenge) return renderChallenge(step);
  if (!question) return;
  $('qtag').textContent = '✎ Question from Net-san';
  const done = state.solved.has(step._id);
  $('qprompt').replaceChildren(inlineMathToFragment(question.prompt));
  $('qopts').innerHTML = '';
  $('qfeed').className = '';
  $('qfeed').replaceChildren(
    inlineMathToFragment(done ? '✓ ' + (question.explanation || 'Correct!') : 'Pick an answer to continue ♪'),
  );
  if (done) $('qfeed').className = 'ok';
  question.options.forEach((option, optionIndex) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.innerHTML = '<b>' + 'ABCD'[optionIndex % 4] + '</b>';
    const label = document.createElement('span');
    label.appendChild(inlineMathToFragment(option));
    button.appendChild(label);
    if (done && optionIndex === question.answer) button.classList.add('right');
    button.disabled = done;
    button.onclick = () => answer(optionIndex, button);
    $('qopts').appendChild(button);
  });
  void card.offsetWidth;
  card.classList.add('show');
}

export function answer(optionIndex, button) {
  const step = state.steps[state.stepIndex];
  const question = step.question;
  if (!question || state.solved.has(step._id)) return;
  if (!(step._id in state.firstTry)) {
    state.firstTry[step._id] = optionIndex === question.answer;
    store.set('firsttry:' + state.sessionId, state.firstTry);
  }
  if (optionIndex === question.answer) {
    markSolved(step);
    button.classList.add('right');
    [...$('qopts').children].forEach((optionButton) => (optionButton.disabled = true));
    $('qfeed').className = 'ok';
    $('qfeed').replaceChildren(inlineMathToFragment('✓ Correct! ' + (question.explanation || '')));
    /* the explanation is in the card already; the dialogue only reacts */
    sayLine(wrongPicks.get(step._id) ? 'right_after_wrong' : 'quiz_right', 'happy');
    updateNav();
  } else {
    button.classList.add('wrong');
    button.disabled = true;
    /* first miss: the hint about the mistake behind THIS option; later misses: the narrower general hint */
    const wrongSoFar = (wrongPicks.get(step._id) || 0) + 1;
    wrongPicks.set(step._id, wrongSoFar);
    const optionHint = (question.hints || [])[optionIndex];
    const hint = wrongSoFar === 1 && optionHint ? optionHint : question.hint;
    $('qfeed').className = 'no';
    $('qfeed').replaceChildren(inlineMathToFragment('✗ Not quite — ' + hint));
    shakeQuestionCard();
    /* the wrong-answer ladder: her line changes with the first, second and third miss */
    const ladderSlot = wrongSoFar === 1 ? 'wrong_1' : wrongSoFar === 2 ? 'wrong_2' : 'wrong_3';
    sayLine(ladderSlot, wrongSoFar >= 3 ? 'concerned' : 'determined');
  }
}
