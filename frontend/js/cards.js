/* cards.js — the Cards page (#/cards): importing Anki decks, the deck list as a tree with new/due
   counts, and studying (flip, rate Again/Hard/Good/Easy, combos, "💡 Quick explain", "turn this
   card into a lesson"). The scheduling maths is in card-schedule.js, Net-san's skits in skits.js. */
import {
  DECK_SEPARATOR, buildDeckTree, countCards, dueAfter, intervalLabel, progressOf, schedule,
} from './card-schedule.js';
import { setLabelWithIcon } from './icons.js';
import { startLesson } from './lesson.js';
import { state, store } from './state.js';
import { ask, bubble, flapSprite, isQuiet, pickRandomLine, playAnimation, setSprite, startThinking } from './ui.js';
import { $, api, cleanFragment, element, post } from './util.js';

const NEW_CARDS_PER_SESSION = 20;
const COMBO_MILESTONES = [3, 5, 8, 10, 15, 20, 25];
const QUIRK_CHANCE = 0.15;       /* a random comment between cards */
const FLIP_LINE_CHANCE = 0.2;
const SNACK_EVERY = 10;          /* cards */

/* What Net-san says after each rating, and now and then between cards. */
const CARD_LINES = {
  again: [
    "Don't worry~ it'll come back soon!",
    "Tricky one! We'll see it again ✿",
    'Mistakes make memories stick ♪',
  ],
  hard: ['Close! Almost there~', "A little wobbly, but you're getting it!"],
  good: ['Nice~!', 'Sugoi! ✧', 'Good job! ♪', 'Yatta~!'],
  easy: ['Too easy for you, huh? (¬‿¬)✧', 'Show-off~! ✦', 'Genius!! ✨'],
  quirk: [
    '*peeks at the answer* …I saw nothing! (・ω<)',
    'This card looks sleepy~ wake it up! ✦',
    'Psst… you know this one. I believe in you! ♪',
    '*shuffles the deck dramatically* ✧',
    'Do you want a tiny hint? …no? Okay, okay~ (¬‿¬)',
    'My tea is getting cold while you think… ☕ (take your time!)',
    "*balances a card on her nose* …don't look! (≧▽≦)",
  ],
};

/* ---------- the state of the page ---------- */
let decks = [];               /* imported sets: { id, name, ids, decks: {path: [card ids]} } */
let activeDeck = null;        /* the set being studied, with its cards */
let deckPath = '';            /* the sub-deck being studied ('' = all of it) */
let queue = [];               /* cards still to go this session */
let currentCard = null;
let isFlipped = false;
let isCram = false;           /* cram: every card, shuffled, without touching the schedule */
let cardsInSession = 0;
let doneCount = 0;
let comboCount = 0;
let sessionStats = { again: 0, hard: 0, good: 0, easy: 0 };
let pane = 'decks';           /* "decks" | "study" | "done" */
const collapsedDecks = new Set(store.get('kcollapsed', []));

export const hasActiveDeck = () => activeDeck !== null;

function showCardsMessage(text, className) {
  const message = $('kmsg');
  message.textContent = text || '';
  message.className = className || '';
}

export function showPane(name) {
  pane = name;
  $('k-decks').hidden = name !== 'decks';
  $('k-study').hidden = name !== 'study';
  $('k-done').hidden = name !== 'done';
}

const plainText = (html) => {
  const template = document.createElement('template');
  template.innerHTML = (html || '').replace(/<br\s*\/?>/gi, ' ');
  return template.content.textContent.replace(/\s+/g, ' ').trim();
};

/* Anki cards write maths as \( \), \[ \] or $$ $$. */
function renderCardMath(container) {
  try {
    if (window.renderMathInElement)
      renderMathInElement(container, {
        delimiters: [
          { left: '\\(', right: '\\)', display: false },
          { left: '\\[', right: '\\]', display: true },
          { left: '$$', right: '$$', display: true },
        ],
        throwOnError: false,
      });
  } catch (mathError) {
    /* a broken formula stays as text */
  }
}

