/* skits.js — Net-san's little shows on the Cards page: on request ("🎭 Net-san, show me
   something!") or now and then while the student is idle (ui.js maybeIdleChat). Tea, paper planes,
   juggling and soap bubbles play her drawings frame by frame (sprites/net-san_expressions/sprites.json,
   "skits"); the block tower still uses drawn blocks. Also the "🤫 Trying to focus here…" button. */
import { setLabelWithIcon } from './icons.js';
import { hooks, state } from './state.js';
import { bubble, isQuiet, playAnimation, preloadDrawings, setQuiet, setSprite, showSkitFrame, spriteUrl } from './ui.js';
import { $, element } from './util.js';

let skitBusy = false;
let skitTimers = [];
let shuffledSkits = []; /* the next skits, so each plays once before any repeats */

/* Runs `action` after `milliseconds`, unless the skit was stopped meanwhile. */
const scheduleLater = (milliseconds, action) =>
  skitTimers.push(
    setTimeout(() => {
      if (skitBusy) action();
    }, milliseconds),
  );

/* Stops the skit and clears its props (also when leaving the Cards page). */
export function skitClear() {
  skitTimers.forEach(clearTimeout);
  skitTimers = [];
  const props = $('kskit');
  if (props) {
    props.innerHTML = '';
    props.classList.remove('fade');
  }
  const flying = $('kfly');
  if (flying) flying.innerHTML = '';
  if (skitBusy) setSprite(state.currentExpression || 'relaxed', false, true); /* back from the skit's drawings */
  skitBusy = false;
}
/* After `endMs`: fade the props out, then free the stage. */
function skitDone(endMs = 0) {
  scheduleLater(endMs, () => {
    $('kskit').classList.add('fade');
  });
  skitTimers.push(
    setTimeout(() => {
      skitClear();
      state.lastActivity = Date.now();
    }, endMs + 900),
  );
}
const spriteElement = () => $('ksprite');
/* The block tower: drawn blocks spelling NETSAN, which wobble and fall (no drawings for it yet). */
const BLOCK_COLORS = ['#ff7eb6', '#ffb347', '#5fd3a8', '#a58bf5', '#5aaaf0', '#ee6f6f'];
const BLOCK_INTERVAL_MS = 950;

function skTower() {
  const box = $('kskit');
  const blocks = [];
  bubble('Let me build something while you think~ 🧱', 3000, 'relaxed');
  playAnimation('lean');
  'NETSAN'.split('').forEach((letter, index) =>
    scheduleLater(2000 + index * BLOCK_INTERVAL_MS, () => {
      const block = element('div', 'blk', letter);
      block.style.setProperty('--i', index);
      block.style.setProperty('--j', Math.random() * 8 - 4 + 'px');
      block.style.background = BLOCK_COLORS[index];
      box.appendChild(block);
      blocks.push(block);
      playAnimation('lean');
      if (index === 2) bubble('Steady… steady…', 2200, 'determined');
      if (index === 4) bubble('Almost there! One more~ ✧', 2200, 'determined');
      if (index === 5) bubble('Tadaa! My masterpiece! ✨', 2400, 'relaxed');
    }),
  );
  const towerDone = 2000 + 6 * BLOCK_INTERVAL_MS + 1600;
  scheduleLater(towerDone, () => {
    blocks.forEach((block) => block.classList.add('wob'));
    bubble('Eh…? Is it… wobbling?', 2300, 'concerned');
  });
  scheduleLater(towerDone + 2500, () => {
    blocks.forEach((block) => {
      block.style.setProperty('--dx', -40 - Math.random() * 190 + 'px');
      block.style.setProperty('--rot', Math.random() * 540 - 270 + 'deg');
      block.classList.remove('wob');
      block.classList.add('fall');
    });
    playAnimation('shock');
    bubble('Waaah!! 💦', 2000, 'concerned');
  });
  scheduleLater(towerDone + 3900, () => {
    for (let puff = 0; puff < 5; puff++) {
      const dust = element('div', 'dust');
      dust.style.left = 20 + Math.random() * 60 + '%';
      dust.style.setProperty('--dx', Math.random() * 90 - 60 + 'px');
      box.appendChild(dust);
    }
  });
  scheduleLater(towerDone + 4500, () => {
    bubble('…I meant to do that. (・ω<)', 3400, 'casual');
    playAnimation('tilt');
  });
  skitDone(towerDone + 8200);
}
/* The drawn skits: each beat is [ms from the start, drawing, her line]. The drawings come from
   sprites/net-san/manifest.json ("skits"); a beat without a drawing keeps the current one. */
const drawingOf = (expression) => {
  const entry = (state.sprites.expressions || {})[expression];
  return entry ? entry.frames[0] : null;
};

function playBeats(beats, totalMs) {
  preloadDrawings(beats.map(([, drawing]) => drawing).filter(Boolean));
  beats.forEach(([at, drawing, line]) =>
    scheduleLater(at, () => {
      if (drawing) showSkitFrame(drawing, totalMs - at + 400);
      if (line) bubble(line, 2600, null);
    }),
  );
  skitDone(totalMs);
}

