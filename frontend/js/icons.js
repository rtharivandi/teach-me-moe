/* icons.js — Hand-crafted 24x24 pastel SVG icons shared across the UI, replacing system emojis
   with chunky rounded-outline drawings that match the app's palette and stay legible down to 16 px. */

const SVG_OPEN = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" aria-hidden="true">';
const SVG_CLOSE = '</svg>';

const ICON_MARKUP = {
  home:
    '<path d="M5 10.5V19.5C5 20.3 5.7 21 6.5 21H17.5C18.3 21 19 20.3 19 19.5V10.5" fill="#fff7e6" stroke="#5b2745" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M9.5 21V15.5C9.5 14.4 10.4 13.5 11.5 13.5H12.5C13.6 13.5 14.5 14.4 14.5 15.5V21" fill="#ffe58a" stroke="#5b2745" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M2.8 11.4L11.2 4C11.7 3.5 12.3 3.5 12.8 4L21.2 11.4C21.7 11.9 21.4 12.7 20.7 12.7H3.3C2.6 12.7 2.3 11.9 2.8 11.4Z" fill="#ff9cc2" stroke="#5b2745" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',

  chat:
    '<path d="M12 4C6.8 4 3 7.3 3 11.4C3 13.4 3.9 15.2 5.4 16.5L4.3 20.2L8.4 18.4C9.5 18.7 10.7 18.9 12 18.9C17.2 18.9 21 15.6 21 11.4C21 7.3 17.2 4 12 4Z" fill="#fff7fb" stroke="#5b2745" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M12 14.8C12 14.8 8.6 12.6 8.6 10.5C8.6 9.4 9.5 8.6 10.5 8.6C11.2 8.6 11.7 9 12 9.5C12.3 9 12.8 8.6 13.5 8.6C14.5 8.6 15.4 9.4 15.4 10.5C15.4 12.6 12 14.8 12 14.8Z" fill="#ee5d94" stroke="#5b2745" stroke-width="1.6" stroke-linejoin="round"/>',

  tutor:
    '<rect x="3" y="4.5" width="18" height="12.5" rx="2.6" fill="#2a5444" stroke="#5b2745" stroke-width="2" stroke-linejoin="round"/>' +
    '<path d="M6.8 9.2H13.6M6.8 12.5H11" stroke="#fffdf6" stroke-width="1.8" stroke-linecap="round"/>' +
    '<circle cx="16.5" cy="11" r="1.4" fill="#ffe58a"/>' +
    '<path d="M2.5 17H21.5" stroke="#c8955f" stroke-width="2.6" stroke-linecap="round"/>' +
    '<path d="M8.5 17L7 20.5M15.5 17L17 20.5" stroke="#5b2745" stroke-width="2" stroke-linecap="round"/>',

  cards:
    '<rect x="3.5" y="5.5" width="12.5" height="15" rx="3" transform="rotate(-8 9.75 13)" fill="#ffe58a" stroke="#5b2745" stroke-width="2" stroke-linejoin="round"/>' +
    '<rect x="8.2" y="4.5" width="12.5" height="15.5" rx="3" fill="#ffadc9" stroke="#5b2745" stroke-width="2" stroke-linejoin="round"/>' +
    '<circle cx="14.5" cy="11.5" r="2.2" fill="#fff9e6" stroke="#5b2745" stroke-width="1.7"/>',

  engines:
    '<path d="M8.8 4H15.2M9.6 4V9L4.2 17.6C3.5 18.8 4.4 20.5 5.9 20.5H18.1C19.6 20.5 20.5 18.8 19.8 17.6L14.4 9V4" fill="#fffdf6" stroke="#5b2745" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M6.8 13.8H17.2L19.6 17.8C20.1 18.8 19.4 20.2 18.1 20.2H5.9C4.6 20.2 3.9 18.8 4.4 17.8L6.8 13.8Z" fill="#8fe5c9" stroke="#5b2745" stroke-width="1.9" stroke-linejoin="round"/>' +
    '<circle cx="10.8" cy="17.2" r="1.2" fill="#fff"/>' +
    '<circle cx="14.4" cy="16.4" r="0.9" fill="#fff"/>',

  settings:
    '<path d="M10.3 3.2C10.5 2.4 13.5 2.4 13.7 3.2L14.2 5.3C14.9 5.5 15.5 5.9 16.1 6.3L18.1 5.6C18.9 5.3 20.4 7.8 19.7 8.5L18.2 10C18.4 10.6 18.5 11.3 18.5 12C18.5 12.7 18.4 13.4 18.2 14L19.7 15.5C20.4 16.2 18.9 18.7 18.1 18.4L16.1 17.7C15.5 18.1 14.9 18.5 14.2 18.7L13.7 20.8C13.5 21.6 10.5 21.6 10.3 20.8L9.8 18.7C9.1 18.5 8.5 18.1 7.9 17.7L5.9 18.4C5.1 18.7 3.6 16.2 4.3 15.5L5.8 14C5.6 13.4 5.5 12.7 5.5 12C5.5 11.3 5.6 10.6 5.8 10L4.3 8.5C3.6 7.8 5.1 5.3 5.9 5.6L7.9 6.3C8.5 5.9 9.1 5.5 9.8 5.3L10.3 3.2Z" fill="#c9b6ff" stroke="#5b2745" stroke-width="2" stroke-linejoin="round"/>' +
    '<circle cx="12" cy="12" r="3.4" fill="#ffe58a" stroke="#5b2745" stroke-width="2"/>',

  library:
    '<rect x="3.5" y="4.5" width="5" height="15.5" rx="1.5" fill="#ff9cc2" stroke="#5b2745" stroke-width="2" stroke-linejoin="round"/>' +
    '<rect x="8.5" y="6" width="5" height="14" rx="1.5" fill="#ffe58a" stroke="#5b2745" stroke-width="2" stroke-linejoin="round"/>' +
    '<rect x="14.5" y="5" width="5" height="15" rx="1.5" transform="rotate(-10 17 12.5)" fill="#8fe5c9" stroke="#5b2745" stroke-width="2" stroke-linejoin="round"/>',

  book:
    '<path d="M12 6.5C10.2 5 7 4.5 3.5 5.2V18.2C7 17.5 10.2 18 12 19.5C13.8 18 17 17.5 20.5 18.2V5.2C17 4.5 13.8 5 12 6.5Z" fill="#fffdf4" stroke="#5b2745" stroke-width="2" stroke-linejoin="round"/>' +
    '<path d="M12 6.5V19.5" stroke="#5b2745" stroke-width="2" stroke-linecap="round"/>' +
    '<path d="M15.2 5.4V11.8L17 10.5L18.8 11.8V5.4" fill="#ee5d94" stroke="#5b2745" stroke-width="1.6" stroke-linejoin="round"/>',

  slides:
    '<path d="M12 17V20.5M8.5 20.5H15.5" stroke="#5b2745" stroke-width="2" stroke-linecap="round"/>' +
    '<rect x="3" y="4" width="18" height="13" rx="3" fill="#fffdf6" stroke="#5b2745" stroke-width="2" stroke-linejoin="round"/>' +
    '<path d="M3 8.2H21V7C21 5.3 19.7 4 18 4H6C4.3 4 3 5.3 3 7V8.2Z" fill="#ffadc9" stroke="#5b2745" stroke-width="2" stroke-linejoin="round"/>' +
    '<rect x="6.2" y="10.6" width="5.6" height="4" rx="1.2" fill="#ffe58a" stroke="#5b2745" stroke-width="1.6"/>' +
    '<path d="M14.2 12.6H17.8" stroke="#5b2745" stroke-width="2" stroke-linecap="round"/>',

  notes:
    '<rect x="4" y="3.5" width="13.5" height="17" rx="2.8" fill="#fff5cc" stroke="#5b2745" stroke-width="2" stroke-linejoin="round"/>' +
    '<path d="M7.5 8.5H13.5M7.5 12H12" stroke="#5b2745" stroke-width="1.8" stroke-linecap="round"/>' +
    '<path d="M14.2 17.8L19.8 12.2C20.4 11.6 21.3 11.6 21.8 12.2C22.4 12.8 22.4 13.7 21.8 14.2L16.2 19.8L13.2 20.6L14.2 17.8Z" fill="#ff9cc2" stroke="#5b2745" stroke-width="1.8" stroke-linejoin="round"/>',

  search:
    '<path d="M15.4 15.4L20.4 20.4" stroke="#5b2745" stroke-width="5.2" stroke-linecap="round"/>' +
    '<path d="M15.4 15.4L20.4 20.4" stroke="#ff9cc2" stroke-width="2" stroke-linecap="round"/>' +
    '<circle cx="10.5" cy="10.5" r="6.8" fill="#d8f8ec" stroke="#5b2745" stroke-width="2.1"/>' +
    '<path d="M7.9 8.4C8.6 7.4 9.7 6.9 10.9 7" stroke="#fff" stroke-width="1.9" stroke-linecap="round"/>',

  box:
    '<rect x="4" y="8" width="16" height="12.5" rx="2.6" fill="#ffe58a" stroke="#5b2745" stroke-width="2" stroke-linejoin="round"/>' +
    '<rect x="3" y="6" width="18" height="4.2" rx="1.8" fill="#ffadc9" stroke="#5b2745" stroke-width="2" stroke-linejoin="round"/>' +
    '<path d="M12 6V20.5" stroke="#5b2745" stroke-width="2"/>' +
    '<path d="M12 6C10.5 3.3 7.5 3.6 7.8 5.8C8 6.4 9.6 6.2 12 6C14.4 6.2 16 6.4 16.2 5.8C16.5 3.6 13.5 3.3 12 6Z" fill="#ff9cc2" stroke="#5b2745" stroke-width="1.8" stroke-linejoin="round"/>',

  bulb:
    '<path d="M9 17H15V19C15 20.1 14.1 21 13 21H11C9.9 21 9 20.1 9 19V17Z" fill="#c9b6ff" stroke="#5b2745" stroke-width="2" stroke-linejoin="round"/>' +
    '<path d="M12 3.2C8.3 3.2 5.6 5.9 5.6 9.4C5.6 11.7 6.9 13.5 8.4 14.8C8.8 15.2 9 15.8 9 16.5V17H15V16.5C15 15.8 15.2 15.2 15.6 14.8C17.1 13.5 18.4 11.7 18.4 9.4C18.4 5.9 15.7 3.2 12 3.2Z" fill="#ffe58a" stroke="#5b2745" stroke-width="2" stroke-linejoin="round"/>' +
    '<path d="M9.2 8.2C9.7 7 10.8 6.3 12 6.3" stroke="#fff" stroke-width="1.9" stroke-linecap="round"/>',

  calendar:
    '<rect x="3.5" y="5.5" width="17" height="15" rx="3" fill="#fffdf6" stroke="#5b2745" stroke-width="2" stroke-linejoin="round"/>' +
    '<path d="M3.5 10H20.5V8.5C20.5 6.8 19.2 5.5 17.5 5.5H6.5C4.8 5.5 3.5 6.8 3.5 8.5V10Z" fill="#ff9cc2" stroke="#5b2745" stroke-width="2" stroke-linejoin="round"/>' +
    '<path d="M8 3.5V7M16 3.5V7" stroke="#5b2745" stroke-width="2.2" stroke-linecap="round"/>' +
    '<rect x="7.5" y="13" width="4" height="4" rx="1" fill="#ffe58a" stroke="#5b2745" stroke-width="1.6"/>',

  key:
    '<path d="M11.6 10.5H20.2C20.8 10.5 21.2 11 21.2 11.6V13.4C21.2 14 20.8 14.4 20.2 14.4H18.8V16.5C18.8 17.1 18.3 17.5 17.7 17.5H16.3C15.7 17.5 15.2 17.1 15.2 16.5V14.4H11.6" fill="#ffe58a" stroke="#5b2745" stroke-width="2" stroke-linejoin="round"/>' +
    '<circle cx="8" cy="12" r="4.8" fill="#ffe58a" stroke="#5b2745" stroke-width="2"/>' +
    '<circle cx="7.4" cy="12" r="1.5" fill="#fffdf6" stroke="#5b2745" stroke-width="1.6"/>',

  timer:
    '<path d="M9.5 3.5H14.5M12 3.5V6" stroke="#5b2745" stroke-width="2" stroke-linecap="round"/>' +
    '<circle cx="12" cy="13.5" r="7.2" fill="#fffdf6" stroke="#5b2745" stroke-width="2"/>' +
    '<path d="M12 13.5V8.6A4.9 4.9 0 0 1 16.9 13.5H12Z" fill="#8fe5c9"/>' +
    '<path d="M12 9.4V13.5L15 15" stroke="#5b2745" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',

  chart:
    '<rect x="4" y="12.5" width="4.4" height="7.5" rx="1.4" fill="#8fe5c9" stroke="#5b2745" stroke-width="2" stroke-linejoin="round"/>' +
    '<rect x="9.8" y="8.5" width="4.4" height="11.5" rx="1.4" fill="#ffe58a" stroke="#5b2745" stroke-width="2" stroke-linejoin="round"/>' +
    '<rect x="15.6" y="4.5" width="4.4" height="15.5" rx="1.4" fill="#ff9cc2" stroke="#5b2745" stroke-width="2" stroke-linejoin="round"/>',

  fish:
    '<path d="M16.8 12L21 8.2V15.8L16.8 12Z" fill="#ffadc9" stroke="#5b2745" stroke-width="2" stroke-linejoin="round"/>' +
    '<path d="M3 12C4.6 7.8 9.2 6.4 13.4 7.8C15.5 8.5 16.8 10.2 17.4 12C16.8 13.8 15.5 15.5 13.4 16.2C9.2 17.6 4.6 16.2 3 12Z" fill="#8fe5c9" stroke="#5b2745" stroke-width="2" stroke-linejoin="round"/>' +
    '<circle cx="7.8" cy="11.2" r="1.2" fill="#5b2745"/>',

  theater:
    '<path d="M4.5 6.2C7.4 4.8 16.6 4.8 19.5 6.2V12.5C19.5 17 16 20 12 20.5C8 20 4.5 17 4.5 12.5V6.2Z" fill="#ffe58a" stroke="#5b2745" stroke-width="2" stroke-linejoin="round"/>' +
    '<path d="M8 10.8C8.6 9.8 9.9 9.8 10.5 10.8M13.5 10.8C14.1 9.8 15.4 9.8 16 10.8" stroke="#5b2745" stroke-width="1.9" stroke-linecap="round"/>' +
    '<path d="M9.2 14.8C10.5 16.4 13.5 16.4 14.8 14.8" stroke="#ee5d94" stroke-width="2" stroke-linecap="round"/>',

  focus:
    '<path d="M18.4 15.2A7.2 7.2 0 0 1 9.2 5.4A7.6 7.6 0 1 0 18.4 15.2Z" fill="#c9b6ff" stroke="#5b2745" stroke-width="2" stroke-linejoin="round"/>' +
    '<circle cx="17.2" cy="7.2" r="1.6" fill="#ffe58a" stroke="#5b2745" stroke-width="1.4"/>',

  sun:
    '<circle cx="12" cy="12" r="4.6" fill="#ffe58a" stroke="#5b2745" stroke-width="2"/>' +
    '<path d="M12 3.2V5.3M12 18.7V20.8M3.2 12H5.3M18.7 12H20.8M5.8 5.8L7.3 7.3M16.7 16.7L18.2 18.2M18.2 5.8L16.7 7.3M7.3 16.7L5.8 18.2" stroke="#5b2745" stroke-width="2" stroke-linecap="round"/>',

  trash:
    '<path d="M6.2 8.2H17.8L16.8 19.2C16.7 20.2 15.9 21 14.9 21H9.1C8.1 21 7.3 20.2 7.2 19.2L6.2 8.2Z" fill="#f3edff" stroke="#5b2745" stroke-width="2" stroke-linejoin="round"/>' +
    '<path d="M4.5 7.5H19.5M9.5 4.2H14.5C15.1 4.2 15.5 4.6 15.5 5.2V7.5H8.5V5.2C8.5 4.6 8.9 4.2 9.5 4.2Z" fill="#ffadc9" stroke="#5b2745" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M10.2 11.8V17.2M13.8 11.8V17.2" stroke="#5b2745" stroke-width="1.8" stroke-linecap="round"/>',

  lock:
    '<path d="M8.2 10.5V7.8C8.2 5.7 9.9 4 12 4C14.1 4 15.8 5.7 15.8 7.8V10.5" stroke="#5b2745" stroke-width="2.2" stroke-linecap="round"/>' +
    '<rect x="5" y="10.2" width="14" height="10.3" rx="3" fill="#ffe58a" stroke="#5b2745" stroke-width="2" stroke-linejoin="round"/>' +
    '<circle cx="12" cy="15.2" r="1.5" fill="#5b2745"/>',

  camera:
    '<path d="M4.5 8.2H7.6L9 5.8H15L16.4 8.2H19.5C20.6 8.2 21.5 9.1 21.5 10.2V17.8C21.5 18.9 20.6 19.8 19.5 19.8H4.5C3.4 19.8 2.5 18.9 2.5 17.8V10.2C2.5 9.1 3.4 8.2 4.5 8.2Z" fill="#ffadc9" stroke="#5b2745" stroke-width="2" stroke-linejoin="round"/>' +
    '<circle cx="12" cy="13.8" r="3.4" fill="#d8f8ec" stroke="#5b2745" stroke-width="2"/>',

  flagGreen:
    '<path d="M2 5.2C2 4.4 2.6 3.8 3.4 3.8L21.4 4C22.4 4 22.9 5.2 22.2 6L18.4 11.4C18.1 11.8 18.1 12.2 18.4 12.6L22.2 18C22.9 18.8 22.3 20 21.3 20L3.4 20.2C2.6 20.2 2 19.6 2 18.8V5.2Z" fill="#7de2b8" stroke="#5b2745" stroke-width="1.9" stroke-linejoin="round"/>' +
    '<path d="M6.4 12.1L9.1 14.8L14.2 9.4" stroke="#186847" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',

  flagYellow:
    '<path d="M2 5.2C2 4.4 2.6 3.8 3.4 3.8L21.4 4C22.4 4 22.9 5.2 22.2 6L18.4 11.4C18.1 11.8 18.1 12.2 18.4 12.6L22.2 18C22.9 18.8 22.3 20 21.3 20L3.4 20.2C2.6 20.2 2 19.6 2 18.8V5.2Z" fill="#ffd966" stroke="#5b2745" stroke-width="1.9" stroke-linejoin="round"/>' +
    '<path d="M6.2 12H13.8" stroke="#8c5a08" stroke-width="2" stroke-linecap="round"/>',

  flagUnbuilt:
    '<path d="M2 5.2C2 4.4 2.6 3.8 3.4 3.8L21.4 4C22.4 4 22.9 5.2 22.2 6L18.4 11.4C18.1 11.8 18.1 12.2 18.4 12.6L22.2 18C22.9 18.8 22.3 20 21.3 20L3.4 20.2C2.6 20.2 2 19.6 2 18.8V5.2Z" fill="#fff7fb" stroke="#b68ca1" stroke-width="1.8" stroke-dasharray="3 2.5" stroke-linejoin="round"/>',

  chalkboard:
    '<rect x="2.5" y="4" width="19" height="13.5" rx="2.5" fill="#2f6b54" stroke="#5b2745" stroke-width="2" stroke-linejoin="round"/>' +
    '<path d="M6.5 9.2H14M6.5 13H11" stroke="#fff9ee" stroke-width="1.8" stroke-linecap="round"/>' +
    '<path d="M8 17.5L6.2 20.8M16 17.5L17.8 20.8" stroke="#5b2745" stroke-width="2" stroke-linecap="round"/>',
};