/* ---------- the deck list ---------- */
export async function loadDecks() {
  try {
    decks = await api('/api/anki');
  } catch (error) {
    decks = [];
    showCardsMessage(error.message, 'err');
  }
  renderDecks();
}

const byName = (first, second) => first.name.localeCompare(second.name, undefined, { numeric: true });

function deckHeader(cardSet) {
  const progress = progressOf(cardSet.id);
  const totals = countCards(progress, cardSet.ids);
  const header = element('div', 'hd');
  header.appendChild(element('h3', '', cardSet.name));
  const chips = element('div', 'kchips');
  chips.append(
    element('span', '', cardSet.ids.length + ' cards'),
    element('span', 'due', totals.due + ' due'),
    element('span', 'new', totals.fresh + ' new'),
  );
  header.appendChild(chips);
  const remove = element('button', 'x', '✕');
  remove.type = 'button';
  remove.title = 'Delete this import';
  remove.style.cssText = 'background:transparent;color:#b88;box-shadow:none;padding:.2rem .5rem';
  remove.onclick = async () => {
    if (!(await ask('Delete this deck and its study progress?', 'Delete'))) return;
    try {
      await api('/api/anki/' + cardSet.id, { method: 'DELETE' });
      try {
        localStorage.removeItem('anki:' + cardSet.id);
      } catch (storageError) {
        /* the progress simply stays */
      }
      await loadDecks();
    } catch (error) {
      showCardsMessage(error.message, 'err');
    }
  };
  header.appendChild(remove);
  return header;
}

/* One set as a table: deck name (indented by depth, foldable), new and due counts, Study / Cram. */
function deckTable(cardSet) {
  const progress = progressOf(cardSet.id);
  const tree = buildDeckTree(cardSet);
  const table = element('div', 'ktree');
  ['Deck', 'New', 'Due', ''].forEach((title, column) =>
    table.appendChild(element('div', 'th' + (column === 1 || column === 2 ? ' n' : ''), title)),
  );
  const addRow = (deckNode, depth) => {
    const counts = countCards(progress, deckNode.all);
    const collapseKey = cardSet.id + '|' + deckNode.path;
    const hasChildren = deckNode.children.size > 0;
    const isCollapsed = collapsedDecks.has(collapseKey);

    const nameCell = element('div', 'nm');
    nameCell.style.paddingLeft = depth * 1.3 + 'rem';
    const toggle = element('button', 'tg', hasChildren ? (isCollapsed ? '+' : '−') : '');
    toggle.type = 'button';
    toggle.disabled = !hasChildren;
    if (!hasChildren) toggle.style.visibility = 'hidden';
    toggle.onclick = () => {
      if (isCollapsed) collapsedDecks.delete(collapseKey);
      else collapsedDecks.add(collapseKey);
      store.set('kcollapsed', [...collapsedDecks]);
      renderDecks();
    };
    nameCell.append(toggle, element('span', 't', deckNode.name || cardSet.name));
    nameCell.title = deckNode.path;
    table.appendChild(nameCell);

    table.appendChild(element('div', 'c new' + (counts.fresh ? '' : ' z'), counts.fresh));
    table.appendChild(element('div', 'c due' + (counts.due ? '' : ' z'), counts.due));

    const actions = element('div', 'acts');
    const studyButton = element('button', '', 'Study');
    studyButton.type = 'button';
    studyButton.onclick = () => startStudy(cardSet, false, deckNode.path);
    const cramButton = element('button', 'ghost', 'Cram');
    cramButton.type = 'button';
    cramButton.title = 'All cards in random order (does not change your schedule)';
    cramButton.onclick = () => startStudy(cardSet, true, deckNode.path);
    actions.append(studyButton, cramButton);
    table.appendChild(actions);

    if (hasChildren && !isCollapsed) [...deckNode.children.values()].sort(byName).forEach((child) => addRow(child, depth + 1));
  };
  const topLevelDecks = [...tree.children.values()].sort(byName);
  if (tree.ids.length) addRow({ name: '(no deck)', path: '', children: new Map(), ids: tree.ids, all: tree.ids }, 0); /* cards outside any deck */
  topLevelDecks.forEach((deckNode) => addRow(deckNode, 0));
  if (!topLevelDecks.length && !tree.ids.length) addRow({ name: cardSet.name, path: '', children: new Map(), ids: cardSet.ids, all: cardSet.ids }, 0);
  return table;
}

