// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { createEditor, splitFrontmatter } from '../src';
import { replaceAnchorsWithPlaceholders, stripBlockAnchors } from '../src/markdown/block-id';

const lines = [
  '# 标题 ^title1',
  '',
  '- [x] 任务 ^task1',
  '  - [ ] 子任务 ^sub1',
  '',
  '正文 ^para1',
  '',
  '~~~txt',
  '原样 ^literal',
  '~~~',
  '',
  '^code1',
  '',
];

describe('Git checkout of block documents', () => {
  it.each(['~~~', '```', '~~~~ trailing'])('keeps %s inside a longer tilde fence', (nested) => {
    const code = ['~~~~md', nested, 'literal ^code', '~~~~~'];
    const input = [...code, '', 'outside ^anchor'].join('\r\n');
    expect(stripBlockAnchors(input)).toBe([...code, '', 'outside'].join('\n'));
    const prepped = replaceAnchorsWithPlaceholders(input);
    expect(prepped).toContain(code.join('\n'));
    expect(prepped).not.toContain('^anchor');
  });

  it('keeps CRLF properties separate from the visible body', () => {
    const body = lines.join('\r\n');
    const yaml = 'tags: [test]\r\nformat: block';
    expect(splitFrontmatter('---\r\n' + yaml + '\r\n---\r\n' + body)).toEqual({ yaml, body });
  });

  it.each(['\n', '\r\n'])(
    'keeps anchors out of the editor and stable on save with %j',
    async (eol) => {
      const kernel = createEditor(document.createElement('div'), {
        initialMarkdown: lines.join(eol),
        slashMenu: false,
        dragHandle: false,
      });
      try {
        await vi.waitFor(() => expect(kernel.editor.isInitialized).toBe(true));
        for (let round = 0; round < 2; round++) {
          const text = kernel.editor.state.doc.textContent;
          expect(text).toContain('原样 ^literal');
          expect(text).not.toMatch(/\^(title1|task1|sub1|para1|code1)/);
          const saved = kernel.getMarkdown();
          expect(saved.match(/\^[\w-]+/g)).toEqual([
            '^title1',
            '^task1',
            '^sub1',
            '^para1',
            '^literal',
            '^code1',
          ]);
          kernel.setMarkdown(saved.replace(/\r?\n/g, eol));
        }
      } finally {
        kernel.destroy();
      }
    },
  );

  it('strips clipboard anchors on CRLF input without discarding literal code', () => {
    expect(stripBlockAnchors(lines.join('\r\n'))).toEqual(stripBlockAnchors(lines.join('\n')));
  });
});
