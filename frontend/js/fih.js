/* fih.js — FIH mode (Settings): Net-san puts on a fish suit. While she wears it, every drawing of her
   on the pages (not her round chat picture) is the suit instead: its open-mouthed picture while she
   talks, the closed one otherwise (ui.js asks wearingFih / fihDrawing). The suit is sprites/fih/fih_open.* and fih_closed.*; swap those pictures
   and run scripts/build_sprites.py to change it ("fih" in sprites/net-san/manifest.json).
   Turning it on or off sends her off-screen to change, the next time she is on screen. */
import { state, store } from './state.js';
import { activeSprite, bubbleLine, preloadDrawings, redrawSprite } from './ui.js';

const WALK_MS = 1500; /* the length of the walk-off / walk-in animations in fih.css */
const LOOK_FOR_HER_MS = 700; /* after a page change, her drawing is on screen by then */

let wearing = store.get('fih', false) === true; /* what she has on now; the setting may differ until she changes */
let changing = false;

const suit = () => state.sprites.fih || null;
export const fihWanted = () => store.get('fih', false) === true;
export const wearingFih = () => wearing && Boolean(suit());
export const fihDrawing = (isTalking) => (isTalking ? suit().open : suit().closed);

export function setFih(isOn) {
  store.set('fih', isOn);
  if (suit()) preloadDrawings([suit().open, suit().closed]);
}

/* Moves her with a walk animation (fih.css), then runs `then`. */
function walk(sprite, direction, then) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return then();
  sprite.classList.add(direction);
  setTimeout(() => {
    sprite.classList.remove(direction);
    then();
  }, WALK_MS);
}

/* Called after every page change: when the setting and what she wears differ, she goes to change. */
export function changeIfNeeded() {
  if (changing || fihWanted() === wearing) return;
  setTimeout(() => {
    const sprite = activeSprite();
    if (changing || fihWanted() === wearing || !sprite || sprite.hidden) return;
    if (!suit()) {
      wearing = fihWanted(); /* no suit drawn: nothing to change into */
      return;
    }
    changing = true;
    walk(sprite, 'walkoff', () => {
      wearing = fihWanted();
      redrawSprite();
      walk(sprite, 'walkin', () => {
        changing = false;
        bubbleLine(wearing ? 'fih_on' : 'fih_off', 3600);
      });
    });
  }, LOOK_FOR_HER_MS);
}
