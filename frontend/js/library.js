/* library.js — the "My Library" rail: Subject > Chapter > Concept > lessons, like a file tree.
   Everything can be rearranged by dragging (subjects, chapters, concepts, lessons), and every
   lesson has a ⋯ menu with a "File under" dropdown for keyboard and touch users. */
import { SUBJECT_ICON_CATALOG, icon, subjectIcon } from './icons.js';
import { generateSession } from './lesson.js';
import { state, store } from './state.js';
import { ask, bubble, formDialog, showMessage } from './ui.js';
import { createDragAndDrop } from './drag-and-drop.js';
import { $, api, element, nav, post } from './util.js';

export const SUBJECT_COLORS = ['#ee5d94', '#7a5cd6', '#2f9d7a', '#e08a1e', '#3b8fd9', '#c0508f'];
const STUDY_BADGES = { test: { glyph: '✎' }, review: { iconName: 'book' } };

/* Which folders the student opened or closed, remembered across reloads. */
const openFolders = store.get('libraryOpen', {});
let sortMode = store.get('librarySort', 'custom');
let filterQuery = '';
let suppressFolderSave = false;
let deepMatches = { query: '', lessons: {}, concepts: {} };
let searchTimer = null;
let searchRequestId = 0;
let searchPending = false;
const SEARCH_DEBOUNCE_MS = 180;
const MIN_DEEP_SEARCH_LENGTH = 2;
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

function folder(className, id, openByDefault) {
  const details = element('details', className);
  details.dataset.folderId = id;
  details.open = id in openFolders ? openFolders[id] : openByDefault;
  details.addEventListener('toggle', () => {
    if (suppressFolderSave || filterQuery) return;
    openFolders[id] = details.open;
    store.set('libraryOpen', openFolders);
    updateCollapseButton();
  });
  return details;
}

/* ---------- rename in place (double-click a name) ---------- */
const DOUBLE_CLICK_WAIT_MS = 250;

/* `getId` is a function so a name element that outlives its item (the notes page title)
   always renames whatever it currently shows. `afterRename` runs once the server agreed. */
export function makeRenamable(nameElement, kind, getId, afterRename) {
  nameElement.title = `${nameElement.textContent} · double-click to rename`;

  /* In the rail the name sits inside a folder's <summary>, where a click opens/closes the folder.
     Toggling on the first click would shift the list under the cursor, and the second click of a
     double-click would land on a different row. So, like a file explorer, a click on the name
     waits a moment and only toggles if no second click follows. */
  let pendingToggle = null;
  nameElement.addEventListener('click', (event) => {
    const folderElement = nameElement.closest('summary') && nameElement.closest('details');
    if (!folderElement) return;
    event.preventDefault();
    clearTimeout(pendingToggle);
    if (event.detail >= 2) return;
    pendingToggle = setTimeout(() => (folderElement.open = !folderElement.open), DOUBLE_CLICK_WAIT_MS);
  });

  nameElement.addEventListener('dblclick', (event) => {
    event.preventDefault();
    event.stopPropagation();
    clearTimeout(pendingToggle);
    window.getSelection().removeAllRanges(); /* a double-click also selects the word */
    startRename(nameElement, kind, getId(), afterRename);
  });
}

function startRename(nameElement, kind, id, afterRename) {
  const currentName = nameElement.textContent;
  const replaceTarget = kind === 'lesson' ? nameElement.closest('button.t') || nameElement : nameElement;
  /* a draggable parent would swallow text selection inside the field */
  const draggableParent = replaceTarget.closest('[draggable="true"]');
  if (draggableParent) draggableParent.draggable = false;

  const input = element('input', 'rename-input');
  input.type = 'text';
  input.maxLength = kind === 'lesson' ? 140 : 80;
  input.value = currentName;
  input.setAttribute('aria-label', `Rename ${kind}`);
  const row = replaceTarget.closest('summary, .hist');
  if (row) row.classList.add('renaming'); /* hide counts and icons so the field gets the whole row */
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
const libraryDragAndDrop = createDragAndDrop('hist', (drop) => changeLibrary(() => post('/api/library/move', drop.request)));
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

async function openLessonMenu(lesson, concept) {
  const body = element('div');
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
function notesLink(chapter, concept) {
  const link = element('a', 'nlink');
  link.appendChild(icon('notes'));
  link.href = '#/notes/' + chapter.id + (concept ? '/' + concept.id : '');
  link.title = concept ? `TL;DR notes for ${concept.name}` : `TL;DR notes for the chapter ${chapter.name}`;
  link.setAttribute('aria-label', link.title);
  /* a link inside <summary> must not also open/close the folder */
  link.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    nav(link.getAttribute('href'));
  });
  if (state.notesChapterId === chapter.id && (!concept || state.notesConceptId === concept.id)) {
    link.classList.add('active');
  }
  return link;
}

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

