/* slides.js — "Bring your slides" (#/slides): upload a lecture deck, review Net-san's plan
   (Subject › Chapter › Concept, one lesson per concept), then add it to the library.
   The plan is edited here in the browser and only sent to the server on approval. */
import { applyLibrary } from './library.js';
import { state, store } from './state.js';
import { ask, bubble } from './ui.js';
import { createDragAndDrop } from './drag-and-drop.js';
import { $, api, element, nav, post } from './util.js';

const SUPPORTED_FILE = /\.(pdf|html?)$/i;
const NEW_SUBJECT = '';

/* { upload: {id, filename, slide_count}, plan, mode, splitChapters, subjectTouched } while a deck is being reviewed. */
let review = null;
let uploadMode = 'split';
let busy = false;

/* ---------- small DOM helpers ---------- */

function button(label, className, onClick, title) {
  const node = element('button', className, label);
  node.type = 'button';
  node.onclick = onClick;
  if (title) {
    node.title = title;
    node.setAttribute('aria-label', title);
  }
  return node;
}

function describeRanges(sections) {
  const numbers = new Set();
  sections.forEach(({ slides: [first, last] }) => {
    for (let number = first; number <= last; number++) numbers.add(number);
  });
  const sorted = [...numbers].sort((first, second) => first - second);
  const ranges = [];
  sorted.forEach((number) => {
    const current = ranges[ranges.length - 1];
    if (current && number === current[1] + 1) current[1] = number;
    else ranges.push([number, number]);
  });
  const label = ranges.map(([first, last]) => (first === last ? `${first}` : `${first}–${last}`)).join(', ');
  return (sorted.length === 1 ? 'slide ' : 'slides ') + label;
}

let keyCounter = 0;
const newKey = (prefix) => `${prefix}new${Date.now()}${keyCounter++}`;

/* ---------- screens: drop zone / busy / review ---------- */
function showScreen(name, busyText) {
  $('sdrop').hidden = name !== 'drop';
  $('sbusy').hidden = name !== 'busy';
  $('sreview').hidden = name !== 'review';
  if (busyText) $('sbusytext').textContent = busyText;
  document.body.classList.toggle('busy', name === 'busy');
}

function syncModeButtons(container, activeMode) {
  container.querySelectorAll('.smode-opt').forEach((option) => {
    const selected = option.dataset.mode === activeMode;
    option.classList.toggle('on', selected);
    option.setAttribute('aria-checked', String(selected));
  });
}

function setUploadMode(mode) {
  uploadMode = mode === 'single' ? 'single' : 'split';
  syncModeButtons($('sdropmode'), uploadMode);
  $('sdropstep3').textContent = uploadMode === 'single' ? '③ Learn it in one big lecture' : '③ Learn it concept by concept';
}

function inferPlanMode(plan) {
  if (!plan || !plan.chapters || plan.chapters.length !== 1) return 'split';
  const concepts = plan.chapters[0].concepts || [];
  return concepts.length === 1 && concepts[0].whole_deck ? 'single' : 'split';
}

function cloneChapters(chapters) {
  return chapters ? JSON.parse(JSON.stringify(chapters)) : null;
}

function collapseToSingleChapter(chapters, deckTitle) {
  const includedChapters = chapters.filter((chapter) => chapter.include);
  const sourceChapters = includedChapters.length ? includedChapters : chapters;
  const firstChapter = sourceChapters[0] || { name: deckTitle || 'Lecture', concepts: [] };
  const allSections = [];
  const topicNames = [];
  sourceChapters.forEach((chapter) => {
    const includedConcepts = chapter.concepts.filter((concept) => concept.include);
    const sourceConcepts = includedConcepts.length ? includedConcepts : chapter.concepts;
    sourceConcepts.forEach((concept) => {
      if (concept.name && !topicNames.includes(concept.name)) topicNames.push(concept.name);
      (concept.sections || []).forEach((section) => allSections.push({ title: section.title, slides: [...section.slides] }));
    });
  });
  return [
    {
      key: newKey('c'),
      name: firstChapter.name,
      include: true,
      concepts: [
        {
          key: newKey('k'),
          name: (deckTitle || firstChapter.name || 'Full Lecture').slice(0, 80),
          summary: '',
          include: true,
          whole_deck: true,
          sections: allSections,
          topics: topicNames,
        },
      ],
    },
  ];
}

