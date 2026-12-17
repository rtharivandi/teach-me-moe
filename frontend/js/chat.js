/* chat.js — the Chat page (#/chat): the conversation with Net-san (kept in this browser only), her
   first line, starter chips, and sending a message to /api/chat. */
import { icon } from './icons.js';
import { pickLine } from './lines.js';
import { state, store } from './state.js';
import {
  playAnimation,
  ask,
  avatarUrl,
  currentMoodPayload,
  flapSprite,
  setSprite,
  startThinking,
  stopThinking,
  updateMood,
  watchComposer,
} from './ui.js';
import { $, element, pictureCard, post, sourceLinks } from './util.js';

/* ---------- chat ---------- */
export function addMessage(message) {
  const row = document.createElement('div');
  const sender = message.role === 'user' ? 'user' : 'bot';
  row.className = 'msg ' + sender + (message.typing ? ' typing' : '');

  if (message.role !== 'user') {
    const avatar = document.createElement('img');
    avatar.className = 'av';
    avatar.alt = '';
    avatar.src = avatarUrl();
    row.appendChild(avatar);
  }

  const bubble = document.createElement('div');
  bubble.className = 'tx';
  bubble.textContent = message.content;
  if (message.image) bubble.appendChild(pictureCard(message.image, 'photo cphoto')); /* a real picture she showed */
  if (message.sources && message.sources.length) {
    /* the pages she checked for this reply */
    const looked = element('div', 'csources');
    looked.append(icon('search'), ' She checked:', sourceLinks(message.sources));
    bubble.appendChild(looked);
  }
  row.appendChild(bubble);

  $('clog').appendChild(row);
  return row;
}
/* A few ways to start, so an empty chat isn't a blank panel. */
const STARTERS = ["I'm stuck on something", 'Help me plan my study week', "I'm tired today", 'Quiz me on something quick'];
function starterChips() {
  const chips = document.createElement('div');
  chips.className = 'cchips';
  STARTERS.forEach((starter) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.textContent = starter;
    chip.onclick = () => {
      $('cin').value = starter;
      $('cform').requestSubmit();
    };
    chips.appendChild(chip);
  });
  return chips;
}

export function chatRender() {
  $('clog').innerHTML = '';
  if (!state.chat.length) {
    const moodKind = currentMoodPayload().kind;
    const moodPick = moodKind !== 'chill' ? pickLine('chat_hello_' + moodKind) : { text: '', expression: '' };
    const picked = moodPick.text ? moodPick : pickLine('chat_hello');
    const openerExpression = picked.expression || 'relaxed';
    addMessage({
      role: 'assistant',
      content: picked.text || 'How are you feeling today?',
      expr: openerExpression,
    });
    if (picked.expression) setSprite(picked.expression, false);
  }
  state.chat.forEach(addMessage);
  if (!state.chat.length) $('clog').appendChild(starterChips());
  $('clog').scrollTop = $('clog').scrollHeight;
}
$('cform').onsubmit = async (event) => {
  event.preventDefault();
  const text = $('cin').value.trim();
  if (!text || $('csend').disabled) return;
  $('cmsg').textContent = '';
  $('cin').value = '';
  document.querySelectorAll('#clog .cchips').forEach((chips) => chips.remove());
  state.chat.push({ role: 'user', content: text });
  addMessage(state.chat[state.chat.length - 1]);
  const typingMessage = addMessage({ role: 'assistant', content: '…', typing: true, expr: state.currentExpression });
  startThinking();
  $('clog').scrollTop = $('clog').scrollHeight;
  $('csend').disabled = true;
  document.body.classList.add('busy');
  /* the last 20 messages, starting with one of the student's (the API needs that) */
  const history = state.chat.slice(-20).map(({ role, content }) => ({ role, content }));
  while (history.length && history[0].role !== 'user') history.shift();
  try {
    const reply = await post('/api/chat', { messages: history, mood: currentMoodPayload() });
    typingMessage.remove();
    const message = { role: 'assistant', content: reply.reply, expr: reply.expression, sources: reply.sources, image: reply.image };
    state.chat.push(message);
    addMessage(message);
    state.currentExpression = reply.expression || 'casual';
    const miffedExpressions = new Set(['pouting', 'angry', 'disappointed', 'dissapointed', 'concerned']);
    if (miffedExpressions.has(state.currentExpression)) updateMood('miffed');
    else if (state.currentExpression === 'happy') updateMood('strong');
    else if (state.currentExpression === 'determined') updateMood('struggle');
    else updateMood('calm');
    setSprite(state.currentExpression, false, true);
    flapSprite(state.currentExpression, reply.reply.length);
    playAnimation('hop');
  } catch (error) {
    stopThinking();
    typingMessage.remove();
    state.chat.pop();
    if ($('clog').lastElementChild) $('clog').lastElementChild.remove();
    $('cin').value = text;
    $('cmsg').textContent = error.message;
  } finally {
    $('csend').disabled = false;
    document.body.classList.remove('busy');
    state.chat = state.chat.slice(-60);
    store.set('chat', state.chat);
    $('clog').scrollTop = $('clog').scrollHeight;
    $('cin').focus();
  }
};
$('cclear').onclick = async () => {
  if (state.chat.length && !(await ask('Clear the whole chat?', 'Clear'))) return;
  state.chat = [];
  store.set('chat', state.chat);
  chatRender();
};

watchComposer($('cin'));
