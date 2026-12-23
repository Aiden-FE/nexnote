import type { EditorView } from '@tiptap/pm/view';
import { tCurrent } from '@nexnote/shared';
import { isListItem, type BlockDrag } from './block-reorder';

/** The list-item handle is separate so the block handle can still move the entire list. */
export function mountListItemDragHandle(
  view: EditorView,
  host: HTMLElement,
  start: (drag: BlockDrag) => void,
  finish: () => void,
): () => void {
  const handle = host.ownerDocument.createElement('div');
  handle.className = 'nexnote-drag-handle nexnote-list-item-drag-handle';
  handle.dataset.listItemDragHandle = '';
  handle.draggable = true;
  handle.hidden = true;
  handle.title = tCurrent('editor.dragListItem');
  handle.setAttribute('aria-label', handle.title);
  const icon = host.ownerDocument.createElement('span');
  icon.className = 'nexnote-drag-handle__icon';
  icon.textContent = '⠿';
  handle.append(icon);
  host.append(handle);

  let row: HTMLElement | null = null;
  let dragging = false;
  function hide() {
    handle.hidden = true;
    row = null;
  }
  function hover(event: MouseEvent) {
    if (dragging || handle.contains(event.target as Node)) return;
    const candidate = event.target instanceof Element ? event.target.closest('li') : null;
    if (!(candidate instanceof HTMLElement) || !view.editable || !view.dom.contains(candidate)) {
      const rect = row?.getBoundingClientRect();
      const handleRect = handle.getBoundingClientRect();
      if (
        rect &&
        event.clientY >= handleRect.top &&
        event.clientY <= handleRect.bottom &&
        event.clientX >= handleRect.left &&
        event.clientX <= rect.left + handleRect.width
      )
        return;
      hide();
      return;
    }
    const text = candidate.querySelector('p');
    if (!text) return hide();
    const bounds = text.getBoundingClientRect();
    const listBounds = candidate.parentElement?.getBoundingClientRect() ?? bounds;
    const hostBounds = host.getBoundingClientRect();
    row = candidate;
    handle.hidden = false;
    handle.style.left = `${listBounds.left - hostBounds.left}px`;
    handle.style.top = `${bounds.top - hostBounds.top}px`;
  }
  function dragStart(event: DragEvent) {
    if (!row || !view.editable || !event.dataTransfer) return event.preventDefault();
    const { doc } = view.state;
    if (!view.dom.contains(row)) return event.preventDefault();
    const pos = doc.resolve(view.posAtDOM(row, 0));
    if (!isListItem(pos.parent) || pos.node(-1).childCount < 2) return event.preventDefault();
    dragging = true;
    // A private data type keeps this move from becoming a text drop into another editor.
    event.dataTransfer.setData('application/x-nexnote-list-item', '');
    event.dataTransfer.effectAllowed = 'move';
    start({ view, doc, from: pos.before() });
  }
  function dragEnd() {
    dragging = false;
    hide();
    finish();
  }
  host.addEventListener('mousemove', hover);
  host.addEventListener('mouseleave', hide);
  handle.addEventListener('dragstart', dragStart);
  handle.addEventListener('dragend', dragEnd);
  return () => {
    host.removeEventListener('mousemove', hover);
    host.removeEventListener('mouseleave', hide);
    handle.remove();
  };
}
