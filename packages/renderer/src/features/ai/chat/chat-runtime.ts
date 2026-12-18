import type {
  ChatMessage,
  ChatPermissionMode,
  ChatSession,
  ChatSessionStatus,
  ChatTurn,
  ChatTurnMeta,
} from '@nexnote/shared';
import { invoke, onEvent } from '../../../lib/ipc';
import { t } from '../../../lib/i18n';
import { getSelectedSkillIds } from '../../skills/chat-skill-store';
import { useChatStore } from './chat-store';
import { activePageRef } from './chat-context-bridge';
import * as client from './chat-client';

let working: ChatSession | null = null;
let draft = false;
let runId: string | null = null;
let pendingMeta: ChatTurnMeta | null = null;
/** 当前会话末次持久化状态（重启后从 JSONL 读回，用于未完成提示与续聊）。 */
let status: ChatSessionStatus = 'complete';
let lastError: string | undefined;
let subscribed = false;
let early: Map<string, Array<() => void>> | null = null;

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function sync(): void {
  if (working) {
    useChatStore.getState().setPermissionMode(working.meta.permissionMode ?? 'conversation');
    useChatStore.getState().setActive(clone(working), draft, status);
  }
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** 持久化会话（追加/重写 JSONL 快照）；状态标记随写入一并落盘。 */
async function persist(
  session: ChatSession,
  nextStatus: ChatSessionStatus = status,
  error?: string,
): Promise<void> {
  session.meta.updatedAt = new Date().toISOString();
  status = nextStatus;
  lastError = nextStatus === 'failed' ? error : undefined;
  try {
    await client.saveChat(session, nextStatus, error);
    draft = false;
    sync();
    await searchSessions();
  } catch (e) {
    useChatStore.getState().setError(t('chat.error.autoSaveFailed', { message: errorMessage(e) }));
  }
}

function finalizeStream(nextStatus: ChatSessionStatus, error?: string): void {
  runId = null;
  useChatStore.getState().setStreaming(false);
  // 流结束/取消/失败时清掉残留的待审批与执行中工具：主进程会一并撤销（revokeRun）。
  useChatStore.getState().setPendingApproval(null);
  useChatStore.getState().setRunningTool(null);
  if (working) {
    const assistant = working.turns[working.turns.length - 1];
    if (assistant?.role === 'assistant' && pendingMeta) assistant.meta = pendingMeta;
    pendingMeta = null;
    void persist(working, nextStatus, error);
  }
}

/** 订阅统一流事件（幂等，模块加载一次）。 */
export function initChatRuntime(): void {
  if (subscribed) return;
  subscribed = true;
  onEvent('agent:runEvent', ({ runId: sid, event }) => {
    const deliver = () => {
      if (sid !== runId || !working) return;
      const assistant = working.turns[working.turns.length - 1];
      if (!assistant || assistant.role !== 'assistant') return;
      if (event.type === 'context') {
        pendingMeta = {
          sources: event.sources as ChatTurnMeta['sources'],
          degraded: event.degraded,
          retrievalModel: event.retrievalModel ?? null,
        };
      } else if (event.type === 'start') {
        useChatStore.getState().setModelLabel(event.model);
        working.meta.model = event.model;
      } else if (event.type === 'delta') {
        // 模型开始出字说明执行阶段已结束：收起「执行中」指示。
        useChatStore.getState().setRunningTool(null);
        assistant.content += event.text;
        sync();
      } else if (event.type === 'tool') {
        // 注意：`started` 在模型发起调用时就会到达（早于审批），此时文案还不能说
        // 「已批准」。执行中标记由审批回调置位；`completed` 也不清除——工具返回后
        // 模型还要再写一段回复，那段时间同样需要可见反馈（由 delta/finalize 收尾）。
        if (event.status === 'denied' || event.status === 'failed') {
          useChatStore.getState().setRunningTool(null);
        }
        sync();
      } else if (event.type === 'approvalRequired') {
        // 主进程 gateway 在执行写工具前发审批请求：渲染层显示 banner。
        useChatStore.getState().setPendingApproval({
          approvalId: event.approvalId,
          tool: event.tool,
          summary: event.summary,
          expiresAt: event.expiresAt,
        });
      } else if (event.type === 'done') {
        finalizeStream('complete');
      } else if (event.type === 'error') {
        const message = `${event.message}${event.code ? `（${event.code}）` : ''}`;
        useChatStore.getState().setError(message);
        finalizeStream('failed', message);
      }
    };
    if (early) {
      const events = early.get(sid) ?? [];
      events.push(deliver);
      early.set(sid, events);
    } else deliver();
  });
}

async function cancelActiveStream(): Promise<void> {
  early = null;
  const id = runId;
  runId = null;
  if (id) await invoke('agent:cancel', { runId: id }).catch(() => undefined);
  useChatStore.getState().setStreaming(false);
  useChatStore.getState().setRunningTool(null);
}

/** 刷新历史列表；传入 query 时由主进程按标题过滤。 */
export async function searchSessions(query?: string): Promise<void> {
  try {
    useChatStore.getState().setSummaries(await client.listChats(query));
  } catch {
    // vault 未就绪等场景静默
  }
}

export async function startNewSession(): Promise<void> {
  await cancelActiveStream();
  working = await client.newChat();
  draft = true;
  status = 'complete';
  lastError = undefined;
  useChatStore.getState().setError(null);
  useChatStore.getState().setModelLabel(null);
  sync();
}

/** 打开历史会话续聊；读回其未完成/失败状态标记。 */
export async function openSession(path: string): Promise<void> {
  await cancelActiveStream();
  const session = await client.getChat(path);
  working = session;
  draft = false;
  status = session.status ?? 'complete';
  lastError = session.error;
  useChatStore
    .getState()
    .setError(
      status === 'failed' && session.error
        ? t('chat.error.lastTurnFailed', { message: session.error })
        : null,
    );
  useChatStore.getState().setModelLabel(working.meta.model ?? null);
  sync();
}

export function stopStream(): void {
  void cancelActiveStream().then(() => {
    if (!working) return;
    const assistant = working.turns[working.turns.length - 1];
    if (assistant?.role === 'assistant' && pendingMeta) assistant.meta = pendingMeta;
    pendingMeta = null;
    void persist(working, 'cancelled');
  });
}

/** 修改当前会话权限并立即追加 JSONL 快照；仅影响后续 Agent 操作。 */
export async function setPermissionMode(mode: ChatPermissionMode): Promise<void> {
  if (!working) return;
  working.meta.permissionMode = mode;
  useChatStore.getState().setPermissionMode(mode);
  await persist(working, status);
}

/** 发送一条用户消息并流式获取回答（含上下文注入与召回来源）。 */
export async function sendMessage(rawText: string): Promise<void> {
  const store = useChatStore.getState();
  const content = rawText.trim();
  if (!content || store.streaming) return;

  store.setError(null);
  if (!working) {
    working = await client.newChat();
    draft = true;
  }
  const session = working;
  if (session.turns.length === 0) {
    session.meta.title = content.slice(0, 24) || t('chat.default.title');
  }
  session.meta.updatedAt = new Date().toISOString();
  session.turns.push({ role: 'user', content });
  session.turns.push({ role: 'assistant', content: '' });
  sync();
  store.setStreaming(true);

  // 自动保存：用户消息与「streaming」未完成标记落盘（重启可续聊，并可见未完成状态）。
  await persist(session, 'streaming');

  // 上下文正文与 skill 选择透传给主进程；主进程负责 Skill 验证、召回和 prompt 组装。
  const chips = useChatStore.getState().chips;
  const policy = chips.length
    ? await invoke('index:semantic', { action: 'status' }).catch(() => null)
    : null;
  const contextText = chips
    .filter((chip) => {
      if (!chip.auto && !chip.path) return true;
      if (!policy || !chip.path) return false;
      const match = (p: string) => chip.path === p || chip.path?.startsWith(p + '/');
      return (
        (!chip.auto || policy.share) &&
        !policy.exclude.some(match) &&
        (!policy.include.length || policy.include.some(match))
      );
    })
    .map((chip) => chip.text)
    .filter(Boolean)
    .join('\n\n');
  const prior = session.turns.slice(0, session.turns.length - 2);
  const messages: ChatMessage[] = [];
  for (const turn of prior) messages.push({ role: turn.role, content: turn.content });
  messages.push({ role: 'user', content });

  try {
    const events = new Map<string, Array<() => void>>();
    early = events;
    const { runId: sid } = await invoke('agent:run:chat', {
      messages,
      skillIds: getSelectedSkillIds(),
      contextText,
      permissionMode: session.meta.permissionMode ?? 'conversation',
      contextPaths: activePageRef()?.path ? [activePageRef()!.path] : [],
    });
    if (early !== events || working !== session) {
      await invoke('agent:cancel', { runId: sid });
      return;
    }
    early = null;
    runId = sid;
    events.get(sid)?.forEach((deliver) => deliver());
  } catch (e) {
    early = null;
    runId = null;
    useChatStore.getState().setStreaming(false);
    useChatStore.getState().setError(errorMessage(e));
    if (working) await persist(working, 'failed', errorMessage(e));
  }
}

/** 将会话导出为普通页面并在当前 tab 打开；返回新文档路径。 */
export async function saveActiveAsDocument(userAsQuote: boolean): Promise<string | null> {
  if (!working) return null;
  await persist(working, status === 'streaming' ? 'cancelled' : status, lastError);
  const info = await client.saveChatAsDocument(working.path, userAsQuote);
  await searchSessions();
  return info.path;
}

/** 取最后一条 assistant 回答正文（插入编辑器用）。 */
export function lastAssistantContent(): string | null {
  if (!working) return null;
  for (let i = working.turns.length - 1; i >= 0; i -= 1) {
    const turn: ChatTurn = working.turns[i]!;
    if (turn.role === 'assistant' && turn.content.trim()) return turn.content;
  }
  return null;
}
