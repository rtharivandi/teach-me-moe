/* Library navigation, search and editing shared by the sidebar and two-page organiser. */
import { openNotebook, rememberLibraryScroll, renderSubjectTabs, restoreLibraryScroll, returnPages } from './library-book.js';
import { SUBJECT_ICON_CATALOG, icon, subjectIcon } from './icons.js';
import { generateSession } from './lesson.js';
import { state, store } from './state.js';
import { ask, bubble, formDialog, showMessage } from './ui.js';
import { createDragAndDrop } from './drag-and-drop.js';
import { $, api, element, nav, post } from './util.js';

export const SUBJECT_COLORS = ['#ee5d94', '#7a5cd6', '#2f9d7a', '#e08a1e', '#3b8fd9', '#c0508f'];
const STUDY_BADGES = { test: { glyph: '✎' }, review: { iconName: 'book' } };

/* Browsing has its own cursor. Only choosing a lesson changes the classroom. */
const book = $('library-book');
let choosingSubject = false;
let revealCurrent = false;
let sidebarLocation = null;
const foldedGroups = new Set();
let selectedSubjectId = store.get('librarySubject', null);
let openDrawerTarget = null;
let sortMode = store.get('librarySort', 'custom');
let filterQuery = '';
let deepMatches = { query: '', lessons: {}, concepts: {} };
let searchTimer = null;
let searchRequestId = 0;
let searchPending = false;
const SEARCH_DEBOUNCE_MS = 180;
const MIN_DEEP_SEARCH_LENGTH = 2;
const MASTERY_SCORE_THRESHOLD = 4;
const SORT_LABELS = {
  custom: 'Custom order',
  newest: 'Newest first',
  oldest: 'Oldest first',
  alpha: 'Name (A–Z)',
  'score-asc': 'Lowest score first',
  'score-desc': 'Highest score first',
};

/* Called after a lesson is deleted while it is open, so the lesson view can reset itself. */
let onLessonDeleted = () => {};
export function setLessonDeletedHandler(handler) {
  onLessonDeleted = handler;
}

export async function loadLibrary() {
  try {
    state.library = await api('/api/library');
  } catch (error) {
    /* Not "empty": say it failed, or the student thinks their lessons are gone. */
    state.library = { subjects: [] };
    renderLibrary();
    const rail = $('hist');
    rail.innerHTML = '';
    rail.appendChild(
      element(
        'div',
        'empty-lib err',
        `Couldn't load your library (${error.message}). Is the server running the latest code? Try restarting it.`,
      ),
    );
    return;
  }
  renderLibrary();
}

/* The server answers every rearranging request with the whole new library. */
export function applyLibrary(library) {
  state.library = library;
  renderLibrary();
  window.dispatchEvent(new Event('library-changed'));
}

/* Errors go to Net-san's speech bubble, which is visible in every view that shows the rail. */
export function complain(message) {
  if (book.open) {
    $('book-message').textContent = message;
    return;
  }
  showMessage(message, true);
  bubble(message, 5000, 'concerned');
}

async function changeLibrary(request) {
  try {
    applyLibrary(await request());
  } catch (error) {
    complain(error.message);
  }
}

/* ---------- lookups in the loaded library ---------- */
function* allConcepts() {
  for (const subject of state.library.subjects) {
    for (const chapter of subject.chapters) {
      for (const concept of chapter.concepts) yield { subject, chapter, concept };
    }
  }
}

/* {subject, chapter, concept} for a lesson; chapter and concept are null for reviews/tests. */
export function findLessonFiling(sessionId) {
  for (const subject of state.library.subjects) {
    if (subject.studies.some((study) => study.id === sessionId)) {
      return { subject, chapter: null, concept: null };
    }
  }
  for (const filing of allConcepts()) {
    if (filing.concept.lessons.some((lesson) => lesson.id === sessionId)) return filing;
  }
  return null;
}

export function chapterLessonCount(chapter) {
  return chapter.concepts.reduce((total, concept) => total + concept.lessons.length, 0);
}

/* ---------- small DOM helpers ---------- */

function textInput(placeholder, listId) {
  const input = element('input');
  input.type = 'text';
  input.maxLength = 80;
  input.placeholder = placeholder;
  if (listId) input.setAttribute('list', listId);
  return input;
}

/* A <datalist> of subject names, so "new chapter" can go into an existing or a new subject. */
function subjectSuggestions() {
  const list = element('datalist');
  list.id = 'subject-suggestions';
  state.library.subjects.forEach((subject) => {
    const option = element('option');
    option.value = subject.name;
    list.appendChild(option);
  });
  return list;
}

/* `getId` is a function so a name element that outlives its item (the notes page title)
   always renames whatever it currently shows. `afterRename` runs once the server agreed. */
export function makeRenamable(nameElement, kind, getId, afterRename) {
  nameElement.title = `${nameElement.textContent} · double-click to rename`;

  nameElement.addEventListener('dblclick', (event) => {
    event.preventDefault();
    event.stopPropagation();
    window.getSelection().removeAllRanges(); /* a double-click also selects the word */
    startRename(nameElement, kind, getId(), afterRename);
  });
}

function startRename(nameElement, kind, id, afterRename) {
  const currentName = nameElement.textContent;
  const replaceTarget = nameElement;
  /* a draggable parent would swallow text selection inside the field */
  const draggableParent = replaceTarget.closest('[draggable="true"]');
  if (draggableParent) draggableParent.draggable = false;

  const input = element('input', 'rename-input');
  input.type = 'text';
  input.maxLength = kind === 'lesson' ? 140 : 80;
  input.value = currentName;
  input.setAttribute('aria-label', `Rename ${kind}`);
  const row = replaceTarget.closest('.subj-pill, .chap-nav-top, .drawer-head-text, .drawer-concept-head, .lecture-card-top');
  if (row) row.classList.add('renaming');
  replaceTarget.replaceWith(input);
  input.focus();
  input.select();

  let finished = false;
  const finish = async (save) => {
    if (finished) return; /* removing the field fires blur, which would finish a second time */
    finished = true;
    const newName = input.value.trim();
    if (row) row.classList.remove('renaming');
    input.replaceWith(replaceTarget);
    if (draggableParent) draggableParent.draggable = true;
    if (!save || !newName || newName === currentName) return;
    nameElement.textContent = newName; /* show it right away; undone below if the server refuses */
    if (kind === 'lesson' && replaceTarget.title) replaceTarget.title = newName;
    try {
      applyLibrary(await post('/api/library/rename', { kind, id, name: newName }));
      if (kind === 'lesson') {
        if (state.session && state.session.id === id && state.session.lecture) {
          state.session.lecture.title = newName;
        }
        state.sessions = await api('/api/sessions').catch(() => state.sessions);
        window.dispatchEvent(new Event('sessions-changed'));
      }
      if (afterRename) afterRename();
    } catch (error) {
      nameElement.textContent = currentName;
      if (kind === 'lesson' && replaceTarget.title) replaceTarget.title = currentName;
      complain(error.message);
    }
  };

  input.addEventListener('keydown', (event) => {
    event.stopPropagation(); /* keep lesson shortcuts (arrows, space) out of the field */
    if (event.key === 'Enter') {
      event.preventDefault();
      finish(true);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      finish(false);
    }
  });
  /* inside <summary>, a click or a released Space would also open/close the folder */
  input.addEventListener('keyup', (event) => {
    event.stopPropagation();
    event.preventDefault();
  });
  input.addEventListener('click', (event) => {
    event.stopPropagation();
    event.preventDefault();
  });
  input.addEventListener('blur', () => finish(true));
}

/* ---------- drag and drop ---------- */
/* Lessons, concepts, chapters and subjects carry {kind, id}; a drop target turns that into the
   request for /api/library/move (or null if it does not take that kind). */
const libraryDragAndDrop = createDragAndDrop(['hist', 'chapter-drawer', 'book-tabs'], (drop) =>
  changeLibrary(() => post('/api/library/move', drop.request)),
);
const makeDropTarget = libraryDragAndDrop.makeDropTarget;