function lessonRow(lesson, concept, studyBadge) {
  const row = element('div', 'hist' + (lesson.id === state.sessionId ? ' active' : ''));
  const openButton = element('button', 't');
  openButton.type = 'button';
  openButton.title = `${lesson.title || 'Untitled lesson'} · double-click to rename`;
  const head = element('span', 't-head');
  if (studyBadge && studyBadge.iconName) {
    head.appendChild(icon(studyBadge.iconName));
  } else if (studyBadge && studyBadge.glyph) {
    head.appendChild(element('span', 't-glyph', studyBadge.glyph));
  }
  const titleSpan = element('span', 't-title', lesson.title || 'Untitled lesson');
  head.appendChild(titleSpan);
  if (lesson.best) head.appendChild(element('span', 'bst', '★' + lesson.best));
  openButton.appendChild(head);
  const deepMatch = filterQuery.trim() ? deepMatches.lessons[lesson.id] : null;
  if (deepMatch && deepMatch.where !== 'Title') {
    openButton.appendChild(highlightedSnippet(deepMatch, filterQuery));
  }
  let openTimer = null;
  openButton.addEventListener('click', () => {
    if (openTimer) return;
    openTimer = setTimeout(() => {
      openTimer = null;
      nav('#/lesson/' + lesson.id);
    }, 200);
  });
  openButton.addEventListener('dblclick', (event) => {
    clearTimeout(openTimer);
    openTimer = null;
    event.preventDefault();
    event.stopPropagation();
    startRename(titleSpan, 'lesson', lesson.id);
  });

  const menuButton = element('button', 'x', '⋯');
  menuButton.type = 'button';
  menuButton.title = concept ? 'Move or delete' : 'Delete';
  menuButton.setAttribute('aria-label', 'Lesson options: move or delete');
  menuButton.onclick = () => openLessonMenu(lesson, concept);

  row.append(openButton, menuButton);
  if (concept) {
    makeDraggable(row, 'lesson', lesson.id);
    makeDropTarget(row, (item) =>
      item.kind === 'lesson' && item.id !== lesson.id
        ? { placement: 'before', request: { kind: 'lesson', id: item.id, to: concept.id, before: lesson.id } }
        : null,
    );
  }
  return row;
}

function notesBadge(concept) {
  if (concept.writing) return element('span', 'nbadge writing', '✎');
  if (concept.notes === 'stale') return element('span', 'nbadge stale', '•');
  return null;
}

/* Concepts planned from lecture slides have no lesson until the student opens them. */
export function buildConceptLesson(concept) {
  generateSession(
    `/api/concepts/${concept.id}/build`,
    {},
    `Net-san is turning your slides (${concept.source.slides}) into a lesson… (a minute or two)`,
  );
}

function buildButton(concept) {
  const row = element('button', 'buildrow', `▶ Build lesson · slides ${concept.source.slides}`);
  row.type = 'button';
  row.title = `Net-san builds this lesson from “${concept.source.deck}”, slides ${concept.source.slides}`;
  row.onclick = () => buildConceptLesson(concept);
  return row;
}

