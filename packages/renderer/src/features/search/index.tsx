import { openMatch } from '../../lib/open-match';
import { openDocumentTab } from '../../lib/open-document';
import { useEffect, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import type { PageJumpResult, SearchHit } from '@nexnote/shared';
import { useIndexStore } from '../../stores/index-store';
import { useUiStore } from '../../stores/ui-store';
import { cn } from '../../lib/utils';
import { invoke } from '../../lib/ipc';
import { t, useI18n } from '../../lib/i18n';

/**
 * ⌘⇧F 全文搜索面板（DEV-004）：FTS5 实时结果 + 高亮片段。
 * 全局开关状态放 ui-store（searchOpen），热键在 App 层注册一次。
 */
export function useSearchHotkey(): void {
  useEffect(() => {
    const onKeydown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        const ui = useUiStore.getState();
        if (ui.searchOpen) ui.setSearchOpen(false);
        else ui.showFulltextSearch();
      }
    };
    window.addEventListener('keydown', onKeydown);
    return () => window.removeEventListener('keydown', onKeydown);
  }, []);
}

const TIER_KEY: Record<SearchHit['tier'], string> = {
  title: 'search.tier.title',
  tag: 'search.tier.tag',
  alias: 'search.tier.alias',
  content: 'search.tier.content',
};

export function SearchPanel() {
  const open = useUiStore((s) => s.searchOpen);
  const route = useUiStore((s) => s.searchRoute);
  if (!open) return null;
  return route.kind === 'tag' ? (
    <TagSearchResults tag={route.tag} paths={route.paths} />
  ) : (
    <SearchPanelInner />
  );
}

