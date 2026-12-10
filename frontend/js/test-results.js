/* test-results.js — the end of a "Test me": how many questions were right on the first try, which
   ones are worth another look, and links to the chapters' notes (instead of a final question). */
import { setLabelWithIcon } from './icons.js';
import { updateNav } from './lesson.js';
import { updateStageMode } from './questions.js';
import { state } from './state.js';
import { sayLine } from './ui.js';
import { $, element, nav } from './util.js';

export function openTestResults() {
  state.testResultsOpen = true;
  document.body.classList.add('testresult');
  updateStageMode();
  const questionSteps = state.steps.filter((step) => step.question && !step._detour);
  const right = questionSteps.filter((step) => state.firstTry[step._id] === true);
  const missed = questionSteps.filter((step) => state.firstTry[step._id] === false);
  const card = $('tcard');
  card.innerHTML = '';
  card.append(element('h3', '', 'Your test results'), element('div', 'tscore', `${right.length} / ${questionSteps.length}`));
  card.append(element('div', 'meta', 'right on the first try'));
  if (missed.length) {
    card.append(element('h4', '', 'Worth another look:'));
    const list = document.createElement('ul');
    missed.forEach((step) => list.appendChild(element('li', '', `${step.question.prompt}  (${step._pageTitle})`)));
    card.append(list);
  } else if (questionSteps.length) {
    card.append(element('p', '', 'Every question right on the first try! (≧◡≦)'));
  }
  const links = element('div', 'tlinks');
  ((state.session.scope && state.session.scope.chapter_ids) || []).forEach((chapterId) => {
    const found = state.library.subjects.flatMap((subject) => subject.chapters).find((chapter) => chapter.id === chapterId);
    if (!found) return;
    const link = element('a', 'button ghost');
    setLabelWithIcon(link, 'notes', `${found.name} notes`);
    link.href = '#/notes/' + chapterId;
    links.append(link);
  });
  const backToTest = element('button', 'ghost', '◀ Back to the test');
  backToTest.type = 'button';
  backToTest.onclick = closeTestResults;
  const finish = element('button', '', 'Finish ✿');
  finish.type = 'button';
  finish.onclick = () => {
    closeTestResults();
    nav('#/home');
  };
  links.append(backToTest, finish);
  card.append(links);
  card.classList.add('show');
  sayLine(missed.length ? 'test_some_missed' : 'test_perfect', missed.length ? 'determined' : 'happy',
    { right: right.length, total: questionSteps.length });
  updateNav();
}

export function closeTestResults() {
  if (!state.testResultsOpen) return;
  state.testResultsOpen = false;
  document.body.classList.remove('testresult');
  $('tcard').classList.remove('show');
  updateStageMode();
  updateNav();
}
