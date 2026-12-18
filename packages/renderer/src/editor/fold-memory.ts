import type { Editor } from '@tiptap/core';
import type { EditorView } from '@codemirror/view';
import { foldPluginKey, setBlockFolds } from '@nexnote/kernel';
import { observeSourceFolds, sourceFoldState, restoreSourceFolds } from './source/heading-fold';

function read(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
}
function save(key: string, ids: unknown[] | null) {
  try {
    if (ids) localStorage.setItem(key, JSON.stringify(ids));
    else localStorage.removeItem(key);
  } catch {
    /* Local storage may be disabled or full. */
  }
}

export function rememberBlockFolds(editor: Editor, documentKey: string) {
  const key = 'nexnote:folds:block:' + documentKey;
  const ids = read(key);
  if (Array.isArray(ids))
    setBlockFolds(editor.view, new Set(ids.filter((id) => typeof id === 'string')));
  let previous = foldPluginKey.getState(editor.state)?.folded;
  const persist = () => {
    const next = foldPluginKey.getState(editor.state)?.folded;
    if (!next || previous === next) return;
    previous = next;
    save(key, next.size ? [...next] : null);
  };
  editor.on('transaction', persist);
  return () => {
    editor.off('transaction', persist);
  };
}

// Source identities are transient. Restore by ordinal only against an identical source snapshot.
// Keep neither document text nor excerpts in preferences.
function fingerprint(view: EditorView) {
  let a = 2166136261,
    b = 5381;
  for (const part of view.state.doc.iter()) {
    for (let i = 0; i < part.length; i++) {
      const c = part.charCodeAt(i);
      a = Math.imul(a ^ c, 16777619);
      b = Math.imul(b, 33) ^ c;
    }
  }
  return [view.state.doc.length, a, b].join('-');
}
export function rememberSourceFolds(
  view: EditorView,
  documentKey: string,
  suspendScroll: () => void,
) {
  const key = 'nexnote:folds:markdown:' + documentKey;
  let model = sourceFoldState(view.state);
  if (!model) return () => {};
  const saved = read(key);
  if (Array.isArray(saved) && saved[0] === fingerprint(view)) {
    const ids = new Set<number>();
    for (const index of saved.slice(1)) {
      const h = model.headings[index];
      if (h?.content && !h.quoted) ids.add(h.id);
    }
    restoreSourceFolds(view, ids);
    model = sourceFoldState(view.state);
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  function persist() {
    clearTimeout(timer);
    if (!model?.folded.size) return save(key, null);
    const indices = model.headings.flatMap((h, index) => (model?.folded.has(h.id) ? [index] : []));
    save(key, [fingerprint(view), ...indices]);
  }
  const unsubscribe = observeSourceFolds(view, () => {
    const next = sourceFoldState(view.state);
    if (!next || next.folded === model?.folded) return;
    if (next.headings === model?.headings) suspendScroll();
    const changed = next.folded.size || model?.folded.size;
    model = next;
    if (changed) {
      clearTimeout(timer);
      timer = setTimeout(persist, 250);
    }
  });
  return () => {
    unsubscribe();
    if (timer) persist();
  };
}