function skTea() {
  playBeats(
    [
      [0, 'tea_1', 'Tea break! ☕'],
      [2600, 'tea_2', 'Freshly brewed~ ✧'],
      [5200, 'tea_3', '*fuu~ fuu~* Patience…'],
      [7800, 'tea_4', 'HOT!! Hot hot hot!! 🔥'],
      [10400, 'tea_5', '…*sip* Ahh~ perfect now ♡'],
    ],
    13200,
  );
}

function skPlanes() {
  playBeats(
    [
      [0, 'origami_1', "Ooh, spare paper~ Let's make airplanes! ✈"],
      [3000, 'origami_2', 'Fold, fold~ corners to the middle… 📐'],
      [6000, 'origami_3', 'Three, two, one… TAKE OFF!! ✈'],
      [10200, drawingOf('concerned'), '…Ah. It went over the whole page.'],
      [12800, 'apologizing', 'Gomen nasai!! Sorry for the intrusion!! 🙇‍♀️'],
    ],
    16000,
  );
  /* the plane leaves her hand and flies across the page */
  scheduleLater(6600, () => {
    const sprite = spriteElement().getBoundingClientRect();
    const plane = element('img', 'plane');
    plane.src = spriteUrl('paper_origami');
    plane.alt = '';
    plane.style.left = sprite.left + sprite.width * 0.1 + 'px';
    plane.style.top = sprite.top + sprite.height * 0.12 + 'px';
    plane.style.animation = 'fly1 3.6s cubic-bezier(.35,.1,.45,.95) forwards';
    $('kfly').appendChild(plane);
  });
}

function skJuggle() {
  playBeats(
    [
      [0, 'deck_1', "Watch this! I've been practicing~ 🎪"],
      [2600, 'deck_2', 'Hup, hup, hup~ ✨'],
      [4800, 'deck_3', 'See? Totally under control… 😎'],
      [7000, 'deck_2', null],
      [8600, 'deck_4', 'Ow!! (>_<)'],
      [10400, 'deck_5', '…They all came down on me. (；ω；)'],
      [12800, 'apologizing', '…Nobody saw that. Back to studying~ ♪'],
    ],
    15800,
  );
}

function skBubbles() {
  const box = $('kskit');
  playBeats(
    [
      [0, 'bubble_1', 'Soap bubbles~ ✧ Want to see?'],
      [2400, 'bubble_2', null],
      [5000, null, 'Look how they sparkle! ✨'],
      [8200, drawingOf('happy'), 'Pop! …it popped. Sad, but pretty~'],
    ],
    10800,
  );
  for (let bubbleIndex = 0; bubbleIndex < 9; bubbleIndex++)
    scheduleLater(2600 + bubbleIndex * 560, () => {
      const soapBubble = element('div', 'sbub');
      const size = 18 + Math.random() * 30;
      soapBubble.style.width = soapBubble.style.height = size + 'px';
      soapBubble.style.right = 4 + Math.random() * 30 + '%';
      soapBubble.style.setProperty('--sx', Math.random() * 200 - 170 + 'px');
      soapBubble.style.setProperty('--d', 3.2 + Math.random() * 1.6 + 's');
      box.appendChild(soapBubble);
    });
}
export const SKITS = [skTower, skPlanes, skJuggle, skTea, skBubbles];

/* Starts a skit (true), or does nothing (false) when one is running, another page is open, or the
   student prefers reduced motion. */
export function startSkit() {
  if (
    skitBusy ||
    state.view !== 'cards' ||
    (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches)
  )
    return false;
  if (!shuffledSkits.length) {
    /* Fisher-Yates: sort(() => Math.random() - 0.5) is not a fair shuffle */
    shuffledSkits = SKITS.map((_, skitIndex) => skitIndex);
    for (let index = shuffledSkits.length - 1; index > 0; index--) {
      const swapWith = Math.floor(Math.random() * (index + 1));
      [shuffledSkits[index], shuffledSkits[swapWith]] = [shuffledSkits[swapWith], shuffledSkits[index]];
    }
  }
  skitBusy = true;
  SKITS[shuffledSkits.pop()]();
  return true;
}
$('kperform').onclick = () => {
  if (!startSkit()) bubble(skitBusy ? 'One show at a time~! ✿' : 'Hmm, not now~', 1800);
};

hooks.skit = { busy: () => skitBusy, start: () => startSkit(), stop: () => skitClear() };

function drawQuietButton() {
  if (isQuiet()) {
    setLabelWithIcon($('kquiet'), 'theater', 'Okay, you can play again~');
  } else {
    setLabelWithIcon($('kquiet'), 'focus', 'Net-san~ Trying to focus here…');
  }
  $('kquiet').setAttribute('aria-pressed', String(isQuiet()));
}
$('kquiet').onclick = () => setQuiet(!isQuiet());
window.addEventListener('quiet-changed', drawQuietButton);
drawQuietButton();
