/* engines.js — showing Net-san's engines (interactive JS simulations) safely.

   Every engine runs in an <iframe sandbox="allow-scripts"> WITHOUT allow-same-origin: it gets an
   opaque origin, so it cannot read the app, its cookies or localStorage, call the API, open
   popups or navigate the page. Its Content-Security-Policy only lets it load scripts from the
   three public CDNs (and the chalk font); every other request (fetch, images, frames) is blocked.
   It talks to the app only through postMessage (see engine-host.js). */
import { state } from './state.js';
import { api, post } from './util.js';

export const ALLOWED_SCRIPT_HOSTS = ['https://cdnjs.cloudflare.com', 'https://cdn.jsdelivr.net', 'https://unpkg.com'];
const MAX_FRAME_HEIGHT = 560;
const READY_TIMEOUT_MS = 8000; /* a CDN library that never loads counts as broken */

const CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  `script-src 'unsafe-inline' 'unsafe-eval' ${ALLOWED_SCRIPT_HOSTS.join(' ')}`,
  "style-src 'unsafe-inline' https://fonts.googleapis.com",
  'font-src https://fonts.gstatic.com',
  'img-src data: blob:',
].join('; ');

const FRAME_STYLE = `
  html,body{margin:0;background:transparent;color:#f4f4ee;font-family:"Klee One","Comic Sans MS",sans-serif;font-size:15px;overflow:hidden}
  #stage{width:100%} #stage canvas,#stage svg{display:block;max-width:100%}
  .kit-label{margin:4px 2px;color:#ffe066}
  #controls{display:flex;flex-wrap:wrap;gap:6px 16px;align-items:center;padding:8px 2px 2px;border-top:1px dashed rgba(244,244,238,.3);margin-top:6px}
  .control{display:flex;align-items:center;gap:6px} .control span{opacity:.9}
  .control input[type=range]{accent-color:#ff7eb6;width:130px} .control output{min-width:3.2em;color:#ffe066}
  .control select,.control input[type=text]{font:inherit;background:rgba(0,0,0,.25);color:#f4f4ee;border:1px solid rgba(244,244,238,.4);border-radius:8px;padding:2px 8px}
  .buttons{display:flex;gap:6px;margin-left:auto}
  .buttons button{font:inherit;font-size:16px;cursor:pointer;background:rgba(255,255,255,.12);color:#f4f4ee;border:1px solid rgba(244,244,238,.45);border-radius:999px;min-width:2.2em;padding:1px 10px}
  .buttons button:hover{background:rgba(255,126,182,.35)}`;

let hostScript = null; /* engine-host.js, fetched once and inlined into every frame */
async function loadHostScript() {
  if (!hostScript) hostScript = await (await fetch('/js/engine-host.js')).text();
  return hostScript;
}

/* ---------- the engine records (name -> {name, title, schema, code, libraries, ...}) ---------- */
export async function loadEngines() {
  try {
    const list = await api('/api/engines?code=1');
    state.engines = Object.fromEntries(list.map((engine) => [engine.name, engine]));
  } catch (error) {
    state.engines = state.engines || {};
  }
  return state.engines;
}

export async function engineNamed(name) {
  if (!state.engines || !state.engines[name]) await loadEngines();
  return state.engines[name] || null;
}

function scriptTagsFor(libraries) {
  return (libraries || [])
    .filter((url) => ALLOWED_SCRIPT_HOSTS.some((host) => url.startsWith(host + '/')))
    .map((url) => `<script src="${url.replace(/"/g, '')}"></script>`)
    .join('');
}

/* Inline script content must never contain "</script", or it would end the tag early. */
const inlineSafe = (code) => String(code).replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');