export function renderDecks() {
  const list = $('kdecks');
  list.innerHTML = '';
  if (!decks.length) {
    list.appendChild(element('div', '', 'No decks yet. Export a deck from Anki (File → Export → Anki Deck Package .apkg) and drop it above ✿'));
    return;
  }
  decks.forEach((cardSet) => {
    const box = element('div', 'kset');
    box.append(deckHeader(cardSet), deckTable(cardSet));
    list.appendChild(box);
  });
}

/* ---------- importing ---------- */
async function importFile(file) {
  if (!file) return;
  showCardsMessage('Net-san is unwrapping your cards… 📦');
  bubble('Ooh, a package! Let me open it~ 📦', 3500, 'relaxed');
  try {
    const response = await fetch('/api/anki/import', {
      method: 'POST',
      headers: { 'X-Filename': encodeURIComponent(file.name), 'Content-Type': 'application/octet-stream' },
      body: file,
    });
    let imported = null;
    try {
      imported = await response.json();
    } catch (invalidJson) {
      /* the error below says what went wrong */
    }
    if (!response.ok) throw new Error((imported && imported.detail) || response.statusText);
    showCardsMessage(`Imported “${imported.name}”: ${imported.count} cards ✓ ` + (imported.warnings || []).join(' '), 'ok');
    bubble(`${imported.count} cards! Let's get studying~ ✿`, 4000, 'relaxed');
    playAnimation('hop');
    await loadDecks();
  } catch (error) {
    showCardsMessage(error.message === 'Failed to fetch' ? 'Cannot reach the server.' : error.message, 'err');
    bubble("Hmm, I couldn't read that file… (；⌣̀_⌣́)", 4000, 'concerned');
  }
}
$('kpick').onclick = () => $('kfile').click();
$('kfile').onchange = () => {
  const file = $('kfile').files[0];
  $('kfile').value = '';
  importFile(file);
};
const droppingFiles = (event) => state.view === 'cards' && pane === 'decks' && event.dataTransfer && [...event.dataTransfer.types].includes('Files');
['dragenter', 'dragover'].forEach((eventName) =>
  document.addEventListener(eventName, (event) => {
    if (!droppingFiles(event)) return;
    event.preventDefault();
    $('kdrop').classList.add('over');
  }),
);
['dragleave', 'drop'].forEach((eventName) =>
  document.addEventListener(eventName, (event) => {
    $('kdrop').classList.remove('over');
    if (eventName === 'drop' && state.view === 'cards' && pane === 'decks') {
      event.preventDefault();
      importFile(event.dataTransfer.files[0]);
    }
  }),
);

/* ---------- studying ---------- */
function petals(count = 14) {
  const scene = $('kscene');
  const symbols = ['🌸', '✿', '✦', '♡', '🌸'];
  for (let index = 0; index < count; index++) {
    const petal = document.createElement('span');
    petal.className = 'petal';
    petal.textContent = symbols[index % symbols.length];
    petal.style.left = 30 + Math.random() * 40 + '%';
    petal.style.top = 30 + Math.random() * 30 + '%';
    petal.style.setProperty('--dx', Math.random() * 400 - 200 + 'px');
    petal.style.setProperty('--dy', -80 - Math.random() * 200 + 'px');
    petal.style.setProperty('--rot', Math.random() * 720 - 360 + 'deg');
    scene.appendChild(petal);
    setTimeout(() => petal.remove(), 1500);
  }
}

