import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it, vi, afterEach } from 'vitest';
import { LinkIndexService } from '../src/indexer/index-service';
import { RetrievalService } from '../src/retrieval/retrieval-service';
import { SemanticService } from '../src/semantic/service';
import { knowledgeTools } from '../src/semantic/tools';
import { AiStore } from '../src/ai/ai-store';
import { AiService } from '../src/ai/ai-service';
import { ToolRegistry } from '../src/agent/tool-registry';

const cleanup: Array<() => void> = [];
afterEach(() => {
  for (const fn of cleanup.splice(0)) fn();
});
function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'nn-semantic-'));
  const index = new LinkIndexService(undefined, (paths) => semantic.sync(paths));
  const store = new AiStore(join(dir, 'ai.json'), {
    available: true,
    put() {},
    get() {
      return null;
    },
    delete() {},
  });
  const network = vi.fn(async () => {
    throw Error('Network forbidden');
  });
  const ai = new AiService({ store, fetchImpl: network, sendEvent() {} });
  const local = vi.fn(async (texts: string[], query: boolean) =>
    texts.map((t) => ((query && t !== 'Hidden') || t.includes('fares') ? [1, 0] : [0, 1])),
  );
  const semantic = new SemanticService(index, ai, local, dir);
  const retrieval = new RetrievalService({ index, semantic });
  const tools = new ToolRegistry(knowledgeTools(index, retrieval, semantic));
  const run = (name: string, input: object) =>
    tools.execute(name, input, { runId: 'test', scenario: 'chat' });
  writeFileSync(join(dir, 'travel.md'), '# Travel\n\nKeep receipts for taxi fares. [[secret]]');
  writeFileSync(join(dir, 'secret.md'), '# Secret\n\nHidden #private');
  index.setRoot(dir);
  cleanup.push(() => {
    semantic.close();
    index.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const ready = () =>
    vi.waitFor(() => expect(semantic.status.phase).toBe('ready'), { timeout: 4000 });
  return { index, dir, local, network, semantic, ready, run, tools, ai };
}
it('restores cached vectors after FTS rebuild and applies edits and clears without network', async () => {
  const { index, dir, local, network, semantic, ready } = setup();
  await ready();
  expect(existsSync(join(dir, '.nexnote', 'semantic.db'))).toBe(true);
  expect((await semantic.search('报销')).map((s) => s.path)).toEqual(['travel.md']);
  local.mockClear();
  semantic.close();
  index.setRoot(null);
  index.setRoot(dir);
  await ready();
  expect(local).not.toHaveBeenCalled();
  writeFileSync(join(dir, 'travel.md'), '# Travel\n\nChanged');
  index.updateFile('travel.md');
  await ready();
  expect(local.mock.calls.flatMap((c) => c[0])).toHaveLength(1);
  expect(await semantic.search('报销')).toEqual([]);
  semantic.command({ action: 'clear' });
  expect(semantic.status.done).toBe(0);
  expect(await semantic.search('anything')).toEqual([]);
  expect(network).not.toHaveBeenCalled();
});
it('requires opt-in for all knowledge tools and filters the same paths for links, listings, read and search', async () => {
  const { semantic, ready, run, tools } = setup();
  await ready();
  expect(tools.list()).toHaveLength(8);
  for (const tool of tools.list()) await expect(run(tool.name, {})).rejects.toThrow();
  semantic.command({ action: 'scope', include: [], exclude: ['secret.md'], share: true });
  await ready();
  await expect(run('read_note', { path: 'secret.md' })).rejects.toThrow();
  await expect(run('read_note', { path: '../secret.md' })).rejects.toThrow();
  await expect(run('list_pages', {})).resolves.toMatchObject({ pages: [{ path: 'travel.md' }] });
  await expect(run('get_outgoing_links', { path: 'travel.md' })).resolves.toEqual({ pages: [] });
  await expect(run('list_tags', {})).resolves.toEqual({ tags: [] });
  await expect(run('search_notes', { mode: 'semantic', query: '报销' })).resolves.toMatchObject({
    sources: [{ path: 'travel.md', via: 'vector' }],
  });
  await expect(run('search_notes', { query: 'Hidden' })).resolves.toMatchObject({
    sources: [{ path: 'travel.md' }],
  });
  semantic.command({ action: 'scope', include: [], exclude: [], share: false });
  await expect(run('list_pages', {})).rejects.toThrow();
});
it('never follows a chat model or a legacy explicit embedding profile without vault authorization', async () => {
  const { semantic, network, ai, ready } = setup();
  const { id } = ai.saveProfile(undefined, {
    kind: 'openai-compatible',
    baseUrl: 'https://example.invalid/v1',
    defaultModel: 'chat',
    name: 'mock',
  });
  ai.setDefaultProfile(id);
  ai.setFeatureAssignment('embedding', { profileId: id, model: 'other-embed' });
  await ready();
  await semantic.search('how');
  expect(network).not.toHaveBeenCalled();
  expect(semantic.status.external).toBe(false);
  semantic.command({ action: 'external' });
  await vi.waitFor(() => expect(network).toHaveBeenCalled());
  network.mockClear();
  ai.setFeatureAssignment('embedding', null);
  semantic.sync();
  await vi.waitFor(() => expect(semantic.status.phase).toBe('error'));
  expect(network).not.toHaveBeenCalled();
});
