import { Node, InputRule, wrappingInputRule, type MarkdownToken } from '@tiptap/core';
import { Fragment } from '@tiptap/pm/model';
import { TextSelection, type Transaction } from '@tiptap/pm/state';
import { generateBlockId } from './block-id';
import { isBlockFolded, toggleBlockFold, foldPluginKey } from './fold';

/** The wrapper owns the operation. Its first child remains a real paragraph/heading for inline editing and the outline. */
export function convertToggle(tr: Transaction, from: number, kind: string): boolean {
  const node = tr.doc.nodeAt(from);
  if (!node) return false;
  const { toggle, paragraph, heading } = tr.doc.type.schema.nodes;
  const location = tr.doc.resolve(from);
  if (location.parent.type === toggle && location.index() === 0) return false;
  const wrapped = node.type === toggle;
  const summary = wrapped ? node.firstChild! : node;
  if (!toggle || !paragraph || !heading || ![paragraph, heading].includes(summary.type))
    return false;
  const section = kind === 'toggle-section';
  const unwrap = kind === 'paragraph' || /^h[1-6]$/.test(kind);
  if (unwrap && !wrapped) return false;
  if (!unwrap && !section && !/^toggle[0-6]?$/.test(kind)) return false;
  const level = section ? Number(summary.attrs.level) : Number(kind.match(/([1-6])$/)?.[1] ?? 0);
  if (section && (wrapped || !level)) return false;
  const id = node.attrs.blockId ?? generateBlockId();
  const title = (level ? heading : paragraph).create(
    { level, blockId: unwrap ? id : wrapped ? summary.attrs.blockId : generateBlockId() },
    summary.content,
  );
  let end = from + node.nodeSize;
  if (section) {
    const $pos = tr.doc.resolve(from);
    while (end < $pos.end()) {
      const next = tr.doc.nodeAt(end);
      if (!next) break;
      const head = next.type === toggle ? next.firstChild : next;
      if (head?.type === heading && head.attrs.level <= level) break;
      end += next.nodeSize;
    }
  }
  const body = wrapped
    ? node.content.cut(summary.nodeSize)
    : tr.doc.slice(from + node.nodeSize, end).content;
  const content = Fragment.from(title).append(body);
  const replacement = unwrap ? content : Fragment.from(toggle.create({ blockId: id }, content));
  const $p = tr.doc.resolve(from);
  if (!$p.parent.canReplace($p.index(), $p.parent.childAfter(end - $p.start()).index, replacement))
    return false;
  tr.replaceWith(from, end, replacement);
  tr.setSelection(TextSelection.create(tr.doc, from + (unwrap ? 1 : 2) + title.content.size));
  return true;
}

// Match balanced details without consuming a literal closing tag in a code fence.
function detailsEnd(src: string): number {
  let depth = 0,
    fence = '';
  for (const line of src.matchAll(/^([^\n]*)(?:\n|$)/gm)) {
    const value = line[1]!.trimEnd();
    const marker = /^ {0,3}([~]{3,}|[\x60]{3,})/.exec(value)?.[1];
    if (fence) {
      if (marker?.startsWith(fence) && value.trim() === marker) fence = '';
      continue;
    }
    if (marker) {
      fence = marker;
      continue;
    }
    if (/^<details(?:\s[^>]*)?>$/i.test(value)) depth++;
    if (/^<\/details>$/i.test(value) && --depth === 0) return line.index + value.length;
  }
  return -1;
}
const safeId = (value: unknown) =>
  typeof value === 'string' && /^[a-zA-Z0-9-]+$/.test(value) ? value : null;
