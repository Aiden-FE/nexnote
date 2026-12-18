// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { SearchPanel } from '../src/features/search';
import { useUiStore } from '../src/stores/ui-store';
import { useIndexStore } from '../src/stores/index-store';
import { invoke } from '../src/lib/ipc';
import { openMatch } from '../src/lib/open-match';
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('../src/lib/ipc', () => ({ invoke: vi.fn(), onEvent: vi.fn() }));
vi.mock('../src/lib/open-match', () => ({ openMatch: vi.fn() }));
it('keeps keyboard selection stable when the semantic results arrive and suppresses duplicate pages', async () => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  let finish!: (value: unknown) => void;
  vi.mocked(invoke).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve as typeof finish;
      }),
  );
  useUiStore.getState().showFulltextSearch();
  useIndexStore.setState({
    search: async () =>
      ['a', 'b'].map((path) => ({ path, title: path, snippet: 'alpha', tier: 'title', rank: 1 })),
  });
  try {
    await act(async () => root.render(<SearchPanel />));
    const input = host.querySelector('input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        input,
        'alpha',
      );
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 180));
    });
    const hits = () => host.querySelectorAll('[data-testid=search-hit]');
    expect(hits()).toHaveLength(2);
    const press = (key: string) =>
      input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    await act(async () => {
      press('ArrowDown');
    });
    await act(async () => {
      finish(
        ['a', 'c'].map((path) => ({ path, title: path, snippet: 'semantic result', score: 1 })),
      );
    });
    expect(hits()).toHaveLength(3);
    await act(async () => {
      press('Enter');
    });
    expect(openMatch).toHaveBeenCalledWith('b', 'alpha');
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
