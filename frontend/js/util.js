/* util.js — small helpers with no state: $ (getElementById), api/post (fetch with JSON and readable
   errors), clean (strips anything executable from model-written HTML), nav (go to a #/page), element. */
import { icon } from './icons.js';

export const $ = (id) => document.getElementById(id);

export async function api(url, options) {
  let response;
  try {
    response = await fetch(url, options);
  } catch (networkError) {
    throw new Error('Cannot reach the server.');
  }

  let data = null;
  try {
    data = await response.json();
  } catch (invalidJson) {
    /* not JSON (e.g. an empty body): leave data null */
  }

  if (!response.ok) {
    const detail = data && data.detail;
    const message = typeof detail === 'string' ? detail : JSON.stringify(detail);
    throw new Error(message || response.statusText);
  }
  return data;
}

export const post = (url, body) =>
  api(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

/* POST with Server-Sent Events progress: calls onProgress({stage, label, sprite}) as the server works,
   resolves with the final record, and falls back to plain JSON if the server returns application/json. */
export async function postStream(url, body, onProgress) {
  const streamUrl = url + (url.includes('?') ? '&' : '?') + 'stream=1';
  let response;
  try {
    response = await fetch(streamUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify(body),
    });
  } catch (networkError) {
    throw new Error('Cannot reach the server.');
  }
  const contentType = response.headers.get('content-type') || '';
  if (!response.ok || !contentType.includes('text/event-stream') || !response.body) {
    let data = null;
    try {
      data = await response.json();
    } catch (invalidJson) {
      /* empty or non-JSON error body */
    }
    if (!response.ok) {
      const detail = data && data.detail;
      const message = typeof detail === 'string' ? detail : JSON.stringify(detail);
      throw new Error(message || response.statusText);
    }
    return data;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finalRecord = null;
  let streamError = null;

  const handleChunk = (rawLine) => {
    const line = rawLine.trim();
    if (!line.startsWith('data:')) return;
    let payload;
    try {
      payload = JSON.parse(line.slice(5).trim());
    } catch (parseError) {
      return;
    }
    if (payload.type === 'progress' && onProgress) {
      onProgress(payload);
    } else if (payload.type === 'done') {
      finalRecord = payload.record;
    } else if (payload.type === 'error') {
      streamError = new Error(payload.message || 'Generation failed.');
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    lines.forEach(handleChunk);
    if (streamError) throw streamError;
  }
  if (buffer.trim()) handleChunk(buffer);
  if (streamError) throw streamError;
  if (!finalRecord) throw new Error('The server closed the connection before finishing.');
  return finalRecord;
}
/* Native <dialog> confirmation (Modern Web Guidance "dialog"). Resolves true only
   when the primary button was used; Esc/backdrop/dismiss resolve false. The browser
   supplies the focus trap, top layer, Esc handling and focus return. */
/* Strip anything executable from model-generated HTML before it is injected. */
/* <base> would send every later /api request to another site; <form> can carry a javascript: action. */
const BANNED_TAGS = 'script,iframe,object,embed,foreignObject,link,meta,style,base,form';
/* SVG animation can write a javascript: link into an href after cleaning, so those animations go too. */
const ANIMATIONS = 'set,animate';
const ANIMATED_LINK = /href/i;
const UNSAFE_URL = /^(javascript|vbscript|data):/i;
const URL_ATTRIBUTE = /href|src|action/i;
const SCRIPT_URL_ANYWHERE = /(javascript|vbscript):/i;
const INLINE_HANDLER = /^on/i;

/* Browsers ignore spaces and control characters inside a URL ("java\tscript:" still runs), so
   attribute values are checked without them. */
const withoutSpaces = (value) => value.replace(/[\u0000- ]/g, '');

export function clean(html) {
  const template = document.createElement('template');
  template.innerHTML = html;

  template.content.querySelectorAll(BANNED_TAGS).forEach((element) => element.remove());
  template.content.querySelectorAll(ANIMATIONS).forEach((animation) => {
    if (ANIMATED_LINK.test(animation.getAttribute('attributeName') || '')) animation.remove();
  });

  template.content.querySelectorAll('*').forEach((element) => {
    for (const attribute of [...element.attributes]) {
      const value = withoutSpaces(attribute.value);
      const isInlineHandler = INLINE_HANDLER.test(attribute.name);
      const isUnsafeUrl = URL_ATTRIBUTE.test(attribute.name) && UNSAFE_URL.test(value);
      const hidesScriptUrl = SCRIPT_URL_ANYWHERE.test(value);
      if (isInlineHandler || isUnsafeUrl || hidesScriptUrl) element.removeAttribute(attribute.name);
    }
  });

  return template.innerHTML;
}
/* Navigation is a URL concern, so it lives here: setting the hash fires the
   router's hashchange listener. Re-navigating to the current hash re-emits it. */
export function nav(hash) {
  if (location.hash === hash) window.dispatchEvent(new HashChangeEvent('hashchange'));
  else location.hash = hash;
}

/* A new element with an optional class and text: element('li', 'point met', '✓ Uses Carnot'). */
export function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

/* The web pages Net-san looked up ([{title, url}] from the server) as a list of links.
   The addresses come from the web, so only http(s) ones become links. */
/* A real picture from Wikimedia Commons, pinned up like a photo, with its author and licence
   underneath (attribution). Only pictures served by Wikimedia are shown. */
const PICTURE_HOSTS = ['https://upload.wikimedia.org/', 'https://thumb.wikimedia.org/'];
export function pictureCard(picture, className = 'photo') {
  const card = element('figure', className);
  if (!picture || !PICTURE_HOSTS.some((host) => String(picture.url || '').startsWith(host))) return card;
  const image = element('img');
  image.src = picture.url;
  image.alt = picture.description || '';
  image.loading = 'lazy';
  image.decoding = 'async';
  if (picture.width && picture.height) {
    image.width = picture.width;
    image.height = picture.height;
  }
  const credit = element('figcaption');
  credit.append(icon('camera'), ` ${picture.author || 'unknown author'} · ${picture.license || 'free licence'} · `);
  const source = element('a', '', 'Wikimedia Commons');
  if (/^https:\/\/commons\.wikimedia\.org\//.test(picture.page || '')) source.href = picture.page;
  source.target = '_blank';
  source.rel = 'noopener noreferrer';
  credit.appendChild(source);
  card.append(image, credit);
  return card;
}

export function sourceLinks(sources, className = 'sourcelist') {
  const list = element('ul', className);
  (sources || [])
    .filter((source) => /^https?:\/\//.test(source.url || ''))
    .forEach((source) => {
      const link = element('a', '', source.title || source.url);
      link.href = source.url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.title = source.url;
      const item = element('li');
      item.appendChild(link);
      list.appendChild(item);
    });
  return list;
}
