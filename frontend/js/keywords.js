/* keywords.js — terms Net-san marks with [[double brackets]] in her lines.

   They show as dotted, clickable words in the dialogue box. Clicking one opens a small card with
   her 2-4 sentence explanation (written once per term and subject, then cached on the server);
   "✋ Explain more" turns it into a raised hand, i.e. a branch of the lesson. */
import { inlineMathToFragment, markdownToFragment } from './render.js';
import { state } from './state.js';
import { $, post } from './util.js';

const KEYWORD_PATTERN = /\[\[([^\]\n]{1,60})\]\]/g;
const explanations = new Map(); /* "subject::term" -> explanation, for this visit */

/* The line without markers (for typing it out letter by letter). */
export const plainDialogue = (text) => String(text || '').replace(KEYWORD_PATTERN, '$1');

/* Puts the line into `element`, with [[marked terms]] as buttons and $inline math$ rendered by KaTeX. */
export function renderDialogue(element, text) {
  element.textContent = '';
  const source = String(text || '');
  let position = 0;
  for (const match of source.matchAll(KEYWORD_PATTERN)) {
    if (match.index > position) {
      element.appendChild(inlineMathToFragment(source.slice(position, match.index)));
    }
    const term = match[1];
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'kw';
    button.textContent = term;
    button.title = `What is "${term}"? Click for Net-san's explanation`;
    button.addEventListener('click', (event) => {
      event.stopPropagation(); /* the dialogue box itself means "next" */
      openKeywordCard(term, plainDialogue(source));
    });
    element.append(button);
    position = match.index + match[0].length;
  }
  if (position < source.length) {
    element.appendChild(inlineMathToFragment(source.slice(position)));
  }
}

function closeKeywordCard() {
  $('kwcard').hidden = true;
}

async function openKeywordCard(term, sentence) {
  const card = $('kwcard');
  const subject = (state.session && state.session.lecture && state.session.lecture.subject) || '';
  const key = `${subject}::${term.toLowerCase()}`;
  card.hidden = false;
  card.innerHTML = '';
  const heading = document.createElement('h4');
  heading.textContent = term;
  const body = document.createElement('div');
  body.className = 'kwbody';
  body.innerHTML = '<p><span class="spin">✿</span> Net-san is thinking…</p>';
  const actions = document.createElement('div');
  actions.className = 'kwact';
  const more = document.createElement('button');
  more.type = 'button';
  more.className = 'ghost';
  more.textContent = '✋ Explain more';
  more.onclick = () => {
    closeKeywordCard();
    window.dispatchEvent(new CustomEvent('raise-hand', { detail: `Can you explain "${term}" in more depth?` }));
  };
  const close = document.createElement('button');
  close.type = 'button';
  close.textContent = 'Got it ✿';
  close.onclick = closeKeywordCard;
  actions.append(more, close);
  card.append(heading, body, actions);

  try {
    if (!explanations.has(key)) {
      const result = await post('/api/keyword', { term, subject, sentence: sentence.slice(0, 600) });
      explanations.set(key, result.explanation);
    }
    if (!card.hidden && heading.textContent === term) {
      body.replaceChildren(markdownToFragment(explanations.get(key)));
    }
  } catch (error) {
    body.textContent = error.message;
  }
}

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !$('kwcard').hidden) closeKeywordCard();
});
document.addEventListener('click', (event) => {
  const card = $('kwcard');
  if (!card.hidden && !card.contains(event.target) && !event.target.classList.contains('kw')) closeKeywordCard();
});
