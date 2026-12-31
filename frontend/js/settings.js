/* settings.js — the pomodoro timer (the pill in the header), the Settings page (timer, focus mode,
   what Net-san remembers about the student, the model and API keys, looking things up, FIH mode). */
import { fihWanted, setFih } from './fih.js';
import { clicksOn, playChime, stopVoice, voiceOn } from './sounds.js';
import { hooks, store } from './state.js';
import { bubble, isQuiet, setQuiet, settleLater } from './ui.js';
import { $, api, element, post } from './util.js';

/* ---------- pomodoro ---------- */
/* Saved in localStorage as "pomo" (so the stored names stay): work and brk are minutes, n the
   session number, end the timestamp a running phase ends at, left the seconds left while paused. */
export const pomodoroState = Object.assign(
  { work: 25, brk: 5, n: 1, mode: 'work', running: false, end: 0, left: 25 * 60 },
  store.get('pomo', {}),
);
export let tickInterval = null;
const RING_CIRCUMFERENCE = 157.1; /* 2π × the ring's radius (25) */
export const formatTime = (seconds) =>
  String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(Math.max(0, seconds) % 60).padStart(2, '0');
export function saveTimerState() {
  store.set('pomo', pomodoroState);
}
export function drawTimer() {
  const left = pomodoroState.running ? Math.max(0, Math.round((pomodoroState.end - Date.now()) / 1000)) : pomodoroState.left;
  const total = (pomodoroState.mode === 'work' ? pomodoroState.work : pomodoroState.brk) * 60;
  $('ptime').textContent = formatTime(left);
  $('pnum').textContent = pomodoroState.n;
  $('pmode').textContent = (pomodoroState.mode === 'work' ? 'Session #' : 'Break #') + pomodoroState.n;
  $('pomo').classList.toggle('break', pomodoroState.mode === 'break');
  $('pomo').classList.toggle('running', pomodoroState.running);
  $('pomo').classList.toggle('partway', !pomodoroState.running && left < total); /* shows ↺ */
  $('pomo').title = (pomodoroState.mode === 'work' ? 'Session #' : 'Break #') + pomodoroState.n;
  $('pgo').textContent = pomodoroState.running ? 'Pause' : 'Start';
  $('ring').querySelector('.fg').style.strokeDashoffset = String(RING_CIRCUMFERENCE * (1 - Math.min(1, left / total)));
  document.title = pomodoroState.running ? `${formatTime(left)} · teachme.moe` : 'teachme.moe';
  return left;
}
/* The pill grows to show a note for a few seconds (click it to close it sooner). */
const POMODORO_NOTE_MS = 9000;
let pomodoroNoteTimer = null;
function hidePomodoroNote() {
  clearTimeout(pomodoroNoteTimer);
  $('pomo').classList.remove('noting');
}
export function showPomodoroNote(text) {
  $('pnote').textContent = text;
  $('pnote').title = text;
  $('pomo').classList.add('noting');
  clearTimeout(pomodoroNoteTimer);
  pomodoroNoteTimer = setTimeout(hidePomodoroNote, POMODORO_NOTE_MS);
}
$('pnote').addEventListener('click', hidePomodoroNote);

export function onTick() {
  if (drawTimer() <= 0) {
    playChime(); /* CLING-CLING-CLING: a session or a break is over */
    if (pomodoroState.mode === 'break') pomodoroState.n++; // Session #1 → Break #1 → Session #2 → Break #2 → …
    pomodoroState.mode = pomodoroState.mode === 'work' ? 'break' : 'work';
    pomodoroState.left = (pomodoroState.mode === 'work' ? pomodoroState.work : pomodoroState.brk) * 60;
    pomodoroState.end = Date.now() + pomodoroState.left * 1000;
    saveTimerState();
    showPomodoroNote(
      pomodoroState.mode === 'break'
        ? `Session #${pomodoroState.n} done! Tea break ☕`
        : `Session #${pomodoroState.n} begins! ✿`,
    );
    bubble(
      pomodoroState.mode === 'break' ? 'Good job! Tea time ☕' : 'Break over, ganbatte ne! ✿',
      5000,
      'relaxed',
    );
    drawTimer();
  }
}
const phaseName = () => (pomodoroState.mode === 'work' ? 'Session #' : 'Break #') + pomodoroState.n;