function makeDraggable(node, kind, id) {
  libraryDragAndDrop.makeDraggable(node, { kind, id }, { data: id });
}

/* ---------- "File under" dropdowns ---------- */
const NEW_CHAPTER = 'new-chapter';
const NEW_CONCEPT_PREFIX = 'new-concept:';

/* Where should a lesson go? Concepts grouped by "Subject › Chapter", plus new concept / new chapter.
   Returns a node whose resolveConceptId() creates what is needed and gives the concept id. */
export function conceptPicker(selectedConceptId) {
  const wrapper = element('div', 'formfields');
  const select = element('select');
  select.setAttribute('aria-label', 'Concept');
  state.library.subjects.forEach((subject) => {
    subject.chapters.forEach((chapter) => {
      const group = element('optgroup');
      group.label = `${subject.name} › ${chapter.name}`;
      chapter.concepts.forEach((concept) => {
        const option = element('option', '', concept.name);
        option.value = concept.id;
        option.selected = concept.id === selectedConceptId;
        group.appendChild(option);
      });
      const newConcept = element('option', '', `＋ New concept in ${chapter.name}…`);
      newConcept.value = NEW_CONCEPT_PREFIX + chapter.id;
      group.appendChild(newConcept);
      select.appendChild(group);
    });
  });
  const newChapter = element('option', '', '＋ New chapter…');
  newChapter.value = NEW_CHAPTER;
  select.appendChild(newChapter);

  const subjectName = textInput('Subject (existing or new)', 'subject-suggestions');
  const chapterName = textInput('New chapter name, e.g. Transport Layer');
  const conceptName = textInput('New concept name, e.g. TCP Flow Control');
  const showNameFields = () => {
    subjectName.hidden = chapterName.hidden = select.value !== NEW_CHAPTER;
    conceptName.hidden = !(select.value === NEW_CHAPTER || select.value.startsWith(NEW_CONCEPT_PREFIX));
  };
  select.addEventListener('change', showNameFields);
  showNameFields();
  wrapper.append(select, subjectName, chapterName, conceptName, subjectSuggestions());

  wrapper.resolveConceptId = async () => {
    const value = select.value;
    if (value !== NEW_CHAPTER && !value.startsWith(NEW_CONCEPT_PREFIX)) return value;
    const name = conceptName.value.trim();
    if (!name) throw new Error('Give the new concept a name first ✎');
    let body;
    if (value === NEW_CHAPTER) {
      body = { name, chapter_name: chapterName.value.trim(), subject_name: subjectName.value.trim() };
      if (!body.subject_name || !body.chapter_name) throw new Error('Fill in the subject and the chapter ✎');
    } else {
      body = { name, chapter_id: value.slice(NEW_CONCEPT_PREFIX.length) };
    }
    return (await post('/api/library/concepts', body)).concept_id;
  };
  return wrapper;
}

/* Where should a concept go? Chapters grouped by subject, plus "new chapter".
   Returns a node whose moveRequest(conceptId) gives the body for /api/library/move. */
export function chapterPicker(selectedChapterId) {
  const wrapper = element('div', 'formfields');
  const select = element('select');
  select.setAttribute('aria-label', 'Chapter');
  state.library.subjects.forEach((subject) => {
    const group = element('optgroup');
    group.label = subject.name;
    subject.chapters.forEach((chapter) => {
      const option = element('option', '', chapter.name);
      option.value = chapter.id;
      option.selected = chapter.id === selectedChapterId;
      group.appendChild(option);
    });
    select.appendChild(group);
  });
  const newChapter = element('option', '', '＋ New chapter…');
  newChapter.value = NEW_CHAPTER;
  select.appendChild(newChapter);

  const subjectName = textInput('Subject (existing or new)', 'subject-suggestions');
  const chapterName = textInput('New chapter name');
  const showNameFields = () => (subjectName.hidden = chapterName.hidden = select.value !== NEW_CHAPTER);
  select.addEventListener('change', showNameFields);
  showNameFields();
  wrapper.append(select, subjectName, chapterName, subjectSuggestions());

  wrapper.selectedChapterId = () => (select.value === NEW_CHAPTER ? null : select.value);
  wrapper.moveRequest = (conceptId) => {
    if (select.value !== NEW_CHAPTER) return { kind: 'concept', id: conceptId, to: select.value };
    const request = {
      kind: 'concept',
      id: conceptId,
      new_chapter: chapterName.value.trim(),
      subject_name: subjectName.value.trim(),
    };
    if (!request.new_chapter || !request.subject_name) throw new Error('Fill in the subject and the chapter ✎');
    return request;
  };
  return wrapper;
}

async function openLessonMenu(lesson, concept, chapter) {
  const body = element('div', 'formfields');
  const rename = element('button', 'ghost', 'Rename lesson');
  rename.type = 'button';
  rename.onclick = () => {
    $('formdlg').close();
    const card = Array.from($('chapter-drawer').querySelectorAll('.lecture-card')).find((item) => item.dataset.lessonId === lesson.id);
    if (card) startRename(card.querySelector('.lecture-card-title'), 'lesson', lesson.id);
  };
  body.append(rename);
  if (concept && chapter) {
    const notes = element('button', 'ghost', 'Open concept notes');
    notes.type = 'button';
    notes.onclick = () => {
      $('formdlg').close();
      nav(`#/notes/${chapter.id}/${concept.id}`);
    };
    body.append(notes);
  }
  let picker = null;
  if (concept) {
    picker = conceptPicker(concept.id);
    body.append(element('label', 'formlabel', 'File under'), picker);
  } else {
    body.appendChild(element('p', 'formnote', 'Reviews and tests stay with their subject.'));
  }
  const choice = await formDialog({
    title: lesson.title || 'Lesson',
    body,
    okLabel: concept ? 'Move' : 'Close',
    dangerLabel: 'Delete lesson',
  });
  if (choice === 'danger') return deleteLesson(lesson);
  if (choice !== 'ok' || !concept) return;
  try {
    const conceptId = await picker.resolveConceptId();
    if (conceptId === concept.id) return loadLibrary();
    await changeLibrary(() => post('/api/library/move', { kind: 'lesson', id: lesson.id, to: conceptId }));
  } catch (error) {
    complain(error.message);
    await loadLibrary();
  }
}

async function deleteLesson(lesson) {
  if (!(await ask(`Delete "${lesson.title || 'this lesson'}"?`, 'Delete'))) return;
  try {
    await api('/api/sessions/' + lesson.id, { method: 'DELETE' });
    state.sessions = state.sessions.filter((session) => session.id !== lesson.id);
    if (lesson.id === state.sessionId) onLessonDeleted();
    await loadLibrary();
    window.dispatchEvent(new Event('library-changed'));
  } catch (error) {
    complain(error.message);
  }
}

