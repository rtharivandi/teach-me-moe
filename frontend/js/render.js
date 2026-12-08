/* render.js — Markdown and maths for the blackboard and the notes pages.

   The model writes maths as $...$ (inline) and $$...$$ (display), sometimes \(...\) / \[...\],
   inside Markdown or inside a "latex" step. Markdown would mangle the backslashes, so the maths
   is cut out first, the Markdown converted, and the maths put back rendered by KaTeX. */
import { clean } from './util.js';

/* Inline $...$ follows Pandoc's rule so prices are left alone: no space right after the opening $,
   none right before the closing $, and no digit right after it ("$2400 vs $600" is not maths). */
const MATH_PATTERN = /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|\$(?=\S)([^$\n]+?)(?<=\S)\$(?!\d)/g;
const PLACEHOLDER = (index) => `@@MATH${index}@@`;

function renderFormula(source, displayMode) {
  if (!window.katex) return displayMode ? `<pre>${escapeHtml(source)}</pre>` : `<code>${escapeHtml(source)}</code>`;
  return katex.renderToString(source.trim(), { displayMode, throwOnError: false });
}

function escapeHtml(text) {
  return text.replace(/[&<>"]/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[character]);
}

/* Markdown with $maths$ -> safe HTML. */
export function markdownToHtml(markdown) {
  const formulas = [];
  const withPlaceholders = String(markdown || '').replace(MATH_PATTERN, (match, display, bracketDisplay, parenInline, inline) => {
    const isDisplay = display !== undefined || bracketDisplay !== undefined;
    formulas.push(renderFormula(display ?? bracketDisplay ?? parenInline ?? inline, isDisplay));
    return PLACEHOLDER(formulas.length - 1);
  });
  const html = window.marked ? marked.parse(withPlaceholders) : escapeHtml(withPlaceholders);
  /* clean() first: KaTeX's own markup is trusted, the model's Markdown/HTML is not */
  return clean(html).replace(/@@MATH(\d+)@@/g, (match, index) => formulas[Number(index)] ?? match);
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
