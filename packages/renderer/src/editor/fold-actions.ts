import {
  currentSectionBlockId,
  expandBlockSection,
  foldBlockSection,
  setBlockFolds,
  collectFoldHeadings,
  toggleBlockFold,
} from '@nexnote/kernel';

import { getEditorForTab } from './active-editor';
import {
  expandAllSourceHeadingFolds,
  currentSourceHeadingId,
  foldSourceHeadingsToLevel,
  sourceFoldState,
  toggleSourceHeadingFoldById,
} from './source/heading-fold';
import { getSourceEditorForTab } from './source/active-source-editor';
import { useTabStore } from '../stores/tab-store';

interface ActiveEditorKind {
  kind: 'page';
  format: 'markdown' | 'native-block';
  tabId: string;
}

function resolveActive(): ActiveEditorKind | null {
  const store = useTabStore.getState();
  const activeId = store.activeTabId;
  if (!activeId) return null;
  const tab = store.tabs.find((candidate) => candidate.id === activeId);
  if (!tab || tab.kind !== 'page') return null;
  if (tab.format !== 'markdown' && tab.format !== 'native-block') return null;
  return { kind: 'page', format: tab.format, tabId: tab.id };
}

/** 切换当前章节：postMessage 有内容时折叠，无内容时展开（toggle 语义）。 */
export function toggleCurrentSectionFold(): boolean {
  const active = resolveActive();
  if (!active) return false;
  if (active.format === 'markdown') {
    const source = getSourceEditorForTab(active.tabId);
    if (!source) return false;
    const id = currentSourceHeadingId(source.view.state);
    if (id == null) return false;
    return toggleSourceHeadingFoldById(source.view, id);
  }
  const block = getEditorForTab(active.tabId);
  if (!block) return false;
  const blockId = currentSectionBlockId(block.editor.view.state);
  if (!blockId) return false;
  return toggleBlockFold(block.editor.view, blockId);
}

/** 折叠当前章节（postMessage）。 */
export function foldCurrentSection(): boolean {
  const active = resolveActive();
  if (!active) return false;
  if (active.format === 'markdown') {
    const source = getSourceEditorForTab(active.tabId);
    if (!source) return false;
    const id = currentSourceHeadingId(source.view.state);
    if (id == null) return false;
    const view = source.view;
    const current = sourceFoldState(view.state)?.folded.has(id) ?? false;
    if (!current) toggleSourceHeadingFoldById(view, id);
    return true;
  }
  const block = getEditorForTab(active.tabId);
  if (!block) return false;
  const blockId = currentSectionBlockId(block.editor.view.state);
  if (!blockId) return false;
  return foldBlockSection(block.editor.view, blockId);
}

/** 展开当前章节。 */
export function expandCurrentSection(): boolean {
  const active = resolveActive();
  if (!active) return false;
  if (active.format === 'markdown') {
    const source = getSourceEditorForTab(active.tabId);
    if (!source) return false;
    const id = currentSourceHeadingId(source.view.state);
    if (id == null) return false;
    return expandSourceHeadingSection(id);
  }
  const block = getEditorForTab(active.tabId);
  if (!block) return false;
  const blockId = currentSectionBlockId(block.editor.view.state);
  if (!blockId) return false;
  return expandBlockSection(block.editor.view, blockId);
}

/** 折叠到指定层级（1=H1, 2=H2, 3=H3 …）。返回实际折叠数量。 */
export function foldToLevel(level: number): number {
  const active = resolveActive();
  if (!active) return 0;
  if (active.format === 'markdown') {
    const source = getSourceEditorForTab(active.tabId);
    if (!source) return 0;
    return foldSourceHeadingsToLevel(source.view, level);
  }
  const block = getEditorForTab(active.tabId);
  if (!block) return 0;
  const view = block.editor.view;
  const targets = new Set(
    collectFoldHeadings(view.state, true)
      .filter((item) => item.level > 0 && item.level <= level)
      .map((item) => item.blockId),
  );
  setBlockFolds(view, targets);
  return targets.size;
}

export function collapseCurrentDocument(toggle = false) {
  const active = resolveActive();
  if (!active) return;
  if (active.format === 'markdown') {
    const view = getSourceEditorForTab(active.tabId)?.view;
    if (!view) return;
    const model = sourceFoldState(view.state);
    if (
      toggle &&
      model?.folded.size &&
      model.headings.every((h) => !h.content || h.quoted || model.folded.has(h.id))
    )
      expandAllSourceHeadingFolds(view);
    else foldSourceHeadingsToLevel(view, 6);
  } else {
    const view = getEditorForTab(active.tabId)?.editor.view;
    if (!view) return;
    const items = collectFoldHeadings(view.state, true);
    setBlockFolds(
      view,
      new Set(toggle && items.every((i) => i.folded) ? [] : items.map((i) => i.blockId)),
    );
  }
}

// ---- source-mode helpers (kept local to avoid widening kernel public API) ----

function expandSourceHeadingSection(id: number): boolean {
  // 复用 toggle 切换到展开态；调用方负责保证 id 仍对应可折叠的标题。
  const active = resolveActive();
  if (!active || active.format !== 'markdown') return false;
  const source = getSourceEditorForTab(active.tabId);
  if (!source) return false;
  const folded = sourceFoldState(source.view.state)?.folded;
  if (!folded?.has(id)) return true;
  toggleSourceHeadingFoldById(source.view, id);
  return true;
}