export function startTimer() {
  if (pomodoroState.running) return;
  showPomodoroNote(pomodoroState.mode === 'work' ? `${phaseName()}: focus time ✿` : `${phaseName()}: enjoy it ☕`);
  bubble(pomodoroState.mode === 'work' ? 'Focus time! Ganbatte ne~ ✿' : 'Enjoy your break ☕', 3500);
  pomodoroState.running = true;
  pomodoroState.end = Date.now() + pomodoroState.left * 1000;
  saveTimerState();
  tickInterval = setInterval(onTick, 500);
  drawTimer();
}
export function pauseTimer() {
  if (!pomodoroState.running) return;
  pomodoroState.left = Math.max(1, Math.round((pomodoroState.end - Date.now()) / 1000));
  pomodoroState.running = false;
  clearInterval(tickInterval);
  saveTimerState();
  drawTimer();
  settleLater();
  showPomodoroNote(`${phaseName()} paused`);
}
$('pgo').onclick = () => (pomodoroState.running ? pauseTimer() : startTimer());
$('preset').onclick = () => {
  pauseTimer();
  pomodoroState.left = (pomodoroState.mode === 'work' ? pomodoroState.work : pomodoroState.brk) * 60;
  saveTimerState();
  drawTimer();
  showPomodoroNote(`${phaseName()} from the top`);
}; // restarts the current phase, keeps the number
$('preset').title = 'Restart this phase';
export function applyTimerSettings() {
  pomodoroState.work = Math.min(180, Math.max(1, +$('pwork').value || 25));
  pomodoroState.brk = Math.min(60, Math.max(1, +$('pbrk').value || 5));
  if (!pomodoroState.running) {
    pomodoroState.left = (pomodoroState.mode === 'work' ? pomodoroState.work : pomodoroState.brk) * 60;
  }
  saveTimerState();
  drawTimer();
}
$('pwork').onchange = $('pbrk').onchange = applyTimerSettings;
$('pwork').value = pomodoroState.work;
$('pbrk').value = pomodoroState.brk;
if (pomodoroState.running) {
  tickInterval = setInterval(onTick, 500);
}
drawTimer();

/* ---------- settings ---------- */
export function showStatus(text, className) {
  $('smsg').textContent = text || '';
  $('smsg').className = className || '';
}
/* ---------- what Net-san remembers about the student (tools.remember_about_student) ---------- */
async function renderStudentFacts(profile) {
  const list = $('facts');
  profile = profile || (await api('/api/student'));
  if (document.activeElement !== $('sname')) $('sname').value = (profile.name && profile.name.value) || '';
  const facts = Object.entries(profile).filter(([fact]) => fact !== 'name');
  list.innerHTML = '';
  if (!facts.length) {
    const empty = document.createElement('li');
    empty.className = 'empty';
    empty.textContent = 'Nothing else yet. Tell her about yourself in Chat!';
    list.append(empty);
    return;
  }
  for (const [fact, entry] of facts) {
    const item = document.createElement('li');
    const label = document.createElement('b');
    label.textContent = fact.replace(/_/g, ' ');
    const value = document.createElement('span');
    value.textContent = entry.value;
    const forget = document.createElement('button');
    forget.type = 'button';
    forget.className = 'ghost';
    forget.textContent = '✕';
    forget.title = `Make Net-san forget your ${label.textContent}`;
    forget.onclick = async () => renderStudentFacts(await api('/api/student/' + encodeURIComponent(fact), { method: 'DELETE' }));
    item.append(label, value, forget);
    list.append(item);
  }
}

