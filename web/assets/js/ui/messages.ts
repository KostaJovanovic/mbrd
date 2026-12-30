// What people write to each other, for the comments and the chat: a list of
// messages and the field to write the next in. All of it is somebody else's
// text, so it goes in as text and never as markup.

import { icon, selectContents, whenLabel } from '../util.ts';
import { MAX_WORDS } from '../comment-model.ts';
import { circle, justDismissed, openAnchored } from './menu.ts';

export type Message = {
  id: string, name: string, color: string, at: number, text: string,
  /** Only on those this person may delete. */
  remove?: () => void,
};

const LINK = /https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]}']/g;

/** Text with its addresses pressable. */
function put(el: HTMLElement, text: string) {
  let from = 0;
  for (const m of text.matchAll(LINK)) {
    const a = document.createElement('a');
    a.href = a.textContent = m[0];
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    el.append(text.slice(from, m.index), a);
    from = m.index + m[0].length;
  }
  el.append(text.slice(from));
}

function row(m: Message): HTMLElement {
  const line = document.createElement('li'), body = document.createElement('div'), head = document.createElement('div');
  const name = document.createElement('b'), when = document.createElement('time'), text = document.createElement('p');
  line.className = 'msg';
  name.textContent = m.name;
  when.textContent = whenLabel(m.at);
  when.dateTime = new Date(m.at || 0).toISOString();
  put(text, m.text);
  head.append(name, when);
  body.append(head, text);
  line.append(circle({ name: m.name, color: m.color }), body);
  if (m.remove) {
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'msg-more';
    more.setAttribute('aria-label', `More about this message from ${m.name}`);
    more.append(icon('i-more'));
    more.addEventListener('click', () => {
      if (justDismissed(more)) return;
      openAnchored(more.getBoundingClientRect(), [
        { label: 'Select text', icon: 'i-select-all', action: () => selectContents(text) },
        { label: 'Delete', icon: 'i-delete', danger: true, action: () => m.remove?.() },
      ], { label: 'This message', owner: more });
    });
    line.append(more);
  }
  return line;
}

/** A list that adds and takes away rows and leaves the rest as they are, so a
 *  selection in it, and where it is scrolled to, stay. */
export function messageList() {
  const el = document.createElement('ol'), rows = new Map<string, { key: string, line: HTMLElement }>();
  el.className = 'msgs';
  return {
    el,
    paint(list: readonly Message[]) {
      const end = el.scrollTop + el.clientHeight >= el.scrollHeight - 24;
      const ids = new Set(list.map(m => m.id));
      for (const [id, { line }] of rows) if (!ids.has(id)) { line.remove(); rows.delete(id); }
      let before: Element | null = null;
      for (const m of list) {
        const key = [m.name, m.color, m.text, whenLabel(m.at), !!m.remove].join('\n');
        let had = rows.get(m.id);
        if (had?.key !== key) {
          const line = row(m);
          had?.line.replaceWith(line);
          rows.set(m.id, had = { key, line });
        }
        if (had.line.previousElementSibling !== before || !had.line.isConnected) { if (before) before.after(had.line); else el.prepend(had.line); }
        before = had.line;
      }
      // Whoever reads further up is not taken from it.
      if (end) el.scrollTop = el.scrollHeight;
    },
  };
}

/** The field. `send` answers false when it could not go, and the words stay. */
export function messageField(placeholder: string, send: (text: string) => boolean) {
  const el = document.createElement('form'), field = document.createElement('textarea'), go = document.createElement('button');
  el.className = 'msg-field';
  field.rows = 1;
  field.maxLength = MAX_WORDS;
  field.placeholder = placeholder;
  field.setAttribute('aria-label', placeholder);
  field.enterKeyHint = 'send';
  go.type = 'submit';
  go.setAttribute('aria-label', 'Send');
  go.append(icon('i-arrow-up'));
  el.append(field, go);
  const fit = () => {
    go.hidden = !field.value.trim();
    field.style.height = 'auto';
    field.style.height = `${field.scrollHeight}px`;
  };
  const submit = () => {
    if (!field.value.trim() || !send(field.value)) return;
    field.value = '';
    fit();
  };
  go.hidden = true;
  field.addEventListener('input', fit);
  field.addEventListener('keydown', e => {
    // Not the Enter that ends a word being composed.
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); }
  });
  el.addEventListener('submit', e => { e.preventDefault(); submit(); });
  return {
    el, focus: () => field.focus({ preventScroll: true }), text: () => field.value.trim(),
    ask(words: string) { field.placeholder = words; field.setAttribute('aria-label', words); },
    clear() { field.value = ''; fit(); },
  };
}

/** Keeps a panel along the foot of a phone above its keyboard (--keys in talk.css). */
export function overKeys(el: HTMLElement) {
  const view = globalThis.visualViewport;
  if (!view) return;
  const fit = () => el.style.setProperty('--keys', `${Math.max(0, Math.round(innerHeight - view.height - view.offsetTop))}px`);
  view.addEventListener('resize', fit);
  view.addEventListener('scroll', fit);
}