function shuffle(cards) {
  /* Fisher-Yates: sort(() => Math.random() - 0.5) is not a fair shuffle */
  for (let index = cards.length - 1; index > 0; index--) {
    const swapWith = Math.floor(Math.random() * (index + 1));
    [cards[index], cards[swapWith]] = [cards[swapWith], cards[index]];
  }
  return cards;
}

/* Due cards first (most overdue first), then up to 20 new ones; or everything shuffled for cram. */
async function startStudy(cardSet, cram, path) {
  showCardsMessage('');
  try {
    activeDeck = await api('/api/anki/' + cardSet.id);
  } catch (error) {
    showCardsMessage(error.message, 'err');
    return;
  }
  isCram = cram;
  const progress = progressOf(cardSet.id);
  const now = Date.now();
  const inDeck = (card) => !path || card.deck === path || (card.deck || '').startsWith(path + DECK_SEPARATOR);
  const dueCards = [];
  const newCards = [];
  activeDeck.cards.filter(inDeck).forEach((card) => {
    const cardState = progress[card.id];
    if (!cardState) newCards.push(card);
    else if (cardState.due <= now) dueCards.push(card);
  });
  if (cram) {
    queue = shuffle(activeDeck.cards.filter(inDeck));
  } else {
    dueCards.sort((first, second) => progress[first.id].due - progress[second.id].due);
    queue = [...dueCards, ...newCards.slice(0, NEW_CARDS_PER_SESSION)];
  }
  if (!queue.length) {
    activeDeck = null;
    showCardsMessage('Nothing is due right now 🎉 Come back later, or use “Cram all”!', 'ok');
    bubble("All caught up! You're amazing~ ✨", 4500, 'relaxed');
    playAnimation('hop');
    return;
  }
  cardsInSession = queue.length;
  doneCount = 0;
  comboCount = 0;
  sessionStats = { again: 0, hard: 0, good: 0, easy: 0 };
  deckPath = path || '';
  $('kdeckname').textContent = (path || activeDeck.name) + (cram ? ' · cram' : '');
  $('kdeckname').title = path || activeDeck.name;
  showPane('study');
  bubble('Shuffling the deck~ ✧', 2800, 'determined');
  playAnimation('sway');
  nextCard(true);
}

function nextCard(first) {
  if (!queue.length) {
    finishStudy();
    return;
  }
  currentCard = queue[0];
  isFlipped = false;
  const card = $('kcard');
  card.classList.remove('flipped', 'deal', 'shake');
  void card.offsetWidth;
  card.classList.add('deal');
  $('kfront').replaceChildren(cleanFragment(currentCard.front));
  $('kback').replaceChildren(cleanFragment(currentCard.back));
  renderCardMath($('kfront'));
  renderCardMath($('kback'));
  $('ktag').textContent = (currentCard.deck || '').split(DECK_SEPARATOR).pop();
  $('ktag').hidden = !currentCard.deck;
  $('krate').hidden = true;
  $('kflip').hidden = false;
  $('kexplain').hidden = true;
  $('knote').hidden = true;
  $('kq').value = '';
  $('kcount').textContent = `${Math.min(doneCount + 1, cardsInSession)}/${cardsInSession}`;
  $('kbar').firstElementChild.style.width = (doneCount / cardsInSession) * 100 + '%';
  $('kcombo').textContent = comboCount >= 2 ? `🔥 ×${comboCount}` : '';
  if (document.activeElement && document.activeElement.tagName === 'BUTTON') document.activeElement.blur();
  if (!first && !isQuiet()) {
    if (doneCount > 0 && doneCount % SNACK_EVERY === 0) {
      bubble('Snack time! 🍡 …just kidding, a few more cards~', 4200, 'relaxed');
    } else if (Math.random() < QUIRK_CHANCE) {
      bubble(pickRandomLine(CARD_LINES.quirk), 4200);
      playAnimation(pickRandomLine(['hop', 'sway', 'tilt']));
    }
  }
}