/* ---------- rendering ---------- */
function normalizeSearchText(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/['’]s\b/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function searchTokens(query) {
  return normalizeSearchText(query).split(' ').filter(Boolean);
}

/* Safely renders a search snippet with matched tokens wrapped in <mark> (no innerHTML). */
function highlightedSnippet(match, query) {
  const box = element('div', 'matchsnip');
  box.appendChild(element('span', 'matchwhere', match.where));
  const textSpan = element('span', 'matchtext');
  const snippet = String(match.snippet || '');
  const tokens = searchTokens(query);
  if (!tokens.length || !snippet) {
    textSpan.textContent = snippet;
    box.appendChild(textSpan);
    return box;
  }
  const escaped = tokens
    .slice()
    .sort((first, second) => second.length - first.length)
    .map((token) => token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + "(?:['’]s)?");
  const matcher = new RegExp(`(${escaped.join('|')})`, 'gi');
  let cursor = 0;
  let found;
  while ((found = matcher.exec(snippet)) !== null) {
    if (found.index > cursor) textSpan.appendChild(document.createTextNode(snippet.slice(cursor, found.index)));
    textSpan.appendChild(element('mark', '', found[0]));
    cursor = found.index + found[0].length;
    if (!found[0].length) break;
  }
  if (cursor < snippet.length) textSpan.appendChild(document.createTextNode(snippet.slice(cursor)));
  box.appendChild(textSpan);
  return box;
}

function conceptMatchRow(concept, chapter, match) {
  const row = element('button', 'concept-match');
  row.type = 'button';
  row.appendChild(highlightedSnippet(match, filterQuery));
  if (match.where === 'Notes') {
    row.title = `Open TL;DR notes for ${concept.name}`;
    row.onclick = () => nav(`#/notes/${chapter.id}/${concept.id}`);
  } else {
    row.title = `Matched in slides for ${concept.name}`;
    row.onclick = () => {
      if (concept.lessons.length) nav('#/lesson/' + concept.lessons[0].id);
      else nav(`#/notes/${chapter.id}/${concept.id}`);
    };
  }
  return row;
}

function masteryFlagIcon(lesson) {
  if (lesson.best !== null && lesson.best !== undefined && lesson.best >= MASTERY_SCORE_THRESHOLD) {
    return icon('flagGreen');
  }
  return icon('flagYellow');
}

function lessonStatusText(lesson, compact) {
  if (lesson.best === null || lesson.best === undefined) return 'In progress';
  if (compact) return `★ ${lesson.best}/5`;
  if (lesson.best >= MASTERY_SCORE_THRESHOLD) return `★ ${lesson.best}/5 · Mastered`;
  return `★ ${lesson.best}/5 · Revisit`;
}

function lectureCard(lesson, concept, chapter, studyBadge, showConceptNotesPill) {
  const isCurrent = lesson.id === state.sessionId;
  const card = element('div', 'lecture-card' + (isCurrent ? ' active' : ''));
  card.dataset.lessonId = lesson.id;

  const openButton = element('button', 'lecture-card-btn');
  openButton.type = 'button';
  openButton.title = `${lesson.title || 'Untitled lesson'} · click to open lecture · double-click title to rename`;

  const top = element('div', 'lecture-card-top');
  const flagSlot = element('span', 'lecture-flag');
  if (studyBadge && studyBadge.iconName) {
    flagSlot.appendChild(icon(studyBadge.iconName));
  } else if (studyBadge && studyBadge.glyph) {
    flagSlot.appendChild(element('span', 't-glyph', studyBadge.glyph));
  } else {
    flagSlot.appendChild(masteryFlagIcon(lesson));
  }
  const titleSpan = element('span', 'lecture-card-title', lesson.title || 'Untitled lesson');
  top.append(flagSlot, titleSpan);
  openButton.appendChild(top);

  const deepMatch = filterQuery.trim() ? deepMatches.lessons[lesson.id] : null;
  if (deepMatch && deepMatch.where !== 'Title') {
    openButton.appendChild(highlightedSnippet(deepMatch, filterQuery));
  }

  const strip = element('div', 'lecture-card-strip');
  const meta = element('span', 'lecture-card-meta', lessonStatusText(lesson, showConceptNotesPill));
  strip.append(meta);
  if (!book.open && !studyBadge) {
    card.classList.add('compact-lesson');
    meta.title = lessonStatusText(lesson, false);
    meta.setAttribute('aria-label', meta.title);
    meta.textContent = lesson.best == null ? '○' : '★ ' + lesson.best;
  }
  openButton.appendChild(strip);

  let openTimer = null;
  openButton.addEventListener('click', (event) => {
    if (openTimer || event.target.closest('.rename-input')) return;
    openTimer = setTimeout(() => {
      openTimer = null;
      leaveBook();
      nav('#/lesson/' + lesson.id);
    }, 300);
  });
  titleSpan.addEventListener('dblclick', (event) => {
    clearTimeout(openTimer);
    openTimer = null;
    event.preventDefault();
    event.stopPropagation();
    startRename(titleSpan, 'lesson', lesson.id);
  });

  const menuButton = element('button', 'lecture-card-menu', '⋯');
  menuButton.type = 'button';
  menuButton.title = concept ? 'Rename, notes, move or delete' : 'Rename or delete';
  menuButton.setAttribute('aria-label', 'Options for ' + lesson.title);
  menuButton.onclick = (event) => {
    event.stopPropagation();
    openLessonMenu(lesson, concept, chapter);
  };

  if (showConceptNotesPill && concept && chapter && book.open) {
    const miniNotes = element('button', 'drawer-mini-notes');
    miniNotes.type = 'button';
    miniNotes.title = `Open TL;DR notes for ${concept.name}`;
    miniNotes.append(icon('notes'), ' Notes');
    miniNotes.onclick = (event) => {
      event.stopPropagation();
      nav(`#/notes/${chapter.id}/${concept.id}`);
    };
    card.appendChild(miniNotes);
  }

  card.prepend(openButton);
  card.append(menuButton);
  if (isCurrent) openButton.setAttribute('aria-current', 'page');
  if (concept) {
    makeDraggable(card, 'lesson', lesson.id);
    makeDropTarget(card, (item) =>
      item.kind === 'lesson' && item.id !== lesson.id
        ? { placement: 'before', request: { kind: 'lesson', id: item.id, to: concept.id, before: lesson.id } }
        : null,
    );
  }
  return card;
}

function notesBadge(concept) {
  if (concept.writing) return element('span', 'nbadge writing', '✎');
  if (concept.notes === 'stale') return element('span', 'nbadge stale', '•');
  return null;
}

/* Concepts planned from lecture slides have no lesson until the student opens them. */
export function buildConceptLesson(concept) {
  closeChapterDrawer();
  generateSession(
    `/api/concepts/${concept.id}/build`,
    {},
    `Net-san is turning your slides (${concept.source.slides}) into a lesson… (a minute or two)`,
  );
}

function unbuiltSlideCard(concept, chapter) {
  const card = element('div', 'lecture-card unbuilt');
  const buildButton = element('button', 'lecture-card-btn');
  buildButton.type = 'button';
  buildButton.title = `Net-san builds this lesson from “${concept.source.deck}”, slides ${concept.source.slides}`;
  buildButton.onclick = () => buildConceptLesson(concept);

  const top = element('div', 'lecture-card-top');
  const flagSlot = element('span', 'lecture-flag');
  flagSlot.appendChild(icon('flagUnbuilt'));
  const titleSpan = element('span', 'lecture-card-title', concept.name);
  top.append(flagSlot, titleSpan);

  const strip = element('div', 'lecture-card-strip');
  const meta = element('span', 'lecture-card-meta', `Slides ${concept.source.slides}`);
  const cta = element('span', 'lecture-card-cta', 'Build lecture →');
  strip.append(meta, cta);

  buildButton.append(top, strip);
  card.appendChild(buildButton);

  makeDraggable(card, 'concept', concept.id);
  makeDropTarget(card, (item) => {
    if (item.kind === 'lesson') {
      return { placement: 'into', request: { kind: 'lesson', id: item.id, to: concept.id } };
    }
    if (item.kind === 'concept' && item.id !== concept.id) {
      return { placement: 'before', request: { kind: 'concept', id: item.id, to: chapter.id, before: concept.id } };
    }
    return null;
  });
  return card;
}

function conceptGroupHeader(concept, chapter) {
  const head = element('div', 'drawer-concept-head');
  const name = element('span', 'drawer-concept-name nm', concept.name);
  makeRenamable(name, 'concept', () => concept.id);
  head.appendChild(name);
  const badge = notesBadge(concept);
  if (badge) head.appendChild(badge);

  const notesButton = element('button', 'drawer-mini-notes');
  notesButton.type = 'button';
  notesButton.title = `Open TL;DR notes for ${concept.name}`;
  notesButton.append(icon('notes'), ' Notes');
  notesButton.onclick = (event) => {
    event.stopPropagation();
    nav(`#/notes/${chapter.id}/${concept.id}`);
  };
  head.appendChild(notesButton);

  makeDraggable(head, 'concept', concept.id);
  makeDropTarget(head, (item) => {
    if (item.kind === 'lesson') {
      return { placement: 'into', request: { kind: 'lesson', id: item.id, to: concept.id } };
    }
    if (item.kind === 'concept' && item.id !== concept.id) {
      return { placement: 'before', request: { kind: 'concept', id: item.id, to: chapter.id, before: concept.id } };
    }
    return null;
  });
  return head;
}

function chapterProgress(chapter) {
  const lessons = chapterLessons(chapter);
  if (!lessons.length) return { percent: 0, revisitOnly: false };
  const masteredCount = lessons.filter(
    (lesson) => lesson.best !== null && lesson.best !== undefined && lesson.best >= MASTERY_SCORE_THRESHOLD,
  ).length;
  if (masteredCount > 0) {
    return { percent: Math.round((masteredCount / lessons.length) * 100), revisitOnly: false };
  }
  const scoredCount = lessons.filter((lesson) => lesson.best !== null && lesson.best !== undefined).length;
  if (scoredCount > 0) {
    return { percent: Math.max(25, Math.round((scoredCount / lessons.length) * 65)), revisitOnly: true };
  }
  return { percent: 0, revisitOnly: false };
}

function chapterNavItem(chapter, subject) {
  const isOpen =
    openDrawerTarget &&
    openDrawerTarget.type === 'chapter' &&
    openDrawerTarget.chapterId === chapter.id;
  const button = element('button', 'chap-nav-item' + (isOpen ? ' active' : ''));
  button.type = 'button';
  button.dataset.chapterId = chapter.id;
  button.setAttribute('aria-expanded', String(Boolean(isOpen)));

  const top = element('div', 'chap-nav-top');
  const name = element('span', 'chap-nav-name nm', chapter.name);
  makeRenamable(name, 'chapter', () => chapter.id);
  const count = element('span', 'chap-nav-count', `${chapterLessonCount(chapter)} ›`);
  top.append(name, count);

  const progress = chapterProgress(chapter);
  const bar = element('div', 'chap-nav-bar');
  const fill = element('span', 'chap-nav-bar-fill' + (progress.revisitOnly ? ' revisit' : ''));
  fill.style.width = `${progress.percent}%`;
  bar.appendChild(fill);

  button.append(top, bar);
  activateUnlessRenaming(button, () => {
    if (isOpen && !book.open) {
      closeChapterDrawer();
    } else {
      openChapterDrawer(subject.id, chapter.id);
    }
  });

  makeDraggable(button, 'chapter', chapter.id);
  makeDropTarget(button, (item) => {
    if (item.kind === 'concept') {
      return { placement: 'into', request: { kind: 'concept', id: item.id, to: chapter.id } };
    }
    if (item.kind === 'lesson' && chapter.concepts.length) {
      return { placement: 'into', request: { kind: 'lesson', id: item.id, to: chapter.concepts[0].id } };
    }
    if (item.kind === 'chapter' && item.id !== chapter.id) {
      return { placement: 'before', request: { kind: 'chapter', id: item.id, to: subject.id, before: chapter.id } };
    }
    return null;
  });
  return button;
}

function studiesNavItem(subject) {
  const isOpen =
    openDrawerTarget &&
    openDrawerTarget.type === 'studies' &&
    openDrawerTarget.subjectId === subject.id;
  const button = element('button', 'chap-nav-item studies-nav' + (isOpen ? ' active' : ''));
  button.type = 'button';
  button.setAttribute('aria-expanded', String(Boolean(isOpen)));
  const top = element('div', 'chap-nav-top');
  top.append(
    element('span', 'chap-nav-name', 'Tests & reviews'),
    element('span', 'chap-nav-count', `${subject.studies.length} ›`),
  );
  button.appendChild(top);
  button.onclick = () => {
    if (isOpen && !book.open) {
      closeChapterDrawer();
    } else {
      openStudiesDrawer(subject.id);
    }
  };
  return button;
}

let activeIconPicker = null;
let activeIconPickerSubjectId = null;

function closeSubjectIconPicker() {
  if (activeIconPicker) {
    activeIconPicker.remove();
    activeIconPicker = null;
    activeIconPickerSubjectId = null;
  }
}

function openSubjectIconPicker(subject, anchor, badgeColor) {
  const togglingSame = activeIconPickerSubjectId === subject.id;
  closeSubjectIconPicker();
  if (togglingSame) return;

  const popover = element('div', 'icon-picker card');
  popover.setAttribute('role', 'dialog');
  popover.setAttribute('aria-label', `Choose icon for ${subject.name}`);
  const title = element('div', 'icon-picker-title', `Icon for ${subject.name}`);
  const grid = element('div', 'icon-picker-grid');

  SUBJECT_ICON_CATALOG.forEach((choice) => {
    const option = element('button', 'icon-picker-opt' + (choice.id === subject.icon ? ' selected' : ''));
    option.type = 'button';
    option.dataset.subjectIcon = choice.id;
    option.title = choice.label;
    const badge = element('span', 'icon-picker-badge');
    badge.style.background = badgeColor;
    badge.appendChild(subjectIcon(choice.id));
    option.append(badge, element('span', 'icon-picker-label', choice.label));
    option.onclick = async (event) => {
      event.stopPropagation();
      closeSubjectIconPicker();
      if (choice.id === subject.icon) return;
      try {
        applyLibrary(await post('/api/library/subject-icon', { id: subject.id, icon: choice.id }));
      } catch (error) {
        complain(error.message);
      }
    };
    grid.appendChild(option);
  });

  popover.append(title, grid);
  (book.open ? book : document.body).appendChild(popover);
  activeIconPicker = popover;
  activeIconPickerSubjectId = subject.id;

  const anchorRect = anchor.getBoundingClientRect();
  const popRect = popover.getBoundingClientRect();
  const margin = 10;
  let left = anchorRect.left;
  if (left + popRect.width > window.innerWidth - margin) {
    left = Math.max(margin, window.innerWidth - popRect.width - margin);
  }
  let top = anchorRect.bottom + 6;
  if (top + popRect.height > window.innerHeight - margin) {
    top = Math.max(margin, anchorRect.top - popRect.height - 6);
  }
  popover.style.left = `${Math.round(left)}px`;
  popover.style.top = `${Math.round(top)}px`;
}

function subjectPill(subject, index, isActive) {
  const badgeColor = SUBJECT_COLORS[index % SUBJECT_COLORS.length];
  const pill = element('div', 'subj-pill' + (isActive ? ' active' : ''));
  pill.setAttribute('role', 'button');
  pill.tabIndex = 0;
  pill.dataset.subjectId = subject.id;
  pill.title = subject.name;

  const dot = element('button', 'dot');
  dot.type = 'button';
  dot.dataset.subjectIcon = subject.icon || 'book';
  dot.style.background = badgeColor;
  dot.title = 'Click to change subject icon';
  dot.setAttribute('aria-label', `Change icon for ${subject.name}`);
  dot.appendChild(subjectIcon(subject.icon));
  dot.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    openSubjectIconPicker(subject, dot, badgeColor);
  });

  const lessonCount = subject.chapters.reduce((total, chapter) => total + chapterLessonCount(chapter), 0);
  const name = element('span', 'nm', subject.name);
  makeRenamable(name, 'subject', () => subject.id);

  pill.append(dot, name, element('span', 'n', String(lessonCount)));
  const choose = () => {
    if (choosingSubject) selectSubject(subject);
    else {
      choosingSubject = true;
      renderLibrary();
      $('hist').querySelector('.subj-pill.active')?.focus();
    }
  };
  if (!choosingSubject) {
    pill.append(element('span', 'subject-chevron', '⌄'));
    pill.setAttribute('aria-label', subject.name + ' · Choose a subject');
  }
  activateUnlessRenaming(pill, choose);
  pill.addEventListener('keydown', (event) => {
    if (event.target !== pill) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      choose();
    }
  });
  enableSubjectDrag(pill, subject);
  return pill;
}

