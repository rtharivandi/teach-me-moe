/* A short reply checks one criterion and stays separate from full-answer retries. */
import { refreshHistory } from './lesson.js';
import { state } from './state.js';
import { $, element, post } from './util.js';

function feedback(check) {
  const labels = { met: '✓ Got it', partly: '◐ Almost', not: 'Try again' };
  return labels[check.verdict] + ' · ' + check.reason;
}

export function attemptLog(question) {
  const log = element('details', 'attempt-log');
  log.append(element('summary', '', 'Answers & practice'));
  const entries = [...question.attempts, ...(question.practice || [])];
  entries.sort((first, second) => first.time - second.time);
  for (const entry of entries) {
    const focused = entry.index !== undefined;
    const label = focused ? 'Practice · point ' + (entry.index + 1) : entry.scored === false ? 'Full practice' : 'First answer';
    log.append(element('strong', '', label), element('p', '', entry.answer));
    log.append(element('p', '', focused ? feedback(entry) : `${entry.score}/5 ★ · ${entry.feedback || ''}`));
  }
  return log;
}

export function addPractice(line, index, result) {
  const question = state.finalQuestion;
  const sessionId = state.sessionId;
  const point = result.points[index];
  if (!question || point.verdict === 'met') return;
  const toggle = element('button', 'ghost try-point', 'Try this part');
  toggle.dataset.index = index;
  const slip = element('div', 'practice-slip');
  slip.hidden = true;
  const field = element('textarea');
  field.rows = 2;
  field.maxLength = 4000;
  field.placeholder = 'Explain this part in your own words…';
  field.setAttribute('aria-label', 'Reason for ' + point.point);
  const check = element('button', 'check-point', 'Check my reason');
  const status = element('div', 'practice-status');
  status.setAttribute('role', 'status');
  const previous = question.practice?.findLast((entry) => entry.index === index && entry.time >= result.time);
  if (previous) {
    status.textContent = feedback(previous);
    if (previous.verdict === 'met') toggle.textContent = '✓ Practised';
  }
  const revise = element('button', 'ghost', 'Revise full answer');
  revise.onclick = () => {
    if (!$('fin').value) {
      $('fin').value = result.answer || '';
      $('fin').dispatchEvent(new Event('input'));
    }
    $('fin').focus();
    $('fin').scrollIntoView({ block: 'center' });
  };
  slip.append(element('strong', '', '✎ Practice only · your score stays'), field, check, revise, status);
  toggle.setAttribute('aria-expanded', 'false');
  toggle.onclick = () => {
    slip.hidden = !slip.hidden;
    toggle.setAttribute('aria-expanded', String(!slip.hidden));
    if (!slip.hidden) {
      field.focus({ preventScroll: true });
      line.scrollIntoView({ block: 'center' });
    }
  };
  check.onclick = async () => {
    if (!field.value.trim()) {
      field.focus();
      status.textContent = 'Write your reason first.';
      return;
    }
    check.disabled = true;
    field.disabled = true;
    status.textContent = 'Checking this part…';
    try {
      const response = await post(`/api/sessions/${sessionId}/final/practice`, {
        question_id: question.id,
        latest_id: question.latest_id,
        point_index: index,
        answer: field.value.trim(),
      });
      question.practice.push(response);
      status.textContent = feedback(response);
      if (response.verdict === 'met') toggle.textContent = '✓ Practised';
      if (line.isConnected) $('fres').querySelector('.attempt-log')?.replaceWith(attemptLog(question));
      refreshHistory();
    } catch (error) {
      status.textContent = error.message;
    } finally {
      check.disabled = false;
      field.disabled = false;
    }
  };
  line.prepend(toggle);
  line.append(slip);
}
