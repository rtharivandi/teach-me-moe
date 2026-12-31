/* sounds.js — the app's little sounds: a Web Audio tactile click for the top buttons, a
   CLING-CLING-CLING bell when a pomodoro session or break ends, and Net-san's short pre-recorded
   voice barks (voices/<expression>_*.mp3). Settings turns each of them off (store "clicks",
   store "sound", store "voice"). */
import { store } from './state.js';
import { api } from './util.js';

const CLICK_VOLUME = 0.5;
const BELL_VOLUME = 0.22;
const VOICE_VOLUME = 0.65;
const VOICE_COOLDOWN_MS = 1400;
const VOICE_DIR = '/voices/';
const MORNING_START_HOUR = 5;
const AFTERNOON_START_HOUR = 11;
const EVENING_START_HOUR = 17;
const ANYTIME_GREETING_NAME = 'net_san_desu';
/* Spoken interjections that override the expression bark when Net-san says the word in her line.
   Checked in order (more specific multi-syllable words first). "ne" avoids matching "NE" (compass)
   or "Ne" (Neon) without Japanese-style punctuation. */
const WORD_VOICE_CUES = [
  ['yokatta', /\byokatta\b/i],
  ['desho', /\bdeshou?\b/i],
  ['ne', /(?:^|[^A-Za-z0-9_])(?:ne(?=[~!?.,…\s'")\-]|$)|Ne(?=[~!?.,…]))/],
];
const BELL_NOTE_HZ = 1318.5; /* E6, a small bright bell */
const BELL_PARTIALS = [[1, 1], [2, 0.45], [2.76, 0.32], [5.4, 0.14]]; /* [frequency × note, loudness]: a bell's overtones */
const BELL_RINGS = 3;
const BELL_GAP_SECONDS = 0.34;
const BELL_DECAY_SECONDS = 1.3;

let audio = null;
let voiceClips = {};
let activeVoice = null;
let lastVoicePlayedAt = 0;
let lastVoiceClipByExpression = {};
let startupGreetingPlayed = false;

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
export const voiceOn = () => store.get('voice', true) !== false;
export const voiceClipCount = (expression) => ((voiceClips && voiceClips[expression]) || []).length;

export function stopVoice() {
  if (activeVoice) {
    activeVoice.pause();
    activeVoice.currentTime = 0;
    activeVoice = null;
  }
}

export async function loadVoices() {
  try {
    voiceClips = (await api('/api/voices')) || {};
  } catch (error) {
    voiceClips = {};
  }
}

export function matchVoiceCue(text) {
  if (!text) return '';
  for (const [cueName, pattern] of WORD_VOICE_CUES) {
    if (voiceClips[cueName] && voiceClips[cueName].length && pattern.test(text)) {
      return cueName;
    }
  }
  return '';
}

export function playVoice(expression, { force = false, text = '' } = {}) {
  if (!voiceOn()) return false;
  const target = matchVoiceCue(text) || expression;
  if (!target) return false;
  const clips = voiceClips[target];
  if (!clips || !clips.length) return false;
  const now = Date.now();
  if (!force && now - lastVoicePlayedAt < VOICE_COOLDOWN_MS) return false;
  lastVoicePlayedAt = now;

  let chosen = clips[0];
  if (clips.length > 1) {
    const previous = lastVoiceClipByExpression[target];
    do {
      chosen = clips[Math.floor(Math.random() * clips.length)];
    } while (chosen === previous);
  }
  lastVoiceClipByExpression[target] = chosen;

  try {
    if (activeVoice) {
      activeVoice.pause();
      activeVoice.currentTime = 0;
    }
    const player = new Audio(VOICE_DIR + encodeURIComponent(chosen));
    player.volume = VOICE_VOLUME;
    activeVoice = player;
    const playPromise = player.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {
        /* browser blocked autoplay before the first user gesture */
      });
    }
    return true;
  } catch (audioError) {
    return false;
  }
}

export function startupGreetingNames(date = new Date()) {
  const hour = date.getHours();
  let timeGreeting = 'konbanwa';
  if (hour >= MORNING_START_HOUR && hour < AFTERNOON_START_HOUR) {
    timeGreeting = 'ohayo';
  } else if (hour >= AFTERNOON_START_HOUR && hour < EVENING_START_HOUR) {
    timeGreeting = 'konnichiwa';
  }
  return [timeGreeting, ANYTIME_GREETING_NAME];
}

/* Plays a time-of-day startup greeting (ohayo / konnichiwa / konbanwa) or net_san_desu right as the
   app opens, without waiting for /api/voices. If the browser blocks autoplay before a user gesture,
   the preloaded Audio plays on the very first click/key with zero extra fetch delay. */
export function playStartupGreeting() {
  if (startupGreetingPlayed || !voiceOn()) return false;
  const candidateNames = startupGreetingNames();
  const greetingFiles = candidateNames.flatMap((name) => {
    const discovered = voiceClips[name];
    return discovered && discovered.length ? discovered : [`${name}.mp3`];
  });
  if (!greetingFiles.length) return false;
  startupGreetingPlayed = true;
  const chosenFile = greetingFiles[Math.floor(Math.random() * greetingFiles.length)];
  const player = new Audio(VOICE_DIR + encodeURIComponent(chosenFile));
  player.preload = 'auto';
  player.volume = VOICE_VOLUME;

  const startClip = () => {
    if (!voiceOn()) return null;
    try {
      if (activeVoice && activeVoice !== player) {
        activeVoice.pause();
        activeVoice.currentTime = 0;
      }
      player.currentTime = 0;
      activeVoice = player;
      lastVoicePlayedAt = Date.now();
      return player.play();
    } catch (audioError) {
      return null;
    }
  };

  const playPromise = startClip();
  if (playPromise && typeof playPromise.catch === 'function') {
    playPromise.catch(() => {
      const unlockAndPlay = () => {
        document.removeEventListener('pointerdown', unlockAndPlay);
        document.removeEventListener('keydown', unlockAndPlay);
        const retryPromise = startClip();
        if (retryPromise && typeof retryPromise.catch === 'function') retryPromise.catch(() => {});
      };
      document.addEventListener('pointerdown', unlockAndPlay, { once: true });
      document.addEventListener('keydown', unlockAndPlay, { once: true });
    });
  }
  return true;
}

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
