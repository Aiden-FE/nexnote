import { useCallback, useEffect, useRef, useState } from 'react';
import { Sparkles } from 'lucide-react';
import type { SkillView } from '@nexnote/shared';
import { invoke } from '../../lib/ipc';
import { cn } from '../../lib/utils';
import { Button } from '../../components/ui/button';
import { DockPopover } from '../ai/chat/DockPopover';
import { setSelectedSkillIds, useSelectedSkillIds } from './chat-skill-store';
import { useI18n } from '../../lib/i18n';
import { openSettings } from '../../lib/open-settings';
import { ToolbarTooltip } from '../../editor/toolbar/Tooltip';

/** 对话 dock 工具栏的 Skill 组合选择器（多选，空 = 全部已启用）。 */
export function ChatSkillPicker() {
  const t = useI18n();
  const [open, setOpen] = useState(false);
  const [knowledgeGranted, setKnowledgeGranted] = useState<boolean | null>(null);
  const close = useCallback(() => setOpen(false), []);
  const [skills, setSkills] = useState<SkillView[]>([]);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const selected = useSelectedSkillIds();

  useEffect(() => {
    if (!open) return;
    let current = true;
    void invoke('skills:list')
      .then((list) => {
        if (current) setSkills(list.filter((skill) => skill.available));
      })
      .catch(() => {
        if (current) setSkills([]);
      });
    void invoke('index:semantic', { action: 'status' })
      .then((status) => {
        if (current) setKnowledgeGranted(status.share);
      })
      .catch(() => {
        if (current) setKnowledgeGranted(null);
      });
    return () => {
      current = false;
    };
  }, [open]);

  const enabled = skills.filter((skill) => skill.enabled);
  const toggle = (id: string): void => {
    const next = selected.includes(id) ? selected.filter((item) => item !== id) : [...selected, id];
    setSelectedSkillIds(next);
  };

  return (
    <>
      <ToolbarTooltip text={t('skills.chatPicker.title')}>
        <Button
          ref={triggerRef}
          variant="ghost"
          size="sm"
          data-testid="chat-skill-picker"
          aria-haspopup="true"
          aria-expanded={open}
          className={cn('h-7 gap-0.5 px-1.5 text-[10px]', selected.length > 0 && 'text-primary')}
          onClick={() => setOpen((value) => !value)}
          aria-label={
            selected.length
              ? t('chat.knowledge.skillCount', { count: selected.length })
              : t('skills.chatPicker.title')
          }
        >
          <Sparkles className="size-3.5" />
          {selected.length > 0 && selected.length}
        </Button>
      </ToolbarTooltip>
      <DockPopover
        open={open}
        anchorRef={triggerRef}
        onClose={close}
        placement="bottom"
        testId="chat-skill-menu"
        className="max-h-72 w-60 overflow-auto rounded-lg border bg-popover p-2 shadow-xl"
      >
        <p className="px-1 pb-1 text-[10px] text-muted-foreground">{t('skills.chatPicker.hint')}</p>
        {knowledgeGranted === false && (
          <div className="mb-1 rounded bg-muted p-2 text-[11px]">
            <p>{t('chat.knowledge.unauthorized')}</p>
            <button
              type="button"
              className="mt-1 text-primary underline"
              onClick={() => {
                close();
                openSettings('semantic');
              }}
            >
              {t('semantic.scope')}
            </button>
          </div>
        )}
        {enabled.length === 0 ? (
          <p className="px-1 py-2 text-[11px] text-muted-foreground">
            {t('skills.chatPicker.empty')}
          </p>
        ) : (
          enabled.map((skill) => (
            <label
              key={skill.id}
              className="flex cursor-pointer items-center gap-2 rounded px-1 py-1 text-[11px] hover:bg-accent"
            >
              <input
                type="checkbox"
                className="size-3.5"
                checked={selected.includes(skill.id)}
                onChange={() => toggle(skill.id)}
                data-testid={`chat-skill-option-${skill.id}`}
              />
              <span>{skill.name}</span>
              <span className="ml-auto text-[10px] text-muted-foreground">
                {skill.source === 'builtin'
                  ? t('skills.chatPicker.builtin')
                  : t('skills.chatPicker.plugin')}
              </span>
            </label>
          ))
        )}
      </DockPopover>
    </>
  );
}
