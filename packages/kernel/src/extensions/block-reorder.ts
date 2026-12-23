import { closeHistory } from '@tiptap/pm/history';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { NodeSelection, Selection, type Transaction } from '@tiptap/pm/state';
import { revealBlockFoldAt, toggleSummaryAtDragTarget } from './fold';
import type { EditorView } from '@tiptap/pm/view';

export interface BlockDrag {
  view: EditorView;
  doc: ProseMirrorNode;
  from: number;
}

interface BlockDrop {
  pos: number;
  y: number;
  bounds?: DOMRect;
}

export function isListItem(node: ProseMirrorNode | null): boolean {
  return node?.type.name === 'listItem' || node?.type.name === 'taskItem';
}

function findListItemDrop(view: EditorView, drag: BlockDrag, event: DragEvent): BlockDrop | null {
  const source = drag.doc.resolve(drag.from);
  if (source.parent.childCount < 2) return null;
  const list = view.nodeDOM(source.before());
  if (!(list instanceof HTMLElement)) return null;
  const bounds = list.getBoundingClientRect();
  const { clientX: x, clientY: y } = event;
  const gutter =
    Number.parseFloat(getComputedStyle(list.ownerDocument.documentElement).fontSize) * 2;
  if (y < bounds.top || y > bounds.bottom || x < bounds.left - gutter || x > bounds.right)
    return null;
  // A nested list is its own sorting context.
  const overList = event.target instanceof Element ? event.target.closest('ul,ol') : null;
  if (overList && overList !== list) return null;
  let before: BlockDrop | null = null;
  let after: BlockDrop | null = null;
  source.parent.forEach((item, offset) => {
    const pos = source.start() + offset;
    const row = view.nodeDOM(pos);
    if (!(row instanceof HTMLElement) || before) return;
    const rect = row.getBoundingClientRect();
    if (y < (rect.top + rect.bottom) / 2) before = { pos, y: rect.top, bounds };
    else after = { pos: pos + item.nodeSize, y: rect.bottom, bounds };
  });
  return before ?? after;
}

/** Resolve a vertical pointer position to a boundary between visible top-level blocks. */
function findBlockDrop(view: EditorView, y: number): BlockDrop | null {
  let before: BlockDrop | null = null;
  let overFrontmatter = false;
  let after: BlockDrop | null = null;
  view.state.doc.forEach((node, pos) => {
    if (before || overFrontmatter) return;
    const dom = view.nodeDOM(pos);
    if (!(dom instanceof HTMLElement)) return;
    const rect = dom.getBoundingClientRect();
    if (node.type.name === 'frontmatter') {
      overFrontmatter = y < rect.bottom;
      return;
    }
    if (rect.height === 0) {
      if (after && dom.classList.contains('nexnote-fold-hidden')) after.pos = pos + node.nodeSize;
      return;
    }
    if (y < (rect.top + rect.bottom) / 2) {
      const gap = after && after.y < rect.top ? (after.y + rect.top) / 2 : rect.top;
      before = { pos, y: gap };
    } else {
      after = { pos: pos + node.nodeSize, y: rect.bottom };
    }
  });
  return overFrontmatter ? null : (before ?? after);
}

/** Move an intact block and return its position in the updated transaction. */
export function moveBlockNode(tr: Transaction, from: number, pos: number): number | null {
  const node = tr.doc.nodeAt(from);
  if (!node) return null;
  const end = from + node.nodeSize;
  if (pos >= from && pos <= end) return null;

  const dest = tr.doc.resolve(pos);
  if (isListItem(node)) {
    const source = tr.doc.resolve(from);
    if (source.parent !== dest.parent || source.start() !== dest.start()) return null;
  }
  const index = dest.index();
  if (dest.parent.type.name === 'toggle' && index === 0) return null;
  if (!dest.parent.canReplaceWith(index, index, node.type)) return null;
  tr.delete(from, end);
  const insert = tr.mapping.map(pos);
  tr.insert(insert, node);
  return insert;
}

export function bindBlockDrop(
  view: EditorView,
  host: HTMLElement,
  getDrag: () => BlockDrag | null,
  finishDrag: () => void,
): () => void {
  const indicator = host.ownerDocument.createElement('div');
  indicator.className = 'nexnote-block-drop-indicator';
  indicator.dataset.blockDropIndicator = '';
  indicator.setAttribute('aria-hidden', 'true');
  indicator.hidden = true;
  host.append(indicator);

  const target = (event: DragEvent, drag: BlockDrag): BlockDrop | null => {
    if (!view.editable || drag.doc !== view.state.doc) return null;
    const hit = isListItem(drag.doc.nodeAt(drag.from))
      ? findListItemDrop(view, drag, event)
      : findBlockDrop(view, event.clientY);
    const size = drag.doc.nodeAt(drag.from)?.nodeSize ?? 0;
    if (!hit || (hit.pos >= drag.from && hit.pos <= drag.from + size)) return null;
    return hit;
  };

  const dragover = (event: DragEvent) => {
    const drag = getDrag();
    if (!drag) return;
    if (!isListItem(drag.doc.nodeAt(drag.from)) && toggleSummaryAtDragTarget(event.target)) {
      indicator.hidden = true;
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    const hit = target(event, drag);
    if (event.dataTransfer) event.dataTransfer.dropEffect = hit ? 'move' : 'none';
    indicator.hidden = !hit;
    if (!hit) return;
    const hostRect = host.getBoundingClientRect();
    const content = hit.bounds ?? view.dom.getBoundingClientRect();
    indicator.style.left = `${content.left - hostRect.left}px`;
    indicator.style.width = `${content.width}px`;
    indicator.style.top = `${hit.y - hostRect.top}px`;
  };

  const drop = (event: DragEvent) => {
    const drag = getDrag();
    if (!drag) return;
    if (!isListItem(drag.doc.nodeAt(drag.from)) && toggleSummaryAtDragTarget(event.target)) {
      indicator.hidden = true;
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    const hit = target(event, drag);
    finishDrag();
    indicator.hidden = true;
    if (!hit) return;
    const tr = view.state.tr;
    const insert = moveBlockNode(tr, drag.from, hit.pos);
    if (insert === null) return;
    const moved = tr.doc.nodeAt(insert);
    const selection =
      moved && NodeSelection.isSelectable(moved)
        ? NodeSelection.create(tr.doc, insert)
        : Selection.near(tr.doc.resolve(insert), 1);
    view.dispatch(closeHistory(tr.setSelection(selection)));
    // Keep the moved block visible if the destination belongs to a collapsed section.
    revealBlockFoldAt(view, insert);
    view.focus();
  };

  const hideIndicator = () => {
    indicator.hidden = true;
  };
  const dragleave = (event: DragEvent) => {
    if (!(event.relatedTarget instanceof Node && host.contains(event.relatedTarget)))
      hideIndicator();
  };
  host.addEventListener('dragover', dragover, true);
  host.addEventListener('drop', drop, true);
  host.addEventListener('dragleave', dragleave);
  host.ownerDocument.addEventListener('dragend', hideIndicator);
  return () => {
    host.removeEventListener('dragover', dragover, true);
    host.removeEventListener('drop', drop, true);
    host.removeEventListener('dragleave', dragleave);
    host.ownerDocument.removeEventListener('dragend', hideIndicator);
    indicator.remove();
  };
}
