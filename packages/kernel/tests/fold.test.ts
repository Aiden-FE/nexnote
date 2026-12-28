// @vitest-environment happy-dom
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import { afterEach, expect, it } from 'vitest';
import { createEditor } from '../src/editor';
import {
  collectFoldHeadings,
  expandAllBlockFolds,
  revealBlockFoldAt,
} from '../src/extensions/fold';
const editors: ReturnType<typeof createEditor>[] = [];
function make(md: string) {
  const root = document.createElement('div');
  document.body.append(root);
  const k = createEditor(root, { initialMarkdown: md, dragHandle: false, slashMenu: false });
  editors.push(k);
  return k;
}
afterEach(() => {
  for (const k of editors.splice(0)) k.destroy();
  document.body.replaceChildren();
});
const doc = '## **项目** ^a\n\n正文 ^b\n\n### 技术 ^c\n\n~~~\n</details>\n~~~\n\n## 后续 ^d';
it('folds ordinary top-level heading sections by level without rewriting Markdown', () => {
  const k = make(doc);
  const before = k.getMarkdown();
  expect(k.canFoldBlock('a')).toBe(true);
  expect(k.canFoldBlock('c')).toBe(true);
  expect(k.canFoldBlock('d')).toBe(false);

  expect(k.toggleBlockFold('a')).toBe(true);
  expect(k.isBlockFolded('a')).toBe(true);
  expect(document.querySelectorAll('.nexnote-fold-hidden')).toHaveLength(3);
  expect(k.getMarkdown()).toBe(before);
  expect(k.hasPendingSave()).toBe(false);

  expect(k.toggleBlockFold('c')).toBe(true);
  k.toggleBlockFold('a');
  expect(k.isBlockFolded('a')).toBe(false);
  expect(k.isBlockFolded('c')).toBe(true);
  expect(k.getMarkdown()).toBe(before);
});

it('keeps explicit toggle sections foldable alongside ordinary headings', () => {
  const k = make(doc);
  expect(k.convertBlock('toggle-section', 0, 5)).toBe(true);
  const root = k.editor.state.doc.firstChild!;
  expect(root.childCount).toBe(4);
  expect(k.toggleBlockFold('a')).toBe(true);
  expect(document.querySelectorAll('.nexnote-fold-hidden')).toHaveLength(3);
  expect(k.getMarkdown()).toContain('正文');
  expect(k.convertBlock('h2', 0, root.nodeSize)).toBe(true);
  expect(k.editor.state.doc.firstChild!.type.name).toBe('heading');
  expect(k.editor.state.doc.childCount).toBeGreaterThanOrEqual(5);
});
it('round trips nested titles, formatting, ids and fenced closing tags, without serializing view state', () => {
  const k = make(doc);
  k.convertBlock('toggle-section', 0, 5);
  const parent = k.editor.state.doc.firstChild!;
  const child = 1 + parent.child(0).nodeSize + parent.child(1).nodeSize;
  expect(k.convertBlock('toggle-section', child, child + 4)).toBe(true);
  const md = k.getMarkdown();
  expect(md).toContain('<details data-nexnote-id="a">');
  expect(md).toContain('**项目**');
  k.toggleBlockFold('c');
  k.toggleBlockFold('a');
  expect(k.getMarkdown()).toBe(md);
  expect(collectFoldHeadings(k.editor.state)).toHaveLength(1);
  k.toggleBlockFold('a');
  expect(k.isBlockFolded('c')).toBe(true);
  k.toggleBlockFold('a');
  revealBlockFoldAt(k.editor.view, child + 7);
  expect(expandAllBlockFolds(k.editor.view)).toBe(0);
  const reopened = make(md);
  expect(reopened.editor.state.doc.firstChild!.type.name).toBe('toggle');
  expect(reopened.editor.state.doc.firstChild!.child(2).lastChild!.textContent).toBe('</details>');
  expect(reopened.getMarkdown().trim()).toBe(md.trim());
});
it('moves, copies, deletes and undoes a complete hidden subtree', () => {
  const k = make(doc);
  k.convertBlock('toggle-section', 0, 5);
  k.toggleBlockFold('a');
  expect(k.getBlockMarkdown(0, k.editor.state.doc.firstChild!.nodeSize)).toContain('正文');
  expect(k.moveBlock('a', 'd', 'after')).toBe(true);
  expect(k.editor.state.doc.firstChild!.textContent).toBe('后续');
  expect(k.deleteBlockById('a')).toBe(true);
  expect(k.editor.state.doc.textContent).not.toContain('正文');
  k.undo();
  expect(k.editor.state.doc.textContent).toContain('正文');
});

