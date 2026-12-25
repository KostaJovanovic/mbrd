// Item shapes and the board reset for state tests. Kept out of helpers.js,
// which deliberately knows nothing of state.ts.

import { loadBoard } from '../web/assets/js/state.ts';

/** An empty board, through the same door opening a .mbrd goes through. */
export const fresh = (items = []) => loadBoard({ title: 'T', items });

export const note = (props = {}) => ({ type: 'note', w: 100, h: 100, meta: { text: 'n' }, ...props });
export const photo = (props = {}) => ({ type: 'image', w: 200, h: 200, ...props });
export const clip = (props = {}) => ({ type: 'video', w: 288, h: 162, ...props });
export const model = (props = {}) => ({ type: 'model', w: 240, h: 240, name: 'part.stl', ...props });
export const fence = (props = {}) => ({ type: 'fence', w: 800, h: 600, name: 'F', ...props });
export const sticker = (props = {}) => ({ type: 'sticker', w: 96, h: 96, name: 'Star', meta: { shape: 's-star', tint: 2 }, ...props });
