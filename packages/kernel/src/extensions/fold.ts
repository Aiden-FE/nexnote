import { tCurrent as t } from '@nexnote/shared';
import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, TextSelection, type EditorState } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';

export interface FoldHeadingDescriptor {
  blockId: string;
  level: number;
  from: number;
  to: number;
  folded: boolean;
  actionLabel: string;
}
export const foldPluginKey = new PluginKey<{ folded: ReadonlySet<string> }>('nexnoteFold');
export function collectFoldHeadings(
  state: EditorState,
  includeHidden = false,
): FoldHeadingDescriptor[] {
  const result: FoldHeadingDescriptor[] = [];
  const ids = foldPluginKey.getState(state)?.folded;
  state.doc.descendants((node, from) => {
    if (node.type.name !== 'toggle' || !node.attrs.blockId) return;
    const blockId = String(node.attrs.blockId);
    const folded = !!ids?.has(blockId);
    result.push({
      blockId,
      level: Number(node.firstChild?.attrs.level ?? 0),
      from,
      to: from + node.nodeSize,
      folded,
      actionLabel: folded ? t('blockMenu.unfoldSection') : t('blockMenu.foldSection'),
    });
    return includeHidden || !folded;
  });
  return result;
}
export function canFoldBlock(state: EditorState, id: string) {
  return collectFoldHeadings(state, true).some((x) => x.blockId === id);
}
export function isBlockFolded(state: EditorState, id: string) {
  return !!foldPluginKey.getState(state)?.folded.has(id);
}
export function toggleFoldActionLabel(state: EditorState, id: string) {
  return canFoldBlock(state, id)
    ? isBlockFolded(state, id)
      ? t('blockMenu.unfoldSection')
      : t('blockMenu.foldSection')
    : '普通块不可折叠';
}
export function currentSectionBlockId(state: EditorState): string | null {
  const { $from } = state.selection;
  for (let d = $from.depth; d > 0; d--)
    if ($from.node(d).type.name === 'toggle') return $from.node(d).attrs.blockId;
  return $from.nodeAfter?.type.name === 'toggle' ? $from.nodeAfter.attrs.blockId : null;
}
function hidden(state: EditorState, ids = foldPluginKey.getState(state)?.folded) {
  const ranges: { from: number; to: number; id: string }[] = [];
  if (ids?.size)
    state.doc.descendants((node, pos) => {
      if (node.type.name !== 'toggle' || !ids.has(node.attrs.blockId)) return;
      if (node.childCount > 1)
        ranges.push({
          from: pos + 1 + node.firstChild!.nodeSize,
          to: pos + node.nodeSize,
          id: node.attrs.blockId,
        });
      return false;
    });
  return ranges;
}
export function setBlockFolds(view: EditorView, ids: ReadonlySet<string>) {
  const { state } = view;
  const tr = state.tr
    .setMeta(foldPluginKey, ids)
    .setMeta('addToHistory', false)
    .setMeta('preventUpdate', true);
  const { from, to } = state.selection;
  if (from !== 0 || to !== state.doc.content.size) {
    const range = hidden(state, ids).find((r) => from < r.to && to >= r.from);
    if (range) tr.setSelection(TextSelection.create(state.doc, range.from - 1));
  }
  view.dispatch(tr);
}
export function toggleBlockFold(view: EditorView, id: string) {
  if (!canFoldBlock(view.state, id)) return false;
  const ids = new Set(foldPluginKey.getState(view.state)?.folded);
  if (!ids.delete(id)) ids.add(id);
  setBlockFolds(view, ids);
  return true;
}
export function foldBlockSection(view: EditorView, id: string) {
  return isBlockFolded(view.state, id) || toggleBlockFold(view, id);
}
export function expandBlockSection(view: EditorView, id: string) {
  return isBlockFolded(view.state, id) ? toggleBlockFold(view, id) : canFoldBlock(view.state, id);
}
export function revealBlockFoldAt(view: EditorView, pos: number) {
  const ids = new Set(foldPluginKey.getState(view.state)?.folded);
  if (!ids.size) return;
  const size = ids.size;
  for (const item of collectFoldHeadings(view.state, true)) {
    if (
      item.folded &&
      pos >= item.from + 1 + view.state.doc.nodeAt(item.from)!.firstChild!.nodeSize &&
      pos < item.to
    )
      ids.delete(item.blockId);
  }
  if (size !== ids.size) setBlockFolds(view, ids);
}
export function clearBlockFolds(view: EditorView) {
  if (foldPluginKey.getState(view.state)?.folded.size) setBlockFolds(view, new Set());
}
export function expandAllBlockFolds(view: EditorView) {
  const count = foldPluginKey.getState(view.state)?.folded.size ?? 0;
  clearBlockFolds(view);
  return count;
}
export function clampMouseSelection(view: EditorView) {
  const { selection, doc } = view.state;
  if (selection.empty || (selection.from === 0 && selection.to === doc.content.size)) return;
  const forward = selection.anchor < selection.head;
  const ranges = hidden(view.state);
  const crossed = (forward ? ranges : ranges.reverse()).find(
    (r) => selection.from < r.to && selection.to > r.from,
  );
  if (!crossed) return;
  const target = forward ? crossed.from - 1 : TextSelection.near(doc.resolve(crossed.to), 1).head;
  view.dispatch(view.state.tr.setSelection(TextSelection.create(doc, selection.anchor, target)));
}
export function toggleSummaryAtDragTarget(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  const toggle = target.closest<HTMLElement>('[data-nexnote-toggle]');
  return toggle?.firstElementChild?.contains(target) ? toggle : null;
}

