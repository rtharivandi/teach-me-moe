/* card-schedule.js — the bookkeeping behind flashcards, with no page code: when a card is due again
   (a light version of Anki's SM-2), how that interval reads ("3d"), and Anki's "A › B › C" deck
   paths turned into a tree. Study progress is kept per imported set in localStorage ("anki:<id>"). */
import { store } from './state.js';

export const DECK_SEPARATOR = ' › ';
const MINUTE_MS = 60000;
const DAY_MS = 86400000;
const MIN_EASE = 1.3;

/* card id -> { ivl (days), ease, reps, due (timestamp) } for one imported set */
export const progressOf = (setId) => store.get('anki:' + setId, {});

/* The next interval after rating a card "again" | "hard" | "good" | "easy". */
export function schedule(previous, rating) {
  const state = previous || { ivl: 0, ease: 2.5, reps: 0 };
  let { ivl: interval, ease } = state;
  const { reps: repetitions } = state;
  if (rating === 'again') {
    return { ivl: 0, ease: Math.max(MIN_EASE, ease - 0.2), reps: 0, mins: 1 };
  }
  if (rating === 'hard') {
    interval = repetitions === 0 ? 1 : Math.max(1, interval * 1.2);
    ease = Math.max(MIN_EASE, ease - 0.15);
  } else if (rating === 'good') {
    interval = repetitions === 0 ? 1 : repetitions === 1 ? 3 : interval * ease;
  } else {
    interval = repetitions === 0 ? 4 : Math.max(4, interval * ease * 1.3);
    ease += 0.15;
  }
  return { ivl: interval, ease, reps: repetitions + 1 };
}

/* When a rated card is due next (a timestamp). */
export const dueAfter = (scheduled) => Date.now() + (scheduled.mins ? scheduled.mins * MINUTE_MS : scheduled.ivl * DAY_MS);

/* "1m", "3d", "2.5mo": the label under each rating button. */
export function intervalLabel(scheduled) {
  if (scheduled.mins) return scheduled.mins + 'm';
  if (scheduled.ivl < 1.5) return '1d';
  if (scheduled.ivl < 30) return Math.round(scheduled.ivl) + 'd';
  return (scheduled.ivl / 30).toFixed(1).replace('.0', '') + 'mo';
}

/* How many of these cards are new (never studied) and due now. */
export function countCards(progress, cardIds) {
  const now = Date.now();
  let fresh = 0;
  let due = 0;
  cardIds.forEach((cardId) => {
    const state = progress[cardId];
    if (!state) fresh++;
    else if (state.due <= now) due++;
  });
  return { fresh, due };
}

/* Turn Anki's flat "A › B › C" deck paths into a nested tree. Each node: name, path, children
   (Map), ids (its own cards) and all (its cards plus those of every deck nested under it). */
export function buildDeckTree(cardSet) {
  const root = { name: '', path: '', children: new Map(), ids: [] };
  Object.entries(cardSet.decks || {}).forEach(([path, ids]) => {
    const parts = path ? path.split(DECK_SEPARATOR) : [];
    let node = root;
    parts.forEach((part, depth) => {
      if (!node.children.has(part)) {
        node.children.set(part, { name: part, path: parts.slice(0, depth + 1).join(DECK_SEPARATOR), children: new Map(), ids: [] });
      }
      node = node.children.get(part);
    });
    node.ids.push(...ids);
  });
  const collectIds = (node) => {
    node.all = [...node.ids];
    node.children.forEach((child) => node.all.push(...collectIds(child)));
    return node.all;
  };
  collectIds(root);
  return root;
}