it('enters children, exits empty rows and outdents without losing text', () => {
  const k = make('Example ^a');
  k.convertBlock('toggle0', 0, 9);
  const press = (key: string) =>
    k.editor.view.dom.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
    );
  press('Enter');
  expect(k.editor.state.selection.$from.depth).toBe(2);
  expect(k.editor.state.selection.$from.index(-1)).toBe(1);
  k.editor.commands.insertContent('body');
  press('Enter');
  press('Enter');
  expect(k.editor.state.selection.$from.depth).toBe(1);
  k.editor.commands.insertContent('outside');
  press('Tab');
  expect(k.editor.state.selection.$from.depth).toBe(2);
  k.editor.view.dom.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }),
  );
  expect(k.editor.state.selection.$from.depth).toBe(1);
  expect(k.editor.state.doc.firstChild!.textContent).toBe('Examplebody');
});
it('maps > and quote input rules without changing source Markdown syntax', () => {
  for (const [trigger, expected] of [
    ['>', 'toggle'],
    ['"', 'blockquote'],
  ] as const) {
    const k = make('');
    const view = k.editor.view;
    k.editor.commands.insertContent(trigger);
    const pos = view.state.selection.from;
    view.someProp('handleTextInput', (f) =>
      f(view, pos, pos, ' ', () => view.state.tr.insertText(' ')),
    );
    expect(view.state.doc.firstChild!.type.name).toBe(expected);
  }
});

it('keeps an empty toggle independent, enters a sibling when collapsed and unwraps safely', () => {
  const k = make('Title ^title\n\nNext ^next');
  const view = k.editor.view;
  k.convertBlock('toggle6', 0, 7);
  expect(view.state.doc.firstChild!.childCount).toBe(1);
  view.dom.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }),
  );
  expect(k.isBlockFolded('title')).toBe(true);
  view.dom.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
  );
  expect(view.state.selection.$from.depth).toBe(1);
  expect(view.state.doc.child(2).textContent).toBe('Next');
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 2)));
  view.dom.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }),
  );
  expect(view.state.doc.firstChild!.attrs.level).toBe(6);
  expect(view.state.doc.firstChild!.textContent).toBe('Title');
});
it('drops an entire block inside the chosen toggle, without a duplicate', () => {
  const k = make('Target ^a\n\nMove me ^b');
  k.convertBlock('toggle0', 0, 8);
  k.toggleBlockFold('a');
  const view = k.editor.view;
  const from = view.state.doc.firstChild!.nodeSize;
  view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, from)));
  const slice = view.state.selection.content();
  view.dragging = { slice, move: true };
  const event = new DragEvent('dragover', { clientX: 100, bubbles: true });
  const target = view.dom.querySelector('.nexnote-toggle > :first-child')!;
  Object.defineProperty(event, 'clientX', { value: 100 });
  Object.defineProperty(event, 'target', { value: target });
  view.someProp('handleDOMEvents', (handlers) => handlers.dragover?.(view, event));
  expect(document.querySelector('.nexnote-toggle-drop')).not.toBeNull();
  view.someProp('handleDrop', (drop) => drop(view, event, slice, true));
  expect(k.isBlockFolded('a')).toBe(false);
  expect(view.state.doc.firstChild!.child(1).textContent).toBe('Move me');
  expect(view.state.doc.textContent).toBe('TargetMove me');
  expect(document.querySelector('.nexnote-toggle-drop')).toBeNull();
});
it('keeps full selections while skipping hidden blocks in keyboard navigation', () => {
  const k = make('## Title ^a\n\nBody ^b\n\n## Next ^c');
  k.convertBlock('toggle-section', 0, 7);
  k.toggleBlockFold('a');
  const { view } = k.editor;
  view.dom.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }),
  );
  expect(view.state.selection.$from.parent.textContent).toBe('Next');
  k.editor.commands.selectAll();
  const { from, to } = view.state.selection;
  expect(view.state.doc.textBetween(from, to)).toContain('Body');
});
it('does not add a trailing paragraph for fold or selection-only transactions', () => {
  const k = make('## 标题 ^h\n\n正文 ^body\n\n## 末项 ^tail');
  const before = k.getMarkdown();
  const blocks = k.editor.state.doc.childCount;
  const pos = k.editor.state.doc.firstChild!.nodeSize + 2;
  k.editor.view.dispatch(
    k.editor.view.state.tr.setSelection(TextSelection.create(k.editor.state.doc, pos)),
  );
  expect(k.editor.state.doc.childCount).toBe(blocks);
  expect(k.getMarkdown()).toBe(before);
  expect(k.canFoldBlock('h')).toBe(true);
  expect(k.toggleBlockFold('h')).toBe(true);
  expect(k.editor.state.doc.childCount).toBe(blocks);
  expect(k.getMarkdown()).toBe(before);
});
it('still inserts the editable trailing paragraph after a real document edit', () => {
  const k = make('## 标题 ^h');
  const view = k.editor.view;
  view.dispatch(view.state.tr.insertText('!', 2));
  expect(view.state.doc.lastChild?.type.name).toBe('paragraph');
  expect(view.state.doc.childCount).toBe(2);
});
