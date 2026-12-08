/* drag-and-drop.js — rearranging by dragging, shared by the library rail (library.js) and the plan for
   uploaded slides (slides.js). Each list makes one helper with createDragAndDrop(containerId, onDrop):
   - makeDraggable(node, value, {data, handle}) lets `node` be dragged, carrying `value`. With a
     `handle`, only that element starts a drag (so text and checkboxes stay easy to click).
   - makeDropTarget(node, describeDrop) asks describeDrop(value) whether the dragged value may land on
     `node`: null (no), or a drop with a `placement` ("into" = append, "before" = insert above).
     When it lands, onDrop(drop) does the move. */
import { $ } from './util.js';

export function createDragAndDrop(containerId, onDrop) {
  let dragged = null;

  function clearDropMarks() {
    $(containerId)
      .querySelectorAll('.drop-into, .drop-before')
      .forEach((node) => node.classList.remove('drop-into', 'drop-before'));
  }

  function makeDraggable(node, value, { data = '', handle = null } = {}) {
    if (handle) {
      handle.addEventListener('mousedown', () => (node.draggable = true));
      handle.addEventListener('touchstart', () => (node.draggable = true), { passive: true });
    } else {
      node.draggable = true;
    }
    node.addEventListener('dragstart', (event) => {
      if (!node.draggable) return;
      dragged = value;
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', data); /* Firefox needs some data to start a drag */
      node.classList.add('dragging');
      $(containerId).classList.add('dragging-active');
      event.stopPropagation();
    });
    node.addEventListener('dragend', () => {
      dragged = null;
      if (handle) node.draggable = false;
      node.classList.remove('dragging');
      $(containerId).classList.remove('dragging-active');
      clearDropMarks();
    });
  }

  function makeDropTarget(node, describeDrop) {
    node.addEventListener('dragover', (event) => {
      const drop = dragged && describeDrop(dragged);
      if (!drop) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = 'move';
      if (!node.classList.contains('drop-' + drop.placement)) {
        clearDropMarks();
        node.classList.add('drop-' + drop.placement);
      }
    });
    node.addEventListener('dragleave', (event) => {
      if (!node.contains(event.relatedTarget)) node.classList.remove('drop-into', 'drop-before');
    });
    node.addEventListener('drop', (event) => {
      const drop = dragged && describeDrop(dragged);
      if (!drop) return;
      event.preventDefault();
      event.stopPropagation();
      clearDropMarks();
      onDrop(drop);
    });
  }

  return { makeDraggable, makeDropTarget };
}
