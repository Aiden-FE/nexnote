import { computeEditorActionContext } from '@nexnote/kernel';
import { invoke } from '../../../lib/ipc';
import { getEditorForTab, subscribeActiveEditor } from '../../../editor/active-editor';
import {
  getSourceEditorForTab,
  subscribeActiveSourceEditor,
} from '../../../editor/source/active-source-editor';
import { useTabStore } from '../../../stores/tab-store';
import { titleFromPath } from '../../../editor/title-sync';
import { useChatStore, nextChipId, type AskPayload } from './chat-store';
import { tCurrent } from '@nexnote/shared';

/** 当前激活 tab 中打开的页面（无则 null）。 */
export function activePageRef(): { tabId: string; path: string; title: string } | null {
  const { tabs, activeTabId } = useTabStore.getState();
  const tab = tabs.find((t) => t.id === activeTabId);
  if (!tab || tab.kind !== 'page' || !tab.pagePath) return null;
  return { tabId: tab.id, path: tab.pagePath, title: tab.title || titleFromPath(tab.pagePath) };
}

/** 读取当前活动编辑器的选区文本（折叠选区返回空串）。 */
export function activeSelectionText(): string {
  const page = activePageRef();
  if (!page) return '';
  const source = getSourceEditorForTab(page.tabId)?.view;
  if (source) {
    const { from, to } = source.state.selection.main;
    return source.state.sliceDoc(from, to);
  }
  const kernel = getEditorForTab(page.tabId);
  if (!kernel) return '';
  const ctx = computeEditorActionContext(kernel.editor.view, 'selection');
  return ctx.target === 'selection' ? ctx.text : '';
}

/**
 * 同步「当前文档」自动 chip：随激活 tab 变化重建。
 * 保留用户手动添加的 chip（选区/页面/反链），仅替换 auto 文档 chip。
 */
export function refreshAutoDocumentChip(): void {
  const store = useChatStore.getState();
  const kept = store.chips.filter((c) => !(c.auto && c.kind === 'document'));
  const ref = activePageRef();
  const markdown = ref
    ? (getSourceEditorForTab(ref.tabId)?.getText() ??
      getEditorForTab(ref.tabId)?.getMarkdown() ??
      '')
    : '';
  const source = store.active?.meta.sourceDocumentPath;
  if (ref && (!source || source === ref.path) && markdown.trim()) {
    kept.push({
      id: nextChipId('doc'),
      kind: 'document',
      label: ref.title,
      path: ref.path,
      text: markdown,
      auto: true,
    });
  }
  store.setChips(kept);
}

export function watchAutoDocumentContext(): () => void {
  refreshAutoDocumentChip();
  const subscriptions = [
    useTabStore.subscribe(refreshAutoDocumentChip),
    subscribeActiveEditor(refreshAutoDocumentChip),
    subscribeActiveSourceEditor(refreshAutoDocumentChip),
  ];
  return () => {
    for (const unsubscribe of subscriptions) unsubscribe();
  };
}

/** 「询问 AI」：把选区作为上下文 chip 加入。 */
export function addSelectionContext(payload: AskPayload): void {
  const store = useChatStore.getState();
  const kept = store.chips.filter((c) => c.kind !== 'selection');
  kept.push({
    id: nextChipId('selection'),
    kind: 'selection',
    label: payload.docTitle
      ? tCurrent('chat.context.selectionLabel', { title: payload.docTitle })
      : tCurrent('chat.context.addSelection'),
    path: payload.docPath ?? undefined,
    text: payload.selectionText,
  });
  store.setChips(kept);
}

/** 添加一个页面/反链文档 chip（读取全文作为上下文）。 */
export async function addPageContext(
  path: string,
  title: string,
  kind: 'page' | 'backlink',
): Promise<void> {
  const { active, vaultRevision } = useChatStore.getState();
  const text = await invoke('fs:readTextFile', { path });
  const current = useChatStore.getState();
  if (current.vaultRevision !== vaultRevision || current.active?.meta.id !== active?.meta.id)
    return;
  current.addChip({ id: nextChipId(kind), kind, label: title, path, text });
}