export const Fold = Extension.create({
  name: 'nexnoteFold',
  addProseMirrorPlugins() {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let target: HTMLElement | null = null;
    let line: HTMLDivElement | undefined;
    let dropAt: number | undefined;
    function reset() {
      clearTimeout(timer);
      target = null;
      dropAt = undefined;
      line?.remove();
    }
    function indicateDrop(view: EditorView, event: DragEvent, el: HTMLElement) {
      const id = el.dataset.blockid;
      const item = collectFoldHeadings(view.state).find((h) => h.blockId === id);
      const summary = el.firstElementChild;
      if (!item || !summary || !view.dragging) return;
      const rect = summary.getBoundingClientRect();
      const indent = parseFloat(getComputedStyle(document.documentElement).fontSize || '16') * 1.65;
      const inside = event.clientX >= rect.left + indent;
      const before = !inside && event.clientY < rect.top + rect.height / 2;
      dropAt = inside
        ? item.from + 1 + view.state.doc.nodeAt(item.from)!.firstChild!.nodeSize
        : before
          ? item.from
          : item.to;
      line ??= document.createElement('div');
      line.className = 'nexnote-toggle-drop';
      line.setAttribute('aria-hidden', 'true');
      const left = rect.left + (inside ? indent : 0);
      Object.assign(line.style, {
        left: left + 'px',
        width: Math.max(0, rect.right - left) + 'px',
        top: (inside ? rect.bottom : before ? rect.top : el.getBoundingClientRect().bottom) + 'px',
      });
      if (!line.isConnected) document.body.append(line);
    }
    return [
      new Plugin({
        key: foldPluginKey,
        state: {
          init: () => ({ folded: new Set<string>() }),
          apply(tr, prev) {
            const requested = tr.getMeta(foldPluginKey) as ReadonlySet<string> | undefined;
            if (!requested && (!tr.docChanged || !prev.folded.size)) return prev;
            const ids = requested ?? prev.folded,
              folded = new Set<string>();
            if (ids.size)
              tr.doc.descendants((n) => {
                if (n.type.name === 'toggle' && ids.has(n.attrs.blockId))
                  folded.add(n.attrs.blockId);
              });
            return { folded };
          },
        },
        props: {
          decorations(state) {
            const decorations: Decoration[] = [];
            for (const r of hidden(state)) {
              state.doc.nodesBetween(r.from, r.to - 1, (node, pos) => {
                if (pos < r.from) return true;
                decorations.push(
                  Decoration.node(pos, pos + node.nodeSize, {
                    class: 'nexnote-fold-hidden',
                    'aria-hidden': 'true',
                  }),
                );
                return false;
              });
            }
            return DecorationSet.create(state.doc, decorations);
          },
          handleKeyDown(view, event) {
            if (
              event.altKey ||
              event.ctrlKey ||
              event.metaKey ||
              !['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft'].includes(event.key)
            )
              return false;
            const { selection, doc } = view.state;
            const forward = event.key === 'ArrowDown' || event.key === 'ArrowRight';
            const vertical = event.key === 'ArrowDown' || event.key === 'ArrowUp';
            for (const r of hidden(view.state)) {
              if (
                forward
                  ? selection.head !== r.from - 1 &&
                    !(vertical && selection.$head.end() === r.from - 1)
                  : selection.head !== r.to + 1 &&
                    !(vertical && selection.$head.start() === r.to + 1)
              )
                continue;
              if (event.shiftKey) return true;
              const next = forward ? TextSelection.near(doc.resolve(r.to), 1).head : r.from - 1;
              if (next >= r.from && next < r.to) return true;
              view.dispatch(
                view.state.tr.setSelection(TextSelection.create(doc, next)).scrollIntoView(),
              );
              return true;
            }
            return false;
          },
          handleDrop(view, _event, slice, moved) {
            const pos = dropAt;
            const el = target;
            reset();
            if (pos == null || !el || !moved || slice.openStart || slice.openEnd) return false;
            const { selection, doc, tr } = view.state;
            if (!doc.slice(selection.from, selection.to).content.eq(slice.content)) return false;
            if (pos >= selection.from && pos <= selection.to) return true;
            const dest = doc.resolve(pos);
            if (!dest.parent.canReplace(dest.index(), dest.index(), slice.content)) return false;
            tr.deleteSelection();
            const insertAt = tr.mapping.map(pos);
            tr.insert(insertAt, slice.content);
            if (dest.parent.type.name === 'toggle') {
              const ids = new Set(foldPluginKey.getState(view.state)?.folded);
              ids.delete(dest.parent.attrs.blockId);
              tr.setMeta(foldPluginKey, ids);
            }
            view.dispatch(tr.scrollIntoView());
            return true;
          },
          handleDOMEvents: {
            mouseup(view) {
              clampMouseSelection(view);
              return false;
            },
            dragover(view, event) {
              const el = toggleSummaryAtDragTarget(event.target);
              if (!el) {
                reset();
                return false;
              }
              if (el === target) {
                indicateDrop(view, event, el);
                return false;
              }
              reset();
              target = el;
              indicateDrop(view, event, el);
              const id = el.dataset.blockid;
              if (id && isBlockFolded(view.state, id))
                timer = setTimeout(() => {
                  if (!view.isDestroyed && target === el) expandBlockSection(view, id);
                }, 480);
              return false;
            },
            dragleave(_view, event) {
              if (!target?.contains(event.relatedTarget as Node | null)) reset();
              return false;
            },
            dragend() {
              reset();
              return false;
            },
          },
        },
        view() {
          return { destroy: reset };
        },
      }),
    ];
  },
});
