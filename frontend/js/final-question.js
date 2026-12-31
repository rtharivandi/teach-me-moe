/* final-question.js — the final question card at the end of a lesson: the student types an answer,
   Net-san grades it against her marking scheme (marks → 1-5 stars). Earlier questions and their
   grades stay listed above. Only the first answer to each question counts for the best score. */
import { icon, setLabelWithIcon } from './icons.js';
import { refreshHistory, saveStepBookmark, updateNav } from './lesson.js';
import { addPractice, attemptLog } from './practice.js';
import { renderQuestion, updateStageMode } from './questions.js';
import { state, store } from './state.js';
import { closeTestResults } from './test-results.js';
import { bubbleLine, playAnimation, say, sayLine, setSprite, updateMood, watchComposer } from './ui.js';
import { $, element, nav, post } from './util.js';

// Only this tab should restore unfinished answers. Keep an in-memory copy if storage is blocked.
const drafts = new Map();

function draftKey(sessionId, questionId) {
  return `draft:${sessionId}:${questionId}`;
}

export function readDraft(sessionId, questionId) {
  const key = draftKey(sessionId, questionId);
  if (drafts.has(key)) return drafts.get(key);
  try {
    return sessionStorage.getItem(key) || '';
  } catch (storageError) {
    return '';
  }
}

function saveDraft(sessionId, questionId, text) {
  const key = draftKey(sessionId, questionId);
  drafts.set(key, text);
  try {
    if (text) sessionStorage.setItem(key, text);
    else sessionStorage.removeItem(key);
  } catch (storageError) {
    // The in-memory copy still survives navigation within the app.
  }
}

function updateDraftStatus(restored) {
  $('draftstatus').hidden = !$('fin').value;
  $('draftstatus').querySelector('span').textContent = restored ? '✎ Draft restored in this tab' : '✎ Draft in this tab';
}

function rememberAnswer() {
  if (!state.finalQuestion) return;
  saveDraft(state.sessionId, state.finalQuestion.id, $('fin').value);
  updateDraftStatus(false);
}

$('fin').addEventListener('input', rememberAnswer);
$('draftstatus').querySelector('button').onclick = () => {
  $('fin').value = '';
  rememberAnswer();
  $('fin').focus();
};

const STAR_COUNT = 5;
const MIN_ANSWER_CHARACTERS = 3;

const stars = (score) => '★'.repeat(score) + '☆'.repeat(STAR_COUNT - score);
const verdictSymbol = (verdict) => (verdict === 'met' ? '✓' : verdict === 'partly' ? '◐' : '✗');
const formatMarks = (value) => (Number.isInteger(value) ? String(value) : value.toFixed(1));

function showFinalMessage(text) {
  $('fmsg').textContent = text || '';
}

/* The first time per visit that the final card needs her spot, she says so and moves aside. */
function scoochOnce() {
  let scooched = false;
  try {
    scooched = sessionStorage.getItem('scooched') === '1';
    sessionStorage.setItem('scooched', '1');
  } catch (storageError) {
    /* private mode: just move without the line */
  }
  if (!scooched) {
    playAnimation('sway');
    setTimeout(() => bubbleLine('scooch', 3200, 'embarrassed'), 250);
  }
}

/* Whether the final question on the card has been answered (its grade is showing). */
export const finalAnswered = () => $('fres').childElementCount > 0;

/* The lesson's best grade counts only the first attempt at each final question. */
export function bestFirstAttemptScore(record) {
  const attempts = (record.finals || []).flatMap((final) => final.attempts || []);
  const scores = attempts.filter((attempt) => attempt.scored !== false).map((attempt) => attempt.score);
  return scores.length ? Math.max(...scores) : null;
}

export function closeFinal({ restoreStep = true } = {}) {
  state.finalOpen = false;
  saveStepBookmark();
  document.body.classList.remove('final');
  $('fcard').classList.remove('show');
  if (!restoreStep) return;
  renderQuestion();
  updateNav();
  const currentStep = state.steps[state.stepIndex];
  if (currentStep) {
    $('ptitle').textContent = (currentStep._pageTitle || '').replace(/^Q&A:\s*/, '');
    say(currentStep.dialogue, currentStep.expression);
  }
}