/* Give double-click rename precedence over opening the page on the first click. */
function activateUnlessRenaming(row, activate) {
  let timer = null;
  row.addEventListener('click', (event) => {
    if (event.target.closest('input, .dot')) return;
    if (event.detail && event.target.closest('.nm')) {
      clearTimeout(timer);
      timer = setTimeout(activate, 300);
    } else {
      activate();
    }
  });
  row.addEventListener('dblclick', () => clearTimeout(timer), true);
}

function enableSubjectDrag(pill, subject) {
  makeDraggable(pill, 'subject', subject.id);
  makeDropTarget(pill, (item) => {
    if (item.kind === 'chapter') {
      return { placement: 'into', request: { kind: 'chapter', id: item.id, to: subject.id } };
    }
    if (item.kind === 'subject' && item.id !== subject.id) {
      return { placement: 'before', request: { kind: 'subject', id: item.id, before: subject.id } };
    }
    return null;
  });
}

function firstPage(subject) {
  const chapter = subject.chapters[0];
  if (chapter) return { type: 'chapter', subjectId: subject.id, chapterId: chapter.id };
  return subject.studies.length ? { type: 'studies', subjectId: subject.id } : null;
}

function selectSubject(subject) {
  selectedSubjectId = subject.id;
  choosingSubject = false;
  openDrawerTarget = book.open ? firstPage(subject) : null;
  if (!book.open) {
    store.set('librarySubject', subject.id);
    expandLibrary();
  }
  clearSearch();
  renderLibrary();
  $('hist').querySelector('.subj-pill')?.focus({ preventScroll: true });
}

