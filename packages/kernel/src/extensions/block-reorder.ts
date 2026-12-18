import { closeHistory } from '@tiptap/pm/history';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { NodeSelection, Selection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';

export interface BlockDrag {
  doc: ProseMirrorNode;
  from: number;
}

interface BlockDrop {
  pos: number;
  y: number;
}

/** Resolve a vertical pointer position to a boundary between visible top-level blocks. */
function findBlockDrop(view: EditorView, y: number): BlockDrop | null {
  let before: BlockDrop | null = null;
  let after: BlockDrop | null = null;
  view.state.doc.forEach((node, pos) => {
    if (before || node.type.name === 'frontmatter') return;
    const dom = view.nodeDOM(pos);
    if (!(dom instanceof HTMLElement)) return;
    const rect = dom.getBoundingClientRect();
    if (rect.height === 0) return;
    if (y < (rect.top + rect.bottom) / 2) {
      const gap = after && after.y < rect.top ? (after.y + rect.top) / 2 : rect.top;
      before = { pos, y: gap };
    } else {
      after = { pos: pos + node.nodeSize, y: rect.bottom };
    }
  });
  return before ?? after;
}

/** Move an intact node in a single history event, retaining its attributes and children. */
export function moveTopLevelBlock(view: EditorView, from: number, pos: number): boolean {
  const { doc, tr } = view.state;
  const node = doc.nodeAt(from);
  if (!node) return false;
  const end = from + node.nodeSize;
  if (pos >= from && pos <= end) return false;
  tr.delete(from, end);
  const insert = tr.mapping.map(pos);
  tr.insert(insert, node);
  const selection = NodeSelection.isSelectable(node)
    ? NodeSelection.create(tr.doc, insert)
    : Selection.near(tr.doc.resolve(insert), 1);
  view.dispatch(closeHistory(tr.setSelection(selection)));
  return true;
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
    const hit = findBlockDrop(view, event.clientY);
    const size = drag.doc.nodeAt(drag.from)?.nodeSize ?? 0;
    if (!hit || (hit.pos >= drag.from && hit.pos <= drag.from + size)) return null;
    return hit;
  };

  const dragover = (event: DragEvent) => {
    const drag = getDrag();
    if (!drag) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const hit = target(event, drag);
    if (event.dataTransfer) event.dataTransfer.dropEffect = hit ? 'move' : 'none';
    indicator.hidden = !hit;
    if (!hit) return;
    const hostRect = host.getBoundingClientRect();
    const content = view.dom.getBoundingClientRect();
    indicator.style.left = `${content.left - hostRect.left}px`;
    indicator.style.width = `${content.width}px`;
    indicator.style.top = `${hit.y - hostRect.top}px`;
  };

  const drop = (event: DragEvent) => {
    const drag = getDrag();
    if (!drag) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const hit = target(event, drag);
    finishDrag();
    view.dragging = null;
    indicator.hidden = true;
    if (hit && moveTopLevelBlock(view, drag.from, hit.pos)) view.focus();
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