export const SUBJECT_ICON_CATALOG = [
  { id: 'computer', label: 'Computer' },
  { id: 'code', label: 'Code' },
  { id: 'graph', label: 'Graph' },
  { id: 'math', label: 'Maths' },
  { id: 'atom', label: 'Physics' },
  { id: 'flask', label: 'Chemistry' },
  { id: 'leaf', label: 'Biology' },
  { id: 'globe', label: 'History' },
  { id: 'palette', label: 'Painting' },
  { id: 'book', label: 'Book' },
  { id: 'music', label: 'Music' },
  { id: 'language', label: 'Language' },
];

const SUBJECT_ICON_MARKUP = {
  computer:
    '<rect x="3" y="4.5" width="18" height="12" rx="2.5" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/>' +
    '<path d="M12 16.5V20M8 20H16" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',

  code:
    '<path d="M8.5 7.5L4 12L8.5 16.5M15.5 7.5L20 12L15.5 16.5M13.6 6L10.4 18" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/>',

  graph:
    '<path d="M4.5 5.5V19H19.5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M7.5 15L11.2 10.8L14.2 13.2L18.5 7.8" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<circle cx="18.5" cy="7.8" r="1.6" fill="currentColor"/>',

  math:
    '<path d="M5 7.5H19M9.4 7.5V18.5M15 7.5V16C15 17.7 16 18.5 17.8 18" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>',

  atom:
    '<ellipse cx="12" cy="12" rx="9" ry="4" transform="rotate(45 12 12)" stroke="currentColor" stroke-width="2"/>' +
    '<ellipse cx="12" cy="12" rx="9" ry="4" transform="rotate(-45 12 12)" stroke="currentColor" stroke-width="2"/>' +
    '<circle cx="12" cy="12" r="2.3" fill="currentColor"/>',

  flask:
    '<path d="M9 4.5H15M10 4.5V9.5L4.8 17.6C4.1 18.7 4.9 20 6.2 20H17.8C19.1 20 19.9 18.7 19.2 17.6L14 9.5V4.5" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M7.2 14H16.8L19.1 17.7C19.6 18.6 19 19.7 17.8 19.7H6.2C5 19.7 4.4 18.6 4.9 17.7L7.2 14Z" fill="currentColor" fill-opacity="0.4"/>',

  leaf:
    '<path d="M6 18C6 10.5 11.5 5 19 5C19 12.5 13.8 18 6 18Z" fill="currentColor" fill-opacity="0.25" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/>' +
    '<path d="M5 19L13.2 10.8" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',

  globe:
    '<circle cx="12" cy="12" r="8.2" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="2.1"/>' +
    '<ellipse cx="12" cy="12" rx="3.8" ry="8.2" stroke="currentColor" stroke-width="1.9"/>' +
    '<path d="M4.2 12H19.8" stroke="currentColor" stroke-width="1.9"/>',

  palette:
    '<path d="M12 4C7.3 4 3.8 7.4 3.8 11.8C3.8 16.2 7.2 19.6 11.4 19.6C12.7 19.6 13.5 18.8 13.5 17.7C13.5 16.8 12.9 16.1 13.5 15.3C14 14.7 15.1 14.7 16.2 14.7C18.6 14.7 20.2 13.2 20.2 10.9C20.2 7 16.6 4 12 4Z" fill="currentColor" fill-opacity="0.24" stroke="currentColor" stroke-width="2.1" stroke-linejoin="round"/>' +
    '<circle cx="8.3" cy="10.2" r="1.3" fill="currentColor"/>' +
    '<circle cx="12" cy="8.2" r="1.3" fill="currentColor"/>' +
    '<circle cx="15.8" cy="10.2" r="1.3" fill="currentColor"/>',

  book:
    '<path d="M12 6.8C10 5.3 7.2 5 4 5.6V17.8C7.2 17.2 10 17.5 12 19C14 17.5 16.8 17.2 20 17.8V5.6C16.8 5 14 5.3 12 6.8Z" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="2.1" stroke-linejoin="round"/>' +
    '<path d="M12 6.8V19" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',

  music:
    '<path d="M9.5 16.5V6.5L18.5 4.8V14.8" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<circle cx="7.4" cy="16.8" r="2.4" fill="currentColor"/>' +
    '<circle cx="16.4" cy="15.2" r="2.4" fill="currentColor"/>',

  language:
    '<path d="M12 4.5C7 4.5 3.5 7.5 3.5 11.4C3.5 13.3 4.4 15 5.8 16.2L4.8 19.6L8.6 18C9.7 18.3 10.8 18.4 12 18.4C17 18.4 20.5 15.4 20.5 11.4C20.5 7.5 17 4.5 12 4.5Z" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="2.1" stroke-linejoin="round"/>' +
    '<path d="M8.2 10.4H15.8M8.2 13.6H13.2" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
};