function openChapterDrawer(subjectId, chapterId) {
  openDrawerTarget = { type: 'chapter', subjectId, chapterId };
  showSelection();
}

function openStudiesDrawer(subjectId) {
  openDrawerTarget = { type: 'studies', subjectId };
  showSelection();
}

function showSelection() {
  choosingSubject = false;
  clearSearch();
  renderLibrary();
  if (!book.open) $('chapter-drawer').querySelector('.drawer-close')?.focus();
}

export function closeChapterDrawer() {
  openDrawerTarget = null;
  renderLibrary();
}

function syncChapterDrawerVisibility(visible) {
  $('chapter-drawer').hidden = !visible;
  document.body.classList.toggle('drawer-open', visible);
}

function renderDrawerLegend() {
  const legend = element('div', 'drawer-legend');
  const entries = [
    ['flagGreen', 'Mastered'],
    ['flagYellow', 'Revisit'],
    ['flagUnbuilt', 'Unbuilt'],
  ];
  entries.forEach(([iconName, label]) => {
    const item = element('span', 'drawer-legend-item');
    item.append(icon(iconName), label);
    legend.appendChild(item);
  });
  return legend;
}

async function promptNewSection(subject) {
  const input = textInput('e.g. QUIC, Congestion Control, TLS…');
  const field = element('div', 'field');
  field.append(element('label', '', `New section in ${subject.name}`), input);
  const choice = await formDialog({
    title: 'New section',
    body: field,
    okLabel: 'Create section',
  });
  if (choice !== 'ok') return;
  const sectionName = input.value.trim();
  if (!sectionName) return;
  try {
    await post('/api/library/concepts', {
      name: sectionName,
      chapter_name: sectionName,
      subject_name: subject.name,
    });
    await loadLibrary();
    bubble(`Created section “${sectionName}” — drag lectures onto it to file them!`, 4000, 'relaxed');
  } catch (error) {
    complain(error.message);
  }
}

async function promptNewGroup(chapter) {
  const input = textInput('e.g. QUIC, Flow Control…');
  const field = element('div', 'field');
  field.append(element('label', '', `New sub-group inside ${chapter.name}`), input);
  const choice = await formDialog({
    title: 'New group',
    body: field,
    okLabel: 'Create group',
  });
  if (choice !== 'ok') return;
  const groupName = input.value.trim();
  if (!groupName) return;
  try {
    await post('/api/library/concepts', {
      name: groupName,
      chapter_id: chapter.id,
    });
    await loadLibrary();
    bubble(`Created group “${groupName}” inside ${chapter.name}!`, 4000, 'relaxed');
  } catch (error) {
    complain(error.message);
  }
}

function renderChapterDrawer(subjects) {
  const drawerElement = $('chapter-drawer');
  if (!drawerElement) return;
  if (!openDrawerTarget) {
    syncChapterDrawerVisibility(false);
    drawerElement.innerHTML = '';
    return;
  }

  const subject = subjects.find((item) => item.id === openDrawerTarget.subjectId);
  if (!subject) {
    openDrawerTarget = null;
    syncChapterDrawerVisibility(false);
    drawerElement.innerHTML = '';
    return;
  }

  drawerElement.innerHTML = '';

  if (openDrawerTarget.type === 'studies') {
    if (!subject.studies.length) {
      openDrawerTarget = null;
      syncChapterDrawerVisibility(false);
      return;
    }
    const head = element('div', 'drawer-head');
    const headText = element('div', 'drawer-head-text');
    headText.append(
      element('div', 'drawer-kicker', subject.name),
      element('h3', 'drawer-title', 'Tests & reviews'),
    );
    const closeButton = element('button', 'drawer-close', '‹');
    closeButton.type = 'button';
    closeButton.title = 'Back to chapters';
    closeButton.setAttribute('aria-label', 'Back to chapters');
    closeButton.onclick = closeChapterDrawer;
    head.append(headText, closeButton);

    const sublabel = element('div', 'drawer-sublabel');
    sublabel.append(
      element('span', '', 'Subject sessions'),
      element('span', '', `${subject.studies.length} total`),
    );

    const scroll = element('div', 'drawer-scroll');
    subject.studies.forEach((study) => {
      scroll.appendChild(lectureCard(study, null, null, STUDY_BADGES[study.kind], false));
    });

    drawerElement.append(head, sublabel, scroll);
    syncChapterDrawerVisibility(true);
    return;
  }

  const chapter = subject.chapters.find((item) => item.id === openDrawerTarget.chapterId);
  if (!chapter) {
    openDrawerTarget = null;
    syncChapterDrawerVisibility(false);
    return;
  }

  const head = element('div', 'drawer-head');
  const headText = element('div', 'drawer-head-text');
  const kicker = element('div', 'drawer-kicker', subject.name);
  const title = element('h3', 'drawer-title nm', chapter.name);
  makeRenamable(title, 'chapter', () => chapter.id);
  headText.append(kicker, title);

  const closeButton = element('button', 'drawer-close', '‹');
  closeButton.type = 'button';
  closeButton.title = 'Back to chapters';
  closeButton.setAttribute('aria-label', 'Back to chapters');
  closeButton.onclick = closeChapterDrawer;
  head.append(headText, closeButton);

  const totalBuiltLessons = chapterLessonCount(chapter);
  const actions = element('div', 'drawer-actions');
  const notesButton = element('button', 'drawer-action-btn notes');
  notesButton.type = 'button';
  notesButton.append(icon('notes'), ' Notes');
  notesButton.onclick = () => nav(`#/notes/${chapter.id}`);

  const testButton = element('button', 'drawer-action-btn', '✎ Test me');
  testButton.type = 'button';
  testButton.disabled = totalBuiltLessons === 0;
  testButton.title = totalBuiltLessons ? `Take a test on ${chapter.name}` : 'Build a lesson first to unlock tests';
  testButton.onclick = () => {
    closeChapterDrawer();
    generateSession(
      '/api/study',
      { mode: 'test', chapter_ids: [chapter.id] },
      'Net-san is writing your test… (this can take a minute or two)',
    );
  };

  actions.append(notesButton, testButton);

  const totalItems = chapter.concepts.reduce(
    (count, concept) => count + Math.max(concept.lessons.length, concept.source ? 1 : 0),
    0,
  );
  const sublabel = element('div', 'drawer-sublabel');
  const sublabelRight = element('span', 'drawer-sublabel-right');
  const addGroupButton = element('button', 'drawer-add-group', '＋ Group');
  addGroupButton.type = 'button';
  addGroupButton.title = `Create a sub-group inside ${chapter.name}`;
  addGroupButton.onclick = () => promptNewGroup(chapter);
  sublabelRight.append(addGroupButton);
  sublabel.append(element('span', '', `${totalItems} ${totalItems === 1 ? 'lesson' : 'lessons'}`), sublabelRight);

  const scroll = element('div', 'drawer-scroll');
  appendChapterContents(scroll, chapter);
  drawerElement.append(head, actions, sublabel, scroll);
  if (book.open) drawerElement.append(renderDrawerLegend());
  syncChapterDrawerVisibility(true);
}

