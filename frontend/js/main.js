/* main.js — starts the app: background sparkles, Net-san's drawings (/api/sprites) and lines
   (/api/lines), the library, then the page in the URL. Every other module sets itself up when it is
   imported (its buttons and listeners), so this file only decides the order of the first steps. */
import { welcome } from './board.js';
import { hydrateIcons } from './icons.js';
import { refreshHistory, updateNav } from './lesson.js';
import { loadLines } from './lines.js';
import { route } from './router.js';
import { loadVoices, playStartupGreeting } from './sounds.js';
import { state, store } from './state.js';
import { bubbleLine, preloadDrawings, say, setSprite } from './ui.js';
import { api } from './util.js';

const SPARKLE_COUNT = 14;
const PRELOAD_AFTER_MS = 3000;
const DAYS_AWAY_FOR_GREETING = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

/* the sparkles drifting over the background */
function addSparkles() {
  for (let index = 0; index < SPARKLE_COUNT; index++) {
    const sparkle = document.createElement('span');
    sparkle.className = 'spark';
    sparkle.textContent = ['✦', '✿', '✧', '♡'][index % 4];
    sparkle.style.left = Math.random() * 100 + 'vw';
    sparkle.style.fontSize = 10 + Math.random() * 16 + 'px';
    sparkle.style.animationDuration = 25 + Math.random() * 35 + 's';
    sparkle.style.animationDelay = -Math.random() * 40 + 's';
    document.body.appendChild(sparkle);
  }
}

/* "The chalk has dust on it!" for someone back after 3+ days (her line from NETSAN_LINES.md). */
function greetAfterDaysAway() {
  const lastVisit = store.get('lastVisit', null);
  store.set('lastVisit', Date.now());
  if (!lastVisit) return;
  const days = Math.floor((Date.now() - lastVisit) / DAY_MS);
  if (days >= DAYS_AWAY_FOR_GREETING) setTimeout(() => bubbleLine('back_after_days', 6000, 'waving', { days }), 1500);
}

function applyTheme(theme, save = false) {
  const isDark = theme === 'dark';
  if (isDark) {
    document.documentElement.dataset.theme = 'dark';
  } else {
    delete document.documentElement.dataset.theme;
  }
  const toggleButton = document.getElementById('themetoggle');
  if (toggleButton) {
    toggleButton.setAttribute('aria-pressed', String(isDark));
    toggleButton.title = isDark ? 'Switch to Daylight mode' : 'Switch to Evening mode';
  }
  if (save) store.set('theme', isDark ? 'dark' : 'light');
}

function initThemeToggle() {
  const savedTheme = store.get('theme', 'light');
  applyTheme(savedTheme, false);
  const toggleButton = document.getElementById('themetoggle');
  if (!toggleButton) return;
  toggleButton.addEventListener('click', () => {
    const isDark = document.documentElement.dataset.theme === 'dark';
    applyTheme(isDark ? 'light' : 'dark', true);
  });
}

async function start() {
  /* start the greeting immediately on load (no wait behind /api/voices, sprites, or lines) */
  initThemeToggle();
  playStartupGreeting();
  loadVoices();
  hydrateIcons();
  addSparkles();
  try {
    state.sprites = await api('/api/sprites');
  } catch (error) {
    /* no drawings: she simply doesn't appear */
  }
  await loadLines();
  setSprite('waving', false);
  say('Hello~ what shall we learn today?', 'waving');
  welcome();
  updateNav();
  await refreshHistory();
  if (location.hash === '#/lesson') {
    const pending = await api('/api/generations').catch(() => []);
    if (pending.length && location.hash === '#/lesson' && !state.loading) {
      history.replaceState(null, '', '#/home');
    }
  }
  await route();
  greetAfterDaysAway();
  /* fetch every expression's first drawing in the background, so switching never flashes */
  const firstDrawings = Object.values(state.sprites.expressions || {}).map((entry) => entry.frames[0]);
  setTimeout(() => preloadDrawings(firstDrawings), PRELOAD_AFTER_MS);
}

start();