export const Toggle = Node.create({
  name: 'toggle',
  group: 'block',
  content: '(paragraph | heading) block*',
  defining: true,
  isolating: true,
  priority: 110,
  parseHTML() {
    return [{ tag: 'div[data-nexnote-toggle]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', { ...HTMLAttributes, 'data-nexnote-toggle': '', class: 'nexnote-toggle' }, 0];
  },
  markdownTokenizer: {
    name: 'toggle',
    level: 'block',
    start(src) {
      return src.search(/^<details(?:\s|>)/im);
    },
    tokenize(src, _tokens, lexer) {
      const head =
        /^<details(?: data-nexnote-id="([\w-]+)")?>\n<summary(?: data-level="([1-6])")?(?: data-id="([\w-]+)")?>(.*?)<\/summary>\n/i.exec(
          src,
        );
      if (!head) return;
      const end = detailsEnd(src);
      if (end < 0) return;
      const body = src.slice(head[0].length, end - 10).replace(/^\n+|\n+$/g, '');
      const text = head[4]!
        .replaceAll('&lt;', '<')
        .replaceAll('&gt;', '>')
        .replaceAll('&#10;', '\n')
        .replaceAll('&amp;', '&');
      return {
        type: 'toggle',
        raw: src.slice(0, end),
        id: head[1],
        level: Number(head[2] ?? 0),
        titleId: head[3],
        titleTokens: lexer.inlineTokens(text),
        tokens: body ? lexer.blockTokens(body) : [],
      };
    },
  },
  parseMarkdown(token: MarkdownToken, helpers) {
    const level = Number(token.level);
    return {
      type: 'toggle',
      attrs: { blockId: safeId(token.id) },
      content: [
        {
          type: level ? 'heading' : 'paragraph',
          attrs: { ...(level ? { level } : {}), blockId: safeId(token.titleId) },
          content: helpers.parseInline(token.titleTokens as MarkdownToken[]),
        },
        ...helpers.parseChildren(token.tokens ?? []),
      ],
    };
  },
  renderMarkdown(node, helpers) {
    const [summary, ...children] = node.content ?? [];
    const id = safeId(node.attrs?.blockId),
      titleId = safeId(summary?.attrs?.blockId);
    const level = summary?.type === 'heading' ? Number(summary.attrs?.level) : 0;
    const text = helpers
      .renderChildren(summary?.content ?? [], '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('\n', '&#10;');
    return (
      '<details' +
      (id ? ' data-nexnote-id="' + id + '"' : '') +
      '>\n<summary' +
      (level ? ' data-level="' + level + '"' : '') +
      (titleId ? ' data-id="' + titleId + '"' : '') +
      '>' +
      text +
      '</summary>\n\n' +
      helpers.renderChildren(children, '\n\n') +
      '\n\n</details>'
    );
  },
  addInputRules() {
    return [
      new InputRule({
        find: /^>\s$/,
        handler: ({ state, range }) => {
          const tr = state.tr;
          const $p = tr.doc.resolve(range.from);
          if (
            $p.parent.type.name !== 'paragraph' ||
            ($p.node(-1).type === this.type && $p.index(-1) === 0)
          )
            return null;
          tr.delete(range.from, range.to);
          if (!convertToggle(tr, $p.before(), 'toggle')) return null;
        },
      }),
      wrappingInputRule({ find: /^"\s$/, type: this.editor.schema.nodes.blockquote! }),
    ];
  },
  addKeyboardShortcuts() {
    const run = (key: string) => {
      const { state, view } = this.editor;
      const { $from, empty } = state.selection;
      if (!empty || $from.depth < 1 || !['paragraph', 'heading'].includes($from.parent.type.name))
        return false;
      const parent = $from.node(-1),
        index = $from.index(-1);
      const inside = parent.type === this.type;
      const summary = inside && index === 0;
      const tr = state.tr,
        from = $from.before(),
        to = $from.after();
      const id = parent.attrs.blockId as string;
      const commit = (pos: number) => {
        tr.setSelection(TextSelection.create(tr.doc, pos));
        view.dispatch(tr.scrollIntoView());
        return true;
      };
      if (summary) {
        if (key === 'toggle') return toggleBlockFold(view, id);
        if (key === 'back' && $from.parentOffset === 0) {
          if (
            !convertToggle(
              tr,
              $from.before(-1),
              $from.parent.attrs.level ? 'h' + $from.parent.attrs.level : 'paragraph',
            )
          )
            return false;
          return commit(from);
        }
        if (key !== 'enter' || $from.parentOffset !== $from.parent.content.size) return false;
        const pos = isBlockFolded(state, id) ? $from.after(-1) : to;
        tr.insert(pos, state.schema.nodes.paragraph!.create());
        return commit(pos + 1);
      }
      if (inside && key === 'back' && index === 1 && $from.parentOffset === 0) return run('out');
      if (
        inside &&
        (key === 'out' ||
          (key === 'enter' && !$from.parent.content.size && index === parent.childCount - 1))
      ) {
        const after = $from.after(-1);
        tr.delete(from, to);
        const pos = tr.mapping.map(after);
        tr.insert(pos, $from.parent);
        return commit(pos + 1 + $from.parentOffset);
      }
      if (key === 'in' && index > 0) {
        const prev = parent.child(index - 1);
        if (prev.type !== this.type) return false;
        tr.delete(from, to).insert(from - 1, $from.parent);
        if (isBlockFolded(state, prev.attrs.blockId)) {
          const set = new Set(foldPluginKey.getState(state)?.folded);
          set.delete(prev.attrs.blockId);
          tr.setMeta(foldPluginKey, set);
        }
        return commit(from + $from.parentOffset);
      }
      return false;
    };
    return {
      Enter: () => run('enter'),
      Backspace: () => run('back'),
      Tab: () => run('in'),
      'Shift-Tab': () => run('out'),
      'Mod-Enter': () => run('toggle'),
    };
  },
});