function appendChapterContents(scroll, chapter) {
  const query = filterQuery.trim();
  chapter.concepts.forEach((concept) => {
    const conceptMatch = query ? deepMatches.concepts[concept.id] : null;
    if (concept.lessons.length === 1) {
      if (conceptMatch) scroll.appendChild(conceptMatchRow(concept, chapter, conceptMatch));
      scroll.appendChild(lectureCard(concept.lessons[0], concept, chapter, null, true));
      return;
    }
    if (concept.lessons.length === 0 && concept.source) {
      if (conceptMatch) scroll.appendChild(conceptMatchRow(concept, chapter, conceptMatch));
      scroll.appendChild(unbuiltSlideCard(concept, chapter));
      return;
    }
    const group = element('div', 'drawer-concept-group');
    const header = conceptGroupHeader(concept, chapter);
    group.appendChild(header);
    if (concept.lessons.length > 1 && !query) {
      const toggle = element('button', 'group-toggle');
      const sync = () => {
        const folded = foldedGroups.has(concept.id);
        group.classList.toggle('folded', folded);
        toggle.textContent = folded ? '›' : '⌄';
        toggle.setAttribute('aria-expanded', String(!folded));
      };
      toggle.setAttribute('aria-label', 'Toggle ' + concept.name);
      toggle.onclick = () => {
        if (foldedGroups.has(concept.id)) foldedGroups.delete(concept.id);
        else foldedGroups.add(concept.id);
        sync();
      };
      sync();
      header.prepend(toggle);
    }
    if (conceptMatch) group.appendChild(conceptMatchRow(concept, chapter, conceptMatch));
    if (concept.lessons.length) {
      concept.lessons.forEach((lesson) => {
        group.appendChild(lectureCard(lesson, concept, chapter, null, false));
      });
    } else if (!conceptMatch) {
      group.appendChild(element('div', 'empty-chap', 'Empty: drag lectures here'));
    }
    scroll.appendChild(group);
  });

  if (!chapter.concepts.length) {
    scroll.appendChild(element('div', 'empty-chap', 'No lectures in this chapter yet.'));
  }

}

function matchesQuery(text, query) {
  const tokens = searchTokens(query);
  if (!tokens.length) return true;
  const normalized = normalizeSearchText(text);
  return tokens.every((token) => normalized.includes(token));
}

function filteredSubjects(subjects, query) {
  if (!query) return subjects;
  const matched = [];
  subjects.forEach((subject) => {
    if (matchesQuery(subject.name, query)) {
      matched.push(subject);
      return;
    }
    const chapters = [];
    subject.chapters.forEach((chapter) => {
      if (matchesQuery(chapter.name, query)) {
        chapters.push(chapter);
        return;
      }
      const concepts = [];
      chapter.concepts.forEach((concept) => {
        if (matchesQuery(concept.name, query)) {
          concepts.push(concept);
          return;
        }
        const lessons = concept.lessons.filter(
          (lesson) => matchesQuery(lesson.title, query) || Boolean(deepMatches.lessons[lesson.id]),
        );
        const conceptHit = Boolean(deepMatches.concepts[concept.id]);
        if (conceptHit) concepts.push(concept);
        else if (lessons.length) concepts.push({ ...concept, lessons });
      });
      if (concepts.length) chapters.push({ ...chapter, concepts });
    });
    const studies = subject.studies.filter(
      (study) => matchesQuery(study.title, query) || Boolean(deepMatches.lessons[study.id]),
    );
    if (chapters.length || studies.length) matched.push({ ...subject, chapters, studies });
  });
  return matched;
}

function compareNames(first, second) {
  return String(first || '').localeCompare(String(second || ''), undefined, { numeric: true, sensitivity: 'base' });
}

function lessonCreated(lesson) {
  return Number(lesson.created || 0);
}

function lessonScoreRank(lesson, ascending) {
  if (lesson.best === null || lesson.best === undefined) return 99;
  return ascending ? lesson.best : -lesson.best;
}

function sortLessons(lessons, mode) {
  if (mode === 'custom') return lessons;
  return lessons.slice().sort((first, second) => {
    if (mode === 'newest') return lessonCreated(second) - lessonCreated(first) || compareNames(first.title, second.title);
    if (mode === 'oldest') return lessonCreated(first) - lessonCreated(second) || compareNames(first.title, second.title);
    if (mode === 'alpha') return compareNames(first.title, second.title);
    if (mode === 'score-asc') {
      return lessonScoreRank(first, true) - lessonScoreRank(second, true) || lessonCreated(second) - lessonCreated(first);
    }
    if (mode === 'score-desc') {
      return lessonScoreRank(first, false) - lessonScoreRank(second, false) || lessonCreated(second) - lessonCreated(first);
    }
    return 0;
  });
}

function groupMetric(lessons, mode) {
  if (!lessons.length) return mode === 'oldest' ? Infinity : mode === 'newest' ? -1 : 99;
  if (mode === 'newest') return Math.max(...lessons.map(lessonCreated));
  if (mode === 'oldest') return Math.min(...lessons.map(lessonCreated));
  if (mode === 'score-asc') return Math.min(...lessons.map((lesson) => lessonScoreRank(lesson, true)));
  if (mode === 'score-desc') return Math.min(...lessons.map((lesson) => lessonScoreRank(lesson, false)));
  return 0;
}

function compareGroups(firstName, firstLessons, secondName, secondLessons, mode) {
  if (mode === 'alpha') return compareNames(firstName, secondName);
  if (mode === 'newest') {
    const difference = groupMetric(secondLessons, 'newest') - groupMetric(firstLessons, 'newest');
    return difference || compareNames(firstName, secondName);
  }
  if (mode === 'oldest') {
    const difference = groupMetric(firstLessons, 'oldest') - groupMetric(secondLessons, 'oldest');
    return difference || compareNames(firstName, secondName);
  }
  if (mode === 'score-asc' || mode === 'score-desc') {
    const difference = groupMetric(firstLessons, mode) - groupMetric(secondLessons, mode);
    return difference || compareNames(firstName, secondName);
  }
  return 0;
}

function subjectLessons(subject) {
  const collected = [];
  subject.chapters.forEach((chapter) => chapter.concepts.forEach((concept) => collected.push(...concept.lessons)));
  return collected;
}

function chapterLessons(chapter) {
  const collected = [];
  chapter.concepts.forEach((concept) => collected.push(...concept.lessons));
  return collected;
}

function sortedSubjects(subjects, mode) {
  if (mode === 'custom') return subjects;
  return subjects
    .map((subject) => {
      const chapters = subject.chapters
        .map((chapter) => {
          const concepts = chapter.concepts
            .map((concept) => ({ ...concept, lessons: sortLessons(concept.lessons, mode) }))
            .sort((first, second) => compareGroups(first.name, first.lessons, second.name, second.lessons, mode));
          return { ...chapter, concepts };
        })
        .sort((first, second) =>
          compareGroups(first.name, chapterLessons(first), second.name, chapterLessons(second), mode),
        );
      return { ...subject, chapters, studies: sortLessons(subject.studies, mode) };
    })
    .sort((first, second) =>
      compareGroups(first.name, subjectLessons(first), second.name, subjectLessons(second), mode),
    );
}

function updateCollapseButton() {
  const collapseButton = $('libcollapse');
  if (collapseButton) collapseButton.hidden = true;
}

function updateSortHint() {
  const hint = $('libhint');
  if (!hint) return;
  if (sortMode === 'custom') {
    hint.textContent = book.open ? 'Drag to move · Double-click to rename' : 'Double-click a title to rename';
  } else {
    hint.textContent = `Sorted: ${SORT_LABELS[sortMode] || sortMode} · Custom order to drag-reorder`;
  }
}

let sortPanelOpen = false;

function syncSortControls(hasSubjects) {
  const sortWrap = $('libsortwrap');
  const sortToggle = $('libsorttoggle');
  if (sortToggle) {
    sortToggle.hidden = !hasSubjects;
    sortToggle.classList.toggle('active', sortMode !== 'custom' || sortPanelOpen);
    sortToggle.setAttribute('aria-expanded', String(sortPanelOpen));
    sortToggle.title = sortMode === 'custom' ? 'Sort library' : `Sorted: ${SORT_LABELS[sortMode] || sortMode}`;
  }
  if (sortWrap) {
    sortWrap.hidden = !hasSubjects || !sortPanelOpen;
  }
}