/* Earlier questions of this lesson, folded: their stars, the first answer and how it was marked. */
function renderFinalHistory(history) {
  const container = $('fhistory');
  container.innerHTML = '';
  history.forEach((final, number) => {
    const scored = final.attempts.filter((attempt) => attempt.scored !== false);
    const best = Math.max(0, ...scored.map((attempt) => attempt.score || 0));
    const details = document.createElement('details');
    const summary = document.createElement('summary');
    summary.append(
      element('span', 'stars', best ? stars(best) : '—'),
      element('span', 'qnum', `Q${number + 1}`),
      element('span', 'qtext', final.prompt),
    );
    details.append(summary, element('div', 'hq', final.prompt));
    const shown = scored[0] || final.attempts[0];
    if (shown) {
      const answerBox = element('div', 'ha');
      answerBox.append(element('span', 'halabel', 'Your answer'), element('div', 'habody', shown.answer));
      details.append(answerBox);
      if (shown.points && shown.points.length) {
        const scheme = element('ul', 'points');
        shown.points.forEach((point) => {
          const marksText = point.marks ? `  (${formatMarks(point.awarded)}/${point.marks})` : '';
          scheme.appendChild(element('li', 'point ' + point.verdict, `${verdictSymbol(point.verdict)} ${point.point}${marksText}`));
        });
        details.append(scheme);
      }
      if (shown.feedback) {
        const feedback = element('div', 'fb');
        feedback.append(icon('chat'), ' ' + shown.feedback);
        details.append(feedback);
      }
    }
    if (shown) details.append(attemptLog(final));
    const reopen = element('button', 'ghost', 'Reopen this question');
    reopen.onclick = () => openFinal(false, final.id);
    details.append(reopen);
    container.appendChild(details);
  });
}

/* Opens the card with the current question, or a new one when `fresh`. */
export async function openFinal(fresh, questionId = null, pointIndex) {
  if (!state.sessionId || state.finalBusy) return;
  const sessionId = state.sessionId;
  state.finalQuestion = null;
  $('draftstatus').hidden = true;
  const firstOpen = !state.finalOpen;
  state.finalOpen = true;
  closeTestResults();
  document.body.classList.add('final');
  $('ptitle').textContent = 'Final question';
  updateStageMode();
  if (firstOpen) scoochOnce();
  state.finalBusy = true;
  $('qcard').classList.remove('show');
  $('fcard').classList.add('show');
  $('fres').innerHTML = '';
  showFinalMessage('');
  $('fin').value = '';
  $('fin').disabled = true;
  $('fsubmit').disabled = true;
  $('fnew').disabled = true;
  $('fprompt').textContent = 'Net-san is thinking of a question… ✿';
  setFinalButtons(null);
  updateNav();
  try {
    const response = await post(`/api/sessions/${sessionId}/final`, { fresh: !!fresh, question_id: questionId });
    if (sessionId !== state.sessionId || !state.finalOpen) return;
    state.finalQuestion = response;
    store.set('bookmark:' + sessionId, { type: 'final', id: response.id, label: response.prompt, graded: !!response.attempts.length });
    $('fin').value = readDraft(sessionId, response.id);
    updateDraftStatus(true);
    renderFinalHistory(response.history || []);
    $('fprompt').textContent = response.prompt;
    /* the full question is on the card; the dialogue box just hands it over */
    sayLine('final_handover', 'chalk');
    const lastAttempt = response.attempts[response.attempts.length - 1];
    if (lastAttempt) {
      if (!$('fin').value) $('fin').value = lastAttempt.answer || '';
      renderResult({ ...lastAttempt, best: response.best, attempts: response.attempts.length }, false);
      if (Number.isInteger(pointIndex)) $('fres').querySelector(`.try-point[data-index="${pointIndex}"]`)?.click();
    }
  } catch (error) {
    $('fprompt').textContent = "Hmm, I couldn't come up with a question.";
    showFinalMessage(error.message);
  } finally {
    state.finalBusy = false;
    $('fin').disabled = !state.finalQuestion;
    $('fsubmit').disabled = !state.finalQuestion;
    if (state.finalQuestion && (!state.finalQuestion.attempts.length || !$('draftstatus').hidden) && pointIndex === undefined) {
      $('fin').focus();
      $('fin').scrollIntoView({ block: 'center' });
    }
    $('fnew').disabled = false;
  }
}

