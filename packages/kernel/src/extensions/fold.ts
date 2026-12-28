import { tCurrent as t } from '@nexnote/shared';
import { Extension } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, TextSelection, type EditorState } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';

export interface FoldHeadingDescriptor {
  blockId: string;
  kind: 'toggle' | 'heading';
  level: number;
  from: number;
  to: number;
  folded: boolean;
  actionLabel: string;
}
export const foldPluginKey = new PluginKey<{ folded: ReadonlySet<string> }>('nexnoteFold');

interface TopLevelBlock {
  node: ProseMirrorNode;
  from: number;
  to: number;
  level: number | null;
  blockId: string | null;
}

interface FoldEntry {
  blockId: string;
  kind: 'toggle' | 'heading';
  level: number;
  from: number;
  to: number;
  folded: boolean;
  /** Folded content only; the summary / heading remains visible. */
  hidden: { from: number; to: number } | null;
}

function foldIdOf(node: ProseMirrorNode): string | null {
  const value = node.attrs.blockId;
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function listTopLevelBlocks(doc: ProseMirrorNode): TopLevelBlock[] {
  const blocks: TopLevelBlock[] = [];
  doc.forEach((node, offset) => {
    const heading = node.type.name === 'heading';
    blocks.push({
      node,
      from: offset,
      to: offset + node.nodeSize,
      level: heading && typeof node.attrs.level === 'number' ? Number(node.attrs.level) : null,
      blockId: foldIdOf(node),
    });
  });
  return blocks;
}

/** Exclusive end of the heading section, following the outline's level rules. */
function sectionEndIndex(blocks: readonly TopLevelBlock[], headingIndex: number): number {
  const heading = blocks[headingIndex];
  if (!heading || heading.level == null) return headingIndex + 1;
  for (let i = headingIndex + 1; i < blocks.length; i++) {
    const next = blocks[i]!;
    if (next.level != null && next.level <= heading.level) return i;
  }
  return blocks.length;
}

function hasSectionContent(blocks: readonly TopLevelBlock[], headingIndex: number): boolean {
  const end = sectionEndIndex(blocks, headingIndex);
  for (let i = headingIndex + 1; i < end; i++) {
    const node = blocks[i]!.node;
    // A trailing empty paragraph is inserted for editing convenience and is
    // not section content. A visual atom or child heading still is.
    if (node.type.name !== 'paragraph' || node.childCount > 0) return true;
  }
  return false;
}

/**
 * All view-fold controls in document order. Ordinary top-level headings derive
 * their sections from the current H1-H6 structure; explicit toggles keep their
 * own subtree semantics. Fold state never changes either structure.
 */
function collectFoldEntries(doc: ProseMirrorNode, folded: ReadonlySet<string>): FoldEntry[] {
  const blocks = listTopLevelBlocks(doc);
  const entries: FoldEntry[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i]!;
    if (block.level == null || !block.blockId) continue;
    const end = sectionEndIndex(blocks, i);
    if (!hasSectionContent(blocks, i)) continue;
    entries.push({
      blockId: block.blockId,
      kind: 'heading',
      level: block.level,
      from: block.from,
      to: block.to,
      folded: folded.has(block.blockId),
      hidden: { from: block.to, to: blocks[end - 1]!.to },
    });
  }
  doc.descendants((node, pos) => {
    if (node.type.name !== 'toggle') return;
    const id = foldIdOf(node);
    if (!id) return;
    const summary = node.firstChild;
    entries.push({
      blockId: id,
      kind: 'toggle',
      level:
        summary?.type.name === 'heading' && typeof summary.attrs.level === 'number'
          ? Number(summary.attrs.level)
          : 0,
      from: pos,
      to: pos + node.nodeSize,
      folded: folded.has(id),
      hidden:
        node.childCount > 1 && summary
          ? { from: pos + 1 + summary.nodeSize, to: pos + node.nodeSize }
          : null,
    });
  });
  return entries.sort((a, b) => a.from - b.from);
}

function visibleFoldEntries(entries: readonly FoldEntry[], includeHidden: boolean): FoldEntry[] {
  if (includeHidden) return [...entries];
  const hiddenOwners = entries.filter((entry) => entry.folded && entry.hidden);
  return entries.filter(
    (entry) =>
      !hiddenOwners.some(
        (owner) =>
          entry !== owner && entry.from >= owner.hidden!.from && entry.from < owner.hidden!.to,
      ),
  );
}

function validFoldIds(doc: ProseMirrorNode, ids: ReadonlySet<string>): ReadonlySet<string> {
  const valid = new Set<string>();
  for (const entry of collectFoldEntries(doc, ids))
    if (ids.has(entry.blockId) && (entry.kind === 'toggle' || entry.hidden !== null))
      valid.add(entry.blockId);
  return valid;
}

interface OwnerRange {
  blockId: string;
  from: number;
  to: number;
}