/* A search is a temporary page. Clearing it restores the chapter and the scroll offset underneath. */
function clearSearch() {
  clearTimeout(searchTimer);
  searchRequestId++;
  filterQuery = '';
  searchPending = false;
  deepMatches = { query: '', lessons: {}, concepts: {} };
  $('libfilter').value = '';
  $('libfilterclear').hidden = true;
}

function renderResults(subjects) {
  const panel = $('chapter-drawer');
  const back = element('button', 'search-back', '‹ Back to library');
  back.onclick = () => {
    clearSearch();
    renderLibrary();
    $('libfilter').focus();
  };
  const scroll = element('div', 'drawer-scroll');
  const heading = (subject, chapter) => {
    const button = element('button', 'result-heading', subject.name + ' › ' + (chapter?.name || 'Tests & reviews'));
    button.onclick = () => {
      selectedSubjectId = subject.id;
      if (chapter) openChapterDrawer(subject.id, chapter.id);
      else openStudiesDrawer(subject.id);
    };
    scroll.append(button);
  };
  for (const subject of subjects) {
    for (const chapter of subject.chapters) {
      heading(subject, chapter);
      appendChapterContents(scroll, chapter);
    }
    if (subject.studies.length) {
      heading(subject, null);
      for (const study of subject.studies) scroll.append(lectureCard(study, null, null, STUDY_BADGES[study.kind], false));
    }
  }
  if (!scroll.childElementCount) {
    scroll.append(element('div', 'empty-lib', searchPending ? 'Searching lessons, notes & slides…' : 'No matches for “' + filterQuery.trim() + '”'));
  }
  panel.replaceChildren(back, scroll);
  syncChapterDrawerVisibility(true);
}

async function newSubject() {
  const body = element('div', 'formfields');
  const subject = textInput('Subject name');
  const chapter = textInput('First chapter');
  body.append(element('label', '', 'Subject'), subject, element('label', '', 'First chapter'), chapter);
  if (await formDialog({ title: 'New subject', body, okLabel: 'Create' }) !== 'ok') return;
  if (!subject.value.trim() || !chapter.value.trim()) return complain('Fill in the subject and first chapter.');
  try {
    const result = await post('/api/library/concepts', {
      subject_name: subject.value.trim(),
      chapter_name: chapter.value.trim(),
      name: chapter.value.trim(),
    });
    await loadLibrary();
    const created = state.library.subjects.find((item) => item.id === result.subject_id);
    if (created) selectSubject(created);
  } catch (error) {
    complain(error.message);
  }
}

function renderIndex(subjects, active) {
  const list = $('hist');
  list.replaceChildren();
  const add = element('button', 'chap-nav-add');
  const colours = new Map(state.library.subjects.map((subject, index) => [subject.id, index]));
  if (!active || choosingSubject) {
    list.append(element('div', 'library-label', 'Subjects'));
    for (const subject of subjects) {
      list.append(subjectPill(subject, colours.get(subject.id), subject.id === active.id));
    }
    if (!active) list.append(element('div', 'empty-lib', 'Your lessons will be filed here by subject and chapter ✿'));
    add.textContent = '＋ New subject';
    add.onclick = newSubject;
    list.append(add);
    return;
  }
  list.append(subjectPill(active, colours.get(active.id), true));
  const chapters = element('div', 'chap-nav-list');
  active.chapters.forEach((chapter, index) => {
    const row = chapterNavItem(chapter, active);
    row.querySelector('.chap-nav-top').prepend(element('span', 'chapter-number', String(index + 1).padStart(2, '0')));
    chapters.append(row);
  });
  if (active.studies.length) chapters.append(studiesNavItem(active));
  if (!chapters.childElementCount) chapters.append(element('div', 'empty-chap', 'No chapters yet.'));
  add.textContent = '＋ New section';
  add.onclick = () => promptNewSection(active);
  chapters.append(add);
  list.append(chapters);
}

function targetExists(subject, target) {
  if (!subject || subject.id !== target?.subjectId) return false;
  if (target.type === 'studies') return subject.studies.length > 0;
  return subject.chapters.some((chapter) => chapter.id === target.chapterId);
}

export function revealLesson() {
  const filing = findLessonFiling(state.sessionId);
  if (filing) {
    clearSearch();
    choosingSubject = false;
    selectedSubjectId = filing.subject.id;
    openDrawerTarget = filing.chapter
      ? { type: 'chapter', subjectId: selectedSubjectId, chapterId: filing.chapter.id }
      : { type: 'studies', subjectId: selectedSubjectId };
    if (filing.concept) foldedGroups.delete(filing.concept.id);
    revealCurrent = true;
    store.set('librarySubject', selectedSubjectId);
  }
  renderLibrary();
}

export function renderLibrary() {
  rememberLibraryScroll();
  const subjects = sortedSubjects(state.library.subjects, sortMode);
  const active = subjects.find((subject) => subject.id === selectedSubjectId) || subjects[0];
  selectedSubjectId = active?.id || null;
  if (!targetExists(active, openDrawerTarget)) openDrawerTarget = book.open && active ? firstPage(active) : null;
  if (!active && filterQuery) clearSearch();
  const query = filterQuery.trim();
  $('libfilterwrap').hidden = !active;
  syncSortControls(Boolean(active));
  updateSortHint();
  updateCollapseButton();
  renderSubjectTabs(state.library.subjects, selectedSubjectId, selectSubject, enableSubjectDrag);
  const notes = findLessonFiling(state.sessionId)?.chapter || active?.chapters.find((chapter) => chapter.id === openDrawerTarget?.chapterId);
  $('quick-search').hidden = !active;
  $('quick-notes').hidden = !notes;
  if (notes) {
    $('quick-notes').title = 'Notes · ' + notes.name;
    $('quick-notes').onclick = () => nav('#/notes/' + notes.id);
  }
  renderIndex(subjects, active);
  if (query) renderResults(filteredSubjects(subjects, query));
  else renderChapterDrawer(subjects);
  const compact = $('chapter-drawer').querySelectorAll('.compact-lesson');
  compact.forEach((card, index) => {
    const flag = card.querySelector('.lecture-flag');
    flag.replaceChildren(document.createTextNode(String(index + 1).padStart(2, '0')));
  });
  const indexKey = choosingSubject ? 'subjects' : 'chapters:' + selectedSubjectId;
  const pageKey = query ? 'results' : 'lessons:' + (openDrawerTarget?.chapterId || selectedSubjectId);
  restoreLibraryScroll(indexKey, pageKey, revealCurrent);
  revealCurrent = false;
}

function enterBook() {
  if (book.open) return;
  sidebarLocation = { selectedSubjectId, openDrawerTarget, choosingSubject, filterQuery };
  choosingSubject = false;
  closeSubjectIconPicker();
  openNotebook();
  renderLibrary();
}

function leaveBook() {
  if (!sidebarLocation) return;
  rememberLibraryScroll();
  if (book.open) book.close();
  closeSubjectIconPicker();
  returnPages();
  const previous = sidebarLocation;
  sidebarLocation = null;
  selectedSubjectId = previous.selectedSubjectId;
  openDrawerTarget = previous.openDrawerTarget;
  choosingSubject = previous.choosingSubject;
  $('libfilter').value = previous.filterQuery;
  setSearchQuery(previous.filterQuery);
}

$('organise').onclick = enterBook;
$('quick-organise').onclick = enterBook;
book.addEventListener('close', leaveBook);
book.addEventListener('cancel', (event) => {
  if (activeIconPicker || filterQuery) {
    event.preventDefault();
    if (activeIconPicker) closeSubjectIconPicker();
    else $('libfilterclear').click();
  }
});

function expandLibrary() {
  if (window.innerWidth <= DESKTOP_BREAKPOINT) setDrawer(true);
  else if (document.body.classList.contains('rail-collapsed')) setDesktopCollapsed(false);
}

