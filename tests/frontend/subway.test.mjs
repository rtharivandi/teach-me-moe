/* The lesson's progress map (frontend/js/subway.js): run with  node --test tests/frontend */
import { test } from 'node:test';
import assert from 'node:assert/strict';

/* just enough of a DOM for subway.js: it only creates SVG elements and appends them */
const created = [];
globalThis.document = {
  createElementNS: (namespace, tag) => {
    const node = { tag, attributes: {}, children: [], clicks: [],
      setAttribute(name, value) { this.attributes[name] = value; },
      appendChild(child) { this.children.push(child); },
      addEventListener(eventName, handler) { this.clicks.push(handler); },
      set textContent(value) { this.text = value; } };
    created.push(node);
    return node;
  },
};
const { renderSubway, pageLabel } = await import('../../frontend/js/subway.js');

/* `count` lesson steps, three per page */
function lesson(count) {
  return Array.from({ length: count }, (unused, index) => ({ _id: `s${index}`, _page: Math.floor(index / 3), _pageTitle: 'p' }));
}
/* an answer of `count` steps to a question asked at `anchor`, as lesson.js builds it */
function answer(id, anchor, count) {
  return Array.from({ length: count }, (unused, index) => ({
    _id: `${id}.${index}`, _detour: true, _detourId: id, _after: anchor._id, _depth: (anchor._depth || 0) + 1, _page: anchor._page, _pageTitle: 'Q&A: ' + id,
  }));
}
/* puts an answer right after its anchor (and anything already hanging off it), like lesson.js */
function ask(steps, anchorId, id, count) {
  const anchorIndex = steps.findIndex((step) => step._id === anchorId);
  let insertAt = anchorIndex + 1;
  while (insertAt < steps.length && (steps[insertAt]._depth || 0) > (steps[anchorIndex]._depth || 0)) insertAt++;
  steps.splice(insertAt, 0, ...answer(id, steps[anchorIndex], count));
}

/* draws the map; returns its circles, each with the step it stands for (folded bubbles: none) */
function draw(steps, { width = 300, currentId, seen = () => true } = {}) {
  created.length = 0;
  const currentIndex = currentId ? steps.findIndex((step) => step._id === currentId) : steps.length - 1;
  const jumps = [];
  renderSubway({ clientWidth: width, innerHTML: '', style: {}, appendChild() {} }, steps, currentIndex, (index) => seen(steps[index]), (index) => jumps.push(index));
  const circles = created.filter((node) => node.tag === 'circle');
  circles.forEach((circle) => {
    circle.click = () => circle.clicks.forEach((handler) => handler());
  });
  return { circles, jumps, dots: circles.filter((circle) => !circle.attributes.class.includes('folded')), bubbles: circles.filter((circle) => circle.attributes.class.includes('folded')) };
}
const number = (circle, attribute) => Number(circle.attributes[attribute]);

test('every dot has its own column: nothing overlaps, and everything stays inside the map', () => {
  for (const [count, answers, width] of [[9, 3, 250], [9, 1, 160], [5, 6, 200], [20, 2, 300], [40, 8, 180]]) {
    const steps = lesson(count);
    for (let index = 0; index < answers; index++) ask(steps, `s${count - 1 - (index % 3)}`, `q${index}`, 2);
    const last = steps.filter((step) => step._detour).pop();
    const { dots } = draw(steps, { width, currentId: last._id });
    const xs = dots.map((dot) => number(dot, 'cx')).sort((left, right) => left - right);
    for (let position = 1; position < xs.length; position++) {
      assert.ok(xs[position] > xs[position - 1], `${count}/${answers}/${width}: two dots in one column`);
    }
    const rightmost = Math.max(...dots.map((dot) => number(dot, 'cx') + number(dot, 'r')));
    assert.ok(rightmost <= width, `${count} steps + ${answers} answers at ${width}px: ${rightmost}`);
  }
});

test('answers you are not in are folded into one clickable bubble each', () => {
  const steps = lesson(6);
  ask(steps, 's1', 'q1', 3);
  ask(steps, 's1', 'q2', 2);
  const { dots, bubbles, jumps } = draw(steps, { currentId: 's4' });
  assert.equal(dots.length, 6, 'only the lesson steps are dots');
  assert.equal(bubbles.length, 2);
  bubbles[1].click();
  assert.equal(steps[jumps[0]]._id, 'q2.0', 'a bubble opens its answer');
});

test('the answer you are in opens one lane lower; one asked inside it opens below that', () => {
  const steps = lesson(5);
  ask(steps, 's1', 'q1', 2);
  ask(steps, 'q1.0', 'q2', 2);
  const { dots, bubbles } = draw(steps, { currentId: 'q2.1' });
  assert.equal(dots.length, 5 + 2 + 2);
  assert.equal(bubbles.length, 0);
  const y = (id) => number(dots[steps.filter((step) => !step._detour || ['q1', 'q2'].includes(step._detourId)).findIndex((step) => step._id === id)], 'cy');
  assert.ok(y('q1.0') > y('s1'));
  assert.ok(y('q2.0') > y('q1.0'));
});

test('seen steps can be clicked (also after the current one); unseen ones are locked', () => {
  const steps = lesson(6);
  const { dots, jumps } = draw(steps, { currentId: 's1', seen: (step) => ['s0', 's1', 's2', 's3'].includes(step._id) });
  dots[3].click();
  dots[5].click();
  assert.deepEqual(jumps, [3]);
  assert.ok(dots[5].attributes.class.includes('locked'));
});

test('page label counts lesson pages only', () => {
  const steps = lesson(7);
  ask(steps, 's6', 'q1', 1);
  assert.equal(pageLabel(steps, 0), 'page 1/3');
  assert.equal(pageLabel(steps, 7), 'page 3/3');
});