$('snameform').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    $('sname').blur();
    await renderStudentFacts(await post('/api/student/name', { value: $('sname').value.trim() }));
    $('snamemsg').textContent = $('sname').value ? `Saved! She'll call you ${$('sname').value} ✿` : 'Name forgotten.';
  } catch (error) {
    $('snamemsg').textContent = error.message;
  }
});

export async function loadSettings() {
  $('snamemsg').textContent = '';
  renderStudentFacts().catch((error) => showStatus(error.message, 'err'));
  renderUsage().catch(() => {});
  $('pwork').value = pomodoroState.work;
  $('pbrk').value = pomodoroState.brk;
  $('psound').checked = store.get('sound', true) !== false;
  $('pclicks').checked = clicksOn();
  $('pvoice').checked = voiceOn();
  $('pquiet').checked = isQuiet();
  $('fih').checked = fihWanted();
  showStatus('');
  try {
    applyConfig(await api('/api/config'));
    await showProvider(config.provider);
  } catch (error) {
    showStatus(error.message, 'no');
  }
}

/* ---------- who teaches: provider tabs, key, model ----------
   Each provider keeps its own key and model on the server (llm.py). The tab shown is not the one in
   use until "Save & use" is pressed. */
const OTHER_MODEL = '__other__';
let config = { providers: [] };
let shownProvider = '';

const providerInfo = (id) => config.providers.find((provider) => provider.id === id) || {};

function applyConfig(saved) {
  config = saved;
  $('cmax').value = saved.max_tokens;
  $('ceff').value = saved.reasoning_effort;
  $('cthink').checked = saved.thinking;
  renderWebLookup();
}

/* ---------- looking things up (backend/web_lookup.py) ---------- */
function renderWebLookup() {
  $('wsearch').checked = config.web_search;
  const withClaude = config.provider === 'anthropic';
  let service = 'Searches go to Wikipedia (free, no key). A Tavily key lets her search the whole web (tavily.com, free tier).';
  if (config.search_service === 'tavily') service = 'Searches go to Tavily (the key below).';
  if (withClaude) service = "With Claude she uses Anthropic's own web search, billed with your Claude usage.";
  $('wservice').textContent = config.web_search ? service : 'Off: she teaches from what she knows.';
  $('wkeyrow').hidden = withClaude;
  $('wsave').hidden = withClaude; /* the switch saves itself; Save is for the key */
  $('wkey').value = '';
  $('wkeyhint').textContent = config.search_key_hint ? `Key saved (${config.search_key_hint}).` : '';
  $('wforget').hidden = withClaude || !config.search_key_hint;
}

async function saveWebLookup(changes, done) {
  $('wmsg').textContent = 'Saving…';
  $('wmsg').className = '';
  try {
    applyConfig(await post('/api/config', { provider: config.provider, ...changes }));
    $('wmsg').textContent = done;
    $('wmsg').className = 'ok';
  } catch (error) {
    $('wmsg').textContent = error.message;
    $('wmsg').className = 'no';
  }
}

$('wsearch').onchange = () =>
  saveWebLookup({ web_search: $('wsearch').checked }, $('wsearch').checked ? 'On ✓ she checks her facts' : 'Off ✓');
$('wsave').onclick = () => {
  const key = $('wkey').value.trim();
  saveWebLookup(key ? { web_search: $('wsearch').checked, search_key: key } : { web_search: $('wsearch').checked }, 'Saved ✓');
};
$('wforget').onclick = () => saveWebLookup({ search_key: '-' }, 'Key forgotten ✓');

function drawProviderTabs() {
  const tabs = $('ptabs');
  tabs.innerHTML = '';
  config.providers.forEach((provider) => {
    const tab = element('button', '', provider.name);
    tab.type = 'button';
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-selected', String(provider.id === shownProvider));
    if (provider.id === config.provider) {
      const badge = element('span', 'inuse', '✓');
      badge.title = 'Net-san uses this one now';
      tab.append(badge);
    }
    tab.onclick = () => showProvider(provider.id);
    tabs.appendChild(tab);
  });
}

