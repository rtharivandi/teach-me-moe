/* chat.js — the Chat page (#/chat): the conversation with Net-san (kept in this browser only), her
   first line, starter chips, and sending a message to /api/chat. */
import { icon } from './icons.js';
import { pickLine } from './lines.js';
import { inlineMathToFragment } from './render.js';
import { playVoice } from './sounds.js';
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

const BURST_SETTLE_MS = 220;
const BURST_TYPING_MIN_MS = 600;
const BURST_TYPING_MAX_MS = 1300;
const BURST_TYPING_BASE_MS = 440;
const BURST_TYPING_PER_CHAR_MS = 18;
const MIFFED_EXPRESSIONS = new Set(['pouting', 'angry', 'disappointed', 'dissapointed', 'concerned']);

let activeBurstToken = 0;

function sleep(durationMs) {
  return new Promise((resolve) => setTimeout(resolve, durationMs));
}

/* Merge consecutive messages from the same speaker before sending to /api/chat so providers that
   require strictly alternating user/assistant turns (like Anthropic) accept multi-text history. */
function mergeConsecutiveRoles(rawHistory) {
  const merged = [];
  rawHistory.forEach(({ role, content }) => {
    const trimmed = String(content || '').trim();
    if (!trimmed) return;
    if (merged.length && merged[merged.length - 1].role === role) {
      merged[merged.length - 1].content += '\n' + trimmed;
    } else {
      merged.push({ role, content: trimmed });
    }
  });
  return merged;
}

function typingDelayMs(nextText) {
  const scaled = BURST_TYPING_BASE_MS + String(nextText || '').length * BURST_TYPING_PER_CHAR_MS;
  return Math.min(BURST_TYPING_MAX_MS, Math.max(BURST_TYPING_MIN_MS, scaled));
}

function buildTypingDots() {
  const dots = element('span', 'typing-dots');
  dots.setAttribute('aria-label', 'Net-san is typing');
  dots.append(element('span'), element('span'), element('span'));
  return dots;
}

/* ---------- chat ---------- */
export function addMessage(message) {
  const log = $('clog');
  const previousRow = log.lastElementChild;
  const sender = message.role === 'user' ? 'user' : 'bot';
  const isContinuation = sender === 'bot' && Boolean(previousRow && previousRow.classList.contains('bot') && !previousRow.classList.contains('typing'));

  const row = document.createElement('div');
  row.className = 'msg ' + sender + (message.typing ? ' typing' : '') + (isContinuation ? ' cont' : '');

  if (message.role !== 'user') {
    const avatar = document.createElement('img');
    avatar.className = 'av';
    avatar.alt = '';
    avatar.src = avatarUrl();
    row.appendChild(avatar);
  }

  const bubble = document.createElement('div');
  bubble.className = 'tx';
  if (message.typing) {
    bubble.appendChild(buildTypingDots());
  } else {
    bubble.appendChild(inlineMathToFragment(message.content));
  }
  if (message.image) bubble.appendChild(pictureCard(message.image, 'photo cphoto')); /* a real picture she showed */
  if (message.sources && message.sources.length) {
    /* the pages she checked for this reply */
    const looked = element('div', 'csources');
    looked.append(icon('search'), ' She checked:', sourceLinks(message.sources));
    bubble.appendChild(looked);
  }
  row.appendChild(bubble);

  log.appendChild(row);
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
function applyBubbleReaction(expression, replyText, playAudio) {
  const resolvedExpression = expression || 'casual';
  state.currentExpression = resolvedExpression;
  setSprite(resolvedExpression, false, true);
  flapSprite(resolvedExpression, replyText.length);
  if (playAudio) playVoice(resolvedExpression, { text: replyText });
  playAnimation('hop');
}

function updateMoodFromBurst(bubbles) {
  const expressions = bubbles.map((bubble) => bubble.expression || 'casual');
  const finalExpression = expressions[expressions.length - 1] || 'casual';
  if (expressions.some((expression) => MIFFED_EXPRESSIONS.has(expression))) {
    updateMood('miffed');
  } else if (finalExpression === 'happy') {
    updateMood('strong');
  } else if (finalExpression === 'determined') {
    updateMood('struggle');
  } else {
    updateMood('calm');
  }
}

$('cform').onsubmit = async (event) => {
  event.preventDefault();
  const text = $('cin').value.trim();
  if (!text || $('csend').disabled) return;
  const currentBurstToken = ++activeBurstToken;
  $('cmsg').textContent = '';
  $('cin').value = '';
  document.querySelectorAll('#clog .cchips').forEach((chips) => chips.remove());
  state.chat.push({ role: 'user', content: text });
  addMessage(state.chat[state.chat.length - 1]);
  let typingMessage = addMessage({ role: 'assistant', typing: true, expr: state.currentExpression });
  startThinking();
  $('clog').scrollTop = $('clog').scrollHeight;
  $('csend').disabled = true;
  document.body.classList.add('busy');
  /* up to the last 60 messages (matching what stays visible), merged per speaker and starting with a student turn */
  const history = mergeConsecutiveRoles(state.chat.slice(-60));
  while (history.length && history[0].role !== 'user') history.shift();
  try {
    const reply = await post('/api/chat', { messages: history, mood: currentMoodPayload() });
    stopThinking();
    typingMessage.remove();
    typingMessage = null;
    if (currentBurstToken !== activeBurstToken) return;

    const bubbles = Array.isArray(reply.messages) && reply.messages.length
      ? reply.messages
      : [{ text: reply.reply, expression: reply.expression || 'casual' }];

    updateMoodFromBurst(bubbles);

    for (let bubbleIndex = 0; bubbleIndex < bubbles.length; bubbleIndex += 1) {
      if (currentBurstToken !== activeBurstToken) break;
      const bubbleItem = bubbles[bubbleIndex];
      const bubbleText = String(bubbleItem.text || '').trim();
      if (!bubbleText) continue;

      if (bubbleIndex > 0) {
        await sleep(BURST_SETTLE_MS);
        if (currentBurstToken !== activeBurstToken) break;
        typingMessage = addMessage({ role: 'assistant', typing: true, expr: state.currentExpression });
        $('clog').scrollTop = $('clog').scrollHeight;
        await sleep(typingDelayMs(bubbleText));
        if (typingMessage) {
          typingMessage.remove();
          typingMessage = null;
        }
        if (currentBurstToken !== activeBurstToken) break;
      }

      const isFinalBubble = bubbleIndex === bubbles.length - 1;
      const bubbleExpression = bubbleItem.expression || reply.expression || 'casual';
      const message = {
        role: 'assistant',
        content: bubbleText,
        expr: bubbleExpression,
        sources: isFinalBubble ? reply.sources : undefined,
        image: isFinalBubble ? reply.image : undefined,
      };
      state.chat.push(message);
      state.chat = state.chat.slice(-60);
      store.set('chat', state.chat);
      addMessage(message);
      $('clog').scrollTop = $('clog').scrollHeight;
      applyBubbleReaction(bubbleExpression, bubbleText, bubbleIndex === 0);
    }
  } catch (error) {
    stopThinking();
    if (typingMessage) typingMessage.remove();
    state.chat.pop();
    if ($('clog').lastElementChild) $('clog').lastElementChild.remove();
    $('cin').value = text;
    $('cmsg').textContent = error.message;
  } finally {
    if (typingMessage) typingMessage.remove();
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
  activeBurstToken += 1;
  state.chat = [];
  store.set('chat', state.chat);
  chatRender();
};

watchComposer($('cin'));
