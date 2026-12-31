/* The organiser borrows the live library pages so menus and drag targets keep their handlers. */
import { subjectIcon } from './icons.js';
import { $, element } from './util.js';

const book = $('library-book');
const pages = $('library-pages');
const label = $('tab-label');
const tabColours = ['#ffc5d9', '#d8ccff', '#b9ead1', '#ffe199', '#b8e4fa', '#ffd3ae'];
const positions = new Map();

// Reparenting resets scrollTop. Only record offsets from the layout that produced them.
function scrollPrefix() {
  return book.open ? 'book:' : 'rail:';
}

export function rememberLibraryScroll() {
  for (const list of pages.querySelectorAll('[data-scroll-key]')) {
    if (list.clientHeight && list.dataset.scrollKey.startsWith(scrollPrefix())) {
      positions.set(list.dataset.scrollKey, list.scrollTop);
    }
  }
}

export function restoreLibraryScroll(indexKey, chapterKey, revealCurrent) {
  const view = scrollPrefix();
  const restore = (list, key) => {
    if (!list) return;
    list.dataset.scrollKey = view + key;
    list.scrollTop = positions.get(view + key) || 0;
    list.onscroll = () => {
      if (list.clientHeight && list.dataset.scrollKey.startsWith(scrollPrefix())) {
        positions.set(list.dataset.scrollKey, list.scrollTop);
      }
    };
  };
  restore($('hist'), indexKey);
  const lessons = pages.querySelector('.drawer-scroll');
  restore(lessons, chapterKey);
  const current = lessons?.querySelector('.lecture-card.active');
  if (current && revealCurrent && lessons.clientHeight) {
    const bounds = lessons.getBoundingClientRect();
    const card = current.getBoundingClientRect();
    if (card.top < bounds.top || card.bottom > bounds.bottom) lessons.scrollTop += card.top - bounds.top;
  }
}

function nameTab(button, name) {
  button.setAttribute('aria-label', name);
  const show = () => {
    const bounds = button.getBoundingClientRect();
    label.textContent = name;
    label.hidden = false;
    label.style.top = bounds.top + 'px';
    const right = bounds.right + 8;
    label.style.left = (right + label.offsetWidth < innerWidth ? right : bounds.left - label.offsetWidth - 8) + 'px';
  };
  const hide = () => {
    label.hidden = true;
  };
  button.onfocus = show;
  button.onmouseenter = show;
  button.onblur = hide;
  button.onmouseleave = hide;
  button.ondragstart = hide;
}

export function renderSubjectTabs(subjects, selectedId, select, enableDrag) {
  label.hidden = true;
  const container = book.open ? $('book-tabs') : $('subject-tabs');
  const previous = container.scrollTop;
  container.replaceChildren();
  subjects.forEach((subject, index) => {
    const tab = element('button', 'subject-tab');
    tab.type = 'button';
    tab.dataset.subjectId = subject.id;
    tab.style.backgroundColor = tabColours[index % tabColours.length];
    tab.setAttribute('aria-pressed', String(subject.id === selectedId));
    tab.append(subjectIcon(subject.icon));
    nameTab(tab, subject.name);
    tab.onclick = () => select(subject);
    if (book.open) enableDrag(tab, subject);
    container.append(tab);
  });
  container.scrollTop = previous;
  container.onscroll = () => {
    label.hidden = true;
  };
}

export function openNotebook() {
  rememberLibraryScroll();
  book.append(pages, label);
  book.showModal();
}

export function returnPages() {
  label.hidden = true;
  $('organise').before(pages);
  document.body.append(label);
  $('book-tabs').replaceChildren();
  $('book-message').textContent = '';
}

$('book-close').onclick = () => book.close();
book.addEventListener('click', (event) => {
  if (event.target !== book) return;
  const bounds = book.getBoundingClientRect();
  if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) {
    book.close();
  }
});
