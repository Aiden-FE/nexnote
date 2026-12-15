// @vitest-environment happy-dom
import { afterEach, it, expect, vi } from 'vitest';
import { usePageTreeStore } from '../src/stores/page-tree-store';

afterEach(() => {
  usePageTreeStore.getState().reset();
  vi.useRealTimers();
});

it('applies a watcher burst in order with a single tree notification', () => {
  vi.useFakeTimers();
  const tree = usePageTreeStore.getState;
  tree().setSelected('folder/4.md');
  const changed = vi.fn();
  const stop = usePageTreeStore.subscribe(changed);
  try {
    tree().applyEvents([
      ...Array.from({ length: 500 }, (_, i) => ({
        kind: 'add' as const,
        path: 'folder/' + i + '.md',
      })),
      { kind: 'unlinkDir', path: 'folder' },
      { kind: 'add', path: 'folder/4.md', format: 'markdown' },
    ]);
    expect(tree().entries).toEqual([
      { name: '4.md', path: 'folder/4.md', kind: 'file', format: 'markdown' },
    ]);
    expect(tree().selectedPath).toBeNull();
    expect(changed).toHaveBeenCalledTimes(1);
  } finally {
    stop();
  }
});
