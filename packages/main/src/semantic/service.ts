import { relevance, minimumRelevance } from './quality';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import type {
  AiConfigState,
  RetrievalSource,
  SemanticAction,
  SemanticSettings,
  SemanticStatus,
} from '@nexnote/shared';
import type { LinkIndexService } from '../indexer/index-service';
import type { AiService } from '../ai/ai-service';
import { SemanticStore, chunks, type Chunk } from './store';

type Policy = SemanticSettings & { provider?: string; chatTargets?: string };
const defaults = (): Policy => ({
  enabled: true,
  paused: false,
  external: false,
  share: false,
  include: [],
  exclude: [],
});
const local = 'multilingual-e5-small@761b726';
const key = (text: string) => createHash('sha256').update(text).digest('hex');
function chatTargets(state: AiConfigState) {
  return key(
    JSON.stringify(
      state.profiles
        .filter((p) => p.kind !== 'local-embedding')
        .map((p) => [p.id, p.baseUrl])
        .sort(),
    ),
  );
}
export function inScope(path: string, policy: SemanticSettings) {
  const match = (p: string) => path === p || path.startsWith(p + '/');
  return !policy.exclude.some(match) && (!policy.include.length || policy.include.some(match));
}
export class SemanticService {
  private policy = defaults();
  private file = '';
  private root: string | null = null;
  private version = 0;
  private session = 0;
  private store?: SemanticStore;
  private timer?: NodeJS.Timeout;
  private entries = new Map<string, Chunk[]>();
  private dirty: Set<string> | null = null;
  private known = new Set<string>();
  private done = 0;
  private phase: SemanticStatus['phase'] = 'idle';
  constructor(
    private index: LinkIndexService,
    private ai: Pick<AiService, 'getState' | 'embedWithMetadata'>,
    private localEmbed: (texts: string[], query: boolean) => Promise<number[][]>,
    private home: string,
  ) {}
  private remote() {
    const state = this.ai.getState(),
      assignment = state.features.embedding;
    const p = state.profiles.find((p) => p.id === assignment?.profileId);
    if (!p || !assignment || p.kind === 'local-embedding') return;
    return {
      label: p.name + ' · ' + assignment.model + ' · ' + p.baseUrl,
      id: key(JSON.stringify([p.id, p.baseUrl, assignment.model, assignment.metric ?? 'cosine'])),
    };
  }
  get status(): SemanticStatus {
    const { provider, chatTargets: targets, ...settings } = this.policy;
    const remote = this.remote();
    return {
      ...settings,
      share: settings.share && targets === chatTargets(this.ai.getState()),
      model: settings.external
        ? ((provider === remote?.id ? remote?.label : undefined) ?? '—')
        : local,
      remote: remote?.label,
      phase: this.phase,
      done: this.done,
      total: this.entries.size,
    };
  }
  get access() {
    return this.root &&
      this.policy.share &&
      this.policy.chatTargets === chatTargets(this.ai.getState())
      ? JSON.stringify([this.root, this.session, this.policy])
      : '';
  }
  allows = (path: string) => !!this.access && inScope(path, this.policy);
  close() {
    clearTimeout(this.timer);
    this.version++;
    this.session++;
    this.store?.close();
    this.store = undefined;
    this.entries.clear();
    this.known.clear();
    this.dirty = null;
    this.done = 0;
    this.phase = 'idle';
    this.root = null;
    this.policy = defaults();
  }
  sync(paths: string[] | null = null) {
    const root = this.index.rootPath;
    if (root !== this.root) {
      this.close();
      if (!root) return;
      this.root = root;
      this.file = join(this.home, 'knowledge-' + key(root) + '.json');
      try {
        if (existsSync(this.file))
          this.policy = JSON.parse(readFileSync(this.file, 'utf8')) as Policy;
      } catch {
        this.phase = 'error';
        this.policy.enabled = false;
        return;
      }
    }
    clearTimeout(this.timer);
    if (!paths) this.dirty = null;
    else for (const path of paths) this.dirty?.add(path);
    const ticket = ++this.version;
    this.done = 0;
    if (!root || !this.policy.enabled) {
      this.phase = 'idle';
      return;
    }
    this.phase = 'building';
    this.timer = setTimeout(() => {
      void this.build(ticket).catch(() => {
        if (ticket === this.version) this.phase = 'error';
      });
    }, 250);
  }
  command(request: SemanticAction) {
    if (request.action === 'status' || !this.root) return this.status;
    const p = { ...this.policy };
    switch (request.action) {
      case 'scope':
        p.share = request.share;
        p.chatTargets = chatTargets(this.ai.getState());
        p.include = request.include;
        p.exclude = request.exclude;
        break;
      case 'external': {
        const remote = this.remote();
        if (!remote) throw Error('Missing embedding profile');
        p.external = true;
        p.provider = remote.id;
        p.enabled = true;
        p.paused = false;
        break;
      }
      case 'local':
        p.external = false;
        p.provider = undefined;
        p.enabled = true;
        p.paused = false;
        break;
      case 'disable':
      case 'clear':
        p.enabled = false;
        break;
      case 'pause':
        p.paused = true;
        break;
      case 'rebuild':
      case 'resume':
        p.enabled = true;
        p.paused = false;
        break;
    }
    writeFileSync(this.file, JSON.stringify(p), { mode: 0o600 });
    this.policy = p;
    this.session++;
    if (request.action === 'clear' || request.action === 'rebuild') {
      const store = (this.store ??= new SemanticStore(join(this.root, '.nexnote', 'semantic.db')));
      store.clear();
      this.entries.clear();
      this.done = 0;
    }
    this.sync();
    return this.status;
  }
  private identity() {
    if (!this.policy.external) return local;
    if (!this.policy.provider || this.remote()?.id !== this.policy.provider)
      throw Error('Embedding authorization changed');
    return this.policy.provider;
  }
  private async embed(texts: string[], query: boolean) {
    this.identity();
    return this.policy.external
      ? (await this.ai.embedWithMetadata(texts)).vectors
      : this.localEmbed(texts, query);
  }
  private async build(ticket: number) {
    const model = this.identity();
    const store = (this.store ??= new SemanticStore(join(this.root!, '.nexnote', 'semantic.db')));
    const tags = this.index.semanticTags();
    const changed = this.dirty;
    const stale = new Set<string>();
    if (!changed) {
      this.entries.clear();
      this.known = store.hashes();
      for (const hash of this.known) stale.add(hash);
    } else {
      for (const [hash, list] of this.entries) {
        if (!list.some((b) => changed.has(b.path))) continue;
        const kept = list.filter((b) => !changed.has(b.path));
        if (kept.length) this.entries.set(hash, kept);
        else {
          this.entries.delete(hash);
          stale.add(hash);
        }
      }
    }
    const pages = changed ? [...changed] : this.index.pageSummaries().map((p) => p.path);
    for (let offset = 0; offset < pages.length; offset += 64) {
      const paths = pages
        .slice(offset, offset + 64)
        .filter((path) => !this.policy.external || inScope(path, this.policy));
      for (const item of chunks(this.index.blocksForPaths(paths), tags, model)) {
        const list = this.entries.get(item.hash) ?? [];
        list.push(item);
        this.entries.set(item.hash, list);
        stale.delete(item.hash);
      }
      if (offset + 64 < pages.length) await new Promise<void>((resolve) => setImmediate(resolve));
      if (ticket !== this.version) return;
    }
    this.dirty = new Set();
    store.remove(stale);
    for (const hash of stale) this.known.delete(hash);
    const todo = Array.from(this.entries.values(), (list) => list[0]!).filter(
      (b) => !this.known.has(b.hash),
    );
    if (changed) todo.sort((a, b) => Number(changed.has(b.path)) - Number(changed.has(a.path)));
    this.done = this.known.size;
    for (let i = 0; i < todo.length && !this.policy.paused; i += 8) {
      const batch = todo.slice(i, i + 8);
      const vectors = await this.embed(
        batch.map((x) => x.text),
        false,
      );
      if (this.version !== ticket || this.identity() !== model) return;
      store.put(batch, vectors);
      for (const b of batch) this.known.add(b.hash);
      this.done += batch.length;
      await new Promise<void>((resolve) => setImmediate(resolve));
      if (this.version !== ticket) return;
    }
    this.phase = this.policy.paused ? 'idle' : 'ready';
  }
  async search(query: string, agent = false, limit = 12): Promise<RetrievalSource[]> {
    if (
      !this.policy.enabled ||
      !query.trim() ||
      !this.done ||
      !this.store ||
      !this.root ||
      this.root !== this.index.rootPath
    )
      return [];
    const ticket = this.version;
    const [vector] = await this.embed([query.slice(0, 1800)], true);
    if (!vector || ticket !== this.version) return [];
    this.identity();
    const hits = await this.store.nearest(
      vector,
      Math.max(64, limit * 4),
      () => ticket === this.version,
    );
    if (ticket !== this.version) return [];
    const threshold = this.policy.external ? 0.45 : minimumRelevance;
    const out: RetrievalSource[] = [];
    for (const hit of hits) {
      if (hit.sim < threshold - 0.05) break;
      for (const b of this.entries.get(hit.hash) ?? []) {
        const score = this.policy.external ? hit.sim : relevance(query, b.text, hit.sim);
        if (score < threshold || (agent && !this.allows(b.path))) continue;
        if (out.some((x) => x.path === b.path && (!agent || x.position === b.position))) continue;
        out.push({
          path: b.path,
          title: b.title,
          position: b.position,
          blockId: b.blockId,
          blockType: b.blockType,
          snippet: b.content.slice(0, 260),
          via: 'vector',
          vectorSim: hit.sim,
          score: score * 3,
          confidenceScore: null,
        });
      }
    }
    return out.sort((a, b) => b.score - a.score).slice(0, limit);
  }
}
