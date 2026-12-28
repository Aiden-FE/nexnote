import { openDocumentTab } from '../../lib/open-document';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  Controls,
  ReactFlow,
  ReactFlowProvider,
  type Viewport,
  useEdgesState,
  useNodesState,
} from '@xyflow/react';
import { Scan } from 'lucide-react';
import '@xyflow/react/dist/style.css';
import { useIndexStore } from '../../stores/index-store';
import { filterGraph, graphElements, layoutGraph, uniqueFolders, uniqueTags } from './model';
import { cacheEdges } from './edge-cache';
import { graphNodeTypes } from './GraphPageNode';
import { useI18n } from '../../lib/i18n';
import { useGraphViewport } from './use-graph-viewport';

export function GlobalGraphView() {
  return (
    <ReactFlowProvider>
      <GlobalGraphViewContent />
    </ReactFlowProvider>
  );
}

function GlobalGraphViewContent() {
  const graph = useIndexStore((state) => state.graph);
  const status = useIndexStore((state) => state.graphStatus);
  const loadGraph = useIndexStore((state) => state.loadGraph);
  const tr = useI18n();
  const [tag, setTag] = useState('');
  const [folder, setFolder] = useState('');
  const [showIsolated, setShowIsolated] = useState(true);
  const [hoverPath, setHoverPath] = useState<string | null>(null);

  useEffect(() => {
    if (status === 'idle' || status === 'stale') void loadGraph();
  }, [status, loadGraph]);

  const filtered = useMemo(
    () => filterGraph(graph, { tag, folder, showIsolated }),
    [graph, tag, folder, showIsolated],
  );
  const positions = useMemo(() => layoutGraph(filtered, { width: 1200, height: 760 }), [filtered]);
  const elements = useMemo(
    () => graphElements(filtered, positions, hoverPath),
    [filtered, positions, hoverPath],
  );
  const { fitNow } = useGraphViewport(filtered.pages.length > 0 ? filtered : null, {
    padding: 0.18,
    maxZoom: 1,
  });
  const container = useRef<HTMLDivElement>(null);
  // When the complete graph is mounted, the cached edges and the nodes
  // share a single coordinate system. Updating the React Flow store per
  // wheel tick would still recalculate every edge's handle geometry.
  const [viewport, setViewport] = useState<Viewport>({ x: 0, y: 0, zoom: 1 });
  const preview = useRef<HTMLElement | null>(null);
  const restore = useRef<(() => void) | undefined>(undefined);
  function restoreEdges() {
    preview.current = null;
    restore.current?.();
    restore.current = undefined;
  }
  const [nodes, setNodes, onNodesChange] = useNodesState(elements.nodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(elements.edges);

  const virtualized = nodes.length > 750 || edges.length > 3000;
  const controlled = edges.length >= 500 && !virtualized;

  useEffect(() => restoreEdges, [edges, nodes]);

  useEffect(() => {
    setNodes(elements.nodes);
    setEdges(elements.edges);
  }, [elements, setEdges, setNodes]);

  return (
    <div data-testid="global-graph-view" className="flex h-full min-h-0 flex-col bg-background">
      <div className="flex flex-wrap items-center gap-2 border-b border-border/60 px-4 py-2">
        <strong className="text-sm">{tr('graph.title')}</strong>
        <span className="text-xs text-muted-foreground">
          {(status !== 'loading' || graph.pages.length > 0) &&
            tr('graph.summary', {
              pages: filtered.pages.length,
              links: filtered.links.length,
            })}
          {status === 'loading' && <span className="ml-1">{tr('graph.loading')}</span>}
        </span>
        <button
          type="button"
          data-testid="global-graph-fit"
          aria-label={tr('graph.fitView')}
          title={tr('graph.fitView')}
          onClick={fitNow}
          className="nx-graph-tool nx-graph-tool-labeled ml-auto"
        >
          <Scan className="size-3" aria-hidden="true" />
          <span>{tr('graph.fitView')}</span>
        </button>
        <label className="flex items-center gap-1 text-xs text-muted-foreground">
          {tr('graph.tag')}
          <select
            data-testid="graph-tag-filter"
            value={tag}
            onChange={(event) => setTag(event.target.value)}
            className="h-7 rounded border bg-card px-1 text-xs"
          >
            <option value="">{tr('graph.all')}</option>
            {uniqueTags(graph).map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-1 text-xs text-muted-foreground">
          {tr('graph.folder')}
          <select
            data-testid="graph-folder-filter"
            value={folder}
            onChange={(event) => setFolder(event.target.value)}
            className="h-7 max-w-42 rounded border bg-card px-1 text-xs"
          >
            <option value="">{tr('graph.all')}</option>
            {uniqueFolders(graph).map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-1 text-xs text-muted-foreground">
          <input
            type="checkbox"
            checked={showIsolated}
            onChange={(event) => setShowIsolated(event.target.checked)}
            className="size-3.5"
          />
          {tr('graph.isolated')}
        </label>
      </div>
      <div
        ref={container}
        className="relative min-h-0 flex-1 [&_.react-flow__viewport]:will-change-transform [&_.react-flow__viewport:has(canvas[data-graph-edges])_.react-flow__node]:pointer-events-none!"
      >
        <ReactFlow
          nodes={nodes}
          edges={edges}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          nodeTypes={graphNodeTypes}
          viewport={controlled ? viewport : undefined}
          onViewportChange={
            controlled
              ? (next) => {
                  if (!preview.current) {
                    setViewport(next);
                    return;
                  }
                  preview.current.style.transform =
                    'translate(' + next.x + 'px,' + next.y + 'px) scale(' + next.zoom + ')';
                }
              : undefined
          }
          onMoveStart={(event) => {
            if (event?.type === 'wheel' && container.current && !restore.current) {
              restore.current = cacheEdges(
                container.current,
                edges.length,
                controlled ? nodes : undefined,
              );
              if (controlled && restore.current)
                preview.current = container.current.querySelector('.react-flow__viewport');
            }
          }}
          onMoveEnd={(_, final) => {
            if (controlled) setViewport(final);
            restoreEdges();
          }}
          onNodeMouseEnter={(_, node) => setHoverPath(node.id)}
          onNodeMouseLeave={() => setHoverPath(null)}
          onNodeClick={(_, node) => void openDocumentTab(node.id)}
          minZoom={0.08}
          maxZoom={2}
          fitView
          fitViewOptions={{ padding: 0.18, maxZoom: 1 }}
          nodesDraggable
          panOnDrag
          zoomOnScroll
          // Avoid rechecking every edge against the viewport on each zoom
          // tick when the whole graph already fits in a single view.
          onlyRenderVisibleElements={virtualized}
        >
          <Background variant={BackgroundVariant.Dots} gap={22} size={1} />
          <Controls showInteractive={false} />
        </ReactFlow>
        {status === 'error' && (
          <div className="absolute top-3 left-1/2 -translate-x-1/2 rounded border border-destructive/40 bg-destructive/10 px-3 py-1.5 text-xs text-destructive">
            {tr('graph.unavailable')}
          </div>
        )}
      </div>
    </div>
  );
}
