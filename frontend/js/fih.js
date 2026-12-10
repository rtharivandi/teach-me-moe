/* fih.js — FIH mode (Settings): Net-san puts on a fish suit. While she wears it, every drawing of her
   on the pages (not her round chat picture) is the suit instead: its open-mouthed picture while she
   talks, the closed one otherwise (ui.js asks wearingFih / fihDrawing). The suit lives in sprites/fih/
   (fih_open.*, fih_closed.*, and optional fih_puton_1..4.* for the changing animatics); run
   scripts/build_sprites.py to rebuild ("fih" in sprites/net-san/manifest.json).
   Turning it on plays the 4-frame putting-on animatic right in place; turning it off shakes the suit
   and pulls the fish head off (falling back to walking off/in when no puton frames are built). */
import { line } from './lines.js';
import { state, store } from './state.js';
import {
  activeSprite,
  bubble,
  bubbleLine,
  preloadDrawings,
  redrawSprite,
  restingExpression,
  setSprite,
  settleToResting,
  showSkitFrame,
} from './ui.js';

const WALK_MS = 1500; /* the length of the walk-off / walk-in animations in fih.css */
const LOOK_FOR_HER_MS = 700; /* after a page change, her drawing is on screen by then */
const PUTON_FRAME_1_MS = 1900; /* fish-1: "The fish suit? Again?" */
const PUTON_FRAME_2_MS = 1800; /* fish-2: "Sigh... Fine..." */
const PUTON_FRAME_3_MS = 1100; /* fish-3: pulls the fish head up from below */
const PUTON_FRAME_4_MS = 1300; /* fish-4: pulls the fish head down with 2 gentle shake cycles */
const PUTON_SETTLE_MS = 450; /* deadpan beat in fih_closed before she speaks */
const TAKEOFF_SHAKE_MS = 1300; /* fih_closed wiggles for 2 gentle shake cycles */
const TAKEOFF_FRAME_4_MS = 1900; /* fish-4: "Finally off this thing..." */

let wearing = store.get('fih', false) === true; /* what she has on now; the setting may differ until she changes */
let changing = false;
let animaticTimers = [];

const suit = () => state.sprites.fih || null;
const putOnFrames = () => (suit() && Array.isArray(suit().puton) ? suit().puton : []);
const reducedMotion = () => Boolean(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);

export const fihWanted = () => store.get('fih', false) === true;
export const wearingFih = () => wearing && Boolean(suit());
export const isChangingFih = () => changing;
export const fihDrawing = (isTalking) => (isTalking ? suit().open : suit().closed);

function setShaking(isShaking) {
  document.querySelectorAll('.nsprite').forEach((spriteElement) => {
    spriteElement.classList.toggle('fihshake', isShaking);
  });
}

function hideBubbles() {
  clearTimeout(state.bubbleTimer);
  document.querySelectorAll('.bubble').forEach((speechBubble) => speechBubble.classList.remove('show'));
}

function cancelAnimatic() {
  animaticTimers.forEach(clearTimeout);
  animaticTimers = [];
  setShaking(false);
}

export function setFih(isOn) {
  store.set('fih', isOn);
  if (suit()) preloadDrawings([suit().open, suit().closed, ...putOnFrames()]);
  if (changing && isOn === wearing) {
    cancelAnimatic();
    changing = false;
    state.holdUntil = 0;
  }
}

/* Moves her with a walk animation (fih.css), then runs `then`. */
function walk(sprite, direction, then) {
  if (reducedMotion()) return then();
  sprite.classList.add(direction);
  setTimeout(() => {
    sprite.classList.remove(direction);
    then();
  }, WALK_MS);
}

function scheduleBeat(delayMs, expectedWanted, action) {
  animaticTimers.push(
    setTimeout(() => {
      if (!changing || fihWanted() !== expectedWanted) return;
      state.lastActivity = Date.now();
      action();
    }, delayMs),
  );
}

function restoreUnderlyingSprite() {
  if (state.view !== 'lesson' && restingExpression() === 'sleepy') {
    settleToResting(true);
    return;
  }
  setSprite(state.currentExpression || restingExpression(), false, true);
}

