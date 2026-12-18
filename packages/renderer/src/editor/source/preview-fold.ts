import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { Editor } from '@tiptap/core';
import type { EditorView } from '@codemirror/view';
import { t } from '../../lib/i18n';
import {
  observeSourceFolds,
  previewSourceFoldHover,
  sourceFoldState,
  toggleSourceHeadingFoldById,
} from './heading-fold';

const key = new PluginKey('previewFold');
/** Only the source owns fold state. Decorations are rebuilt after the debounced preview reparse. */
export function connectPreviewFolds(editor: Editor, source: EditorView) {
  function button(id: number, collapsed: boolean) {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'nexnote-preview-disclosure';
    el.dataset.foldId = String(id);
    el.title = t(collapsed ? 'heading.unfold' : 'heading.fold');
    el.setAttribute('aria-label', el.title);
    el.setAttribute('aria-expanded', String(!collapsed));
    el.onmousedown = (e) => e.preventDefault();
    el.onmouseenter = () => previewSourceFoldHover(source, id);
    el.onmouseleave = () => previewSourceFoldHover(source, null);
    el.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      const keyboard = e.detail === 0;
      const before = el.getBoundingClientRect().top;
      const scroll = el.closest('.overflow-auto');
      toggleSourceHeadingFoldById(source, id);
      const next = editor.view.dom.querySelector<HTMLElement>('[data-fold-id="' + id + '"]');
      if (next && scroll) scroll.scrollTop += next.getBoundingClientRect().top - before;
      if (keyboard) next?.focus({ preventScroll: true });
    };
    return el;
  }
  editor.registerPlugin(
    new Plugin({
      key,
      props: {
        decorations(state) {
          const model = sourceFoldState(source.state);
          if (!model) return null;
          const headings = model.headings.filter((h) => !h.quoted);
          const levels: number[] = [];
          state.doc.forEach((n) => {
            if (n.type.name === 'heading') levels.push(n.attrs.level);
          });
          // Different parsers or a pending re-render must not hide an unrelated block.
          if (
            levels.length !== headings.length ||
            levels.some((level, i) => level !== headings[i]?.level)
          )
            return null;
          let ordinal = 0,
            hiddenUntil = 0,
            highlightUntil = 0;
          const decorations: Decoration[] = [];
          state.doc.forEach((node, pos) => {
            if (node.type.name === 'heading') {
              const h = headings[ordinal++]!;
              if (h.from >= hiddenUntil) hiddenUntil = 0;
              if (h.from >= highlightUntil) highlightUntil = 0;
              if (!hiddenUntil && h.content) {
                const folded = model.folded.has(h.id);
                decorations.push(
                  Decoration.widget(pos + 1, () => button(h.id, folded), {
                    key: 'fold-' + h.id + '-' + folded,
                    side: -1,
                    stopEvent: () => true,
                  }),
                );
                if (folded) {
                  hiddenUntil = h.end;
                  return;
                }
                if (model.hovered === h.id) {
                  highlightUntil = h.end;
                  return;
                }
              }
            }
            if (hiddenUntil || highlightUntil)
              decorations.push(
                Decoration.node(
                  pos,
                  pos + node.nodeSize,
                  hiddenUntil
                    ? { class: 'nexnote-fold-hidden', 'aria-hidden': 'true' }
                    : { class: 'nexnote-section-highlight' },
                ),
              );
          });
          return DecorationSet.create(state.doc, decorations);
        },
      },
    }),
  );
  const dispose = observeSourceFolds(source, () => {
    if (!editor.isDestroyed) editor.view.dispatch(editor.state.tr.setMeta('addToHistory', false));
  });
  return () => {
    dispose();
    if (!editor.isDestroyed) editor.unregisterPlugin(key);
  };
}
