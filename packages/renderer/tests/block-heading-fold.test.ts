// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { TextSelection } from '@tiptap/pm/state';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEditor, mountUnifiedGutter, type EditorKernelInstance } from '@nexnote/kernel';
import { registerEditor } from '../src/editor/active-editor';
import {
  collapseCurrentDocument,
  expandCurrentSection,
  foldCurrentSection,
  foldToLevel,
  toggleCurrentSectionFold,
} from '../src/editor/fold-actions';
import { rememberBlockFolds } from '../src/editor/fold-memory';
import { expandAllCurrentHeadingFolds } from '../src/editor/expand-all';
import { findInBlockView } from '../src/editor/find';
import { OutlinePanel } from '../src/editor/OutlinePanel';
import { useTabStore, type TabDescriptor } from '../src/stores/tab-store';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const original = useTabStore.getState();
const cleanups: Array<() => void | Promise<void>> = [];
const body =
  '# Parent ^p\n\nParent body ^pb\n\n## Child ^c\n\nChild body ^cc\n\n### Grandchild ^g\n\nGrandchild body ^gb\n\n## Tail ^t\n\nTail body ^tb\n';

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  useTabStore.setState({ tabs: original.tabs, activeTabId: original.activeTabId });
  document.body.replaceChildren();
  localStorage.clear();
});

function textPosition(kernel: EditorKernelInstance, text: string): number {
  let found = -1;
  kernel.editor.state.doc.descendants((node, pos) => {
    if (found >= 0 || !node.isText || !node.text) return;
    const offset = node.text.indexOf(text);
    if (offset >= 0) found = pos + offset;
  });
  if (found < 0) throw new Error(`Missing fixture text: ${text}`);
  return found;
}

function setup(markdown = body) {
  const host = document.createElement('div');
  document.body.append(host);
  const kernel = createEditor(host, {
    initialMarkdown: markdown,
    slashMenu: false,
    dragHandle: false,
  });
  const tab: TabDescriptor = {
    id: 'block-fold-tab',
    kind: 'page',
    title: 'block fold',
    pagePath: 'block-fold.md',
    format: 'native-block',
    createdAt: 1,
  };
  const registration = registerEditor(kernel, tab.id);
  useTabStore.setState({ tabs: [tab], activeTabId: tab.id });
  cleanups.push(() => {
    registration.unregister();
    kernel.destroy();
  });
  return { host, kernel };
}