function focusSearch() {
  if (!state.library.subjects.length) return;
  if (!book.open) expandLibrary();
  $('libfilter').focus();
  $('libfilter').select();
}
$('quick-search').onclick = focusSearch;

function setSearchQuery(rawQuery) {
  filterQuery = rawQuery;
  if (filterClear) filterClear.hidden = !filterQuery;
  clearTimeout(searchTimer);
  const trimmed = filterQuery.trim();
  if (trimmed.length < MIN_DEEP_SEARCH_LENGTH) {
    searchRequestId += 1;
    searchPending = false;
    deepMatches = { query: '', lessons: {}, concepts: {} };
    renderLibrary();
    return;
  }
  searchPending = true;
  if (deepMatches.query !== trimmed) {
    deepMatches = { query: '', lessons: {}, concepts: {} };
  }
  renderLibrary();
  const currentRequest = ++searchRequestId;
  searchTimer = setTimeout(async () => {
    try {
      const found = await api('/api/search?q=' + encodeURIComponent(trimmed));
      if (currentRequest !== searchRequestId) return;
      deepMatches = {
        query: trimmed,
        lessons: (found && found.lessons) || {},
        concepts: (found && found.concepts) || {},
      };
    } catch (error) {
      if (currentRequest !== searchRequestId) return;
      deepMatches = { query: '', lessons: {}, concepts: {} };
    } finally {
      if (currentRequest === searchRequestId) {
        searchPending = false;
        renderLibrary();
      }
    }
  }, SEARCH_DEBOUNCE_MS);
}

const filterInput = $('libfilter');
const filterClear = $('libfilterclear');
if (filterInput) {
  filterInput.addEventListener('input', () => {
    setSearchQuery(filterInput.value);
  });
  filterInput.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || filterQuery) event.stopPropagation();
    if (event.key === 'Escape' && filterQuery) {
      event.preventDefault();
      filterInput.value = '';
      setSearchQuery('');
    }
  });
}
if (filterClear) {
  filterClear.onclick = () => {
    filterInput.value = '';
    setSearchQuery('');
    filterInput.focus();
  };
}
const sortToggleButton = $('libsorttoggle');
if (sortToggleButton) {
  sortToggleButton.onclick = () => {
    sortPanelOpen = !sortPanelOpen;
    syncSortControls(state.library.subjects.length > 0);
    if (sortPanelOpen && $('libsort')) $('libsort').focus();
  };
}
const sortSelect = $('libsort');
if (sortSelect) {
  if (!SORT_LABELS[sortMode]) sortMode = 'custom';
  sortSelect.value = sortMode;
  sortSelect.addEventListener('change', () => {
    sortMode = SORT_LABELS[sortSelect.value] ? sortSelect.value : 'custom';
    store.set('librarySort', sortMode);
    renderLibrary();
  });
}

/* ---------- desktop resizable + collapsible sidebar, and slim drawer below 1100px ---------- */
const mainLayout = document.querySelector('main');
const rail = document.querySelector('main > aside');
const MIN_RAIL_WIDTH = 220;
const MAX_RAIL_WIDTH = 540;
const DESKTOP_BREAKPOINT = 1100;

function clampRailWidth(width) {
  const maxAllowed = Math.min(MAX_RAIL_WIDTH, Math.round(window.innerWidth * 0.45));
  return Math.max(MIN_RAIL_WIDTH, Math.min(maxAllowed, Math.round(width)));
}

function applyRailWidth(width) {
  if (!mainLayout) return;
  if (typeof width === 'number' && Number.isFinite(width) && width > 0) {
    mainLayout.style.setProperty('--rail-width', `${clampRailWidth(width)}px`);
  } else {
    mainLayout.style.removeProperty('--rail-width');
  }
}

function setDesktopCollapsed(collapsed, save = true) {
  document.body.classList.toggle('rail-collapsed', collapsed);
  if (collapsed) {
    rememberLibraryScroll();
    closeSubjectIconPicker();
  }
  if (save) store.set('railCollapsed', collapsed);
  $('railtoggle').title = collapsed ? 'Expand My Library' : 'My Library';
  $('railtoggle').setAttribute('aria-label', collapsed ? 'Expand My Library' : 'Open My Library');
  $('railtoggle').setAttribute('aria-expanded', String(!collapsed));
  window.dispatchEvent(new Event('resize'));
}

const savedRailWidth = store.get('railWidth', null);
if (typeof savedRailWidth === 'number') applyRailWidth(savedRailWidth);
if (store.get('railCollapsed', false)) setDesktopCollapsed(true, false);

const railHideButton = $('railhide');
if (railHideButton) {
  railHideButton.onclick = () => setDesktopCollapsed(true);
}

const resizeHandle = $('railresize');
if (resizeHandle && rail) {
  let resizing = false;
  let lastWidth = null;

  resizeHandle.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || window.innerWidth <= DESKTOP_BREAKPOINT) return;
    event.preventDefault();
    resizing = true;
    lastWidth = null;
    document.body.classList.add('rail-resizing');
    resizeHandle.setPointerCapture(event.pointerId);
  });

  resizeHandle.addEventListener('pointermove', (event) => {
    if (!resizing) return;
    const leftEdge = rail.getBoundingClientRect().left;
    lastWidth = clampRailWidth(event.clientX - leftEdge);
    applyRailWidth(lastWidth);
  });

  const finishResize = (event) => {
    if (!resizing) return;
    resizing = false;
    document.body.classList.remove('rail-resizing');
    if (resizeHandle.hasPointerCapture(event.pointerId)) {
      resizeHandle.releasePointerCapture(event.pointerId);
    }
    if (lastWidth !== null) {
      store.set('railWidth', lastWidth);
      window.dispatchEvent(new Event('resize'));
    }
  };
  resizeHandle.addEventListener('pointerup', finishResize);
  resizeHandle.addEventListener('pointercancel', finishResize);

  resizeHandle.addEventListener('dblclick', () => {
    applyRailWidth(null);
    store.set('railWidth', null);
    window.dispatchEvent(new Event('resize'));
  });
}

function setDrawer(open) {
  rail.classList.toggle('open', open);
  $('railtoggle').setAttribute('aria-expanded', String(open));
  if (open) {
    $('railtoggle').textContent = '✕';
    $('railtoggle').setAttribute('aria-label', 'Close library');
  } else {
    $('railtoggle').replaceChildren(icon('library'));
    $('railtoggle').setAttribute('aria-label', 'Open My Library');
  }
}
$('railtoggle').onclick = (event) => {
  event.stopPropagation();
  if (window.innerWidth > DESKTOP_BREAKPOINT && document.body.classList.contains('rail-collapsed')) {
    setDesktopCollapsed(false);
    return;
  }
  setDrawer(!rail.classList.contains('open'));
};
window.addEventListener('hashchange', () => {
  leaveBook();
  closeSubjectIconPicker();
  setDrawer(false);
});
document.addEventListener('keydown', (event) => {
  if (event.defaultPrevented || mainLayout.classList.contains('nosb')) return;
  if (document.querySelector('dialog[open]:not(#library-book)')) return;
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    focusSearch();
    return;
  }
  if (event.key !== 'Escape' || book.open) return;
  if (activeIconPicker) closeSubjectIconPicker();
  else if (filterQuery) $('libfilterclear').click();
  else if (choosingSubject) {
    choosingSubject = false;
    renderLibrary();
  } else if (openDrawerTarget) closeChapterDrawer();
  else if (rail.classList.contains('open')) setDrawer(false);
});
document.addEventListener('click', (event) => {
  if (activeIconPicker && !activeIconPicker.contains(event.target) && !event.target.closest('.subj-pill .dot')) {
    closeSubjectIconPicker();
  }
  const drawerElement = $('chapter-drawer');
  if (!event.target.isConnected) return;
  if (
    rail.classList.contains('open') &&
    !rail.contains(event.target) &&
    !(drawerElement && drawerElement.contains(event.target)) &&
    !event.target.closest('dialog')
  ) {
    setDrawer(false);
  }
});
