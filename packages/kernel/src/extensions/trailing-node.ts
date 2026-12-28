import { Extension } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';

/**
 * Selection-safe replacement for TipTap's trailingNode extension.
 *
 * Upstream runs appendTransaction for every dispatch, so merely moving the
 * selection can append an empty paragraph at the end of a document that ends
 * in a non-paragraph block. View-only actions (fold controls, find reveal,
 * outline navigation, focus changes) must never rewrite the document.
 */
export const SelectionSafeTrailingNode = Extension.create({
  name: 'nexnoteTrailingNode',
  addProseMirrorPlugins() {
    const pluginKey = new PluginKey<boolean>('nexnoteTrailingNode');
    const defaultNode =
      this.editor.schema.topNodeType.contentMatch.defaultType?.name ?? 'paragraph';
    const defaultType = this.editor.schema.nodes[defaultNode];
    const requiresTrailing =
      defaultType == null
        ? () => false
        : (doc: ProseMirrorNode) => doc.lastChild?.type !== defaultType;
    return [
      new Plugin<boolean>({
        key: pluginKey,
        appendTransaction(transactions, _oldState, state) {
          if (!transactions.some((transaction) => transaction.docChanged)) return;
          if (transactions.some((transaction) => transaction.getMeta('skipTrailingNode'))) return;
          if (!pluginKey.getState(state)) return;
          const type = state.schema.nodes[defaultNode];
          if (!type) return;
          return state.tr.insert(state.doc.content.size, type.create());
        },
        state: {
          init: (_, state) => requiresTrailing(state.doc),
          apply(transaction, value) {
            if (!transaction.docChanged) return value;
            if (transaction.getMeta('__uniqueIDTransaction')) return value;
            return requiresTrailing(transaction.doc);
          },
        },
      }),
    ];
  },
});
