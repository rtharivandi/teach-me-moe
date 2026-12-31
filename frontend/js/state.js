/* state.js — the ONLY module holding shared mutable state.
   Everything else imports this object and reads/writes its properties
   (state.stepIndex, state.view, ...). Keeping it here is what makes the rest importable. */

/* localStorage as JSON, never throwing (private mode, full storage). */
export const store = {
  get(key, fallback) {
    try {
      const saved = localStorage.getItem(key);
      return saved == null ? fallback : JSON.parse(saved);
    } catch (storageError) {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (storageError) {
      /* not saved: the app works without it */
    }
  },
};

export const EXAMPLES = [
  'How does TCP detect packet loss?',
  'What is a derivative?',
  'How does binary search work?',
  'Explain recursion',
];

export const state = {
  holdUntil: 0,
  bubbleTimer: null,
  lastActivity: Date.now(),
  idleTimer: null,
  pokes: 0,
  pokeTimer: null,
  lastLine: '',
  finalOpen: false,
  finalQuestion: null,
  testResultsOpen: false,
  visited: new Set(), /* ids of the steps seen in this lesson: the map can jump to any of them */
  firstTry: {}, /* step id -> answered right on the first try (for test results) */
  handRaisedIn: new Set(), /* lessons where a hand was raised this visit (for her first-hand-raise line) */
  finalBusy: false,
  bestScore: null,
  view: 'home',
  chat: store.get('chat', []),
  steps: [],
  stepIndex: -1,
  sprites: { expressions: {} }, /* Net-san's drawings: sprites/net-san/manifest.json */
  typingTimer: null,
  typing: false,
  sessionId: null,
  loading: false,
  session: null,
  solved: new Set(),
  sessions: [],
  library: { subjects: [] },
  engines: {}, /* engine name -> record with code (js/engines.js) */
  notesChapterId: null,
  notesConceptId: null,
  currentExpression: 'casual',
  mood: { kind: 'neutral', streak: 0, turnsLeft: 0 },
};

/* Late-bound hooks. ui.js (Net-san's idle chatter) needs to know whether a lesson
   question is blocking, what the pomodoro is doing, and whether a skit is running.
   Importing those modules would create cycles, so they register themselves here. */
export const hooks = {
  locked: () => false, // lesson.js
  pomodoro: null, // settings.js: () => pomodoro state
  skit: null, // cards.js: { busy(), start() }
};
