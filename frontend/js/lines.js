/* lines.js — Net-san's hand-written lines from NETSAN_LINES.md (the owner writes them).
   pickLine('quiz_right') picks one at random, never the same one twice in a row, and fills in
   {placeholders}. A line may start with the face she makes while saying it: "(pouting) Hmph."
   A slot without lines gives '' (callers then show nothing). */
import { state } from './state.js';
import { api } from './util.js';

let linesBySlot = {};
const lastPicked = {};

export async function loadLines() {
  try {
    linesBySlot = await api('/api/lines');
  } catch (error) {
    linesBySlot = {};
  }
}

/* { text, expression }: expression is the face named at the start of the line ('' when none,
   or when the name is not one of her drawings: then it stays in the text, so a typo shows). */
export function pickLine(slot, values = {}) {
  const options = linesBySlot[slot] || [];
  if (!options.length) return { text: '', expression: '' };
  let choice = options[Math.floor(Math.random() * options.length)];
  if (options.length > 1) {
    while (choice === lastPicked[slot]) choice = options[Math.floor(Math.random() * options.length)];
  }
  lastPicked[slot] = choice;
  const filled = choice.replace(/\{(\w+)\}/g, (match, key) => (key in values ? String(values[key]) : match));
  const face = filled.match(/^\((\w+)\)\s*/);
  if (face && (state.sprites.expressions || {})[face[1]]) return { text: filled.slice(face[0].length), expression: face[1] };
  return { text: filled, expression: '' };
}

/* Just the words of a line (for places that show no face). */
export const line = (slot, values = {}) => pickLine(slot, values).text;