function saveDraft() {
  if (review) {
    store.set('slidesDraft', {
      uploadId: review.upload.id,
      plan: review.plan,
      mode: review.mode,
      splitChapters: review.splitChapters,
      subjectTouched: review.subjectTouched,
    });
  }
}

function clearDraft() {
  review = null;
  store.set('slidesDraft', null);
}

/* Called by the router. Resumes a review that was in progress (even after a reload). */
export async function openSlides() {
  if (busy) return;
  if (review) return renderReview();
  const draft = store.get('slidesDraft', null);
  if (!draft) return showScreen('drop');
  try {
    const upload = await api('/api/slides/' + draft.uploadId);
    const plan = draft.plan || upload.plan;
    const mode = draft.mode || inferPlanMode(plan);
    review = {
      upload,
      plan,
      mode,
      splitChapters: draft.splitChapters || (mode === 'split' && plan ? cloneChapters(plan.chapters) : null),
      subjectTouched: !!draft.subjectTouched,
    };
    if (review.plan) renderReview();
    else await makePlan('', mode);
  } catch (error) {
    clearDraft();
    showScreen('drop');
  }
}

/* ---------- upload and planning ---------- */
export async function uploadSlides(file) {
  if (!file || busy) return;
  if (!SUPPORTED_FILE.test(file.name)) {
    bubble('I can read PDF or saved HTML slides (.pdf, .html)~', 4500, 'concerned');
    return;
  }
  if (review && !(await ask('Drop the plan you are reviewing and start over with this file?', 'Start over'))) return;
  if (review) api('/api/slides/' + review.upload.id, { method: 'DELETE' }).catch(() => {});
  clearDraft();
  nav('#/slides');
  busy = true;
  showScreen('busy', 'Net-san is reading your slides…');
  try {
    const response = await fetch('/api/slides', {
      method: 'POST',
      headers: { 'x-filename': encodeURIComponent(file.name) },
      body: file,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.detail || response.statusText);
    review = { upload: data, plan: null, mode: uploadMode, splitChapters: null, subjectTouched: false };
    saveDraft();
    busy = false;
    await makePlan('', uploadMode);
  } catch (error) {
    busy = false;
    showScreen('drop');
    bubble(error.message, 6000, 'concerned');
  }
}

async function makePlan(feedback = '', mode = (review && review.mode) || uploadMode) {
  busy = true;
  const busyMessage = feedback
    ? 'Net-san is reworking the plan…'
    : mode === 'single'
      ? `Net-san is putting all ${review.upload.slide_count} slides into one big lecture…`
      : `Net-san is planning lessons from ${review.upload.slide_count} slides… (about a minute)`;
  showScreen('busy', busyMessage);
  try {
    const body = {};
    if (feedback) {
      body.feedback = feedback;
      body.plan = review.plan;
    }
    if (mode === 'single') body.mode = 'single';
    const result = await post(`/api/slides/${review.upload.id}/plan`, body);
    const previousSubject = review.plan && review.subjectTouched ? review.plan.subject : null;
    review.plan = result.plan;
    review.mode = mode;
    if (mode === 'split') review.splitChapters = cloneChapters(result.plan.chapters);
    if (previousSubject) review.plan.subject = previousSubject; /* keep the student's own choice */
    saveDraft();
    busy = false;
    renderReview();
    const readyLine = feedback
      ? 'How about this? ✿'
      : mode === 'single'
        ? 'All packed into one big lecture~ rename anything you like! ✎'
        : 'Here is my plan~ change anything you like! ✎';
    bubble(readyLine, 4500, 'relaxed');
  } catch (error) {
    busy = false;
    if (review.plan) renderReview();
    else showScreen('drop');
    bubble(error.message, 6000, 'concerned');
  }
}

async function setReviewMode(targetMode) {
  if (!review || busy || review.mode === targetMode) return;
  if (targetMode === 'single') {
    review.splitChapters = cloneChapters(review.plan.chapters);
    review.plan.chapters = collapseToSingleChapter(review.plan.chapters, review.plan.deck_title);
    review.mode = 'single';
    saveDraft();
    renderPlan();
    bubble('Combined everything into one big lecture~ you can switch back anytime! ✿', 4000, 'relaxed');
    return;
  }
  if (review.splitChapters) {
    review.plan.chapters = cloneChapters(review.splitChapters);
    review.mode = 'split';
    saveDraft();
    renderPlan();
    return;
  }
  await makePlan('', 'split');
}

/* ---------- review: header and subject ---------- */
function renderReview() {
  showScreen('review');
  const { upload, plan } = review;
  $('sdeckname').textContent = plan.deck_title || upload.filename;
  const language = plan.language && !/^english$/i.test(plan.language) ? ` · ${plan.language} → taught in English, original terms kept` : '';
  $('sdeckmeta').textContent = `${upload.filename} · ${upload.slide_count} slides${language}`;
  renderSubjectPicker();
  renderPlan();
}

function renderSubjectPicker() {
  const select = $('ssubject');
  const newName = $('ssubjectnew');
  const subject = review.plan.subject;
  select.innerHTML = '';
  state.library.subjects.forEach((existing) => {
    const option = element('option', '', existing.name);
    option.value = existing.id;
    select.appendChild(option);
  });
  const newOption = element('option', '', '＋ New subject…');
  newOption.value = NEW_SUBJECT;
  select.appendChild(newOption);
  const isExisting = subject.id && state.library.subjects.some((existing) => existing.id === subject.id);
  select.value = isExisting ? subject.id : NEW_SUBJECT;
  newName.hidden = select.value !== NEW_SUBJECT;
  if (!isExisting) newName.value = subject.name || '';
}

$('ssubject').onchange = () => {
  const select = $('ssubject');
  review.subjectTouched = true;
  if (select.value === NEW_SUBJECT) {
    review.plan.subject = { id: null, name: $('ssubjectnew').value.trim() };
    $('ssubjectnew').hidden = false;
    $('ssubjectnew').focus();
  } else {
    const chosen = state.library.subjects.find((existing) => existing.id === select.value);
    review.plan.subject = { id: chosen.id, name: chosen.name };
    $('ssubjectnew').hidden = true;
  }
  saveDraft();
  renderPlan(); /* "already in your library" badges depend on the subject */
};
$('ssubjectnew').oninput = () => {
  review.subjectTouched = true;
  review.plan.subject = { id: null, name: $('ssubjectnew').value.trim() };
  saveDraft();
};

/* ---------- review: the plan ---------- */
function existingChapterNames() {
  const subject = state.library.subjects.find((existing) => existing.id === review.plan.subject.id);
  return new Set(subject ? subject.chapters.map((chapter) => chapter.name.toLowerCase()) : []);
}

function includedConceptCount() {
  return review.plan.chapters
    .filter((chapter) => chapter.include)
    .reduce((total, chapter) => total + chapter.concepts.filter((concept) => concept.include).length, 0);
}

function changed() {
  saveDraft();
  renderPlan();
}

function renderPlan() {
  const container = $('splan');
  container.innerHTML = '';
  const isSingle = review.mode === 'single';
  syncModeButtons($('sreviewmode'), review.mode);
  $('splanhint').textContent = isSingle
    ? 'One big lecture covering all the slides below. Double-click a name to rename · switch back anytime.'
    : "Net-san's plan: one lesson per concept. Double-click a name to rename · drag ⠿ to reorder · untick what you don't need.";
  const existingNames = existingChapterNames();
  review.plan.chapters.forEach((chapter) => container.appendChild(chapterBlock(chapter, existingNames, isSingle)));
  renderSkipped();
  const count = includedConceptCount();
  if (!count) {
    $('sapprove').textContent = 'Pick at least one concept';
  } else if (isSingle) {
    $('sapprove').textContent = '✓ Add 1 big lecture to my library';
  } else {
    $('sapprove').textContent = `✓ Add ${count} lesson${count === 1 ? '' : 's'} to my library`;
  }
  $('sapprove').disabled = !count;
}

function includeBox(item, label) {
  const checkbox = element('input');
  checkbox.type = 'checkbox';
  checkbox.checked = item.include;
  checkbox.setAttribute('aria-label', label);
  checkbox.onchange = () => {
    item.include = checkbox.checked;
    changed();
  };
  return checkbox;
}

/* Inline rename, same gesture as in the library: double-click, Enter saves, Esc cancels. */
function renamableName(item, className) {
  const name = element('span', className, item.name);
  name.title = 'Double-click to rename';
  name.addEventListener('dblclick', () => {
    const input = element('input', 'rename-input');
    input.type = 'text';
    input.maxLength = 80;
    input.value = item.name;
    name.replaceWith(input);
    input.focus();
    input.select();
    let finished = false;
    const finish = (save) => {
      if (finished) return;
      finished = true;
      if (save && input.value.trim()) item.name = input.value.trim();
      changed();
    };
    input.onkeydown = (event) => {
      event.stopPropagation();
      if (event.key === 'Enter') finish(true);
      if (event.key === 'Escape') finish(false);
    };
    input.onblur = () => finish(true);
  });
  return name;
}

function chapterBlock(chapter, existingNames, isSingle = false) {
  const block = element('div', 'schap' + (chapter.include ? '' : ' off'));
  const head = element('div', 'schaphead');
  if (isSingle) {
    head.append(renamableName(chapter, 'sname'));
  } else {
    const handle = element('span', 'shandle', '⠿');
    handle.title = 'Drag to reorder';
    head.append(handle, includeBox(chapter, `Include chapter ${chapter.name}`), renamableName(chapter, 'sname'));
    makeDraggable(block, handle, { kind: 'chapter', key: chapter.key });
    makeDropTarget(head, (item) => {
      if (item.kind === 'concept') return { placement: 'into', apply: () => moveConcept(item.key, chapter, null) };
      if (item.kind === 'chapter' && item.key !== chapter.key) {
        return { placement: 'before', apply: () => moveChapter(item.key, chapter) };
      }
      return null;
    });
  }
  if (existingNames.has(chapter.name.toLowerCase())) {
    head.appendChild(element('span', 'sbadge', 'already in your library'));
  }
  block.appendChild(head);

  chapter.concepts.forEach((concept, index) => block.appendChild(conceptRow(concept, chapter, index, isSingle)));
  return block;
}

function conceptRow(concept, chapter, index, isSingle = false) {
  if (isSingle) {
    const row = element('div', 'sconcept swhole');
    const main = element('div', 'smain');
    const titleLine = element('div', 'stitle');
    titleLine.append(
      renamableName(concept, 'sname'),
      element('span', 'swholebadge', 'Whole deck · 1 lecture'),
      element('span', 'sslides', describeRanges(concept.sections)),
    );
    main.appendChild(titleLine);
    if (concept.summary) main.appendChild(element('div', 'ssections', concept.summary));
    const labels = (concept.topics && concept.topics.length)
      ? concept.topics
      : concept.sections.map((section) => section.title).filter(Boolean);
    if (labels.length) {
      const chips = element('div', 'stopics');
      labels.forEach((label) => chips.appendChild(element('span', 'stopic', label)));
      main.appendChild(chips);
    }
    row.appendChild(main);
    return row;
  }

  const row = element('div', 'sconcept' + (concept.include && chapter.include ? '' : ' off'));
  const handle = element('span', 'shandle', '⠿');
  handle.title = 'Drag to reorder or to another chapter';
  const main = element('div', 'smain');
  const titleLine = element('div', 'stitle');
  titleLine.append(renamableName(concept, 'sname'), element('span', 'sslides', describeRanges(concept.sections)));
  main.appendChild(titleLine);
  const details = concept.summary || concept.sections.map((section) => section.title).join(' · ');
  main.appendChild(element('div', 'ssections', details));
  if (concept.summary) main.title = concept.sections.map((section) => section.title).join('\n');

  const tools = element('div', 'stools');
  const next = chapter.concepts[index + 1];
  if (next) tools.appendChild(button('⤓ Merge', 'ghost', () => mergeWithNext(chapter, index), `Merge with “${next.name}” into one lesson`));
  if (concept.sections.length > 1) {
    tools.appendChild(button('✂ Split', 'ghost', () => splitBySection(chapter, index), 'One lesson per section'));
  }
  row.append(handle, includeBox(concept, `Include ${concept.name}`), main, tools);

  makeDraggable(row, handle, { kind: 'concept', key: concept.key });
  makeDropTarget(row, (item) =>
    item.kind === 'concept' && item.key !== concept.key
      ? { placement: 'before', apply: () => moveConcept(item.key, chapter, concept.key) }
      : null,
  );
  return row;
}

function renderSkipped() {
  const skipped = review.plan.skipped;
  const details = $('sskipped');
  details.hidden = !skipped.length;
  details.querySelector('summary').textContent = `Net-san skipped ${skipped.length} part${skipped.length === 1 ? '' : 's'} (organisation, outline…)`;
  const list = $('sskiplist');
  list.innerHTML = '';
  skipped.forEach((item, index) => {
    const row = element('div', 'sskip');
    const text = element('span', '', `${item.title} · ${describeRanges([item])}`);
    if (item.reason) text.title = item.reason;
    row.append(text, button('＋ Add back', 'ghost', () => addBack(index)));
    list.appendChild(row);
  });
}

/* ---------- plan edits ---------- */
function findConcept(key) {
  for (const chapter of review.plan.chapters) {
    const index = chapter.concepts.findIndex((concept) => concept.key === key);
    if (index >= 0) return { chapter, index };
  }
  return null;
}

function moveConcept(key, targetChapter, beforeKey) {
  const found = findConcept(key);
  if (!found) return;
  const [concept] = found.chapter.concepts.splice(found.index, 1);
  const beforeIndex = targetChapter.concepts.findIndex((candidate) => candidate.key === beforeKey);
  if (beforeIndex >= 0) targetChapter.concepts.splice(beforeIndex, 0, concept);
  else targetChapter.concepts.push(concept);
  /* a chapter whose concepts were all dragged away is gone */
  review.plan.chapters = review.plan.chapters.filter((chapter) => chapter.concepts.length);
  changed();
}

function moveChapter(key, beforeChapter) {
  const chapters = review.plan.chapters;
  const moving = chapters.find((chapter) => chapter.key === key);
  chapters.splice(chapters.indexOf(moving), 1);
  chapters.splice(chapters.indexOf(beforeChapter), 0, moving);
  changed();
}

function mergeWithNext(chapter, index) {
  const [first, second] = chapter.concepts.slice(index, index + 2);
  first.sections = [...first.sections, ...second.sections];
  first.summary = [first.summary, second.summary].filter(Boolean).join(' + ');
  first.include = first.include || second.include;
  chapter.concepts.splice(index + 1, 1);
  changed();
}

function splitBySection(chapter, index) {
  const concept = chapter.concepts[index];
  const parts = concept.sections.map((section, sectionIndex) => ({
    key: sectionIndex === 0 ? concept.key : newKey('k'),
    /* section titles like "1.2 UDP" make fine starting names; strip the number */
    name: section.title.replace(/^\s*[\d.]+\s*/, '') || `${concept.name} ${sectionIndex + 1}`,
    summary: '',
    include: concept.include,
    sections: [section],
  }));
  chapter.concepts.splice(index, 1, ...parts);
  changed();
}

function addBack(index) {
  const [item] = review.plan.skipped.splice(index, 1);
  if (review.mode === 'single' && review.plan.chapters[0] && review.plan.chapters[0].concepts[0]) {
    const wholeLecture = review.plan.chapters[0].concepts[0];
    wholeLecture.sections.push({ title: item.title, slides: item.slides });
    if (wholeLecture.topics && !wholeLecture.topics.includes(item.title)) wholeLecture.topics.push(item.title);
    changed();
    bubble(`Included “${item.title}” in the big lecture~ ✿`, 4000, 'relaxed');
    return;
  }
  let chapter = review.plan.chapters[review.plan.chapters.length - 1];
  if (!chapter) {
    chapter = { key: newKey('c'), name: 'Other', include: true, concepts: [] };
    review.plan.chapters.push(chapter);
  }
  chapter.include = true;
  chapter.concepts.push({ key: newKey('k'), name: item.title, summary: '', include: true, sections: [{ title: item.title, slides: item.slides }] });
  changed();
  bubble(`Added “${item.title}” to ${chapter.name}. Drag it wherever you like~`, 4000, 'relaxed');
}

/* ---------- drag and drop inside the plan ---------- */
/* Chapters and concepts carry {kind, key}; only their ⠿ handle starts a drag. A drop target says how
   to rearrange the plan (drop.apply), all in the browser until the student approves. */
const planDragAndDrop = createDragAndDrop('splan', (drop) => drop.apply());
const makeDropTarget = planDragAndDrop.makeDropTarget;

function makeDraggable(node, handle, item) {
  planDragAndDrop.makeDraggable(node, item, { data: item.key, handle });
}

/* ---------- redo, cancel, approve ---------- */
$('sredo').onsubmit = (event) => {
  event.preventDefault();
  const feedback = $('sfeedback').value.trim();
  if (!feedback) {
    $('sfeedback').focus();
    bubble('Tell me what to change first~ ✎', 3500, 'concerned');
    return;
  }
  $('sfeedback').value = '';
  makePlan(feedback);
};

$('scancel').onclick = async () => {
  if (!(await ask('Throw away this plan? Your slides will not be added.', 'Throw away'))) return;
  api('/api/slides/' + review.upload.id, { method: 'DELETE' }).catch(() => {});
  clearDraft();
  showScreen('drop');
};

$('sapprove').onclick = async () => {
  const subject = review.plan.subject;
  if (!subject.id && !subject.name) {
    $('ssubjectnew').focus();
    bubble('Which subject do these slides belong to? ✎', 4000, 'concerned');
    return;
  }
  busy = true;
  showScreen('busy', 'Adding your slides to the library…');
  try {
    const body = { plan: review.plan, ...(subject.id ? { subject_id: subject.id } : { subject_name: subject.name }) };
    const added = await post(`/api/slides/${review.upload.id}/approve`, body);
    busy = false;
    clearDraft();
    applyLibrary(added.library);
    showScreen('drop');
    /* open the first new concept's notes (its chapter may be one that already existed) */
    nav(`#/notes/${added.chapter_ids[0]}/${added.concept_ids[0]}`);
    setTimeout(() => bubble("They're in your library! I'm writing notes from the slides now~ ✎", 6000, 'relaxed'), 600);
  } catch (error) {
    busy = false;
    renderReview();
    bubble(error.message, 6000, 'concerned');
  }
};

/* ---------- choosing a file ---------- */
$('sdropmode').addEventListener('click', (event) => {
  const option = event.target.closest('.smode-opt');
  if (option) setUploadMode(option.dataset.mode);
});
$('sreviewmode').addEventListener('click', (event) => {
  const option = event.target.closest('.smode-opt');
  if (option) setReviewMode(option.dataset.mode);
});
$('spick').onclick = () => $('sfile').click();
$('sfile').onchange = () => {
  const file = $('sfile').files[0];
  $('sfile').value = '';
  uploadSlides(file);
};

/* Dropping a file on the drop zone or on the Home tile. */
function acceptFileDrops(node) {
  node.addEventListener('dragover', (event) => {
    if (![...event.dataTransfer.types].includes('Files')) return;
    event.preventDefault();
    node.classList.add('dropping');
  });
  node.addEventListener('dragleave', () => node.classList.remove('dropping'));
  node.addEventListener('drop', (event) => {
    if (!event.dataTransfer.files.length) return;
    event.preventDefault();
    node.classList.remove('dropping');
    uploadSlides(event.dataTransfer.files[0]);
  });
}
acceptFileDrops($('sdrop'));
acceptFileDrops($('tslides'));
acceptFileDrops($('hform'));
$('tslides').onclick = () => nav('#/slides');
$('tslides').onkeydown = (event) => {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    nav('#/slides');
  }
};
