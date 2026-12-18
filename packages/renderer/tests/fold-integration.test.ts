// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { createEditor, mountUnifiedGutter } from '@nexnote/kernel';
import { createSourceEditor } from '../src/editor/source/codemirror-host';
import { connectPreviewFolds } from '../src/editor/source/preview-fold';
import { sourceFoldState } from '../src/editor/source/heading-fold';
import { rememberSourceFolds, rememberBlockFolds } from '../src/editor/fold-memory';

const cleanups: (() => void)[] = [];
function host() {
  const root = document.createElement('div');
  document.body.append(root);
  return root;
}
function source(md: string) {
  const root = host();
  const onChange = vi.fn();
  const edit = createSourceEditor(root, { initialText: md, headingFolding: true, onChange });
  cleanups.push(() => edit.destroy());
  return { view: edit.view, onChange, root };
}
function block(md: string) {
  const root = host();
  const k = createEditor(root, { initialMarkdown: md, dragHandle: false, slashMenu: false });
  cleanups.push(() => k.destroy());
  return { root, k };
}
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  document.body.replaceChildren();
  localStorage.clear();
});
const text = '## 计划\n正文\n### 风险\n另记\n## 计划\n任务';
it('syncs duplicate headings in both directions, preserving line breaks, nesting and preview rerenders', () => {
  const { view, onChange, root } = source(text);
  const preview = block(text);
  cleanups.push(connectPreviewFolds(preview.k.editor, view));
  const button = (i: number) =>
    preview.root.querySelectorAll<HTMLButtonElement>('.nexnote-preview-disclosure')[i]!;
  const first = root.querySelector<HTMLButtonElement>('.cm-heading-fold-toggle')!;
  first.dispatchEvent(new MouseEvent('mouseenter'));
  expect(root.querySelectorAll('.nexnote-section-highlight')).toHaveLength(3);
  expect(preview.root.querySelectorAll('.nexnote-section-highlight')).toHaveLength(3);
  first.dispatchEvent(new MouseEvent('mouseleave'));
  button(1).click();
  first.click();
  expect([...root.querySelectorAll('.cm-line')].map((l) => l.textContent)).toEqual([
    '## 计划',
    '## 计划',
    '任务',
  ]);
  expect(preview.root.querySelectorAll('.nexnote-fold-hidden')).toHaveLength(3);
  preview.k.setMarkdown(text);
  expect(preview.root.querySelectorAll('.nexnote-fold-hidden')).toHaveLength(3);
  button(0).click();
  expect(sourceFoldState(view.state)?.folded.size).toBe(1);
  expect(preview.root.querySelector('.nexnote-fold-hidden')?.textContent).toBe('另记');
  expect(view.state.doc.toString()).toBe(text);
  expect(onChange).not.toHaveBeenCalled();
});
it('remembers only a matching Markdown snapshot on this device', () => {
  const a = source(text);
  const dispose = rememberSourceFolds(a.view, 'doc', vi.fn());
  a.root.querySelectorAll<HTMLButtonElement>('.cm-heading-fold-toggle')[2]!.click();
  dispose();
  const b = source(text);
  cleanups.push(rememberSourceFolds(b.view, 'doc', vi.fn()));
  expect([...sourceFoldState(b.view.state)!.folded]).toEqual([3]);
  const c = source(text + '!');
  cleanups.push(rememberSourceFolds(c.view, 'doc', vi.fn()));
  expect(sourceFoldState(c.view.state)!.folded.size).toBe(0);
});
it('restores block folds by stable id and exposes accessible controls without an edit', () => {
  const md = '<details data-nexnote-id="abc">\n<summary>事项</summary>\n\n内容\n\n</details>';
  const { root, k } = block(md);
  const gutter = mountUnifiedGutter(root, k.editor);
  cleanups.push(() => gutter.destroy());
  const dispose = rememberBlockFolds(k.editor, 'doc');
  gutter.flushSync();
  const b = root.querySelector<HTMLButtonElement>('[data-fold-id="abc"]')!;
  expect(b.closest('[aria-hidden=true]')).toBeNull();
  b.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
  gutter.flushSync();
  expect(b.getAttribute('aria-expanded')).toBe('false');
  dispose();
  const second = block(md).k;
  cleanups.push(rememberBlockFolds(second.editor, 'doc'));
  expect(second.isBlockFolded('abc')).toBe(true);
  expect(second.hasPendingSave()).toBe(false);
});