function allHiddenRanges(doc: ProseMirrorNode, ids: ReadonlySet<string>): OwnerRange[] {
  return collectFoldEntries(doc, ids).flatMap((entry) =>
    entry.folded && entry.hidden
      ? [{ blockId: entry.blockId, from: entry.hidden.from, to: entry.hidden.to }]
      : [],
  );
}

function mergeHiddenRanges(
  ranges: readonly { from: number; to: number }[],
): Array<{ from: number; to: number }> {
  const sorted = [...ranges].sort((a, b) => a.from - b.from || a.to - b.to);
  const merged: Array<{ from: number; to: number }> = [];
  for (const range of sorted) {
    const previous = merged.at(-1);
    if (previous && range.from <= previous.to) previous.to = Math.max(previous.to, range.to);
    else merged.push({ from: range.from, to: range.to });
  }
  return merged;
}

function hidden(state: EditorState, ids = foldPluginKey.getState(state)?.folded) {
  return ids?.size ? mergeHiddenRanges(allHiddenRanges(state.doc, ids)) : [];
}

export function collectFoldHeadings(
  state: EditorState,
  includeHidden = false,
): FoldHeadingDescriptor[] {
  const folded = foldPluginKey.getState(state)?.folded ?? new Set<string>();
  return visibleFoldEntries(collectFoldEntries(state.doc, folded), includeHidden).map((entry) => ({
    blockId: entry.blockId,
    kind: entry.kind,
    level: entry.level,
    from: entry.from,
    to: entry.to,
    folded: entry.folded,
    actionLabel:
      entry.kind === 'heading'
        ? t(entry.folded ? 'heading.unfold' : 'heading.fold')
        : t(entry.folded ? 'blockMenu.unfoldSection' : 'blockMenu.foldSection'),
  }));
}
export function canFoldBlock(state: EditorState, id: string) {
  return collectFoldHeadings(state, true).some((x) => x.blockId === id);
}
export function isBlockFolded(state: EditorState, id: string) {
  return !!foldPluginKey.getState(state)?.folded.has(id);
}
export function toggleFoldActionLabel(state: EditorState, id: string) {
  return (
    collectFoldHeadings(state, true).find((x) => x.blockId === id)?.actionLabel ?? '普通块不可折叠'
  );
}
export function currentSectionBlockId(state: EditorState): string | null {
  const { $from } = state.selection;
  for (let d = $from.depth; d > 0; d--) {
    if ($from.node(d).type.name === 'toggle') return foldIdOf($from.node(d));
  }
  if ($from.nodeAfter?.type.name === 'toggle') return foldIdOf($from.nodeAfter);

  const blocks = listTopLevelBlocks(state.doc);
  const pos = state.selection.head;
  let bestIndex = -1;
  let bestLevel = -Infinity;
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i]!;
    if (block.level == null || !block.blockId) continue;
    if (!hasSectionContent(blocks, i)) continue;
    const end = sectionEndIndex(blocks, i);
    const sectionTo = blocks[end - 1]!.to;
    if (pos >= block.from && pos <= sectionTo && block.level >= bestLevel) {
      bestIndex = i;
      bestLevel = block.level;
    }
  }
  return bestIndex < 0 ? null : blocks[bestIndex]!.blockId;
}

export function setBlockFolds(view: EditorView, ids: ReadonlySet<string>) {
  const next = validFoldIds(view.state.doc, ids);
  const { state } = view;
  const tr = state.tr
    .setMeta(foldPluginKey, next)
    // TipTap's trailing-node appendTransaction runs even for metadata-only
    // dispatches; skip it so fold controls never change the document.
    .setMeta('skipTrailingNode', true)
    .setMeta('addToHistory', false)
    .setMeta('preventUpdate', true);
  const { from, to } = state.selection;
  if (from !== 0 || to !== state.doc.content.size) {
    const range = hidden(state, next).find((r) => from < r.to && to >= r.from);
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
  const concealedBy = allHiddenRanges(view.state.doc, ids).filter(
    (range) => pos >= range.from && pos < range.to,
  );
  if (!concealedBy.length) return;
  for (const range of concealedBy) ids.delete(range.blockId);
  setBlockFolds(view, ids);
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
  const crossed = (forward ? ranges : [...ranges].reverse()).find(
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
      const item = collectFoldHeadings(view.state, true).find(
        (h) => h.blockId === id && h.kind === 'toggle',
      );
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
          init: (): { folded: ReadonlySet<string> } => ({ folded: new Set<string>() }),
          apply(tr, prev) {
            const requested = tr.getMeta(foldPluginKey) as ReadonlySet<string> | undefined;
            if (!requested && (!tr.docChanged || !prev.folded.size)) return prev;
            const next = validFoldIds(tr.doc, requested ?? prev.folded);
            if (next.size === prev.folded.size && [...next].every((id) => prev.folded.has(id)))
              return prev;
            return { folded: next };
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
