import { useCallback, useEffect, useRef } from 'react';
import { useNodesInitialized, useReactFlow } from '@xyflow/react';

export interface GraphViewportFit {
  padding: number;
  maxZoom?: number;
}

/**
 * 图谱视口默认适应：只有数据 / 过滤 / 中心 / 跳数产生新快照时才自动 fitView，
 * 不在拖拽节点或悬停高亮时打断用户的手动平移缩放。
 */
export function useGraphViewport(dataKey: unknown | null, options: GraphViewportFit) {
  const { fitView } = useReactFlow();
  const nodesInitialized = useNodesInitialized();
  const { padding, maxZoom = 1 } = options;
  const fittedKey = useRef<unknown>(undefined);
  const hasFitted = useRef(false);
  const generation = useRef(0);

  useEffect(() => {
    if (dataKey === null || dataKey === undefined || !nodesInitialized) return;
    if (hasFitted.current && Object.is(fittedKey.current, dataKey)) return;
    fittedKey.current = dataKey;
    hasFitted.current = true;
    const current = ++generation.current;
    let frame = 0;
    let attempts = 0;
    const attempt = (): void => {
      if (current !== generation.current) return;
      void fitView({ padding, maxZoom, duration: 0 })
        .then((fitted) => {
          if (current !== generation.current || fitted) return;
          if (attempts < 4) {
            attempts += 1;
            frame = requestAnimationFrame(attempt);
          }
        })
        .catch(() => undefined);
    };
    frame = requestAnimationFrame(attempt);
    return () => {
      generation.current += 1;
      cancelAnimationFrame(frame);
    };
  }, [dataKey, nodesInitialized, fitView, padding, maxZoom]);

  const fitNow = useCallback(() => {
    void fitView({ padding, maxZoom, duration: 140 }).catch(() => undefined);
  }, [fitView, padding, maxZoom]);

  return { fitNow };
}