function flipCard() {
  if (pane !== 'study' || isFlipped || !currentCard) return;
  isFlipped = true;
  $('kcard').classList.add('flipped');
  $('kflip').hidden = true;
  const cardState = progressOf(activeDeck.id)[currentCard.id];
  $('krate').querySelectorAll('button').forEach((button) => {
    button.querySelector('small').textContent = isCram ? '' : intervalLabel(schedule(cardState, button.dataset.r));
  });
  $('krate').hidden = false;
  $('kexplain').hidden = false;
  if (Math.random() < FLIP_LINE_CHANCE) {
    bubble(pickRandomLine(['Ooh~ was it what you thought?', 'The moment of truth~! ✧', 'Did you get it? (๑•̀ㅂ•́)و']), 2600);
  }
}

function rate(rating) {
  if (pane !== 'study' || !isFlipped || !currentCard) return;
  sessionStats[rating]++;
  const card = queue.shift();
  if (!isCram) {
    const progress = progressOf(activeDeck.id);
    const scheduled = schedule(progress[card.id], rating);
    progress[card.id] = { ivl: scheduled.ivl, ease: scheduled.ease, reps: scheduled.reps, due: dueAfter(scheduled) };
    store.set('anki:' + activeDeck.id, progress);
  }
  if (rating === 'again') {
    queue.splice(Math.min(queue.length, 3 + Math.floor(Math.random() * 3)), 0, card); /* back in 3-5 cards */
    comboCount = 0;
    $('kcard').classList.add('shake');
  } else {
    doneCount++;
    comboCount = rating === 'hard' ? 0 : comboCount + 1;
  }
  if (rating === 'easy' || (rating === 'good' && comboCount >= 3) || (comboCount % 5 === 0 && comboCount > 0)) {
    petals(rating === 'easy' ? 10 : 14);
  }
  if (comboCount >= 3 && COMBO_MILESTONES.includes(comboCount)) {
    bubble(`Combo ×${comboCount}!! 🔥`, 3200, 'relaxed');
    playAnimation('hop');
    const comboLabel = $('kcombo');
    comboLabel.classList.remove('pop');
    void comboLabel.offsetWidth;
    comboLabel.classList.add('pop');
  } else {
    bubble(pickRandomLine(CARD_LINES[rating]), 2200, rating === 'again' ? 'concerned' : rating === 'easy' ? 'relaxed' : undefined);
  }
  setTimeout(() => nextCard(false), rating === 'again' ? 420 : 120);
}

function finishStudy() {
  const total = sessionStats.again + sessionStats.hard + sessionStats.good + sessionStats.easy;
  const remembered = total ? Math.round(((sessionStats.good + sessionStats.easy) / total) * 100) : 0;
  $('kbar').firstElementChild.style.width = '100%';
  showPane('done');
  petals(20);
  $('kdh').textContent = remembered >= 80 ? 'Sugoi!! ✨' : remembered >= 50 ? 'Nice work~ ✿' : 'Good effort! ♪';
  let encouragement = "Everyone starts somewhere: the Again cards will come back soon, and that's how memory grows 🌱";
  if (remembered >= 80) encouragement = 'Net-san is SO proud of you!';
  else if (remembered >= 50) encouragement = 'Another round and these will stick!';
  $('kdt').textContent = `You reviewed ${total} cards with ${remembered}% remembered. ` + encouragement;
  const stats = $('kstats');
  stats.innerHTML = '';
  [
    ['Again', '#ee5d94', sessionStats.again],
    ['Hard', '#e0a000', sessionStats.hard],
    ['Good', '#46c39a', sessionStats.good],
    ['Easy', '#9b84f0', sessionStats.easy],
  ].forEach(([label, color, count]) => {
    const chip = element('span', '', label + ' ' + count);
    chip.style.background = color;
    stats.appendChild(chip);
  });
  const expression = remembered >= 80 ? 'relaxed' : remembered >= 50 ? 'casual' : 'concerned';
  state.currentExpression = expression;
  setSprite(expression, false, true);
  playAnimation(remembered >= 50 ? 'hop' : 'tilt');
  bubble(remembered >= 80 ? 'Perfect session!! 🎉' : 'Good job finishing~ ♪', 4500, expression);
}

