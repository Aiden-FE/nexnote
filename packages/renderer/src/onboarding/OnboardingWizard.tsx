import { useState } from 'react';
import {
  ArrowLeft,
  CloudDownload,
  FolderOpen,
  FolderPlus,
  History,
  Loader2,
  Trash2,
} from 'lucide-react';
import { invoke } from '../lib/ipc';
import type { RecentVaultEntry, VaultInspection } from '@nexnote/shared';
import { cn } from '../lib/utils';
import { CloneRemoteStep } from './CloneRemoteStep';
import { useI18n } from '../lib/i18n';

interface OnboardingWizardProps {
  recent: RecentVaultEntry[];
  /** vault:open/create 成功后由主进程广播 vault:changed，App 自行切换视图；这里仅刷新 recent。 */
  onRecentsChanged: () => void;
  /** 仅从工作区打开时提供，用于从方式选择页返回原工作区。 */
  onDismiss?: () => void;
}

type Step = 'choose' | 'create' | 'clone';

/** 首次启动和已打开工作区共用的知识库向导。 */
export function OnboardingWizard({ recent, onRecentsChanged, onDismiss }: OnboardingWizardProps) {
  const t = useI18n();
  const [step, setStep] = useState<Step>('choose');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('我的知识库');
  const [location, setLocation] = useState<Pick<VaultInspection, 'path' | 'isGitRepo'> | null>(
    null,
  );
  const [pickingLocation, setPickingLocation] = useState(false);
  const [pendingGitInitPath, setPendingGitInitPath] = useState<string | null>(null);
  const [createWithGit, setCreateWithGit] = useState(true);
  const [inspecting, setInspecting] = useState<string | null>(null);
  const [inspectResult, setInspectResult] = useState<{
    path: string;
    isObsidian: boolean;
    isGitRepo: boolean;
    entryCount: number;
  } | null>(null);

  const runOpen = async (path: string) => {
    setBusy(true);
    setError(null);
    setInspectResult(null);
    setInspecting(path);
    try {
      // 先检查目录类型（是否为 Obsidian、是否已有 Git）
      const inspection = await invoke('vault:inspect', { path });
      setInspectResult({
        path: inspection.path,
        isObsidian: inspection.isObsidian,
        isGitRepo: inspection.isGitRepo,
        entryCount: inspection.entryCount,
      });
      // 已有 Git → 直接打开
      if (inspection.isGitRepo) {
        await invoke('vault:open', { path });
        return;
      }
      // 无 Git → 显示确认对话框（pendingGitInitPath 触发 UI）
      setPendingGitInitPath(path);
      setBusy(false);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (
        'code' in (e as object) &&
        (e as { code?: string }).code === 'GIT_INITIALIZATION_REQUIRED'
      ) {
        setPendingGitInitPath(path);
        setError(null);
      } else {
        setError(message);
      }
      setBusy(false);
    } finally {
      setInspecting(null);
    }
  };

  const confirmGitInitialization = async (): Promise<void> => {
    if (!pendingGitInitPath) return;
    setBusy(true);
    setError(null);
    try {
      await invoke('vault:open', { path: pendingGitInitPath, initGit: true });
      setPendingGitInitPath(null);
      setInspectResult(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  const openingExistingVault = location?.isGitRepo === true;

  const submitLocation = async () => {
    if (busy || pickingLocation || !location) return;
    setBusy(true);
    setError(null);
    try {
      if (location.isGitRepo) {
        await invoke('vault:open', { path: location.path });
      } else {
        await invoke('vault:create', { parentDir: location.path, name, initGit: createWithGit });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  const pickLocation = async () => {
    if (busy || pickingLocation) return;
    setPickingLocation(true);
    setError(null);
    try {
      const picked = await invoke('vault:pickDirectory');
      if (!picked) return;
      setLocation(null);
      setInspecting(picked);
      const inspection = await invoke('vault:inspect', { path: picked });
      if (!inspection.exists || !inspection.isDirectory) {
        setError(
          t(inspection.exists ? 'vault.error.PATH_NOT_DIRECTORY' : 'vault.error.PATH_NOT_FOUND', {
            path: picked,
          }),
        );
        return;
      }
      setLocation({ path: picked, isGitRepo: inspection.isGitRepo });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setInspecting(null);
      setPickingLocation(false);
    }
  };

  const removeRecent = async (path: string) => {
    try {
      await invoke('vault:removeRecent', { path });
      onRecentsChanged();
    } catch {
      /* ignore */
    }
  };

  const changeStep = (next: Step): void => {
    setError(null);
    setPendingGitInitPath(null);
    setInspectResult(null);
    setStep(next);
  };

  return (
    <div data-testid="onboarding" className="flex h-full overflow-y-auto bg-background p-6">
      <div className="m-auto w-full max-w-xl">
        <div className="mb-8 text-center">
          <div className="mx-auto mb-4 flex size-14 items-center justify-center rounded-2xl bg-primary text-xl font-bold text-primary-foreground">
            N
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">
            {t('onboarding.title')}
          </h1>
          <p className="mt-1.5 text-sm text-muted-foreground">{t('onboarding.subtitle')}</p>
        </div>

        {inspecting && (
          <p
            data-testid="onboarding-inspecting"
            className="mb-4 flex items-center gap-2 rounded-md border bg-muted/50 px-3 py-2 text-xs text-muted-foreground"
          >
            <Loader2 className="size-3.5 animate-spin" />
            {t('onboarding.inspecting', { path: inspecting })}
          </p>
        )}

        {error && (
          <p
            data-testid="onboarding-error"
            className="mb-4 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
          >
            {error}
          </p>
        )}

        {pendingGitInitPath && (
          <section
            data-testid="git-init-confirmation"
            className="mb-4 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm"
          >
            <p className="font-medium">{t('onboarding.gitInit.title')}</p>
            {inspectResult?.isObsidian && (
              <p className="mt-1 text-xs text-muted-foreground">
                {t('onboarding.gitInit.obsidian')}
              </p>
            )}
            <p className="mt-1 text-xs text-muted-foreground">
              {t('onboarding.gitInit.confirmBefore')}{' '}
              <code className="break-all">{pendingGitInitPath}</code>
              {t('onboarding.gitInit.confirmAfter')}
            </p>
            <div className="mt-3 flex gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void confirmGitInitialization()}
                className="rounded bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground disabled:opacity-50"
              >
                {busy ? t('onboarding.gitInit.initializing') : t('onboarding.gitInit.open')}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setPendingGitInitPath(null);
                  setInspectResult(null);
                }}
                className="rounded border px-3 py-1.5 text-xs hover:bg-accent"
              >
                {t('onboarding.gitInit.cancel')}
              </button>
            </div>
          </section>
        )}

        {step === 'choose' && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {onDismiss && (
              <button
                type="button"
                disabled={busy}
                onClick={onDismiss}
                className="col-span-full flex w-fit items-center gap-2 rounded px-2 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50"
                aria-label={t('onboarding.backToWorkspace')}
              >
                <ArrowLeft className="size-4" />
                {t('onboarding.backToWorkspace')}
              </button>
            )}
            <OptionCard
              icon={FolderPlus}
              title={t('onboarding.choose.newVault')}
              desc={t('onboarding.choose.newVault.desc')}
              disabled={busy}
              onClick={() => changeStep('create')}
            />
            <OptionCard
              icon={FolderOpen}
              title={t('onboarding.choose.openFolder')}
              desc={t('onboarding.choose.openFolder.desc')}
              disabled={busy}
              onClick={async () => {
                try {
                  const picked = await invoke('vault:pickDirectory');
                  if (picked) await runOpen(picked);
                } catch (e) {
                  setError(e instanceof Error ? e.message : String(e));
                }
              }}
            />
            <OptionCard
              icon={CloudDownload}
              title={t('onboarding.choose.clone')}
              desc={t('onboarding.choose.clone.desc')}
              disabled={busy}
              onClick={() => changeStep('clone')}
            />

            {recent.length > 0 && (
              <section className="col-span-full mt-2">
                <h2 className="mb-2 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                  <History className="size-3.5" />
                  {t('onboarding.choose.recent')}
                </h2>
                <ul className="overflow-hidden rounded-lg border">
                  {recent.slice(0, 5).map((entry) => (
                    <li
                      key={entry.path}
                      className="flex items-center gap-2 border-b px-3 py-2 text-sm last:border-b-0 hover:bg-accent/40"
                    >
                      <FolderOpen className="size-4 shrink-0 text-muted-foreground" />
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void runOpen(entry.path)}
                        className="min-w-0 flex-1 text-left"
                        title={entry.path}
                      >
                        <span className="block truncate font-medium">{entry.name}</span>
                        <span className="block truncate text-[11px] text-muted-foreground">
                          {entry.path}
                        </span>
                      </button>
                      <button
                        type="button"
                        aria-label={t('onboarding.recent.remove', { name: entry.name })}
                        title={t('onboarding.recent.remove.title')}
                        onClick={() => void removeRecent(entry.path)}
                        className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}

        {step === 'clone' && (
          <CloneRemoteStep onSuccess={() => undefined} onBack={() => changeStep('choose')} />
        )}
        {step === 'create' && (
          <div className="rounded-xl border bg-card p-5">
            <div className="mb-4 flex items-center gap-2">
              <button
                type="button"
                disabled={busy || pickingLocation}
                onClick={() => changeStep('choose')}
                className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50"
                aria-label={t('onboarding.create.back')}
                title={t('onboarding.create.back')}
              >
                <ArrowLeft className="size-4" />
              </button>
              <h2 className="text-sm font-semibold">{t('onboarding.create.title')}</h2>
            </div>

            {!openingExistingVault && (
              <label className="mb-4 block text-xs font-medium text-muted-foreground">
                {t('onboarding.create.name')}
                <input
                  data-testid="vault-name-input"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={t('onboarding.create.name.placeholder')}
                  className="mt-1.5 h-9 w-full rounded-md border bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-ring/40"
                />
              </label>
            )}

            <label className="mb-1.5 block text-xs font-medium text-muted-foreground">
              {t('onboarding.create.location')}
            </label>
            <div className="mb-5 flex items-center gap-2">
              <span className="flex h-9 min-w-0 flex-1 items-center truncate rounded-md border bg-muted/50 px-3 text-xs text-muted-foreground">
                {location?.path ?? t('onboarding.create.location.unselected')}
              </span>
              <button
                type="button"
                disabled={busy || pickingLocation}
                onClick={() => void pickLocation()}
                className="h-9 shrink-0 rounded-md border bg-background px-3 text-xs font-medium hover:bg-accent disabled:opacity-50"
              >
                {t('onboarding.create.location.pick')}
              </button>
            </div>

            {!openingExistingVault && (
              <label className="mb-5 flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={createWithGit}
                  onChange={(e) => setCreateWithGit(e.target.checked)}
                  className="size-3.5"
                />
                {t('onboarding.create.withGit')}
              </label>
            )}

            <button
              type="button"
              data-testid={
                openingExistingVault ? 'open-existing-vault-button' : 'create-vault-button'
              }
              disabled={
                busy || pickingLocation || !location || (!openingExistingVault && !name.trim())
              }
              onClick={() => void submitLocation()}
              className={cn(
                'flex h-9 w-full items-center justify-center gap-2 rounded-md bg-primary text-sm font-medium text-primary-foreground',
                'hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50',
              )}
            >
              {busy && <Loader2 className="size-4 animate-spin" />}
              {openingExistingVault
                ? t(
                    busy
                      ? 'onboarding.create.existingGit.working'
                      : 'onboarding.create.existingGit.open',
                  )
                : t(busy ? 'onboarding.create.working' : 'onboarding.create.submit')}
            </button>
            <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground">
              {openingExistingVault
                ? t('onboarding.create.existingGit.hint')
                : t(
                    createWithGit
                      ? 'onboarding.create.hint.withGit'
                      : 'onboarding.create.hint.withoutGit',
                  )}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

function OptionCard({
  icon: Icon,
  title,
  desc,
  badge,
  disabled,
  onClick,
}: {
  icon: typeof FolderPlus;
  title: string;
  desc: string;
  badge?: string;
  disabled?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'flex flex-col items-start gap-2 rounded-xl border bg-card p-4 text-left',
        disabled
          ? 'cursor-not-allowed opacity-60'
          : 'hover:border-ring/50 hover:bg-accent/40 transition-colors',
      )}
    >
      <div className="flex w-full items-center justify-between">
        <Icon className="size-5 text-muted-foreground" />
        {badge && (
          <span className="rounded-full border bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">
            {badge}
          </span>
        )}
      </div>
      <span className="text-sm font-medium">{title}</span>
      <span className="text-xs leading-relaxed text-muted-foreground">{desc}</span>
    </button>
  );
}
