import type { AgentTool } from './tool-registry';
import { tCurrent } from '@nexnote/shared';

/**
 * 主进程受控只读 NexNote tools。
 * 只暴露存在性/结构查询与检索能力；不提供任意命令、任意文件读写或 MCP 桥接。
 * 工具输入在执行前经 registry/网关校验，且输入不回写审计。
 */

export interface BuiltinToolDeps {
  /** Controlled document writes; paths are vault-relative and already sandboxed. */
  document?: {
    read(path: string): Promise<string>;
    write(path: string, content: string): Promise<unknown>;
    /** Shared atomic write seam used by full-mode/batch edits. */
    capture?(): { root: string; check: () => void };
    writeTransaction?(
      writes: Array<{ path: string; content: string; baseText: string }>,
      session?: { root: string; check: () => void },
    ): Promise<unknown>;
  };
  /** 三阶段检索（DEV-011 RetrievalService.retrieve）。 */
  retrieve: (query: string) => Promise<{
    sources: Array<{ path: string; title: string; snippet: string; score: number }>;
    degraded: boolean;
  }>;
  /** 当前库内页面列表（path + 标题）。 */
  listPages: () => Array<{ path: string; title: string }>;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

function readSearchInput(input: unknown): { query: string; topK?: number } {
  if (!isRecord(input) || typeof input.query !== 'string' || !input.query.trim()) {
    throw new Error(tCurrent('agent.error.INVALID_SEARCH_INPUT'));
  }
  const topK =
    input.topK === undefined ? undefined : typeof input.topK === 'number' ? input.topK : undefined;
  return { query: input.query, ...(topK !== undefined ? { topK } : {}) };
}

export function createBuiltinTools(deps: BuiltinToolDeps): AgentTool[] {
  const searchTool: AgentTool = {
    source: 'agent',
    definition: {
      name: 'search_notes',
      description: '在当前知识库内做三阶段检索（FTS + 双链 + 向量重排），返回相关页面片段。',
      access: 'read',
      requiresApproval: false,
      inputSchema: {
        type: 'object',
        properties: { query: { type: 'string' }, topK: { type: 'number' } },
        required: ['query'],
      },
    },
    async execute(input) {
      const { query, topK } = readSearchInput(input);
      const res = await deps.retrieve(query);
      const sources =
        topK && Number.isFinite(topK) && topK > 0 ? res.sources.slice(0, topK) : res.sources;
      return { degraded: res.degraded, sources };
    },
  };

  const listPagesTool: AgentTool = {
    source: 'agent',
    definition: {
      name: 'list_pages',
      description: '列出当前知识库的全部页面（相对路径与标题），用于了解库结构。',
      access: 'read',
      requiresApproval: false,
      inputSchema: { type: 'object', properties: {} },
    },
    async execute() {
      return { pages: deps.listPages() };
    },
  };

  return [searchTool, listPagesTool, ...createDocumentTools(deps)];
}
export function createDocumentTools(deps: Pick<BuiltinToolDeps, 'document'>): AgentTool[] {
  const editSelectionTool: AgentTool = {
    source: 'agent',
    definition: {
      name: 'edit_current_selection',
      description: '将当前上下文文档中的指定选区替换为 Markdown 文本。',
      access: 'write',
      requiresApproval: true,
      batchable: true,
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          expectedText: { type: 'string' },
          content: { type: 'string' },
        },
        required: ['path', 'expectedText', 'content'],
      },
    },
    async execute(input) {
      if (!deps.document) throw new Error(tCurrent('agent.error.DOCUMENT_SERVICE_UNAVAILABLE'));
      if (
        !isRecord(input) ||
        typeof input.path !== 'string' ||
        typeof input.expectedText !== 'string' ||
        typeof input.content !== 'string'
      ) {
        throw new Error(tCurrent('agent.error.INVALID_EDIT_INPUT'));
      }
      const session = deps.document.capture?.();
      const current = await deps.document.read(input.path);
      const index = current.indexOf(input.expectedText);
      if (index < 0 || current.indexOf(input.expectedText, index + 1) >= 0) {
        throw Object.assign(new Error(tCurrent('agent.error.STALE_SELECTION')), {
          code: 'STALE_SELECTION',
        });
      }
      const next =
        current.slice(0, index) + input.content + current.slice(index + input.expectedText.length);
      if (deps.document.writeTransaction) {
        await deps.document.writeTransaction(
          [{ path: input.path, content: next, baseText: current }],
          session,
        );
      } else {
        await deps.document.write(input.path, next);
      }
      return { path: input.path, operation: 'replace', chars: input.content.length };
    },
  };
  const appendDocumentTool: AgentTool = {
    source: 'agent',
    definition: {
      name: 'append_to_document',
      description: '向当前上下文文档末尾追加 Markdown 文本。',
      access: 'write',
      requiresApproval: true,
      batchable: true,
      inputSchema: {
        type: 'object',
        properties: { path: { type: 'string' }, content: { type: 'string' } },
        required: ['path', 'content'],
      },
    },
    async execute(input) {
      if (!deps.document) throw new Error(tCurrent('agent.error.DOCUMENT_SERVICE_UNAVAILABLE'));
      if (!isRecord(input) || typeof input.path !== 'string' || typeof input.content !== 'string')
        throw new Error(tCurrent('agent.error.INVALID_APPEND_INPUT'));
      const session = deps.document.capture?.();
      const current = await deps.document.read(input.path);
      const next = current + (current.endsWith('\n') ? '' : '\n') + input.content;
      if (deps.document.writeTransaction) {
        await deps.document.writeTransaction(
          [{ path: input.path, content: next, baseText: current }],
          session,
        );
      } else {
        await deps.document.write(input.path, next);
      }
      return { path: input.path, operation: 'append', chars: input.content.length };
    },
  };
  return [editSelectionTool, appendDocumentTool];
}
