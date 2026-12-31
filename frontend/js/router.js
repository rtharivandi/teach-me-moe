/* router.js — the part of the URL after # decides the page:
     #/home, #/lesson/<id>, #/notes/<chapter id>[/<concept id>], #/slides, #/engines, #/chat, #/cards, #/settings
   Every page is a <section class="view" id="v-<name>"> in index.html; setView shows one and tells
   its module to fill it in. */
import { hasActiveDeck, loadDecks, showPane } from './cards.js';
import { chatRender } from './chat.js';
import { changeIfNeeded } from './fih.js';
import { openGallery } from './gallery.js';
import { renderHome } from './home.js';
import { openSession } from './lesson.js';
import { renderLibrary, revealLesson } from './library.js';
import { leaveNotes, openNotes } from './notes.js';
import { loadSettings } from './settings.js';
import { skitClear } from './skits.js';
import { openSlides } from './slides.js';
import { state } from './state.js';
import { bubbleLine, settleLater } from './ui.js';
import { $, nav } from './util.js';

export const VIEWS = ['home', 'lesson', 'notes', 'slides', 'engines', 'chat', 'cards', 'settings'];
const VIEWS_WITHOUT_LIBRARY = ['chat', 'settings', 'cards', 'slides', 'engines'];
const GREETING_DELAY_MS = 700;

window.addEventListener('hashchange', route);

export function setView(view) {
  if (state.view === 'notes' && view !== 'notes') {
    leaveNotes();
    renderLibrary(); /* drop the highlight on the notes row */
  }
  state.view = view;
  VIEWS.forEach((name) => $('v-' + name).classList.toggle('active', name === view));
  document.querySelector('main').classList.toggle('nosb', VIEWS_WITHOUT_LIBRARY.includes(view));
  document.querySelectorAll('nav button').forEach((button) => button.classList.toggle('on', button.dataset.nav === '#/' + view));
  document.querySelectorAll('.bubble').forEach((speechBubble) => speechBubble.classList.remove('show'));
  if (view !== 'cards') skitClear();
  if (view === 'home') {
    renderHome();
    setTimeout(greetOncePerVisit, GREETING_DELAY_MS);
  }
  if (view === 'chat') chatRender();
  if (view === 'cards') {
    showPane(hasActiveDeck() ? 'study' : 'decks');
    loadDecks();
  }
  if (view === 'settings') loadSettings();
  changeIfNeeded(); /* FIH mode switched on or off: she goes to change */
  settleLater(); /* back from a lesson, she does not keep its last face on the other pages */
}

function greetOncePerVisit() {
  if (state.view !== 'home' || sessionStorage.getItem('greeted')) return;
  try {
    sessionStorage.setItem('greeted', '1');
  } catch (storageError) {
    /* private mode: she may greet again */
  }
  bubbleLine('greet_home', 5000, 'waving');
}

export async function route() {
  const hash = location.hash;
  const notesPage = hash.match(/^#\/notes\/(c\d+)(?:\/(k\d+))?$/);
  const lessonPage = hash.match(/^#\/lesson\/(\d+)$/) || hash.match(/^#lesson=(\d+)$/);
  const destination = hash.match(/^#\/lesson\/(\d+)\/(step|final)\/([\w.-]+)(?:\/(\d+))?$/);
  if (notesPage) {
    setView('notes');
    await openNotes(notesPage[1], notesPage[2] || null);
    renderLibrary();
  } else if (destination) {
    setView('lesson');
    const [, sessionId, type, id, point] = destination;
    history.replaceState(null, '', '#/lesson/' + sessionId);
    await openSession(sessionId, { type, id, point: point === undefined ? undefined : Number(point) });
  } else if (lessonPage) {
    setView('lesson');
    if (state.sessionId !== lessonPage[1]) await openSession(lessonPage[1]);
    else revealLesson();
  } else if (hash === '#/lesson') {
    setView('lesson');
  } else if (hash === '#/slides') {
    setView('slides');
    await openSlides();
  } else if (hash === '#/engines') {
    setView('engines');
    await openGallery();
  } else if (hash === '#/chat') {
    setView('chat');
  } else if (hash === '#/cards') {
    setView('cards');
  } else if (hash === '#/settings') {
    setView('settings');
  } else {
    setView('home');
  }
}

document.querySelectorAll('[data-nav]').forEach((link) => {
  link.addEventListener('click', () => nav(link.dataset.nav));
  link.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      nav(link.dataset.nav);
    }
  });
});
