import { useState, useEffect } from 'react';
import type { SemanticAction, SemanticStatus } from '@nexnote/shared';
import { invoke } from '../../lib/ipc';
import { useI18n } from '../../lib/i18n';
import { useSettingsNav } from '../../lib/open-settings';

const parse = (text: string) =>
  text
    .split('\n')
    .map((s) => s.trim().replaceAll('\\', '/').replace(/\/+$/, ''))
    .filter(Boolean);
const button =
  'rounded-md border bg-background px-3 py-1.5 text-xs hover:bg-accent disabled:opacity-50';
export function SemanticSettingsPanel() {
  const t = useI18n();
  const [state, setState] = useState<SemanticStatus>();
  const [include, setInclude] = useState(''),
    [exclude, setExclude] = useState('');
  const [share, setShare] = useState(false);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    let active = true;
    const refresh = async (first = false) => {
      const s = await invoke('index:semantic', { action: 'status' });
      if (!active) return;
      setState(s);
      if (first) {
        setInclude(s.include.join('\n'));
        setExclude(s.exclude.join('\n'));
        setShare(s.share);
      }
    };
    void refresh(true).catch(() => setNotice(t('semantic.failed')));
    const timer = setInterval(() => void refresh().catch(() => undefined), 1500);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [t]);
  const run = async (request: SemanticAction) => {
    if (
      request.action === 'external' &&
      !window.confirm(t('semantic.confirm') + '\n' + state?.remote)
    )
      return;
    if (request.action === 'clear' && !window.confirm(t('semantic.clearConfirm'))) return;
    try {
      setState(await invoke('index:semantic', request));
      setNotice(t('semantic.saved'));
    } catch {
      setNotice(t('semantic.failed'));
    }
  };
  if (!state) return <p>{notice}</p>;
  const page = useSettingsNav.getState().page;
  return (
    <section className="space-y-5 text-[13px]" data-testid="semantic-settings">
      <div className="space-y-3 rounded-xl border p-4">
        <div className="flex items-center justify-between gap-2">
          <strong>
            {t('semantic.vector')} · {state.model}
          </strong>
          <span>
            {state.done} / {state.total}
          </span>
        </div>
        <progress className="h-1.5 w-full" value={state.done} max={state.total || 1} />
        <p role="status">{t(state.enabled ? `semantic.${state.phase}` : 'semantic.disabled')}</p>
        <div className="flex flex-wrap gap-2">
          {(
            [
              state.paused || !state.enabled ? 'resume' : 'pause',
              'rebuild',
              'disable',
              'clear',
            ] as const
          ).map((action) => (
            <button key={action} className={button} onClick={() => void run({ action })}>
              {t(`semantic.${action}`)}
            </button>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">{t('semantic.description')}</p>
        {state.external && (
          <button className={button} onClick={() => void run({ action: 'local' })}>
            {t('semantic.local')}
          </button>
        )}
        {state.remote && (
          <button className={button} onClick={() => void run({ action: 'external' })}>
            {t('semantic.external')} · {state.remote}
          </button>
        )}
      </div>
      <div className="space-y-3 rounded-xl border p-4">
        <strong>{t('semantic.scope')}</strong>
        <p className="text-xs text-muted-foreground">{t('semantic.hint')}</p>
        {page && (
          <div className="flex gap-2">
            <button className={button} onClick={() => setInclude(page)}>
              {t('semantic.current')}
            </button>
            {page.includes('/') && (
              <button
                className={button}
                onClick={() => setInclude(page.slice(0, page.lastIndexOf('/')))}
              >
                {t('semantic.folder')}
              </button>
            )}
          </div>
        )}
        <label className="block">
          {t('semantic.include')}
          <textarea
            className="mt-1 block w-full rounded-md border bg-background p-2"
            value={include}
            onChange={(e) => setInclude(e.target.value)}
          />
        </label>
        <label className="block">
          {t('semantic.exclude')}
          <textarea
            className="mt-1 block w-full rounded-md border bg-background p-2"
            value={exclude}
            onChange={(e) => setExclude(e.target.value)}
          />
        </label>
        <label className="flex items-start gap-2">
          <input
            type="checkbox"
            className="mt-1"
            checked={share}
            onChange={(e) => setShare(e.target.checked)}
          />
          {t('semantic.share')}
        </label>
        <button
          className={button}
          onClick={() =>
            void run({ action: 'scope', include: parse(include), exclude: parse(exclude), share })
          }
        >
          {t('semantic.save')}
        </button>{' '}
        <span role="status">{notice}</span>
      </div>
    </section>
  );
}