export function icon(name, className = '') {
  const wrapper = document.createElement('span');
  wrapper.className = className ? `uicon ${className}` : 'uicon';
  wrapper.setAttribute('aria-hidden', 'true');
  wrapper.innerHTML = SVG_OPEN + (ICON_MARKUP[name] || '') + SVG_CLOSE;
  return wrapper;
}

export function subjectIcon(name) {
  const resolved = SUBJECT_ICON_MARKUP[name] ? name : 'book';
  const wrapper = document.createElement('span');
  wrapper.className = 'sicon';
  wrapper.setAttribute('aria-hidden', 'true');
  wrapper.innerHTML = SVG_OPEN + SUBJECT_ICON_MARKUP[resolved] + SVG_CLOSE;
  return wrapper;
}

export function setLabelWithIcon(target, iconName, text) {
  if (!target) return;
  if (text) {
    target.replaceChildren(icon(iconName), ' ' + text);
  } else {
    target.replaceChildren(icon(iconName));
  }
}

export function hydrateIcons(root = document) {
  root.querySelectorAll('[data-icon]').forEach((placeholder) => {
    const iconName = placeholder.dataset.icon;
    if (!ICON_MARKUP[iconName]) return;
    if (placeholder.id || placeholder.className) {
      placeholder.replaceChildren(icon(iconName));
      placeholder.removeAttribute('data-icon');
    } else {
      placeholder.replaceWith(icon(iconName));
    }
  });
}