function conceptFolder(concept, chapter) {
  const containsOpenItem =
    concept.lessons.some((lesson) => lesson.id === state.sessionId) || state.notesConceptId === concept.id;
  const details = folder('concept', concept.id, false);
  if (containsOpenItem) details.open = true;

  const summary = element('summary');
  if (concept.source && !concept.lessons.length) {
    const marker = element('span', 'unbuilt', '○');
    marker.title = 'Not built yet: open it to build the lesson from your slides';
    summary.appendChild(marker);
  }
  const name = element('span', 'nm', concept.name);
  makeRenamable(name, 'concept', () => concept.id);
  summary.appendChild(name);
  const badge = notesBadge(concept);
  if (badge) summary.appendChild(badge);
  summary.append(notesLink(chapter, concept), element('span', 'n', String(concept.lessons.length)));
  makeDraggable(summary, 'concept', concept.id);
  makeDropTarget(summary, (item) => {
    if (item.kind === 'lesson') {
      return { placement: 'into', request: { kind: 'lesson', id: item.id, to: concept.id } };
    }
    if (item.kind === 'concept' && item.id !== concept.id) {
      return { placement: 'before', request: { kind: 'concept', id: item.id, to: chapter.id, before: concept.id } };
    }
    return null;
  });
  details.appendChild(summary);

  const conceptMatch = filterQuery.trim() ? deepMatches.concepts[concept.id] : null;
  if (conceptMatch) details.appendChild(conceptMatchRow(concept, chapter, conceptMatch));
  concept.lessons.forEach((lesson) => details.appendChild(lessonRow(lesson, concept)));
  if (!concept.lessons.length && concept.source) details.appendChild(buildButton(concept));
  else if (!concept.lessons.length && !conceptMatch) details.appendChild(element('div', 'empty-chap', 'Empty: drag lessons here'));
  return details;
}

