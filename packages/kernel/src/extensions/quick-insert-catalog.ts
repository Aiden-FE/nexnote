import { convertToggle } from './toggle';
import { findWrapping } from '@tiptap/pm/transform';
import type { SingleCommands } from '@tiptap/core';
import { editorActionCatalogEntry, quickInsertCatalog } from '@nexnote/shared';
import { getEditorForView, type QuickInsertItem } from './quick-insert';
import { insertAtSafeBlockBoundary } from './slash-contract';

function item(id: string, action: QuickInsertItem['action']): QuickInsertItem {
  const definition = editorActionCatalogEntry(id);
  const quick = definition?.quickInsert;
  if (!definition || !quick) throw new Error(`Unknown quick insert action: ${id}`);
  return {
    id,
    titleKey: definition.nameKey,
    hintKey: definition.hintKey,
    icon: definition.icon,
    aliases: [...quick.aliases],
    keywords: [...quick.aliases],
    group: quick.group,
    kind: quick.kind,
    contract: { execution: quick.execution, capability: quick.capability },
    action,
  };
}

export function defaultQuickInsertItems(): QuickInsertItem[] {
  const handlers = new Map<string, QuickInsertItem['action']>();
  handlers.set('block:paragraph', ({ view, tr }) => {
    const type = view.state.schema.nodes.paragraph;
    if (!type) return false;
    tr.setBlockType(tr.selection.from, tr.selection.to, type);
    return true;
  });
  for (const level of [1, 2, 3, 4, 5, 6] as const) {
    handlers.set(`block:heading:${level}`, ({ view, tr }) => {
      const type = view.state.schema.nodes.heading;
      if (!type) return false;
      tr.setBlockType(tr.selection.from, tr.selection.to, type, { level }).scrollIntoView();
      return true;
    });
  }
  for (let level = 0; level <= 6; level++) {
    handlers.set('block:toggle:' + level, ({ tr }) =>
      convertToggle(tr, tr.selection.$from.before(), 'toggle' + level),
    );
  }
  const list = (name: 'bulletList' | 'orderedList' | 'taskList') =>
    handlers.set(
      `block:${name === 'bulletList' ? 'bullet-list' : name === 'orderedList' ? 'ordered-list' : 'task-list'}`,
      ({ view, tr }) => {
        const listType = view.state.schema.nodes[name];
        const itemType = view.state.schema.nodes[name === 'taskList' ? 'taskItem' : 'listItem'];
        const paragraph = view.state.schema.nodes.paragraph;
        if (!listType || !itemType || !paragraph) return false;
        const $from = tr.selection.$from;
        tr.replaceWith(
          $from.before($from.depth),
          $from.after($from.depth),
          listType.create(null, itemType.create(null, paragraph.create())),
        );
        return true;
      },
    );
  list('bulletList');
  list('orderedList');
  list('taskList');
  handlers.set('block:blockquote', ({ view, tr }) => {
    const range = tr.selection.$from.blockRange(tr.selection.$to);
    const wrapping = range ? findWrapping(range, view.state.schema.nodes.blockquote!) : null;
    if (!range || !wrapping) return false;
    tr.wrap(range, wrapping).scrollIntoView();
    return true;
  });
  handlers.set('block:code', ({ view, tr }) => {
    const type = view.state.schema.nodes.codeBlock;
    if (!type) return false;
    tr.setBlockType(tr.selection.from, tr.selection.to, type, {
      language: 'plaintext',
    }).scrollIntoView();
    return true;
  });
  handlers.set('insert:horizontal-rule', ({ view, tr }) => {
    const type = view.state.schema.nodes.horizontalRule;
    return type ? insertAtSafeBlockBoundary(view, type.create(), tr) : false;
  });
  handlers.set('insert:table', ({ view, tr }) => {
    const { table, tableRow, tableHeader, tableCell, paragraph } = view.state.schema.nodes;
    if (!table || !tableRow || !tableHeader || !tableCell || !paragraph) return false;
    const row = (cell: typeof tableHeader) =>
      tableRow.create(null, [
        cell.create(null, paragraph.create()),
        cell.create(null, paragraph.create()),
      ]);
    return insertAtSafeBlockBoundary(
      view,
      table.create(null, [row(tableHeader), row(tableCell)]),
      tr,
    );
  });
  handlers.set('insert:toc', ({ view, tr }) => {
    const type = view.state.schema.nodes.tableOfContents;
    return type ? insertAtSafeBlockBoundary(view, type.create(), tr) : false;
  });
  handlers.set('format:wikilink', ({ tr }) => {
    tr.insertText('[[').scrollIntoView();
    return true;
  });
  // DEV-070：表格行/列动作（capability 'table-cursor' 由 quick-insert 在菜单打开时过滤）。
  // 命令在 slash trigger 消费并提交后执行（afterSlashCommit），此时光标仍在原 cell。
  const tableAction = (id: string, run: (commands: SingleCommands) => boolean) =>
    handlers.set(id, ({ view, afterSlashCommit }) => {
      const editor = getEditorForView(view);
      if (!editor) return false;
      afterSlashCommit(() => {
        run(editor.commands);
        return undefined;
      });
      return true;
    });
  tableAction('table:row-below', (commands) => commands.addRowAfter());
  tableAction('table:column-right', (commands) => commands.addColumnAfter());
  tableAction('table:row-delete', (commands) => commands.deleteRow());
  tableAction('table:column-delete', (commands) => commands.deleteColumn());

  return quickInsertCatalog('block').flatMap((definition) => {
    const handler = handlers.get(definition.id);
    return handler ? [item(definition.id, handler)] : [];
  });
}
