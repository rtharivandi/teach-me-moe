/* subway.js — the lesson's progress bar as a small subway map (drawn like a git graph).

   The lesson's own steps are dots on the top line (a small tick between pages). The raised-hand
   answer the student is in, and the answers it sits inside, are drawn open: each leaves the step
   where the hand went up with a rounded curve, runs along its own lane one level lower, and curves
   back into the line it came from. Every other answer is folded into a small bubble above the step
   it was asked at; clicking it opens that answer. Every dot gets its own column, so nothing can
   overlap however many questions there are. Seen dots are filled and clickable (also ones after
   the current step), the current one is yellow, unseen ones are locked. */

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
const MAIN_LINE_Y = 13;
const MAP_HEIGHT = 40; /* #subway in lesson.css; grows only while answers inside answers are open */
const MAX_MAP_HEIGHT = 72; /* deeper than that, the lanes move closer together instead */
const LANE_GAP = 16;
const MIN_LANE_GAP = 9;
const PADDING = 8;

function svgElement(tag, attributes) {
  const node = document.createElementNS(SVG_NAMESPACE, tag);
  Object.entries(attributes).forEach(([name, value]) => node.setAttribute(name, value));
  return node;
}

const answerOf = (step) => step._detourId || step._id.split('.')[0];
const laneOf = (step) => (step._detour ? step._depth || 1 : 0);

/* The answers the current step sits in, from the inside out: only these are drawn open. */
function openAnswers(steps, currentIndex) {
  const stepById = new Map(steps.map((step) => [step._id, step]));
  const open = new Set();
  let step = steps[currentIndex];
  while (step && step._detour && !open.has(answerOf(step))) {
    open.add(answerOf(step));
    step = stepById.get(step._after);
  }
  return open;
}

/* A rounded step from one lane to another between two neighbouring columns (left to right). */
const curve = (fromX, fromY, toX, toY) => `C ${(fromX + toX) / 2} ${fromY}, ${(fromX + toX) / 2} ${toY}, ${toX} ${toY}`;

/* Draws the map into `container`. `isVisited(index)` says which steps the student has seen;
   `onJump(index)` is called when a seen dot or a folded answer is clicked. */