/* The grade: big stars and marks on top (sticky), then each marking point, then the details. */
export function renderResult(result, react = true) {
  const results = $('fres');
  results.innerHTML = '';
  const scoreRow = element('div', 'scorerow');
  scoreRow.append(element('span', 'stars', stars(result.score)));
  if (result.total) scoreRow.append(element('span', 'marks', `${formatMarks(result.marks)} / ${result.total} marks`));
  if (result.scored === false) scoreRow.append(element('span', 'practice', 'practice round: your first answer counts for the best score'));
  results.appendChild(scoreRow);
  if (result.points && result.points.length) {
    const scheme = element('ul', 'points');
    result.points.forEach((point, index) => {
      const line = element('li', 'point ' + point.verdict,
        `${verdictSymbol(point.verdict)} ${point.point}  (${formatMarks(point.awarded)}/${point.marks})`);
      if (point.reason) line.appendChild(element('small', '', point.reason));
      addPractice(line, index, result);
      scheme.appendChild(line);
    });
    results.appendChild(scheme);
  }
  const section = (title, className, items) => {
    if (!items || !items.length) return; /* an empty box (especially a red one) reads as an error */
    const box = element('div', 'sec ' + className);
    box.appendChild(element('h4', '', title));
    const list = document.createElement('ul');
    items.forEach((item) => list.appendChild(element('li', '', item)));
    box.appendChild(list);
    results.appendChild(box);
  };
  /* the marking points above already say what was right and what is missing; only false statements
     get a box of their own. (Older grades have no points, so they still show their lists.) */
  if (!result.points || !result.points.length) {
    section('✓ What you got right', 'ok', result.correct);
    section('◇ What to add', 'miss', result.missing);
  }
  section('✗ Mistakes to fix', 'no', result.incorrect);
  /* when reacting live, Net-san says the feedback in her dialogue box right below; show it inline only on reload */
  if (result.feedback && !react) {
    const feedback = element('div', 'fb');
    feedback.append(icon('chat'), ' ' + result.feedback);
    results.appendChild(feedback);
  }
  if (result.best) results.appendChild(element('div', 'meta', `Best score on this lesson: ${result.best}/5`));
  if (state.finalQuestion) results.append(attemptLog(state.finalQuestion));
  results.appendChild(makeFinalCardsRow(result));
  setFinalButtons(result.score);
  if (react) {
    state.currentExpression = result.expression;
    say(result.feedback || 'Good job~!', result.expression);
    playAnimation(result.score >= 4 ? 'hop' : 'tilt');
    setTimeout(() => bubbleLine('final_score_' + result.score, 4500, result.expression), 600);
  }
  /* show the score row, not the bottom of the card */
  $('fcard').scrollTo({ top: results.offsetTop - 8, behavior: react ? 'smooth' : 'auto' });
}

