// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { createEditor } from '@nexnote/kernel';
import { buildBuiltinViewExtensions } from '../src/features/plugins/builtin/builtin-extensions';
import { renderMermaidSvg } from '../src/features/plugins/builtin/render-lib';
import { t } from '../src/lib/i18n';

const source = 'flowchart TD\n  Runtime[@abp-site/runtime]';

it('Mermaid 解析失败后不在应用外留下错误图或临时容器', async () => {
  const before = Array.from(document.body.children);
  await expect(renderMermaidSvg(source)).rejects.toThrow(/Parse error/);
  expect(Array.from(document.body.children)).toEqual(before);
});

it('只读预览仅在问题图表处提示行号，保留后续正文及源码', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const kernel = createEditor(container, {
    editable: false,
    initialMarkdown: '',
    slashMenu: false,
    dragHandle: false,
    extraExtensions: buildBuiltinViewExtensions({ mermaid: true, katex: false }),
  });
  try {
    kernel.setMarkdown(['## 目标架构', '', '```mermaid', source, '```', '', '后续正文'].join('\n'));
    const preview = container.querySelector('.nexnote-mermaid-preview')!;
    await vi.waitFor(() => expect(preview.classList.contains('is-error')).toBe(true), {
      timeout: 5000,
    });
    expect(preview.textContent).toBe(t('builtinBlock.mermaid.errorLine', { line: '2' }));
    expect(container.textContent).toContain('后续正文');
    expect(kernel.getMarkdown()).toContain(source);
    expect(document.body.querySelector('svg')).toBeNull();
  } finally {
    kernel.destroy();
    container.remove();
  }
});