describe('原生块文档普通标题章节折叠', () => {
  it('当前章节、展开、按级别折叠与全部切换只改变视图状态', () => {
    const { kernel } = setup();
    const before = kernel.getMarkdown();
    const view = kernel.editor.view;
    view.dispatch(
      view.state.tr.setSelection(
        TextSelection.create(view.state.doc, textPosition(kernel, 'Child body')),
      ),
    );

    expect(foldCurrentSection()).toBe(true);
    expect(kernel.isBlockFolded('c')).toBe(true);
    expect(kernel.getMarkdown()).toBe(before);
    expect(kernel.hasPendingSave()).toBe(false);

    expect(toggleCurrentSectionFold()).toBe(true);
    expect(kernel.isBlockFolded('c')).toBe(false);
    expect(foldCurrentSection()).toBe(true);
    expect(expandCurrentSection()).toBe(true);
    expect(kernel.isBlockFolded('c')).toBe(false);

    expect(foldToLevel(1)).toBe(1);
    expect(kernel.isBlockFolded('p')).toBe(true);
    expect(kernel.isBlockFolded('c')).toBe(false);
    expect(foldToLevel(2)).toBe(3);
    expect(kernel.isBlockFolded('p')).toBe(true);
    expect(kernel.isBlockFolded('c')).toBe(true);
    expect(kernel.isBlockFolded('t')).toBe(true);
    expect(kernel.isBlockFolded('g')).toBe(false);

    collapseCurrentDocument();
    expect(kernel.isBlockFolded('g')).toBe(true);
    collapseCurrentDocument(true);
    expect(['p', 'c', 'g', 't'].some((id) => kernel.isBlockFolded(id))).toBe(false);
    expect(kernel.getMarkdown()).toBe(before);
    expect(kernel.hasPendingSave()).toBe(false);
  });

  it('真实 gutter 为普通标题提供箭头，折叠时移除被遮蔽的箭头并保留展开入口', () => {
    const { host, kernel } = setup();
    const before = kernel.getMarkdown();
    const gutter = mountUnifiedGutter(host, kernel.editor);
    cleanups.push(() => gutter.destroy());
    gutter.flushSync();
    const button = (id: string) =>
      host.querySelector<HTMLButtonElement>(`.nexnote-fold-overlay__toggle[data-fold-id="${id}"]`);

    expect([...host.querySelectorAll('.nexnote-fold-overlay__toggle')]).toHaveLength(4);
    for (const id of ['p', 'c', 'g', 't']) {
      expect(button(id)?.dataset.foldKind).toBe('heading');
      expect(button(id)?.getAttribute('aria-expanded')).toBe('true');
    }

    button('c')!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    gutter.flushSync();
    expect(kernel.isBlockFolded('c')).toBe(true);
    expect(button('c')?.getAttribute('aria-expanded')).toBe('false');
    expect(button('g')).toBeNull();
    expect(document.querySelectorAll('.nexnote-fold-hidden')).toHaveLength(3);
    expect(kernel.getMarkdown()).toBe(before);
    expect(kernel.hasPendingSave()).toBe(false);

    button('c')!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    gutter.flushSync();
    expect(kernel.isBlockFolded('c')).toBe(false);
    expect(button('g')?.getAttribute('aria-expanded')).toBe('true');
  });

  it('悬浮目录的全部折叠 / 全部展开按钮作用于普通块标题', async () => {
    const { kernel } = setup();
    const host = document.createElement('div');
    document.body.append(host);
    const root: Root = createRoot(host);
    cleanups.push(async () => act(async () => root.unmount()));
    await act(async () => {
      root.render(
        createElement(OutlinePanel, {
          entries: [],
          onNavigate: vi.fn(),
          onExpandAll: expandAllCurrentHeadingFolds,
          onClose: vi.fn(),
        }),
      );
    });

    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="outline-collapse-all"]')!.click();
    });
    expect(kernel.isBlockFolded('p')).toBe(true);
    expect(kernel.isBlockFolded('c')).toBe(true);
    expect(kernel.isBlockFolded('t')).toBe(true);

    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="outline-expand-all"]')!.click();
    });
    expect(kernel.isBlockFolded('p')).toBe(false);
    expect(kernel.isBlockFolded('c')).toBe(false);
    expect(kernel.isBlockFolded('t')).toBe(false);
  });

  it('页内查找展开遮蔽普通标题的祖先，同时保留目标标题自身的折叠', () => {
    const { kernel } = setup();
    const before = kernel.getMarkdown();
    kernel.toggleBlockFold('p');
    kernel.toggleBlockFold('g');
    const result = findInBlockView(kernel.editor.view, 'Grandchild', 1, true);
    expect(result.current).toBe(1);
    expect(kernel.isBlockFolded('p')).toBe(false);
    expect(kernel.isBlockFolded('g')).toBe(true);
    expect(kernel.getMarkdown()).toBe(before);
    expect(kernel.hasPendingSave()).toBe(false);
  });

  it('普通标题折叠按稳定 blockId 本机记忆，重开后恢复且不产生保存', () => {
    const { kernel } = setup();
    const release = rememberBlockFolds(kernel.editor, 'heading-fold-memory');
    kernel.toggleBlockFold('c');
    release();

    const host = document.createElement('div');
    document.body.append(host);
    const reopened = createEditor(host, {
      initialMarkdown: body,
      slashMenu: false,
      dragHandle: false,
    });
    cleanups.push(() => reopened.destroy());
    const releaseReopened = rememberBlockFolds(reopened.editor, 'heading-fold-memory');
    expect(reopened.isBlockFolded('c')).toBe(true);
    expect(reopened.hasPendingSave()).toBe(false);
    releaseReopened();
  });
});