$('kflip').onclick = () => {
  flipCard();
  $('kflip').blur();
};
$('kcard').onclick = () => {
  if (!isFlipped) flipCard();
};
$('krate').querySelectorAll('button').forEach((button) => {
  button.onclick = () => {
    button.blur();
    rate(button.dataset.r);
  };
});
$('kexit').onclick = () => {
  activeDeck = null;
  showPane('decks');
  renderDecks();
};
$('kback2').onclick = $('kexit').onclick;
$('kagain').onclick = () => {
  const cardSet = decks.find((candidate) => candidate.id === activeDeck.id);
  if (cardSet) startStudy(cardSet, isCram, deckPath);
};

/* ---------- Net-san on a card: a quick explanation, or a whole lesson ---------- */
function showNote(title, text) {
  const note = $('knote');
  note.innerHTML = '';
  note.append(element('div', 'nt', title), element('div', '', text));
  note.hidden = false;
  return note;
}

$('kquick').onclick = async () => {
  if (!currentCard) return;
  const button = $('kquick');
  button.disabled = true;
  button.textContent = 'Net-san is thinking… ✿';
  document.body.classList.add('busy');
  startThinking();
  try {
    const reply = await post('/api/anki/explain', { set_id: activeDeck.id, card_id: currentCard.id, question: $('kq').value });
    const note = showNote('Net-san explains ♡', reply.reply);
    state.currentExpression = reply.expression || 'relaxed';
    setSprite(state.currentExpression, false, true);
    flapSprite(state.currentExpression, reply.reply.length);
    note.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  } catch (error) {
    showNote('Oops~', error.message);
    setSprite(state.currentExpression || 'relaxed', false, true);
  } finally {
    button.disabled = false;
    setLabelWithIcon(button, 'bulb', 'Quick explain');
    document.body.classList.remove('busy');
  }
};
$('klesson').onclick = async () => {
  if (!currentCard) return;
  const front = plainText(currentCard.front).slice(0, 170);
  const back = plainText(currentCard.back).slice(0, 220);
  if (!(await ask('Net-san will build a full illustrated lesson about this card (takes a minute or two). Go?', "Let's go"))) return;
  startLesson(`Explain this flashcard in depth and teach the concept behind it. Front: "${front}" Answer: "${back}"`);
};
$('kq').addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    $('kquick').click();
  }
});

/* ---------- keyboard, like Anki: Space/Enter shows the answer, then 1-4 (or Space = Good) rates ---------- */
const studyKeysActive = (event) =>
  state.view === 'cards' && pane === 'study' && !/INPUT|TEXTAREA|SELECT/.test(event.target.tagName || '') &&
  !event.ctrlKey && !event.metaKey && !event.altKey;
document.addEventListener('keydown', (event) => {
  if (!studyKeysActive(event)) return;
  if (event.key === ' ' || event.key === 'Enter') {
    event.preventDefault();
    if (!isFlipped) flipCard();
    else if (event.key === ' ') rate('good');
  } else if (/^[1-4]$/.test(event.key) && isFlipped) {
    event.preventDefault();
    rate(['again', 'hard', 'good', 'easy'][+event.key - 1]);
  }
}, true);
document.addEventListener('keyup', (event) => {
  if (studyKeysActive(event) && (event.key === ' ' || event.key === 'Enter')) event.preventDefault();
}, true);
