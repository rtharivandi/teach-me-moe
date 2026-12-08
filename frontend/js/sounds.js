/* sounds.js — the app's little sounds, made on the spot with the browser's Web Audio (no sound files,
   no library): a tactile click for the buttons at the top, and a CLING-CLING-CLING bell when a pomodoro
   session or break ends. Settings turns each of them off (store "clicks", store "sound"). */
import { store } from './state.js';

const CLICK_VOLUME = 0.5;
const BELL_VOLUME = 0.22;
const BELL_NOTE_HZ = 1318.5; /* E6, a small bright bell */
const BELL_PARTIALS = [[1, 1], [2, 0.45], [2.76, 0.32], [5.4, 0.14]]; /* [frequency × note, loudness]: a bell's overtones */
const BELL_RINGS = 3;
const BELL_GAP_SECONDS = 0.34;
const BELL_DECAY_SECONDS = 1.3;

let audio = null;

/* One audio context for the whole page (browsers allow only a few), woken up when needed. */
function audioContext() {
  if (!audio) {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return null;
    audio = new AudioContextClass();
  }
  if (audio.state === 'suspended') audio.resume();
  return audio;
}

export const clicksOn = () => store.get('clicks', true) !== false;
export const chimeOn = () => store.get('sound', true) !== false;

/* A short tactile click at `startAt` (seconds on `context`'s clock): a bright noise tick on top of
   a low "thock", like a keyboard key. Any audio context works (the tests render it offline). */
export function drawClick(context, startAt) {
  const noise = context.createBuffer(1, Math.floor(context.sampleRate * 0.03), context.sampleRate);
  const samples = noise.getChannelData(0);
  for (let index = 0; index < samples.length; index++) samples[index] = Math.random() * 2 - 1;
  const tick = context.createBufferSource();
  tick.buffer = noise;
  const tickFilter = context.createBiquadFilter();
  tickFilter.type = 'bandpass';
  tickFilter.frequency.value = 3800;
  tickFilter.Q.value = 1.2;
  const tickVolume = context.createGain();
  tickVolume.gain.setValueAtTime(CLICK_VOLUME, startAt);
  tickVolume.gain.exponentialRampToValueAtTime(0.001, startAt + 0.018);
  tick.connect(tickFilter);
  tickFilter.connect(tickVolume);
  tickVolume.connect(context.destination);
  tick.start(startAt);

  const thock = context.createOscillator();
  thock.type = 'sine';
  thock.frequency.setValueAtTime(190, startAt);
  thock.frequency.exponentialRampToValueAtTime(90, startAt + 0.04);
  const thockVolume = context.createGain();
  thockVolume.gain.setValueAtTime(CLICK_VOLUME * 0.6, startAt);
  thockVolume.gain.exponentialRampToValueAtTime(0.001, startAt + 0.05);
  thock.connect(thockVolume);
  thockVolume.connect(context.destination);
  thock.start(startAt);
  thock.stop(startAt + 0.06);
}

/* CLING-CLING-CLING from `startAt`: three strikes of a small bell, each ringing out. */
export function drawBell(context, startAt) {
  for (let ring = 0; ring < BELL_RINGS; ring++) {
    const strikeAt = startAt + ring * BELL_GAP_SECONDS;
    BELL_PARTIALS.forEach(([ratio, loudness]) => {
      const tone = context.createOscillator();
      tone.type = 'sine';
      tone.frequency.value = BELL_NOTE_HZ * ratio;
      const volume = context.createGain();
      volume.gain.setValueAtTime(0.0001, strikeAt);
      volume.gain.exponentialRampToValueAtTime(BELL_VOLUME * loudness, strikeAt + 0.005); /* the strike */
      volume.gain.exponentialRampToValueAtTime(0.0001, strikeAt + BELL_DECAY_SECONDS / ratio ** 0.5); /* high overtones fade first */
      tone.connect(volume);
      volume.connect(context.destination);
      tone.start(strikeAt);
      tone.stop(strikeAt + BELL_DECAY_SECONDS);
    });
  }
}

export function playClick() {
  if (!clicksOn()) return;
  try {
    const context = audioContext();
    if (context) drawClick(context, context.currentTime);
  } catch (audioError) {
    /* no sound available: the click still works */
  }
}

export function playChime() {
  if (!chimeOn()) return;
  try {
    const context = audioContext();
    if (context) drawBell(context, context.currentTime + 0.05);
  } catch (audioError) {
    /* no sound available: the note in the pomodoro pill is enough */
  }
}

/* The buttons at the top (logo, pages, pomodoro) click when pressed: on pointerdown, so the sound
   comes with the finger; Enter/Space on a focused button (a click with detail 0) clicks too. */
const TOP_BUTTONS = 'header nav button, header a.logo, #pgo, #preset';
document.addEventListener('pointerdown', (event) => {
  if (event.button === 0 && event.target.closest(TOP_BUTTONS)) playClick();
});
document.addEventListener('click', (event) => {
  if (event.detail === 0 && event.target.closest(TOP_BUTTONS)) playClick();
});