async function showProvider(providerId) {
  shownProvider = providerId;
  const provider = providerInfo(providerId);
  drawProviderTabs();
  $('phelp').textContent = provider.help || '';
  $('ckey').value = '';
  $('ckeyhint').textContent = provider.key_hint ? `Key saved (${provider.key_hint}). Leave blank to keep it.` : 'Not set yet: paste a key.';
  $('cbaserow').hidden = providerId !== 'custom';
  $('cbase').value = provider.base_url || '';
  await loadModels(providerId);
}

/* The model list: live from the provider when it can be asked, its suggestions otherwise. */
async function loadModels(providerId) {
  const select = $('cmodel');
  const chosen = providerInfo(providerId).model;
  select.innerHTML = '';
  select.appendChild(element('option', '', 'Asking for the models…'));
  $('cmodelnote').textContent = '';
  let listing;
  try {
    listing = await api('/api/config/models?provider=' + encodeURIComponent(providerId));
  } catch (error) {
    listing = { models: [], live: false, note: error.message };
  }
  if (shownProvider !== providerId) return; /* the student switched tabs meanwhile */
  select.innerHTML = '';
  const models = listing.models.slice();
  if (chosen && !models.some((model) => model.id === chosen)) models.unshift({ id: chosen, name: chosen });
  models.forEach((model) => {
    const option = element('option', '', model.name === model.id ? model.id : `${model.name} (${model.id})`);
    option.value = model.id;
    select.appendChild(option);
  });
  const other = element('option', '', 'Type another…');
  other.value = OTHER_MODEL;
  select.appendChild(other);
  select.value = chosen || (models[0] && models[0].id) || OTHER_MODEL;
  $('cotherrow').hidden = select.value !== OTHER_MODEL;
  const modelCount = `${models.length} model${models.length === 1 ? '' : 's'}`;
  const source = listing.live ? `${modelCount} from ${providerInfo(providerId).name}.` : '';
  $('cmodelnote').textContent = [source, listing.note].filter(Boolean).join(' ');
}

$('cmodel').onchange = () => {
  $('cotherrow').hidden = $('cmodel').value !== OTHER_MODEL;
  if (!$('cotherrow').hidden) $('cother').focus();
};
$('crefresh').onclick = () => loadModels(shownProvider);

const chosenModel = () => ($('cmodel').value === OTHER_MODEL ? $('cother').value.trim() : $('cmodel').value);

/* Saves the shown provider (key, model, base URL) and makes it the one in use. */
async function saveProvider() {
  const providerId = shownProvider;
  const newKeyTyped = !!$('ckey').value.trim();
  const saved = await post('/api/config', {
    provider: providerId,
    api_key: $('ckey').value || null,
    model: chosenModel() || null,
    base_url: providerId === 'custom' ? $('cbase').value : null,
    max_tokens: +$('cmax').value || 8192,
    reasoning_effort: $('ceff').value,
    thinking: $('cthink').checked,
  });
  applyConfig(saved);
  await showProvider(providerId); /* a new key may unlock the live model list */
  return { saved, newKeyTyped };
}

