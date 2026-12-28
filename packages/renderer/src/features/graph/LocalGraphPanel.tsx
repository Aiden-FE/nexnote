import { openDocumentTab } from '../../lib/open-document';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Maximize2, Network, Scan, X } from 'lucide-react';
import {
  Background,
  BackgroundVariant,
  Controls,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { sidebarPanelRegistry } from '../../registries';
import { useIndexStore } from '../../stores/index-store';
import { useTabStore } from '../../stores/tab-store';
import { useI18n } from '../../lib/i18n';
import { graphElements, layoutGraph, localGraph } from './model';
import { graphNodeTypes } from './GraphPageNode';
import { useGraphViewport } from './use-graph-viewport';

sidebarPanelRegistry.register({
  id: 'graph',
  title: 'sidebar.panel.graph',
  titleIsKey: true,
  icon: Network,
  render: LocalGraphPanel,
});

export function LocalGraphPanel() {
  return (
    <ReactFlowProvider>
      <LocalGraphPanelContent />
    </ReactFlowProvider>
  );
}

function LocalGraphPanelContent() {
  const t = useI18n();
  const graph = useIndexStore((state) => state.graph);
  const status = useIndexStore((state) => state.graphStatus);
  const loadGraph = useIndexStore((state) => state.loadGraph);
  const tabs = useTabStore((state) => state.tabs);
  const activeTabId = useTabStore((state) => state.activeTabId);
  const [hops, setHops] = useState<1 | 2>(1);
  const [hoverPath, setHoverPath] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const activeTab = tabs.find((tab) => tab.id === activeTabId);
  const center = activeTab?.pagePath ?? null;
  const closeExpanded = useCallback(() => setExpanded(false), []);

  useEffect(() => {
    if (status === 'idle' || status === 'stale') void loadGraph();
  }, [status, loadGraph]);

  const local = useMemo(() => localGraph(graph, center, hops), [graph, center, hops]);
  const positions = useMemo(
    () => layoutGraph(local, { width: 560, height: 420, iterations: 90 }),
    [local],
  );
  const elements = useMemo(
    () => graphElements(local, positions, hoverPath),
    [local, positions, hoverPath],
  );
  const [nodes, setNodes, onNodesChange] = useNodesState(elements.nodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(elements.edges);
  const { fitNow } = useGraphViewport(center && local.pages.length > 0 ? local : null, {
    padding: 0.22,
    maxZoom: 1,
  });

  useEffect(() => {
    setNodes(elements.nodes);
    setEdges(elements.edges);
  }, [elements, setEdges, setNodes]);

  return (
    <>
      <div data-testid="sidebar-panel-graph" className="flex h-full min-h-0 flex-col">
        <div className="mb-2 flex shrink-0 items-center gap-1 text-[10px] text-muted-foreground">
          <span className="mr-auto truncate">
            {t('sidebar.graph.localSummary', { count: local.pages.length })}
          </span>
          {[1, 2].map((depth) => (
            <button
              key={depth}
              type="button"
              data-testid={`graph-hops-${depth}`}
              onClick={() => setHops(depth as 1 | 2)}
              className={`rounded border px-1.5 py-0.5 ${hops === depth ? 'border-primary bg-primary/15 text-primary' : 'hover:bg-accent'}`}
            >
              {t('sidebar.graph.hops', { count: depth })}
            </button>
          ))}
          <button
            type="button"
            data-testid="graph-fit-view"
            aria-label={t('graph.fitView')}
            title={t('graph.fitView')}
            onClick={fitNow}
            className="nx-graph-tool"
          >
            <Scan className="size-3" aria-hidden="true" />
          </button>
          <button
            type="button"
            data-testid="graph-expand-view"
            aria-label={t('sidebar.graph.expand')}
            title={t('sidebar.graph.expand')}
            onClick={() => setExpanded(true)}
            className="nx-graph-tool"
          >
            <Maximize2 className="size-3" aria-hidden="true" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-hidden rounded border bg-card">
          {center ? (
            <ReactFlow
              nodes={nodes}
              edges={edges}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              nodeTypes={graphNodeTypes}
              onNodeMouseEnter={(_, node) => setHoverPath(node.id)}
              onNodeMouseLeave={() => setHoverPath(null)}
              onNodeClick={(_, node) => void openDocumentTab(node.id)}
              fitView
              fitViewOptions={{ padding: 0.22, maxZoom: 1 }}
              minZoom={0.08}
              maxZoom={2}
              nodesDraggable
              zoomOnScroll={false}
              panOnDrag
              onlyRenderVisibleElements
            >
              <Background variant={BackgroundVariant.Dots} gap={18} size={1} />
            </ReactFlow>
          ) : (
            <p className="p-3 text-xs leading-relaxed text-muted-foreground">
              {t('sidebar.graph.noCenter')}
            </p>
          )}
        </div>
      </div>
      {expanded &&
        createPortal(
          <ReactFlowProvider>
            <ExpandedLocalGraph
              center={center}
              hops={hops}
              onHopsChange={setHops}
              onClose={closeExpanded}
            />
          </ReactFlowProvider>,
          document.body,
        )}
    </>
  );
}

function ExpandedLocalGraph({
  center,
  hops,
  onHopsChange,
  onClose,
}: {
  center: string | null;
  hops: 1 | 2;
  onHopsChange: (hops: 1 | 2) => void;
  onClose: () => void;
}) {
  const t = useI18n();
  const graph = useIndexStore((state) => state.graph);
  const [hoverPath, setHoverPath] = useState<string | null>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const local = useMemo(() => localGraph(graph, center, hops), [graph, center, hops]);
  const positions = useMemo(
    () => layoutGraph(local, { width: 1120, height: 680, iterations: 120 }),
    [local],
  );
  const elements = useMemo(
    () => graphElements(local, positions, hoverPath),
    [local, positions, hoverPath],
  );
  const [nodes, setNodes, onNodesChange] = useNodesState(elements.nodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(elements.edges);
  const { fitNow } = useGraphViewport(center && local.pages.length > 0 ? local : null, {
    padding: 0.16,
    maxZoom: 1,
  });

  useEffect(() => {
    setNodes(elements.nodes);
    setEdges(elements.edges);
  }, [elements, setEdges, setNodes]);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      previous?.focus?.();
    };
  }, [onClose]);

  return (
    <div
      className="nx-graph-modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="nx-expanded-graph-title"
        tabIndex={-1}
        data-testid="graph-expanded-dialog"
        className="nx-graph-expanded"
      >
        <header className="nx-graph-expanded-head">
          <div className="nx-graph-expanded-title">
            <Network className="size-4 shrink-0 text-primary" aria-hidden="true" />
            <strong id="nx-expanded-graph-title">
              {t('sidebar.graph.localSummary', { count: local.pages.length })}
            </strong>
          </div>
          <div className="nx-graph-expanded-actions">
            {[1, 2].map((depth) => (
              <button
                key={depth}
                type="button"
                data-testid={`expanded-graph-hops-${depth}`}
                aria-pressed={hops === depth}
                onClick={() => onHopsChange(depth as 1 | 2)}
                className={`nx-graph-hop ${hops === depth ? 'is-active' : ''}`}
              >
                {t('sidebar.graph.hops', { count: depth })}
              </button>
            ))}
            <button
              type="button"
              data-testid="expanded-graph-fit"
              aria-label={t('graph.fitView')}
              title={t('graph.fitView')}
              onClick={fitNow}
              className="nx-graph-tool"
            >
              <Scan className="size-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              data-testid="graph-expanded-close"
              aria-label={t('common.close')}
              title={t('common.close')}
              onClick={onClose}
              className="nx-graph-tool"
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          </div>
        </header>
        <div className="min-h-0 flex-1 overflow-hidden bg-card">
          {center ? (
            <ReactFlow
              nodes={nodes}
              edges={edges}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              nodeTypes={graphNodeTypes}
              onNodeMouseEnter={(_, node) => setHoverPath(node.id)}
              onNodeMouseLeave={() => setHoverPath(null)}
              onNodeClick={(_, node) => {
                onClose();
                void openDocumentTab(node.id);
              }}
              fitView
              fitViewOptions={{ padding: 0.16, maxZoom: 1 }}
              minZoom={0.08}
              maxZoom={2}
              nodesDraggable
              panOnDrag
              zoomOnScroll
              onlyRenderVisibleElements
            >
              <Background variant={BackgroundVariant.Dots} gap={22} size={1} />
              <Controls showInteractive={false} />
            </ReactFlow>
          ) : (
            <p className="p-4 text-xs leading-relaxed text-muted-foreground">
              {t('sidebar.graph.noCenter')}
            </p>
          )}
        </div>
      </section>
    </div>
  );
}