export function renderSubway(container, steps, currentIndex, isVisited, onJump) {
  container.innerHTML = '';
  container.style.height = '';
  if (!steps.length || currentIndex < 0) return;
  const open = openAnswers(steps, currentIndex);
  const indexOfId = new Map(steps.map((step, index) => [step._id, index]));

  /* the dots, one column each: the lesson's steps and the open answers' steps, in playing order */
  const shown = [];
  steps.forEach((step, index) => {
    if (!step._detour || open.has(answerOf(step))) shown.push(index);
  });
  const columnOf = new Map(shown.map((index, column) => [index, column]));

  /* the folded answers, by the (shown) step they hang from; ones inside a folded answer appear when it opens */
  const foldedAt = new Map();
  const listed = new Set();
  steps.forEach((step, index) => {
    const answer = answerOf(step);
    if (!step._detour || open.has(answer) || listed.has(answer)) return;
    listed.add(answer);
    const anchorIndex = indexOfId.get(step._after);
    if (anchorIndex === undefined || !columnOf.has(anchorIndex)) return;
    if (!isVisited(anchorIndex) && !isVisited(index)) return;
    if (!foldedAt.has(anchorIndex)) foldedAt.set(anchorIndex, []);
    foldedAt.get(anchorIndex).push({ index, title: step._pageTitle });
  });

  const width = Math.max(120, container.clientWidth || 300);
  const spacing = shown.length > 1 ? (width - 2 * PADDING) / (shown.length - 1) : 0;
  const dotRadius = Math.max(2.5, Math.min(5, spacing * 0.32));
  const deepestLane = Math.max(0, ...shown.map((index) => laneOf(steps[index])));
  const laneGap = deepestLane ? Math.max(MIN_LANE_GAP, Math.min(LANE_GAP, (MAX_MAP_HEIGHT - MAIN_LINE_Y - 9) / deepestLane)) : LANE_GAP;
  const laneY = (lane) => MAIN_LINE_Y + lane * laneGap;
  const height = Math.max(MAP_HEIGHT, laneY(deepestLane) + dotRadius + 6);
  if (height > MAP_HEIGHT) container.style.height = height + 'px';
  const svg = svgElement('svg', { viewBox: `0 0 ${width} ${height}`, preserveAspectRatio: 'none', role: 'img' });

  const xOf = (index) => PADDING + columnOf.get(index) * spacing;
  const yOf = (index) => laneY(laneOf(steps[index]));
  const lessonDots = shown.filter((index) => !steps[index]._detour);

  /* the lesson line, filled up to the lesson step the student is at (or asked from) */
  let lessonStep = currentIndex;
  while (steps[lessonStep] && steps[lessonStep]._detour) lessonStep = indexOfId.get(steps[lessonStep]._after) ?? -1;
  const firstX = xOf(lessonDots[0]);
  const lastX = xOf(lessonDots[lessonDots.length - 1]);
  svg.appendChild(svgElement('line', { class: 'line', x1: firstX, y1: MAIN_LINE_Y, x2: lastX, y2: MAIN_LINE_Y }));
  if (lessonStep > lessonDots[0]) {
    svg.appendChild(svgElement('line', { class: 'line done', x1: firstX, y1: MAIN_LINE_Y, x2: xOf(lessonStep), y2: MAIN_LINE_Y }));
  }
  /* page boundaries */
  lessonDots.forEach((index, position) => {
    const previous = lessonDots[position - 1];
    if (position > 0 && steps[index]._page !== steps[previous]._page) {
      const gapX = (xOf(index) + xOf(previous)) / 2;
      svg.appendChild(svgElement('line', { class: 'pagegap', x1: gapX, y1: MAIN_LINE_Y - 8, x2: gapX, y2: MAIN_LINE_Y + 8 }));
    }
  });

  /* the open answers: out of the step where the hand went up, along their lane, back into the line */
  open.forEach((answer) => {
    const own = shown.filter((index) => answerOf(steps[index]) === answer && steps[index]._detour);
    const anchorIndex = indexOfId.get(steps[own[0]]._after);
    const laneHeight = yOf(own[0]);
    const firstDotX = xOf(own[0]);
    const lastDotX = xOf(own[own.length - 1]);
    let path = `M ${firstDotX} ${laneHeight}`;
    if (anchorIndex !== undefined && columnOf.has(anchorIndex)) {
      const anchorX = xOf(anchorIndex);
      path = `M ${anchorX} ${yOf(anchorIndex)} ${curve(anchorX, yOf(anchorIndex), anchorX + spacing, laneHeight)}`;
    }
    path += ` L ${lastDotX} ${laneHeight}`;
    const after = shown[columnOf.get(own[own.length - 1]) + 1];
    if (after !== undefined && yOf(after) < laneHeight) {
      const afterX = xOf(after);
      path += ` L ${afterX - spacing} ${laneHeight} ${curve(afterX - spacing, laneHeight, afterX, yOf(after))}`;
    }
    svg.appendChild(svgElement('path', { class: 'branch', d: path }));
  });

  const label = (circle, text) => {
    const title = svgElement('title', {});
    title.textContent = text;
    circle.appendChild(title);
  };
  /* folded answers: small bubbles above the step they were asked at, each opens its answer */
  foldedAt.forEach((answers, anchorIndex) => {
    const anchorX = xOf(anchorIndex);
    const anchorY = yOf(anchorIndex);
    const bubbleRadius = Math.max(2, dotRadius * 0.6);
    const bubbleGap = Math.min(spacing * 0.45, bubbleRadius * 2.6);
    const bubbleY = anchorY - Math.max(dotRadius + bubbleRadius + 1.5, laneGap * 0.55);
    answers.forEach((answer, position) => {
      const bubbleX = anchorX + (position - (answers.length - 1) / 2) * bubbleGap;
      svg.appendChild(svgElement('line', { class: 'branch folded', x1: anchorX, y1: anchorY, x2: bubbleX, y2: bubbleY }));
      const bubble = svgElement('circle', { class: 'dot qa folded done', cx: bubbleX, cy: bubbleY, r: bubbleRadius });
      label(bubble, (answer.title || 'Your question').replace(/^Q&A: /, '✋ ') + ' (click to open)');
      bubble.addEventListener('click', () => onJump(answer.index));
      svg.appendChild(bubble);
    });
  });

  /* the dots on top of the lines */
  shown.forEach((index) => {
    const step = steps[index];
    const seen = isVisited(index) || index === currentIndex;
    const radius = step._detour ? Math.max(2.5, dotRadius * 0.85) : dotRadius;
    const classes = ['dot', step._detour ? 'qa' : '', seen ? 'done' : 'locked', index === currentIndex ? 'here' : ''];
    const circle = svgElement('circle', {
      class: classes.filter(Boolean).join(' '),
      cx: xOf(index),
      cy: yOf(index),
      r: index === currentIndex ? radius + 2 : radius,
    });
    label(circle, (step._pageTitle || '') + (seen ? '' : ' (not reached yet)'));
    if (seen) circle.addEventListener('click', () => onJump(index));
    svg.appendChild(circle);
  });
  container.appendChild(svg);
}

/* The page counter next to the map: "page 2/4" (raised-hand answers count as the page they were asked on). */
export function pageLabel(steps, currentIndex) {
  const pages = [...new Set(steps.filter((step) => !step._detour).map((step) => step._page))];
  const current = steps[currentIndex];
  if (!current) return '';
  const position = pages.indexOf(current._page) + 1;
  return `page ${position}/${pages.length}`;
}