$('csave').onclick = async () => {
  showStatus('Saving…');
  try {
    const { saved, newKeyTyped } = await saveProvider();
    const name = providerInfo(saved.provider).name;
    showStatus(`Saved ✓ Net-san now uses ${name} · ${saved.model}${newKeyTyped ? ' (key stored)' : ''}`, 'ok');
  } catch (error) {
    showStatus(error.message, 'no');
  }
};
$('ctest').onclick = async () => {
  showStatus('Saving and testing…');
  try {
    await saveProvider();
    const test = await post('/api/config/test', {});
    if (test.ok) showStatus(`Connected ✓ ${test.model} replied “${test.reply}”`, 'ok');
    else showStatus('Saved, but the test failed: ' + test.error, 'no');
  } catch (error) {
    showStatus(error.message, 'no');
  }
};
$('pcount').onclick = () => {
  pauseTimer();
  pomodoroState.n = 1;
  pomodoroState.mode = 'work';
  pomodoroState.left = pomodoroState.work * 60;
  saveTimerState();
  drawTimer();
  settleLater();
  $('pcounthint').textContent = 'Reset: next up is Session #1.';
};
$('psound').onchange = () => store.set('sound', $('psound').checked);
$('pclicks').onchange = () => store.set('clicks', $('pclicks').checked);
$('pvoice').onchange = () => {
  store.set('voice', $('pvoice').checked);
  if (!$('pvoice').checked) stopVoice();
};
$('pquiet').onchange = () => setQuiet($('pquiet').checked);
$('fih').onchange = () => {
  setFih($('fih').checked);
  $('fihmsg').textContent = $('fih').checked ? 'She went to put it on~ Go and see her.' : 'She went to take it off.';
};

/* ---------- study usage readout (teacher-memory/usage.jsonl) ---------- */
function formatTokens(count) {
  if (!count) return '0';
  if (count >= 1000000) return (count / 1000000).toFixed(2).replace(/\.00$/, '') + 'M';
  if (count >= 1000) return (count / 1000).toFixed(1).replace(/\.0$/, '') + 'k';
  return String(count);
}

function formatCost(usd) {
  if (usd === null || usd === undefined) return '—';
  if (usd < 0.01 && usd > 0) return '<$0.01';
  return '~$' + usd.toFixed(2);
}

function formatCachePercent(rate) {
  return Math.round((rate || 0) * 100) + '%';
}

function usageStatTile(label, bucket) {
  const tile = element('div', 'ustat');
  tile.append(
    element('span', 'ustat-label', label),
    element('strong', '', `${formatTokens(bucket.input)} in · ${formatTokens(bucket.output)} out`),
    element('small', '', `${bucket.requests} calls · ${formatCachePercent(bucket.cache_rate)} cached · ${formatCost(bucket.estimated_usd)}`),
  );
  return tile;
}

async function renderUsage() {
  const summary = $('usagesummary');
  const body = $('usagebody');
  const details = $('usagedetails');
  try {
    const data = await api('/api/usage?days=7');
    if (!data.all_time || !data.all_time.requests) {
      summary.textContent = 'No model requests logged yet — start a lesson or chat to see usage here.';
      body.innerHTML = '';
      details.hidden = true;
      return;
    }
    details.hidden = false;
    const today = data.today;
    const week = data.window;
    summary.textContent =
      `Today: ${formatTokens(today.input)} in / ${formatTokens(today.output)} out (${formatCachePercent(today.cache_rate)} cached, ${formatCost(today.estimated_usd)}) · ` +
      `Last ${data.days}d: ${formatTokens(week.input)} in / ${formatTokens(week.output)} out (${formatCost(week.estimated_usd)})`;

    body.innerHTML = '';
    const statsGrid = element('div', 'ustats');
    statsGrid.append(
      usageStatTile('Last 24h', today),
      usageStatTile(`Last ${data.days} days`, week),
      usageStatTile('All time', data.all_time),
    );
    body.appendChild(statsGrid);

    if (data.by_model && data.by_model.length) {
      const list = element('ul', 'umodels');
      data.by_model.forEach((entry) => {
        const row = element('li');
        row.append(
          element('b', '', `${entry.provider} · ${entry.model}`),
          element(
            'span',
            '',
            `${entry.requests} calls · ${formatTokens(entry.input)} in (${formatCachePercent(entry.cache_rate)} cached) · ${formatTokens(entry.output)} out · ${formatCost(entry.estimated_usd)}`,
          ),
        );
        list.appendChild(row);
      });
      body.appendChild(list);
    }
  } catch (error) {
    summary.textContent = 'Could not read usage log: ' + error.message;
  }
}

$('usagerefresh').onclick = () => renderUsage();

hooks.pomodoro = () => pomodoroState;