async function frameDocument(engine, params, challenge) {
  const config = { schema: engine.schema || [], params: params || {}, challenge: challenge || null };
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${CONTENT_SECURITY_POLICY}">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Klee+One:wght@400;600&display=swap">
<style>${FRAME_STYLE}</style>${scriptTagsFor(engine.libraries)}
</head><body><div id="stage"></div><div id="controls"></div>
<script>window.ENGINE_CONFIG = ${inlineSafe(JSON.stringify(config))};</script>
<script>${inlineSafe(engine.code)}
;window.createEngine = typeof createEngine === 'function' ? createEngine : window.createEngine;</script>
<script>${inlineSafe(await loadHostScript())}</script>
</body></html>`;
}

/* ---------- messages from frames ---------- */
const frameHandlers = new Map(); /* frame window -> handler */
window.addEventListener('message', (event) => {
  const handler = frameHandlers.get(event.source);
  if (handler && event.data && event.data.engineFrame) handler(event.data);
});

/* ---------- repairing a broken engine (once per engine per visit, shared by all its frames) ---------- */
const repairs = new Map(); /* engine name -> Promise<engine | null> */
export function repairEngine(name, errorMessage, force = false) {
  if (force) repairs.delete(name);
  if (!repairs.has(name)) {
    repairs.set(
      name,
      post(`/api/engines/${encodeURIComponent(name)}/repair`, { error: errorMessage })
        .then((engine) => {
          state.engines[name] = engine;
          return engine;
        })
        .catch(() => null),
    );
  }
  return repairs.get(name);
}

/* ---------- mounting ---------- */
/* Shows engine `name` with `params` inside `container`. Options:
     challenge: {check} to report 'challenge-met'; onChallengeMet(), onInteraction(), onBroken()
   A broken engine is sent to Net-san for one repair; if it still fails, a fallback is shown. */
export async function mountEngine(container, name, params, options = {}) {
  container.classList.add('engine');
  const engine = await engineNamed(name);
  if (!engine) return showBroken(container, name, 'This engine no longer exists.', options, false);
  await mountFrame(container, engine, params, options, { repairedAlready: false });
}

async function mountFrame(container, engine, params, options, { repairedAlready }) {
  container.innerHTML = '';
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.setAttribute('title', `Interactive: ${engine.title || engine.name}`);
  frame.className = 'engine-frame';
  frame.style.height = '320px';
  frame.srcdoc = await frameDocument(engine, params, options.challenge);
  container.appendChild(frame);

  let settled = false;
  const readyTimer = setTimeout(() => {
    if (!settled) onError('The engine did not start within 8 seconds (a library may have failed to load).');
  }, READY_TIMEOUT_MS);

  async function onError(message) {
    if (settled === 'failed') return;
    settled = 'failed';
    clearTimeout(readyTimer);
    frameHandlers.delete(frame.contentWindow);
    if (repairedAlready) return showBroken(container, engine.name, message, options, true, params);
    container.innerHTML = '<div class="engine-fixing"><span class="spin">✿</span> Oops, my engine tripped~ Net-san is fixing it…</div>';
    const repaired = await repairEngine(engine.name, message);
    if (!container.isConnected) return;
    if (repaired) mountFrame(container, repaired, params, options, { repairedAlready: true });
    else showBroken(container, engine.name, message, options, true, params);
  }

  frameHandlers.set(frame.contentWindow, (message) => {
    if (message.type === 'ready') {
      settled = true;
      clearTimeout(readyTimer);
    } else if (message.type === 'error') {
      onError(message.message);
    } else if (message.type === 'resize') {
      frame.style.height = Math.min(MAX_FRAME_HEIGHT, Math.max(120, message.height + 4)) + 'px';
    } else if (message.type === 'interaction' && options.onInteraction) {
      options.onInteraction();
    } else if (message.type === 'challenge-met' && options.onChallengeMet) {
      options.onChallengeMet();
    }
  });
}

function showBroken(container, name, message, options, canRetry, params) {
  container.innerHTML = '';
  const box = document.createElement('div');
  box.className = 'engine-broken';
  box.textContent = '⚠ This interactive picture broke. ';
  box.title = message;
  if (canRetry) {
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.textContent = 'Try fixing again';
    retry.onclick = async () => {
      box.textContent = 'Net-san is fixing it… ✎';
      const repaired = await repairEngine(name, message, true);
      if (repaired) mountFrame(container, repaired, params, options, { repairedAlready: true });
      else showBroken(container, name, message, options, true, params);
    };
    box.appendChild(retry);
  }
  container.appendChild(box);
  if (options.onBroken) options.onBroken();
}
