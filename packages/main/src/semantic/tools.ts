import type { RetrievalSource } from '@nexnote/shared';
import type { AgentTool } from '../agent/tool-registry';
import type { LinkIndexService, CandidateBlock } from '../indexer/index-service';
import type { RetrievalService } from '../retrieval/retrieval-service';
import type { SemanticService } from './service';

const descriptions = {
  search_notes:
    'Search vault by meaning or keyword. Use hybrid by default. Rephrase to investigate missing evidence.',
  read_note: 'Read a note by exact path from the index. Offset is a block number.',
  read_note_section: 'Read a section by heading or block ID within a note.',
  get_related_notes: 'Find semantically related notes for a path.',
  get_backlinks: 'List pages referring to a note.',
  get_outgoing_links: 'List notes linked from a note.',
  list_pages: 'List accessible pages.',
  list_tags: 'List tags with counts for accessible pages.',
};
export const knowledgeNames = Object.keys(descriptions);
function source(b: CandidateBlock): RetrievalSource {
  return {
    path: b.path,
    title: b.title,
    blockId: b.blockId,
    blockType: b.blockType,
    position: b.position,
    snippet: b.content.slice(0, 4000),
    score: 1,
    vectorSim: null,
    confidenceScore: null,
    via: 'links',
  };
}
export function knowledgeTools(
  index: LinkIndexService,
  retrieval: RetrievalService,
  semantic: SemanticService,
): AgentTool[] {
  return Object.entries(descriptions).map(([name, description]) => {
    const search = name === 'search_notes',
      needsPath = !search && !name.startsWith('list_');
    return {
      source: 'agent',
      definition: {
        name,
        description,
        access: 'read',
        requiresApproval: false,
        inputSchema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            ...(search
              ? {
                  query: { type: 'string' },
                  mode: { type: 'string', enum: ['keyword', 'semantic', 'hybrid'] },
                }
              : {}),
            ...(needsPath ? { path: { type: 'string' } } : {}),
            ...(name === 'read_note_section' ? { section: { type: 'string' } } : {}),
            offset: { type: 'integer', minimum: 0 },
            topK: { type: 'integer', minimum: 1, maximum: 30 },
          },
          required: search
            ? ['query']
            : needsPath
              ? name === 'read_note_section'
                ? ['path', 'section']
                : ['path']
              : [],
        },
      },
      async execute(input) {
        const access = semantic.access;
        if (!access || !input || typeof input !== 'object')
          throw Error('Knowledge access disabled');
        const { path, query, mode, section, topK, offset } = input as Record<string, unknown>;
        const limit =
          typeof topK === 'number' && Number.isInteger(topK) ? Math.max(1, Math.min(30, topK)) : 8;
        const start =
          typeof offset === 'number' && Number.isInteger(offset) && offset > 0 ? offset : 0;
        if (search) {
          if (typeof query !== 'string' || !query.trim()) throw Error('Missing query');
          const result = await retrieval.retrieve({
            query,
            topK: limit,
            mode: mode === 'semantic' || mode === 'keyword' ? mode : 'hybrid',
          });
          if (access !== semantic.access) throw Error('Knowledge scope changed');
          return { sources: result.sources, degraded: result.degraded };
        }
        if (needsPath) {
          if (typeof path !== 'string' || !semantic.allows(path)) throw Error('Note unavailable');
          const blocks = index.blocksForPaths([path]);
          if (!blocks.length) throw Error('Note unavailable');
          if (name === 'get_related_notes') {
            const sources = await semantic.search(
              blocks[0]!.title +
                ' ' +
                blocks
                  .slice(0, 3)
                  .map((b) => b.content)
                  .join(' '),
              true,
              limit + 1,
            );
            if (access !== semantic.access) throw Error('Knowledge scope changed');
            return { sources: sources.filter((s) => s.path !== path).slice(0, limit) };
          }
          if (name.startsWith('read_')) {
            let items = blocks;
            if (name === 'read_note_section') {
              const i = blocks.findIndex(
                (b) =>
                  typeof section === 'string' &&
                  (b.blockId === section || b.content.replace(/^#+\s+/, '').trim() === section),
              );
              if (i < 0) return { sources: [] };
              const depth = blocks[i]!.content.match(/^#+/)?.[0].length ?? 0;
              const end = blocks.findIndex(
                (b, j) =>
                  j > i &&
                  (!depth ||
                    (/^#+\s/.test(b.content) && b.content.match(/^#+/)![0].length <= depth)),
              );
              items = blocks.slice(i, end < 0 ? undefined : end);
            }
            return { sources: items.slice(start, start + limit).map(source), total: items.length };
          }
        }
        const { pages, links } = index.graph();
        const allowed = pages.filter((p) => semantic.allows(p.path));
        if (name === 'list_tags') {
          const counts = new Map<string, number>();
          for (const p of allowed)
            for (const tag of p.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
          return { tags: Array.from(counts).slice(start, start + limit) };
        }
        const paths = new Set(
          links
            .filter((l) => (name === 'get_backlinks' ? l.target === path : l.source === path))
            .map((l) => (name === 'get_backlinks' ? l.source : l.target)),
        );
        return {
          pages: allowed
            .filter((p) => name === 'list_pages' || paths.has(p.path))
            .slice(start, start + limit)
            .map(({ path, title }) => ({ path, title })),
        };
      },
    };
  });
}
