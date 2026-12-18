import { openDocumentTab } from './open-document';
import { getActiveEditor } from '../editor/active-editor';
import { getActiveSourceEditor } from '../editor/source/active-source-editor';
import { findInBlockView, findInSourceView } from '../editor/find';
import { getTabStore } from '../stores/tab-store';

export async function openMatch(path: string, snippet: string) {
  const opened = await openDocumentTab(path);
  if (opened.kind !== 'page' || !snippet) return;
  const needle = snippet
    .replace(/^[#>*\s.…-]+/, '')
    .split(/[\n|]/)[0]!
    .trim()
    .slice(0, 40);
  if (!needle) return;
  for (let i = 0; i < 25; i++) {
    await new Promise((resolve) => setTimeout(resolve, 60));
    const { tabs, activeTabId } = getTabStore().getState();
    if (!tabs.some((tab) => tab.id === activeTabId && tab.kind === 'page' && tab.pagePath === path))
      return;
    const source = getActiveSourceEditor(),
      block = getActiveEditor();
    if (source && findInSourceView(source.view, needle, 1, true).total) return;
    if (
      block &&
      !block.editor.isDestroyed &&
      findInBlockView(block.editor.view, needle, 1, true).total
    )
      return;
  }
}
