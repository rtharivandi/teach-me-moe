/* render.js — Markdown and maths for the blackboard and the notes pages.

   The model writes maths as $...$ (inline) and $$...$$ (display), sometimes \(...\) / \[...\],
   inside Markdown or inside a "latex" step. Markdown would mangle the backslashes, so the maths
   is cut out first, the Markdown converted, and the maths put back rendered by KaTeX. */
import { cleanFragment } from './util.js';

/* Inline $...$ follows Pandoc's rule so prices are left alone: no space right after the opening $,
   none right before the closing $, and no digit right after it ("$2400 vs $600" is not maths). */
const MATH_PATTERN = /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|\$(?=\S)([^$\n]+?)(?<=\S)\$(?!\d)/g;

function renderFormula(source, displayMode) {
  if (!window.katex) return displayMode ? `<pre>${escapeHtml(source)}</pre>` : `<code>${escapeHtml(source)}</code>`;
  return katex.renderToString(source.trim(), { displayMode, throwOnError: false });
}

function escapeHtml(text) {
  return text.replace(/[&<>"]/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[character]);
}

function createMathToken() {
  return `@@MATH_${Math.random().toString(36).slice(2, 10)}_`;
}

/* Replaces math placeholders inside DOM Text nodes only (never inside HTML attribute values),
   so KaTeX markup can never break out of a sanitized attribute or tag. */
function injectFormulasIntoTextNodes(fragment, tokenPrefix, formulas) {
  if (!formulas.length) return;
  const tokenPattern = new RegExp(`${tokenPrefix}(\\d+)@@`, 'g');
  const walker = document.createTreeWalker(fragment, NodeFilter.SHOW_TEXT);
  const matchingNodes = [];
  while (walker.nextNode()) {
    const currentText = walker.currentNode;
    if (currentText.nodeValue && currentText.nodeValue.includes(tokenPrefix)) {
      matchingNodes.push(currentText);
    }
  }
  for (const textNode of matchingNodes) {
    const rawText = textNode.nodeValue || '';
    tokenPattern.lastIndex = 0;
    let cursor = 0;
    let foundMatch = false;
    const replacement = document.createDocumentFragment();
    for (const match of rawText.matchAll(tokenPattern)) {
      const slotIndex = Number(match[1]);
      if (!(slotIndex in formulas)) continue;
      foundMatch = true;
      if (match.index > cursor) {
        replacement.appendChild(document.createTextNode(rawText.slice(cursor, match.index)));
      }
      const formulaTemplate = document.createElement('template');
      formulaTemplate.innerHTML = formulas[slotIndex];
      replacement.appendChild(formulaTemplate.content);
      cursor = match.index + match[0].length;
    }
    if (!foundMatch) continue;
    if (cursor < rawText.length) {
      replacement.appendChild(document.createTextNode(rawText.slice(cursor)));
    }
    textNode.replaceWith(replacement);
  }
}

/* Plain text with inline $maths$ / \(...\) -> safe DocumentFragment (all non-math text stays text nodes). */
export function inlineMathToFragment(text) {
  const fragment = document.createDocumentFragment();
  const source = String(text || '');
  MATH_PATTERN.lastIndex = 0;
  let cursor = 0;
  for (const match of source.matchAll(MATH_PATTERN)) {
    if (match.index > cursor) {
      fragment.appendChild(document.createTextNode(source.slice(cursor, match.index)));
    }
    const formulaSource = match[1] ?? match[2] ?? match[3] ?? match[4] ?? '';
    const formulaTemplate = document.createElement('template');
    formulaTemplate.innerHTML = renderFormula(formulaSource, false);
    fragment.appendChild(formulaTemplate.content);
    cursor = match.index + match[0].length;
  }
  if (cursor < source.length) {
    fragment.appendChild(document.createTextNode(source.slice(cursor)));
  }
  return fragment;
}

/* Markdown with $maths$ -> sanitized live DocumentFragment. */
export function markdownToFragment(markdown) {
  const formulas = [];
  const tokenPrefix = createMathToken();
  const withPlaceholders = String(markdown || '').replace(
    MATH_PATTERN,
    (match, display, bracketDisplay, parenInline, inline) => {
      const isDisplay = display !== undefined || bracketDisplay !== undefined;
      formulas.push(renderFormula(display ?? bracketDisplay ?? parenInline ?? inline, isDisplay));
      return `${tokenPrefix}${formulas.length - 1}@@`;
    },
  );
  const html = window.marked ? marked.parse(withPlaceholders) : escapeHtml(withPlaceholders);
  const fragment = cleanFragment(html);
  injectFormulasIntoTextNodes(fragment, tokenPrefix, formulas);
  return fragment;
}

/* Markdown with $maths$ -> safe HTML string. */
export function markdownToHtml(markdown) {
  const wrapper = document.createElement('template');
  wrapper.content.appendChild(markdownToFragment(markdown));
  return wrapper.innerHTML;
}

/* A "latex" step: one or more formulas, with or without $$ delimiters, separated by blank lines. */
export function latexToHtml(source) {
  const text = String(source || '').trim();
  const blocks = text.includes('$$') || text.includes('\\[')
    ? [...text.matchAll(/\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]/g)].map((match) => match[1] ?? match[2])
    : text.split(/\n\s*\n/);
  return blocks
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => renderFormula(block.replace(/^\$|\$$/g, ''), true))
    .join('');
}