/* Plays the 4-frame putting-on animatic right where she stands:
   fish-1 ("The fish suit? Again?") -> fish-2 ("Sigh... Fine...") -> fish-3 -> fish-4 (shakes) -> fih_closed. */
function putOnSuit(frames) {
  if (reducedMotion()) {
    wearing = true;
    changing = false;
    restoreUnderlyingSprite();
    bubbleLine('fih_on', 3600);
    return;
  }
  cancelAnimatic();
  preloadDrawings([...frames, suit().open, suit().closed]);
  const totalPutOnMs = PUTON_FRAME_1_MS + PUTON_FRAME_2_MS + PUTON_FRAME_3_MS + PUTON_FRAME_4_MS;
  const lineOne = line('fih_puton_1') || 'The fish suit? Again?';
  const lineTwo = line('fih_puton_2') || 'Sigh... Fine...';

  /* Beat 1: slouch + eye-roll */
  state.lastActivity = Date.now();
  showSkitFrame(frames[0], totalPutOnMs + 400);
  bubble(lineOne, PUTON_FRAME_1_MS - 100, null);

  /* Beat 2: sigh puff */
  scheduleBeat(PUTON_FRAME_1_MS, true, () => {
    showSkitFrame(frames[1], totalPutOnMs - PUTON_FRAME_1_MS + 400);
    bubble(lineTwo, PUTON_FRAME_2_MS - 100, null);
  });

  /* Beat 3: pulls the fish head up from below (silent deadpan beat) */
  const atFrame3 = PUTON_FRAME_1_MS + PUTON_FRAME_2_MS;
  scheduleBeat(atFrame3, true, () => {
    hideBubbles();
    showSkitFrame(frames[2], totalPutOnMs - atFrame3 + 400);
  });

  /* Beat 4: pulls the fish head down over her face while gently shaking */
  const atFrame4 = atFrame3 + PUTON_FRAME_3_MS;
  scheduleBeat(atFrame4, true, () => {
    showSkitFrame(frames[3], PUTON_FRAME_4_MS + 400);
    setShaking(true);
  });

  /* Beat 5: snaps into fih_closed, holds a deadpan beat, then says her FIH greeting */
  scheduleBeat(totalPutOnMs, true, () => {
    setShaking(false);
    wearing = true;
    state.holdUntil = 0;
    restoreUnderlyingSprite();
  });

  scheduleBeat(totalPutOnMs + PUTON_SETTLE_MS, true, () => {
    animaticTimers = [];
    changing = false;
    bubbleLine('fih_on', 3600);
  });
}

/* Plays the taking-off animatic right where she stands:
   fih_closed (shakes) -> fish-4 ("Finally off this thing...") -> normal Net-san. */
function takeOffSuit(frames) {
  if (reducedMotion()) {
    wearing = false;
    changing = false;
    restoreUnderlyingSprite();
    bubbleLine('fih_off', 3600);
    return;
  }
  cancelAnimatic();
  preloadDrawings([frames[3], suit().closed]);
  const takeOffLine = line('fih_takeoff') || 'Finally off this thing...';

  /* Beat 1: fish_closed gently wiggles to loosen the fish head */
  state.lastActivity = Date.now();
  hideBubbles();
  restoreUnderlyingSprite();
  state.holdUntil = Date.now() + TAKEOFF_SHAKE_MS + TAKEOFF_FRAME_4_MS + 400;
  setShaking(true);

  /* Beat 2: pulls the fish head up off her face in fish-4 */
  scheduleBeat(TAKEOFF_SHAKE_MS, false, () => {
    setShaking(false);
    wearing = false;
    showSkitFrame(frames[3], TAKEOFF_FRAME_4_MS + 400);
    bubble(takeOffLine, TAKEOFF_FRAME_4_MS - 100, null);
  });

  /* Beat 3: back to normal Net-san */
  scheduleBeat(TAKEOFF_SHAKE_MS + TAKEOFF_FRAME_4_MS, false, () => {
    animaticTimers = [];
    changing = false;
    state.holdUntil = 0;
    restoreUnderlyingSprite();
  });
}

/* Called after every page change: when the setting and what she wears differ, she changes. */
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
    const frames = putOnFrames();
    if (frames.length >= 4) {
      if (fihWanted()) putOnSuit(frames);
      else takeOffSuit(frames);
      return;
    }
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