/* Turns missed or partial marking points (or the question's key ideas) into flashcards in Cards. */
function makeFinalCardsRow(result) {
  const hasGaps =
    (result.points || []).some((point) => point.verdict === 'partly' || point.verdict === 'not') ||
    (result.incorrect && result.incorrect.length > 0) ||
    (result.missing && result.missing.length > 0);
  const row = element('div', 'fcard-row');
  const finalIndex = state.finalQuestion?.final_index;
  const defaultLabel = hasGaps ? 'Turn missed points into cards' : 'Make flashcards from this';
  const button = element('button', 'ghost fcard-btn');
  setLabelWithIcon(button, 'cards', defaultLabel);
  button.type = 'button';
  const status = element('span', 'fcard-msg');
  button.onclick = async () => {
    if (!state.sessionId) return;
    button.disabled = true;
    button.textContent = 'Making cards… ✿';
    status.textContent = '';
    status.classList.remove('err');
    try {
      const created = await post('/api/anki/from-final', { session_id: state.sessionId, final_index: finalIndex });
      button.disabled = false;
      setLabelWithIcon(button, 'cards', 'Open Cards ▶');
      button.onclick = () => {
        closeFinal();
        nav('#/cards');
      };
      status.textContent =
        created.added > 0
          ? `Added ${created.added} card${created.added === 1 ? '' : 's'} to ${created.name}`
          : `Already saved in ${created.name}`;
    } catch (error) {
      button.disabled = false;
      setLabelWithIcon(button, 'cards', defaultLabel);
      status.classList.add('err');
      status.textContent = error.message;
    }
  };
  row.append(button, status);
  return row;
}

/* The card's single button row. `score` is null while answering, the stars once graded:
   answering -> Submit answer · Different question · Back to lesson
   graded    -> Submit again (practice) · Another question (highlighted after 4+ stars) · Back to lesson · Finish */
function setFinalButtons(score = null) {
  const graded = score !== null && score !== undefined;
  $('fsubmit').textContent = graded ? 'Practise full answer ✎' : 'Submit answer ✎';
  $('fsubmit').title = graded ? 'Edit your answer above and resubmit (practice: your first answer counts)' : '';
  $('fsubmit').classList.toggle('ghost', graded && score >= 4);
  $('fnew').textContent = graded ? 'Another question ✎' : 'Different question';
  $('fnew').classList.toggle('ghost', !(graded && score >= 4));
  $('ffinish').hidden = !graded;
}

async function submitAnswer() {
  const question = state.finalQuestion;
  const sessionId = state.sessionId;
  if (!question) return;
  const answer = $('fin').value.trim();
  if (answer.length < MIN_ANSWER_CHARACTERS) {
    showFinalMessage('Write a little more first ✎');
    return;
  }
  if (state.finalBusy) return;
  state.finalBusy = true;
  showFinalMessage('');
  $('fsubmit').disabled = true;
  $('fin').disabled = true;
  $('draftstatus').hidden = true;
  $('fsubmit').textContent = 'Net-san is grading… ✿';
  document.body.classList.add('busy');
  setSprite('marking', false, true);
  try {
    const result = await post(`/api/sessions/${sessionId}/final/grade`, {
      answer,
      question_id: question.id,
      latest_id: question.latest_id,
    });
    saveDraft(sessionId, question.id, '');
    if (state.finalQuestion !== question || !state.finalOpen) {
      refreshHistory();
      return;
    }
    question.attempts.push(result);
    store.set('bookmark:' + sessionId, { type: 'final', id: question.id, label: question.prompt, graded: true });
    state.bestScore = result.best;
    if (result.score >= 4) updateMood('strong');
    else if (result.score <= 2) updateMood('struggle');
    else updateMood('calm');
    renderResult(result);
    updateNav();
    refreshHistory();
  } catch (error) {
    showFinalMessage(error.message);
    updateDraftStatus(false);
    if (error.status === 409) {
      const reopen = element('button', 'ghost', 'Reopen my question');
      reopen.onclick = () => openFinal(false, question.id);
      $('fmsg').append(reopen);
    }
    setSprite(state.currentExpression || 'relaxed', false, true);
  } finally {
    state.finalBusy = false;
    $('fsubmit').disabled = false;
    $('fin').disabled = false;
    if ($('fsubmit').textContent.startsWith('Net-san')) setFinalButtons(question.attempts.at(-1)?.score); /* grading failed: still answering */
    document.body.classList.remove('busy');
  }
}

$('fsubmit').onclick = submitAnswer;
$('fnew').onclick = () => openFinal(true);
$('fback').onclick = closeFinal;
$('ffinish').onclick = () => {
  closeFinal();
  nav('#/home');
  setTimeout(() => bubbleLine('sign_off', 4500, 'waving'), 500);
};
$('fin').addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    $('fsubmit').click();
  }
});

watchComposer($('fin'));
