/* A text alternative to the map, grouped by the page where the hand went up. */
import { state } from './state.js';
import { $, element } from './util.js';

const dialog = $('questionlist');
dialog.addEventListener('close', () => $('qabadge').focus());

export function updateQuestionList(show, destination, leave) {
  const answers = state.steps.filter((step) => step._detour && step._number === '01'
    && (state.visited.has(step._after) || state.visited.has(step._id)));
  const badge = $('qabadge');
  badge.hidden = !answers.length;
  badge.textContent = `✋ Questions (${answers.length})`;
  badge.onclick = () => {
    const rows = $('questionrows');
    rows.replaceChildren();
    const current = state.steps[state.stepIndex];
    let lastPage = null;
    for (const step of answers) {
      if (step._page !== lastPage) {
        lastPage = step._page;
        const page = state.steps.find((candidate) => candidate._page === lastPage && !candidate._detour);
        rows.append(element('h4', '', `${lastPage} · ${page._pageTitle}`));
      }
      const row = element('button', 'question-link', step._question);
      row.style.marginInlineStart = `calc(var(--gap-region) * ${Math.min(4, step._depth - 1)})`;
      if (step._detourId === current._detourId) {
        row.prepend(element('small', '', '● Reading now'));
        row.setAttribute('aria-current', 'step');
      }
      row.onclick = () => {
        dialog.close();
        if (step._detourId !== current._detourId) show(state.steps.indexOf(step), false);
      };
      rows.append(row);
    }
    const back = $('questionreturn');
    back.hidden = !current._detour;
    if (current._detour) {
      back.textContent = destination();
      back.onclick = () => {
        dialog.close();
        leave();
      };
    }
    dialog.showModal();
  };
}
