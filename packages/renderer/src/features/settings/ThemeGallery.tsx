import { useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { Check, Monitor } from 'lucide-react';
import { THEME_PRESETS, type ThemePreset, type ThemePreference } from '@nexnote/shared';
import { useSettingsStore } from '../../stores/settings-store';
import { useI18n } from '../../lib/i18n';
import { cn } from '../../lib/utils';

/**
 * 设置 → 外观 → 主题：12 套完整配置（3 基础 + 9 风格）。
 * 卡片只是设置存储的投影；真正应用到全局的是 ThemeProvider 对同一事实源的订阅。
 */
export function ThemeGallery() {
  const t = useI18n();
  const current = useSettingsStore((s) => s.global?.appearance.theme ?? 'system');
  const setGlobal = useSettingsStore((s) => s.setGlobal);
  const [saving, setSaving] = useState<ThemePreference | null>(null);
  const [failed, setFailed] = useState(false);
  const cardRefs = useRef(new Map<ThemePreference, HTMLButtonElement>());

  const apply = (id: ThemePreference): void => {
    if (id === current || saving) return;
    setSaving(id);
    setFailed(false);
    void setGlobal({ appearance: { theme: id } })
      .catch(() => setFailed(true))
      .finally(() => setSaving(null));
  };

  const onGroupKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    items: readonly ThemePreset[],
    index: number,
  ): void => {
    let next = index;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (index + 1) % items.length;
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp')
      next = (index - 1 + items.length) % items.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = items.length - 1;
    else return;
    event.preventDefault();
    const target = items[next];
    if (!target) return;
    cardRefs.current.get(target.id)?.focus();
    apply(target.id);
  };

  const renderCard = (
    preset: ThemePreset,
    index: number,
    items: readonly ThemePreset[],
    selected: boolean,
    tabbable: boolean,
  ): React.JSX.Element => {
    const swatch = {
      '--sw-bg': preset.preview.bg,
      '--sw-surface': preset.preview.surface,
      '--sw-rail': preset.preview.rail,
      '--sw-ink': preset.preview.ink,
      '--sw-accent': preset.preview.accent,
      '--sw-accent-ink': preset.preview.accentInk,
    } as CSSProperties;
    const mode = preset.id === 'system' ? 'AUTO' : preset.mode.toUpperCase();
    return (
      <button
        key={preset.id}
        ref={(node) => {
          if (node) cardRefs.current.set(preset.id, node);
          else cardRefs.current.delete(preset.id);
        }}
        type="button"
        role="radio"
        aria-checked={selected}
        tabIndex={tabbable ? 0 : -1}
        data-testid={`theme-choice-${preset.id}`}
        data-theme-id={preset.id}
        data-selected={selected ? 'true' : undefined}
        aria-busy={saving === preset.id || undefined}
        onClick={() => apply(preset.id)}
        onKeyDown={(event) => onGroupKeyDown(event, items, index)}
        className={cn(
          'nx-theme-choice',
          preset.group === 'base' && 'is-base',
          selected && 'is-selected',
        )}
      >
        <span
          className={cn('nx-theme-swatch', preset.id === 'system' && 'is-system')}
          style={swatch}
          aria-hidden="true"
        >
          <span className="nx-theme-swatch-rail" />
          <span className="nx-theme-swatch-surface">
            <span className="nx-theme-swatch-line" />
            <span className="nx-theme-swatch-line is-short" />
            <span className="nx-theme-swatch-button" />
          </span>
          {preset.id === 'system' && (
            <span className="nx-theme-swatch-auto">
              <Monitor className="size-3" />
            </span>
          )}
        </span>
        <span className="nx-theme-choice-copy">
          <span className="nx-theme-choice-title">
            <strong>{t(preset.labelKey)}</strong>
            <small>
              {preset.englishName} · {mode}
            </small>
          </span>
          <span className="nx-theme-choice-desc">{t(preset.descriptionKey)}</span>
        </span>
        <span className="nx-theme-choice-check" aria-hidden="true">
          {selected && <Check className="size-3" />}
        </span>
      </button>
    );
  };

  const renderGroup = (groupLabel: string, themes: readonly ThemePreset[]): React.JSX.Element => {
    const selectedIndex = themes.findIndex((preset) => preset.id === current);
    return (
      <div
        role="radiogroup"
        aria-label={groupLabel}
        className={cn('nx-theme-grid', themes[0]?.group === 'base' && 'is-base')}
      >
        {themes.map((preset, index) =>
          renderCard(
            preset,
            index,
            themes,
            preset.id === current,
            preset.id === current || (selectedIndex < 0 && index === 0),
          ),
        )}
      </div>
    );
  };

  const baseThemes = THEME_PRESETS.filter((theme) => theme.group === 'base');
  const styleThemes = THEME_PRESETS.filter((theme) => theme.group === 'style');

  return (
    <div className="nx-theme-gallery" data-testid="theme-gallery">
      <div className="nx-theme-gallery-top">
        <div className="nx-theme-group-heading">
          <strong>{t('settings.theme.section.base')}</strong>
          <span>{t('settings.theme.section.baseHint')}</span>
        </div>
        <span className="nx-theme-count">
          {t('settings.theme.total', { count: THEME_PRESETS.length })}
        </span>
      </div>
      {renderGroup(t('settings.theme.groupBaseLabel'), baseThemes)}
      <div className="nx-theme-group-heading">
        <strong>{t('settings.theme.section.style')}</strong>
        <span>{t('settings.theme.section.styleHint')}</span>
      </div>
      {renderGroup(t('settings.theme.groupStyleLabel'), styleThemes)}
      <div className="nx-theme-gallery-note">
        <span className="size-1.5 shrink-0 rounded-full bg-primary" aria-hidden="true" />
        <span>{t('settings.theme.note')}</span>
      </div>
      {failed && (
        <p role="alert" className="mt-2 text-xs text-destructive">
          {t('settings.theme.saveFailed')}
        </p>
      )}
    </div>
  );
}