function TagSearchResults({ tag, paths }: { tag: string; paths: string[] }) {
  const tr = useI18n();
  const setOpen = useUiStore((s) => s.setSearchOpen);
  const go = (path: string): void => {
    setOpen(false);
    void openDocumentTab(path);
  };
  return (
    <div
      data-testid="tag-search-results"
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 pt-[14vh]"
      onClick={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
    >
      <div className="w-[620px] max-w-[90vw] overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-2xl">
        <div className="flex items-center gap-2 border-b px-3.5 py-3">
          <Search className="size-4 text-muted-foreground" />
          <span className="text-sm font-medium">{tr('search.tagResults', { tag })}</span>
        </div>

        <div className="max-h-96 overflow-auto p-1.5">
          {paths.length === 0 ? (
            <p className="px-3 py-8 text-center text-sm text-muted-foreground">
              {tr('search.tagEmpty')}
            </p>
          ) : (
            paths.map((path) => (
              <button
                key={path}
                type="button"
                data-testid="tag-search-hit"
                onClick={() => go(path)}
                className="flex w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-accent/60"
              >
                {path}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

function highlight(text: string, query: string): Array<{ text: string; hit: boolean }> {
  const q = query.trim();
  if (!q) return [{ text, hit: false }];
  const parts: Array<{ text: string; hit: boolean }> = [];
  const lower = text.toLowerCase();
  const lowerQ = q.toLowerCase();
  let i = 0;
  while (i < text.length) {
    const idx = lower.indexOf(lowerQ, i);
    if (idx === -1) {
      parts.push({ text: text.slice(i), hit: false });
      break;
    }
    if (idx > i) parts.push({ text: text.slice(i, idx), hit: false });
    parts.push({ text: text.slice(idx, idx + q.length), hit: true });
    i = idx + q.length;
  }
  return parts;
}

type Hit = SearchHit & { semantic?: boolean };
function SearchPanelInner() {
  const tr = useI18n();
  const setOpen = useUiStore((s) => s.setSearchOpen);
  const search = useIndexStore((s) => s.search);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<Hit[]>([]);
  const [mode, setMode] = useState<'all' | 'keyword' | 'vector' | 'tags'>('all');
  const [selected, setSelected] = useState(0);
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState<'idle' | 'loading' | 'done'>('idle');
  const inputRef = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestGeneration = useRef(0);

  useEffect(() => {
    const raf = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(raf);
  }, []);

  // 防抖实时搜索（FTS5 千页级 <100ms，客户端再留 120ms 合并输入）
  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    const generation = ++requestGeneration.current;

    timer.current = setTimeout(
      () => {
        if (!query.trim()) {
          if (generation === requestGeneration.current) {
            setHits([]);
            setStatus('idle');
          }
          return;
        }
        setStatus('loading');
        const lexical = mode === 'vector' ? Promise.resolve([]) : search(query).catch(() => []);
        void lexical.then((rows) => {
          if (generation !== requestGeneration.current) return;
          setHits(mode === 'tags' ? rows.filter((r) => r.tier === 'tag') : rows);
          setStatus('done');
        });
        if (mode === 'vector' || mode === 'all') {
          setPending(true);
          void Promise.all([lexical, invoke('index:semanticSearch', { query })])
            .then(([exact, sources]) => {
              if (generation !== requestGeneration.current) return;
              const seen = new Set(exact.map((s) => s.path));
              const extra = sources
                .filter((s) => !seen.has(s.path))
                .map((s): Hit => ({
                  path: s.path,
                  title: s.title,
                  snippet: s.snippet,
                  rank: s.score,
                  tier: 'content',
                  semantic: true,
                }));
              setHits([...exact, ...extra]);
            })
            .catch(() => undefined)
            .finally(() => {
              if (generation === requestGeneration.current) setPending(false);
            });
        }
      },
      query.trim() ? 120 : 0,
    );
    return () => {
      if (timer.current) clearTimeout(timer.current);
      requestGeneration.current += 1;
    };
  }, [query, search, mode]);
  const go = (hit: Hit): void => {
    setOpen(false);
    void openMatch(hit.path, hit.semantic ? hit.snippet : query);
  };

  return (
    <div
      data-testid="search-panel"
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 pt-[14vh]"
      onClick={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
    >
      <div className="w-[620px] max-w-[90vw] overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-2xl">
        <div className="flex items-center gap-2 border-b px-3.5">
          <Search className="size-4 shrink-0 text-muted-foreground" />
          <input
            ref={inputRef}
            data-testid="search-input"
            value={query}
            onChange={(e) => {
              setSelected(0);
              setPending(false);
              setHits([]);
              setQuery(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                setOpen(false);
              } else if (e.key === 'Enter') {
                e.preventDefault();
                if (hits[selected]) go(hits[selected]);
              } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                const next = Math.max(
                  0,
                  Math.min(hits.length - 1, selected + (e.key === 'ArrowDown' ? 1 : -1)),
                );
                setSelected(next);
                document
                  .querySelectorAll('[data-testid="search-hit"]')
                  [next]?.scrollIntoView({ block: 'nearest' });
              }
            }}
            placeholder={tr('search.placeholder')}
            className="h-11 w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground/70"
          />
          <kbd className="rounded border bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
            ⌘⇧F
          </kbd>
        </div>
        <div className="flex gap-1 border-b p-2">
          {(['all', 'keyword', 'vector', 'tags'] as const).map((id) => (
            <button
              key={id}
              aria-pressed={mode === id}
              onClick={() => {
                if (id !== mode) {
                  setSelected(0);
                  setHits([]);
                  setPending(false);
                  setMode(id);
                }
                inputRef.current?.focus();
              }}
              className={cn(
                'rounded-md px-3 py-1 text-xs',
                mode === id ? 'bg-accent font-medium' : 'text-muted-foreground hover:bg-muted',
              )}
            >
              {tr(`semantic.${id}`)}
            </button>
          ))}
        </div>
        <div className="max-h-96 overflow-auto p-1.5" data-testid="search-results">
          {pending && (
            <p role="status" className="px-3 py-2 text-xs text-muted-foreground">
              {tr('semantic.waiting')}
            </p>
          )}
          {!pending && status === 'done' && hits.length === 0 && (
            <p className="px-3 py-8 text-center text-sm text-muted-foreground">
              {tr('search.empty')}
            </p>
          )}
          {hits.map((hit, i) => (
            <button
              key={`${hit.path}-${i}`}
              type="button"
              data-testid="search-hit"
              onClick={() => go(hit)}
              className={cn(
                'flex w-full flex-col gap-1 rounded-lg px-3 py-2 text-left text-sm',
                i === selected ? 'bg-accent/80 text-accent-foreground' : 'hover:bg-accent/60',
              )}
            >
              <span className="flex items-center gap-2">
                <span className="flex-1 truncate font-medium">{hit.title || hit.path}</span>
                <span className="rounded border bg-muted px-1 py-0.5 text-[10px] text-muted-foreground">
                  {hit.semantic ? tr('semantic.vector') : t(TIER_KEY[hit.tier])}
                </span>
              </span>
              {hit.snippet && (
                <span className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                  {highlight(hit.snippet, query).map((p, j) =>
                    p.hit ? (
                      <mark key={j} className="rounded bg-yellow-300/40 px-0.5 text-foreground">
                        {p.text}
                      </mark>
                    ) : (
                      <span key={j}>{p.text}</span>
                    ),
                  )}
                </span>
              )}
            </button>
          ))}
        </div>
        <div className="border-t px-3.5 py-1.5 text-[11px] text-muted-foreground">
          {tr('search.hint')}
        </div>
      </div>
    </div>
  );
}

/**
 * ⌘K 页面跳转注入：把 index:jumpTo 结果并入命令面板 items。
 * 命令面板 store 侧（palette-store）提供 injectItems；此处按 query 拉取。
 */
export function useJumpToInjection(): void {
  const [query, setQuery] = useState('');
  useEffect(() => {
    // palette 输入事件桥（palette-store 提供 subscribeQuery）
    const unsub = subscribePaletteQuery(setQuery);
    return unsub;
  }, []);
  useEffect(() => {
    if (!query.trim()) {
      useUiStore.getState().setJumpResults([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      void invoke('index:jumpTo', { query, limit: 8 })
        .then((results: PageJumpResult[]) => {
          if (!cancelled) useUiStore.getState().setJumpResults(results);
        })
        .catch(() => undefined);
    }, 120);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query]);
}

type QueryListener = (q: string) => void;
const queryListeners = new Set<QueryListener>();

/** palette-store 桥：palette 输入变化时通知 jump 注入器。 */
export function subscribePaletteQuery(listener: QueryListener): () => void {
  queryListeners.add(listener);
  return () => queryListeners.delete(listener);
}

export function notifyPaletteQuery(query: string): void {
  for (const l of queryListeners) l(query);
}
