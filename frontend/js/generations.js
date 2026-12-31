/* Home offers explicit recovery so a refresh never starts another paid request on its own. */
import { generateSession } from './lesson.js';
import { state } from './state.js';
import { ask } from './ui.js';
import { $, api, element } from './util.js';

const nextStage = {
  drafting: 'Draft lesson',
  reviewing: 'Review draft',
  visuals: 'Add diagrams',
  polishing: 'Check new drawings',
  saving: 'File lesson',
};

let refreshTimer;
let revision = 0;

function preparationRow(job) {
  const row = element('div', 'preparation-row');
  const complete = job.stage === 'done';
  const text = element('div', 'preparation-text');
  const status = job.running ? 'Preparing' : 'Next';
  text.append(element('small', '', complete ? 'Lesson ready ✿' : status + ' · ' + nextStage[job.stage]));
  const title = element('strong', '', job.title);
  title.title = job.title;
  text.append(title);
  const path = '/api/generations/' + job.id;
  const action = element('button', '', complete ? 'Open' : job.running ? 'Reconnect' : 'Resume');
  action.onclick = () => {
    const message = complete ? 'Opening your lesson…' : 'Continuing your lesson…';
    generateSession(path + '/resume', {}, message, job.title);
  };
  row.append(text, action);
  if (!job.running) {
    const dismiss = element('button', 'ghost', complete ? 'Dismiss' : 'Discard');
    dismiss.onclick = async () => {
      if (!complete) {
        const confirmed = await ask('Discard the saved progress for “' + job.title + '”?', 'Discard');
        if (!confirmed) return;
      }
      try {
        await api(path, { method: 'DELETE' });
        renderGenerations();
      } catch (error) {
        text.querySelector('small').textContent = error.message;
      }
    };
    row.append(dismiss);
  }
  return row;
}

export async function renderGenerations() {
  clearTimeout(refreshTimer);
  const current = ++revision;
  const list = $('saved-generations');
  try {
    const jobs = await api('/api/generations');
    if (revision !== current || state.view !== 'home') return;
    if (!list.contains(document.activeElement)) {
      list.replaceChildren(...jobs.map(preparationRow));
      list.hidden = !jobs.length;
    }
    if (jobs.some((job) => job.running) || list.contains(document.activeElement)) {
      refreshTimer = setTimeout(renderGenerations, 4000);
    }
  } catch (error) {
    // Keep Home usable with an older server or during a restart.
    if (state.view === 'home' && error.status !== 404) refreshTimer = setTimeout(renderGenerations, 5000);
  }
}