function chapterFolder(chapter, subject) {
  const containsOpenItem =
    chapter.id === state.notesChapterId ||
    chapter.concepts.some((concept) => concept.lessons.some((lesson) => lesson.id === state.sessionId));
  const details = folder('chap', chapter.id, true);
  if (containsOpenItem) details.open = true;

  const summary = element('summary');
  const name = element('span', 'nm', chapter.name);
  makeRenamable(name, 'chapter', () => chapter.id);
  summary.append(
    name,
    notesLink(chapter, null),
    element('span', 'n', String(chapterLessonCount(chapter))),
  );
  makeDraggable(summary, 'chapter', chapter.id);
  makeDropTarget(summary, (item) => {
    if (item.kind === 'concept') {
      return { placement: 'into', request: { kind: 'concept', id: item.id, to: chapter.id } };
    }
    if (item.kind === 'chapter' && item.id !== chapter.id) {
      return { placement: 'before', request: { kind: 'chapter', id: item.id, to: subject.id, before: chapter.id } };
    }
    return null;
  });
  details.appendChild(summary);

  /* A chapter holding just one concept of the same name ("Binary Search › Binary Search") is shown
     as one row: the concept's lessons sit directly under the chapter. */
  const onlyConcept = chapter.concepts.length === 1 ? chapter.concepts[0] : null;
  if (onlyConcept && onlyConcept.name.trim().toLowerCase() === chapter.name.trim().toLowerCase()) {
    details.classList.add('merged');
    if (onlyConcept.source && !onlyConcept.lessons.length) summary.prepend(element('span', 'unbuilt', '○'));
    const badge = notesBadge(onlyConcept);
    if (badge) name.after(badge);
    const lessonDrop = (item) =>
      item.kind === 'lesson' ? { placement: 'into', request: { kind: 'lesson', id: item.id, to: onlyConcept.id } } : null;
    makeDropTarget(details, lessonDrop);
    const conceptMatch = filterQuery.trim() ? deepMatches.concepts[onlyConcept.id] : null;
    if (conceptMatch) details.appendChild(conceptMatchRow(onlyConcept, chapter, conceptMatch));
    onlyConcept.lessons.forEach((lesson) => details.appendChild(lessonRow(lesson, onlyConcept)));
    if (!onlyConcept.lessons.length && onlyConcept.source) details.appendChild(buildButton(onlyConcept));
    else if (!onlyConcept.lessons.length && !conceptMatch) details.appendChild(element('div', 'empty-chap', 'Empty: drag lessons here'));
    return details;
  }
  chapter.concepts.forEach((concept) => details.appendChild(conceptFolder(concept, chapter)));
  return details;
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
  document.body.appendChild(popover);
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

function subjectFolder(subject, index, subjectCount) {
  const openFiling = findLessonFiling(state.sessionId);
  const containsOpenItem =
    subject.chapters.some((chapter) => chapter.id === state.notesChapterId) ||
    !!(openFiling && openFiling.subject.id === subject.id);
  const details = folder('subj', subject.id, subjectCount < 4);
  if (containsOpenItem) details.open = true;

  const summary = element('summary');
  const badgeColor = SUBJECT_COLORS[index % SUBJECT_COLORS.length];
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
  summary.append(dot, name, element('span', 'n', String(lessonCount)));
  makeDraggable(summary, 'subject', subject.id);
  makeDropTarget(summary, (item) => {
    if (item.kind === 'chapter') {
      return { placement: 'into', request: { kind: 'chapter', id: item.id, to: subject.id } };
    }
    if (item.kind === 'subject' && item.id !== subject.id) {
      return { placement: 'before', request: { kind: 'subject', id: item.id, before: subject.id } };
    }
    return null;
  });
  details.appendChild(summary);

  subject.chapters.forEach((chapter) => details.appendChild(chapterFolder(chapter, subject)));
  if (subject.studies.length) {
    const studies = element('div', 'studies');
    studies.appendChild(element('h3', '', 'Tests & reviews'));
    subject.studies.forEach((study) => studies.appendChild(lessonRow(study, null, STUDY_BADGES[study.kind])));
    details.appendChild(studies);
  }
  return details;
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
        if (lessons.length || conceptHit) concepts.push({ ...concept, lessons });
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
  if (!collapseButton) return;
  const folders = [...document.querySelectorAll('#hist details')];
  collapseButton.hidden = !folders.length;
  const anyOpen = folders.some((details) => details.open);
  collapseButton.textContent = anyOpen ? '⊟' : '⊞';
  collapseButton.title = anyOpen ? 'Collapse all folders' : 'Expand all folders';
}

function updateSortHint() {
  const hint = $('libhint');
  if (!hint) return;
  if (sortMode === 'custom') {
    hint.replaceChildren('Drag to move · double-click to rename · ', icon('notes'), ' notes');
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

export function renderLibrary() {
  const rail = $('hist');
  rail.innerHTML = '';
  const allSubjects = state.library.subjects;
  const filterWrap = $('libfilterwrap');
  if (filterWrap) filterWrap.hidden = !allSubjects.length;
  syncSortControls(allSubjects.length > 0);
  updateSortHint();
  if (!allSubjects.length) {
    if ($('libcollapse')) $('libcollapse').hidden = true;
    rail.appendChild(
      element(
        'div',
        'empty-lib',
        'Your lessons will be filed here by subject, chapter and concept, each concept with its own TL;DR notes. Net-san organizes them for you ✿',
      ),
    );
    return;
  }
  const query = filterQuery.trim();
  const subjects = sortedSubjects(filteredSubjects(allSubjects, query), sortMode);
  if (!subjects.length) {
    const emptyText = searchPending
      ? `Searching inside lessons, notes & slides…`
      : `Nothing matching "${query}".`;
    rail.appendChild(element('div', 'empty-lib', emptyText));
    updateCollapseButton();
    return;
  }
  const colorIndexById = new Map(allSubjects.map((subject, index) => [subject.id, index]));
  subjects.forEach((subject, index) =>
    rail.appendChild(subjectFolder(subject, colorIndexById.get(subject.id) ?? index, subjects.length)),
  );
  if (query) {
    suppressFolderSave = true;
    rail.querySelectorAll('details').forEach((details) => {
      details.open = true;
    });
    suppressFolderSave = false;
  }
  updateCollapseButton();
  const activeRow = rail.querySelector('.hist.active, .nlink.active');
  if (activeRow) activeRow.scrollIntoView({ block: 'nearest' });
}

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
    event.stopPropagation();
    if (event.key === 'Escape' && filterQuery) {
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
if ($('libcollapse')) {
  $('libcollapse').onclick = () => {
    const folders = [...document.querySelectorAll('#hist details')];
    const shouldOpen = !folders.some((details) => details.open);
    suppressFolderSave = true;
    folders.forEach((details) => {
      details.open = shouldOpen;
      if (details.dataset.folderId) openFolders[details.dataset.folderId] = shouldOpen;
    });
    suppressFolderSave = false;
    store.set('libraryOpen', openFolders);
    updateCollapseButton();
  };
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
  } else {
    $('railtoggle').replaceChildren(icon('library'));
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
  closeSubjectIconPicker();
  setDrawer(false);
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && activeIconPicker) closeSubjectIconPicker();
  if (event.key === 'Escape' && rail.classList.contains('open')) setDrawer(false);
});
document.addEventListener('click', (event) => {
  if (activeIconPicker && !activeIconPicker.contains(event.target) && !event.target.closest('.subj > summary .dot')) {
    closeSubjectIconPicker();
  }
  if (rail.classList.contains('open') && !rail.contains(event.target) && !event.target.closest('dialog')) setDrawer(false);
});
