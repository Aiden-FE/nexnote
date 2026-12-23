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
import { useChatStore, type AskPayload } from './chat-store';
import type { ChatContextChip } from './context';
import { activePageRef, addSelectionContext, refreshAutoDocumentChip } from './chat-context-bridge';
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
let navigation = 0;
let vaultGeneration = 0;
let historyRequest = 0;
const drafts = new Map<
  string,
  { input: string; chips: ChatContextChip[]; session?: ChatSession }
>();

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
  if (working === session) {
    status = nextStatus;
    lastError = nextStatus === 'failed' ? error : undefined;
  }
  try {
    await client.saveChat(session, nextStatus, error);
    if (working !== session) return;
    draft = false;
    sync();
    await searchSessions();
  } catch (e) {
    if (working === session)
      useChatStore
        .getState()
        .setError(t('chat.error.autoSaveFailed', { message: errorMessage(e) }));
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
  onEvent('vault:changed', () => {
    navigation++;
    vaultGeneration++;
    drafts.clear();
    working = null;
    pendingMeta = null;
    void cancelActiveStream();
    useChatStore.getState().reset();
  });
  onEvent('agent:runEvent', ({ runId: sid, event }) => {
    const deliver = () => {
      if (sid !== runId || !working) return;
      const assistant = working.turns[working.turns.length - 1];
      if (!assistant || assistant.role !== 'assistant') return;
      if (event.type === 'context') {
        pendingMeta = {
          sources: event.sources as ChatTurnMeta['sources'],
          degraded: event.degraded,
          retrievalModel: event.retrievalModel ?? pendingMeta?.retrievalModel ?? null,
          knowledgeStatus: event.knowledgeStatus,
        };
        assistant.meta = pendingMeta;
        sync();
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
  const store = useChatStore.getState();
  store.setStreaming(false);
  store.setRunningTool(null);
  store.setPendingApproval(null);
  if (id) await invoke('agent:cancel', { runId: id }).catch(() => undefined);
}

/** 刷新历史列表；传入 query 时由主进程按标题过滤。 */
export async function searchSessions(query?: string): Promise<void> {
  const request = ++historyRequest;
  const generation = vaultGeneration;
  try {
    const summaries = await client.listChats(query);
    if (request === historyRequest && generation === vaultGeneration)
      useChatStore.getState().setSummaries(summaries);
  } catch {
    // vault 未就绪等场景静默
  }
}

async function suspendSession(): Promise<void> {
  const store = useChatStore.getState();
  const interrupted = store.streaming && working;
  if (interrupted) {
    const assistant = interrupted.turns.at(-1);
    if (assistant?.role === 'assistant' && pendingMeta) assistant.meta = pendingMeta;
  }
  pendingMeta = null;
  const cancellation = cancelActiveStream();
  if (interrupted) await persist(interrupted, 'cancelled');
  await cancellation;
}

function activateSession(
  session: Awaited<ReturnType<typeof client.getChat>>,
  unsaved: boolean,
): void {
  const store = useChatStore.getState();
  if (working) {
    drafts.set(working.path, {
      input: store.input,
      chips: store.chips.filter((chip) => !chip.auto),
      ...(draft && { session: working }),
    });
  }
  const savedDraft = drafts.get(session.path);
  drafts.delete(session.path);
  working = session;
  draft = unsaved;
  status = session.status ?? 'complete';
  lastError = session.error;
  store.setInput(savedDraft?.input ?? '');
  store.setChips(savedDraft?.chips ?? []);
  useChatStore
    .getState()
    .setError(
      status === 'failed' && session.error
        ? t('chat.error.lastTurnFailed', { message: session.error })
        : null,
    );
  useChatStore.getState().setModelLabel(working.meta.model ?? null);
  sync();
  refreshAutoDocumentChip();
}

async function navigateChat(
  load: () => Promise<{ session: Awaited<ReturnType<typeof client.getChat>>; unsaved: boolean }>,
): Promise<boolean> {
  const request = ++navigation;
  useChatStore.setState({ switching: true });
  try {
    const { session, unsaved } = await load();
    if (request !== navigation) return false;
    if (session.path !== working?.path) {
      await suspendSession();
      if (request !== navigation) return false;
      activateSession(session, unsaved);
    }
    return true;
  } catch (error) {
    if (request === navigation) useChatStore.getState().setError(errorMessage(error));
    return false;
  } finally {
    if (request === navigation) useChatStore.setState({ switching: false });
  }
}

export async function startNewSession(): Promise<void> {
  await navigateChat(async () => ({ session: await client.newChat(), unsaved: true }));
}

export async function openSession(path: string): Promise<void> {
  if (path === working?.path) {
    navigation++;
    useChatStore.setState({ switching: false });
    return;
  }
  await navigateChat(async () => {
    const cached = drafts.get(path)?.session;
    return cached
      ? { session: cached, unsaved: true }
      : { session: await client.getChat(path), unsaved: false };
  });
}

export async function openDocumentChat(payload: AskPayload): Promise<boolean> {
  const path = payload.docPath;
  const request = navigation + 1;
  const opened = await navigateChat(async () => {
    if (path && working?.meta.sourceDocumentPath === path)
      return { session: working, unsaved: draft };
    if (path) {
      const cached = [...drafts.values()]
        .map((entry) => entry.session)
        .find((session) => session?.meta.sourceDocumentPath === path);
      const recent = (await client.listChats()).find(
        (session) => session.sourceDocumentPath === path,
      );
      if (cached && (!recent || cached.meta.updatedAt > recent.updatedAt))
        return { session: cached, unsaved: true };
      if (recent) {
        const session = await client.getChat(recent.path);
        if (session.meta.sourceDocumentPath === path) return { session, unsaved: false };
      }
    }
    const session = await client.newChat();
    if (path) session.meta.sourceDocumentPath = path;
    return { session, unsaved: true };
  });
  if (!opened || request !== navigation || (path && working?.meta.sourceDocumentPath !== path))
    return false;
  addSelectionContext(payload);
  return true;
}

export function stopStream(): void {
  void suspendSession();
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
  if (!content || store.streaming || store.switching) return;

  store.setError(null);
  const request = navigation;
  const generation = vaultGeneration;
  const chips = store.chips;
  const skillIds = getSelectedSkillIds();
  const editorPath = activePageRef()?.path;
  const events = new Map<string, Array<() => void>>();
  early = events;
  store.setStreaming(true);
  if (!working) {
    try {
      const session = await client.newChat();
      if (generation !== vaultGeneration || early !== events) return;
      if (request !== navigation) {
        early = null;
        store.setStreaming(false);
        return;
      }
      working = session;
      draft = true;
    } catch (error) {
      if (early === events) {
        early = null;
        store.setStreaming(false);
        store.setError(errorMessage(error));
      }
      return;
    }
  }
  const session = working;
  if (session.turns.length === 0) {
    session.meta.title = content.slice(0, 24) || t('chat.default.title');
  }
  session.meta.updatedAt = new Date().toISOString();
  session.turns.push({ role: 'user', content });
  session.turns.push({ role: 'assistant', content: '' });
  sync();

  // 自动保存：用户消息与「streaming」未完成标记落盘（重启可续聊，并可见未完成状态）。
  await persist(session, 'streaming');

  // 上下文正文与 skill 选择透传给主进程；主进程负责 Skill 验证、召回和 prompt 组装。
  if (early !== events || working !== session) return;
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
    if (early !== events || working !== session) return;
    const { runId: sid } = await invoke('agent:run:chat', {
      messages,
      skillIds,
      contextText,
      permissionMode: session.meta.permissionMode ?? 'conversation',
      contextPaths: session.meta.sourceDocumentPath
        ? [session.meta.sourceDocumentPath]
        : editorPath
          ? [editorPath]
          : [],
    });
    if (early !== events || working !== session) {
      await invoke('agent:cancel', { runId: sid });
      return;
    }
    early = null;
    runId = sid;
    events.get(sid)?.forEach((deliver) => deliver());
  } catch (e) {
    if (early !== events || working !== session) return;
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
  const session = working;
  const generation = vaultGeneration;
  await persist(session, status === 'streaming' ? 'cancelled' : status, lastError);
  if (generation !== vaultGeneration) return null;
  const info = await client.saveChatAsDocument(session.path, userAsQuote);
  if (generation !== vaultGeneration) return null;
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
