/* notes.js — the notes page of one chapter (#/notes/<chapter id>[/<concept id>]).
   Shows Net-san's TL;DR notes for every concept of the chapter on notebook paper, lets the
   student rename / move / delete chapters and concepts, and pick chapters for "Explain" / "Test me". */
import { icon, setLabelWithIcon } from './icons.js';
import { generateSession } from './lesson.js';
import { applyLibrary, buildConceptLesson, chapterPicker, complain, loadLibrary, makeRenamable } from './library.js';
import { state, store } from './state.js';
import { ask, bubble, formDialog } from './ui.js';
import { markdownToFragment } from './render.js';
import { $, api, element, nav, post } from './util.js';

const POLL_INTERVAL_MS = 4000;

let page = null; /* the last /api/chapters/<id>/notes response shown */
let pickedChapterIds = new Set(); /* chapters ticked for Explain / Test me */
let pollTimer = null;
const autoWriteTried = new Set(); /* concepts we already asked Net-san to write once this visit */

/* ---------- small DOM helpers ---------- */

function button(label, className, onClick) {
  const node = element('button', className, label);
  node.type = 'button';
  node.onclick = onClick;
  return node;
}

function formatDate(unixSeconds) {
  return new Date(unixSeconds * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

/* ---------- opening / refreshing ---------- */
export async function openNotes(chapterId, conceptId = null) {
  const sameChapter = state.notesChapterId === chapterId;
  if (!sameChapter) {
    pickedChapterIds = new Set([chapterId]);
    page = null;
    $('ncardsmsg').hidden = true;
    $('nconcepts').innerHTML = '<p class="nwait"><span class="spin">✿</span> Opening your notebook…</p>';
  }
  state.notesChapterId = chapterId;
  state.notesConceptId = conceptId;
  try {
    const notes = await api(`/api/chapters/${chapterId}/notes`);
    if (state.notesChapterId !== chapterId) return; /* the student already went elsewhere */
    showPage(notes);
    scrollToConcept(conceptId);
  } catch (error) {
    $('nconcepts').textContent = error.message;
  }
}

export function leaveNotes() {
  clearTimeout(pollTimer);
  state.notesChapterId = null;
  state.notesConceptId = null;
}

function scrollToConcept(conceptId) {
  if (!conceptId) return;
  const section = document.getElementById('concept-' + conceptId);
  if (!section) return;
  const column = section.closest('.ncol');
  if (column) {
    /* scroll only the notes column so ancestors like <body> can never be pulled out of place */
    const offset = section.getBoundingClientRect().top - column.getBoundingClientRect().top + column.scrollTop;
    column.scrollTo({ top: Math.max(0, offset), behavior: 'smooth' });
  } else {
    section.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }
  section.classList.remove('flash');
  void section.offsetWidth; /* restart the highlight animation */
  section.classList.add('flash');
}

async function refreshPage() {
  if (!page) return;
  const chapterId = page.chapter.id;
  try {
    const notes = await api(`/api/chapters/${chapterId}/notes`);
    if (state.notesChapterId === chapterId) showPage(notes);
  } catch (error) {
    /* the chapter may just have been deleted or merged away; keep what we have */
  }
}

function showPage(notes) {
  page = notes;
  clearTimeout(pollTimer);
  $('nsubject').textContent = notes.subject.name;
  $('nchapter').textContent = notes.chapter.name;
  $('ndelete').hidden = notes.concepts.some((concept) => concept.lessons.length);
  renderChapterChips();
  const container = $('nconcepts');
  container.innerHTML = '';
  notes.concepts.forEach((concept) => container.appendChild(conceptSection(concept)));

  if (notes.concepts.some((concept) => concept.writing)) {
    pollTimer = setTimeout(() => {
      if (state.view === 'notes') refreshPage().then(loadLibrary);
    }, POLL_INTERVAL_MS);
  }
  /* Concepts from before notes existed get theirs written the first time they are opened. */
  notes.concepts
    .filter((concept) => concept.state === 'none' && (concept.lessons.length || concept.source) && !concept.writing && !concept.error)
    .filter((concept) => !autoWriteTried.has(concept.id))
    .forEach((concept) => {
      autoWriteTried.add(concept.id);
      writeNotes(concept.id);
    });
}

/* ---------- one concept ---------- */
function statusLine(concept) {
  const status = element('span', 'nstatus');
  if (concept.writing) {
    status.innerHTML = '<span class="spin">✿</span> Net-san is writing these notes…';
  } else if (concept.error) {
    status.classList.add('err');
    status.textContent = 'Net-san could not write the notes: ' + concept.error;
  } else if (!concept.lessons.length && !concept.source) {
    status.textContent = 'No lessons here. Drag one onto this concept in the library.';
  } else if (concept.state === 'stale') {
    status.classList.add('stale');
    status.textContent = 'Lessons were added, moved or deleted since these notes were written.';
  } else if (concept.markdown) {
    const count = concept.lessons.length;
    const from = [count ? `${count} lesson${count === 1 ? '' : 's'}` : '', concept.source ? `slides ${concept.source.slides}` : '']
      .filter(Boolean)
      .join(' + ');
    status.textContent = `Updated ${formatDate(concept.updated)} · from ${from}`;
  }
  return status;
}

function notesBody(concept) {
  const body = element('div', 'nmd');
  if (!concept.markdown) {
    body.appendChild(
      element('p', 'nwait', concept.writing ? 'Net-san is summarizing your lessons into a cheat sheet~ ✎' : 'No notes yet.'),
    );
    return body;
  }
  body.replaceChildren(markdownToFragment(concept.markdown));
  if (!body.childNodes.length) body.textContent = concept.markdown;
  /* the concept name is the section title, so the notes' own headings sit one level below it */
  body.querySelectorAll('h1, h2').forEach((heading) => {
    const smaller = element('h4', '', heading.textContent);
    heading.replaceWith(smaller);
  });
  return body;
}

function lessonLinks(concept) {
  const links = element('div', 'nlessons');
  if (!concept.lessons.length) return links;
  links.appendChild(element('span', 'nlessonslabel', 'Lessons:'));
  concept.lessons.forEach((lesson) => {
    const link = element('a', '', lesson.title || 'Untitled lesson');
    link.href = '#/lesson/' + lesson.id;
    if (lesson.best) link.appendChild(element('span', 'bst', ' ★' + lesson.best));
    links.appendChild(link);
    const seen = new Set(store.get('seen:' + lesson.id, []));
    for (const [stepId, label] of Object.entries(store.get('pins:' + lesson.id, {}))) {
      if (!seen.has(stepId)) continue;
      const pin = element('a', 'note-pin', '★ ' + label);
      pin.href = link.href + '/step/' + encodeURIComponent(stepId);
      links.append(pin);
    }
  });
  return links;
}

function conceptSection(concept) {
  const section = element('section', 'nconcept');
  section.id = 'concept-' + concept.id;

  const head = element('div', 'nconcepthead');
  const tools = element('div', 'ntools');
  tools.append(
    button('✎ Rename', 'ghost', () => renameItem('concept', concept.id, concept.name)),
    button('⇄ Move', 'ghost', () => moveConcept(concept)),
  );
  tools.firstChild.title = 'Rename this concept';
  if (!concept.lessons.length) {
    const deleteButton = button('', 'ghost', () => deleteConcept(concept));
    deleteButton.appendChild(icon('trash'));
    deleteButton.title = 'Delete this concept';
    deleteButton.setAttribute('aria-label', 'Delete this concept');
    tools.appendChild(deleteButton);
  }
  const title = element('h3', '', concept.name);
  makeRenamable(title, 'concept', () => concept.id, refreshPage);
  head.append(title, tools);

  const statusRow = element('div', 'nstatusrow');
  statusRow.appendChild(statusLine(concept));
  if (concept.source && !concept.lessons.length) {
    statusRow.appendChild(button(`▶ Build lesson`, '', () => buildConceptLesson(concept)));
  }
  if (concept.lessons.length || concept.source) {
    const rewrite = button(concept.markdown ? '♻ Rewrite' : '✎ Write notes', 'ghost', () => writeNotes(concept.id));
    rewrite.disabled = concept.writing;
    statusRow.appendChild(rewrite);
  }

  section.append(head, statusRow, notesBody(concept), lessonLinks(concept));
  return section;
}

/* ---------- writing notes ---------- */
function replaceConcept(updated) {
  page.concepts = page.concepts.map((concept) => (concept.id === updated.id ? updated : concept));
  const section = document.getElementById('concept-' + updated.id);
  if (section) section.replaceWith(conceptSection(updated));
}

async function writeNotes(conceptId) {
  const chapterId = page.chapter.id;
  const concept = page.concepts.find((candidate) => candidate.id === conceptId);
  if (!concept) return;
  replaceConcept({ ...concept, writing: true, error: null });
  loadLibrary(); /* shows the ✎ badge in the rail */
  try {
    const written = await post(`/api/concepts/${conceptId}/notes`, {});
    if (state.notesChapterId === chapterId) {
      replaceConcept(written);
      if (state.view === 'notes') bubble('Fresh notes, hot off the press~! ✿', 4000, 'relaxed');
    }
  } catch (error) {
    if (state.notesChapterId === chapterId) {
      const current = page.concepts.find((candidate) => candidate.id === conceptId) || concept;
      replaceConcept({ ...current, writing: false, error: error.message });
    }
  }
  loadLibrary();
}

/* ---------- picking chapters for Explain / Test me ---------- */
function renderChapterChips() {
  const chips = $('nchips');
  chips.innerHTML = '';
  page.subject.chapters.forEach((chapter) => {
    const label = element('label', 'nchip' + (chapter.studyable ? '' : ' empty'));
    const checkbox = element('input');
    checkbox.type = 'checkbox';
    checkbox.disabled = !chapter.studyable;
    checkbox.checked = pickedChapterIds.has(chapter.id) && chapter.studyable;
    checkbox.onchange = () => {
      if (checkbox.checked) pickedChapterIds.add(chapter.id);
      else pickedChapterIds.delete(chapter.id);
      updateStudyButtons();
    };
    label.append(checkbox, chapter.name);
    chips.appendChild(label);
  });
  updateStudyButtons();
}

function studyableChapterIds() {
  return page.subject.chapters.filter((chapter) => chapter.studyable).map((chapter) => chapter.id);
}

function selectedChapterIds() {
  return studyableChapterIds().filter((chapterId) => pickedChapterIds.has(chapterId));
}

function updateStudyButtons() {
  const selectedCount = selectedChapterIds().length;
  const everything = selectedCount === studyableChapterIds().length && selectedCount > 0;
  $('nexplain').disabled = $('ntest').disabled = $('ncards').disabled = selectedCount === 0;
  $('nall').textContent = everything ? 'Clear' : 'Whole subject';
}

$('nall').onclick = () => {
  const allIds = studyableChapterIds();
  const everything = selectedChapterIds().length === allIds.length;
  pickedChapterIds = new Set(everything ? [] : allIds);
  renderChapterChips();
};

function study(mode) {
  const chapterIds = selectedChapterIds();
  if (!chapterIds.length) return;
  const message =
    mode === 'test'
      ? 'Net-san is writing your test… (this can take a minute or two)'
      : 'Net-san is preparing your review lesson… (this can take a minute or two)';
  generateSession('/api/study', { mode, chapter_ids: chapterIds }, message);
}

async function makeCardsFromSelected() {
  const chapterIds = selectedChapterIds();
  if (!chapterIds.length) return;
  const cardsButton = $('ncards');
  const messageBox = $('ncardsmsg');
  cardsButton.disabled = true;
  cardsButton.textContent = 'Making cards… ✿';
  messageBox.hidden = true;
  messageBox.classList.remove('err');
  try {
    const created = await post('/api/anki/from-chapters', { chapter_ids: chapterIds });
    messageBox.innerHTML = '';
    const summary =
      created.added > 0
        ? `Added ${created.added} flashcard${created.added === 1 ? '' : 's'} to ${created.name} (${created.total} total). `
        : `Those cards are already in ${created.name}. `;
    const link = element('a', '', 'Open Cards ▶');
    link.href = '#/cards';
    messageBox.append(summary, link);
    messageBox.hidden = false;
    bubble(
      created.added > 0 ? `Made ${created.added} fresh flashcards for you~! 🃏` : 'Those cards are already in your deck~ ✿',
      4500,
      'relaxed',
    );
  } catch (error) {
    messageBox.textContent = error.message;
    messageBox.classList.add('err');
    messageBox.hidden = false;
  } finally {
    setLabelWithIcon(cardsButton, 'cards', 'Make cards');
    updateStudyButtons();
  }
}

$('ncards').onclick = makeCardsFromSelected;
$('nexplain').onclick = () => study('review');
$('ntest').onclick = () => study('test');

/* ---------- managing subjects, chapters and concepts ---------- */
function textField(value, placeholder) {
  const input = element('input');
  input.type = 'text';
  input.maxLength = 80;
  input.value = value;
  input.placeholder = placeholder;
  return input;
}

/* Runs a library change, then redraws the rail and this page (or leaves it if the chapter is gone). */
async function changeAndRefresh(request) {
  try {
    applyLibrary(await request());
    const chapterStillThere = state.library.subjects.some((subject) =>
      subject.chapters.some((chapter) => chapter.id === page.chapter.id),
    );
    if (chapterStillThere) await refreshPage();
    else {
      leaveNotes();
      nav('#/home');
    }
  } catch (error) {
    complain(error.message);
    loadLibrary();
  }
}

async function renameItem(kind, id, currentName) {
  const input = textField(currentName, `${kind[0].toUpperCase()}${kind.slice(1)} name`);
  const choice = await formDialog({ title: `Rename ${kind}`, body: input, okLabel: 'Rename' });
  const name = input.value.trim();
  if (choice !== 'ok' || !name || name === currentName) return;
  changeAndRefresh(() => post('/api/library/rename', { kind, id, name }));
}
makeRenamable($('nsubject'), 'subject', () => page.subject.id, refreshPage);
makeRenamable($('nchapter'), 'chapter', () => page.chapter.id, refreshPage);
$('nrename').onclick = () => renameItem('chapter', page.chapter.id, page.chapter.name);

async function moveConcept(concept) {
  const picker = chapterPicker(page.chapter.id);
  const body = element('div');
  body.append(element('label', 'formlabel', 'Move this concept to the chapter'), picker);
  if ((await formDialog({ title: concept.name, body, okLabel: 'Move' })) !== 'ok') return;
  if (picker.selectedChapterId() === page.chapter.id) return;
  let request;
  try {
    request = picker.moveRequest(concept.id);
  } catch (error) {
    return complain(error.message);
  }
  changeAndRefresh(() => post('/api/library/move', request));
}

async function deleteConcept(concept) {
  if (!(await ask(`Delete the empty concept "${concept.name}" and its notes?`, 'Delete'))) return;
  changeAndRefresh(() => api('/api/library/concepts/' + concept.id, { method: 'DELETE' }));
}

/* Moving a chapter = choosing a subject (existing or new). */
$('nmove').onclick = async () => {
  const body = element('div', 'formfields');
  const select = element('select');
  select.setAttribute('aria-label', 'Subject');
  state.library.subjects.forEach((subject) => {
    const option = element('option', '', subject.name);
    option.value = subject.id;
    option.selected = subject.id === page.subject.id;
    select.appendChild(option);
  });
  const newSubjectOption = element('option', '', '＋ New subject…');
  newSubjectOption.value = '';
  select.appendChild(newSubjectOption);
  const newSubjectName = textField('', 'New subject name');
  const toggleName = () => (newSubjectName.hidden = select.value !== '');
  select.onchange = toggleName;
  toggleName();
  body.append(element('label', 'formlabel', 'Move this chapter to'), select, newSubjectName);

  if ((await formDialog({ title: page.chapter.name, body, okLabel: 'Move' })) !== 'ok') return;
  if (select.value === page.subject.id) return;
  const request = { kind: 'chapter', id: page.chapter.id };
  if (select.value) request.to = select.value;
  else {
    request.subject_name = newSubjectName.value.trim();
    if (!request.subject_name) return complain('Give the new subject a name first ✎');
  }
  changeAndRefresh(() => post('/api/library/move', request));
};

$('ndelete').onclick = async () => {
  if (!(await ask(`Delete the empty chapter "${page.chapter.name}" and its notes?`, 'Delete'))) return;
  changeAndRefresh(() => api('/api/library/chapters/' + page.chapter.id, { method: 'DELETE' }));
};
