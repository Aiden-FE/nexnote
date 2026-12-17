// @vitest-environment happy-dom
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Workbook, type WorkbookInstance } from '@fortune-sheet/react';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

/**
 * FortuneSheet 1.0.4 回归（app 侧通过 pnpm patch 修复）：
 * - 删列更新公式后，缓存值与界面展示必须立即重算；
 * - 严格 CSP 下禁止 new Function，插行仍须在指定行下方生效。
 */

let container: HTMLDivElement;
let root: Root | null = null;
const originalGetContext = HTMLCanvasElement.prototype.getContext;

function canvasContext(): CanvasRenderingContext2D {
  const state = new Map<PropertyKey, unknown>();
  return new Proxy(state, {
    get(target, prop) {
      if (prop === 'measureText') return () => ({ width: 20 });
      if (prop === 'canvas') return { width: 800, height: 600 };
      if (!target.has(prop)) target.set(prop, vi.fn());
      return target.get(prop);
    },
    set(target, prop, value) {
      target.set(prop, value);
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
}

function numericCell(value: number): Record<string, unknown> {
  return { v: value, m: String(value), ct: { fa: 'General', t: 'n' } };
}

function sumWorkbookData(): Record<string, unknown>[] {
  return [
    {
      name: 'Sheet1',
      id: 'sheet-1',
      status: 1,
      order: 0,
      row: 5,
      column: 5,
      celldata: [
        { r: 0, c: 0, v: numericCell(1) },
        { r: 0, c: 1, v: numericCell(2) },
        { r: 0, c: 2, v: numericCell(3) },
        {
          r: 0,
          c: 3,
          v: {
            f: '=SUM(A1:C1)',
            v: 6,
            m: '6',
            ct: { fa: 'General', t: 'n' },
          },
        },
      ],
      calcChain: [{ r: 0, c: 3, id: 'sheet-1' }],
    },
  ];
}

function textWorkbookData(): Record<string, unknown>[] {
  return [
    {
      name: 'Rows',
      id: 'rows-1',
      status: 1,
      order: 0,
      row: 4,
      column: 2,
      celldata: [
        { r: 0, c: 0, v: { v: 'first', m: 'first', ct: { fa: '@', t: 's' } } },
        { r: 1, c: 0, v: { v: 'second', m: 'second', ct: { fa: '@', t: 's' } } },
        { r: 2, c: 0, v: { v: 'third', m: 'third', ct: { fa: '@', t: 's' } } },
      ],
    },
  ];
}

beforeEach(() => {
  HTMLCanvasElement.prototype.getContext = vi.fn(canvasContext) as never;
  container = document.createElement('div');
  container.style.width = '800px';
  container.style.height = '600px';
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  container?.remove();
  document.body.innerHTML = '';
  HTMLCanvasElement.prototype.getContext = originalGetContext;
});

async function mountWorkbook(data: Record<string, unknown>[]): Promise<{
  ref: ReturnType<typeof createRef<WorkbookInstance>>;
  latest: () => Record<string, unknown>[];
}> {
  const ref = createRef<WorkbookInstance>();
  let latest: Record<string, unknown>[] = [];
  await act(async () => {
    root!.render(
      <Workbook
        ref={ref}
        data={data as never}
        onChange={(sheets) => {
          latest = sheets as unknown as Record<string, unknown>[];
        }}
      />,
    );
  });
  expect(ref.current).toBeTruthy();
  return { ref, latest: () => latest };
}

describe('xlsx FortuneSheet 行为回归', () => {
  it('删除列后更新 SUM 范围并立即重算展示值', async () => {
    const { ref, latest } = await mountWorkbook(sumWorkbookData());
    expect(ref.current?.getCellValue(0, 3)).toBe(6);

    act(() => {
      ref.current?.deleteRowOrColumn('column', 1, 1);
    });

    expect(ref.current?.getCellValue(0, 2)).toBe(4);
    const sheet = latest()[0] as { data?: Array<Array<Record<string, unknown> | null>> };
    expect(sheet.data?.[0]?.[2]).toMatchObject({ f: '=SUM(A1:B1)', v: 4, m: '4' });
  });

  it('严格 CSP 禁止代码生成时仍能在指定行下方插入新行', async () => {
    const { ref, latest } = await mountWorkbook(textWorkbookData());
    const OriginalFunction = globalThis.Function;
    globalThis.Function = function DisallowedFunction(): never {
      throw new EvalError('Code generation from strings disallowed for this context');
    } as unknown as FunctionConstructor;
    try {
      act(() => {
        ref.current?.insertRowOrColumn('row', 0, 1, 'rightbottom');
      });
    } finally {
      globalThis.Function = OriginalFunction;
    }

    const sheet = latest()[0] as { data?: Array<Array<Record<string, unknown> | null>> };
    expect(sheet.data).toHaveLength(5);
    expect(sheet.data?.[0]?.[0]).toMatchObject({ v: 'first' });
    expect(sheet.data?.[1]?.[0]).toBeNull();
    expect(sheet.data?.[2]?.[0]).toMatchObject({ v: 'second' });
    expect(sheet.data?.[3]?.[0]).toMatchObject({ v: 'third' });
  });

  it('插入行后同步更新 SUM 范围并重算展示值', async () => {
    const data = [
      {
        name: 'FormulaRows',
        id: 'formula-rows',
        status: 1,
        order: 0,
        row: 5,
        column: 2,
        celldata: [
          { r: 0, c: 0, v: numericCell(1) },
          { r: 1, c: 0, v: numericCell(2) },
          {
            r: 3,
            c: 0,
            v: { f: '=SUM(A1:A2)', v: 3, m: '3', ct: { fa: 'General', t: 'n' } },
          },
        ],
        calcChain: [{ r: 3, c: 0, id: 'formula-rows' }],
      },
    ];
    const { ref, latest } = await mountWorkbook(data);

    act(() => {
      ref.current?.insertRowOrColumn('row', 0, 1, 'rightbottom');
    });

    expect(ref.current?.getCellValue(4, 0)).toBe(3);
    const sheet = latest()[0] as { data?: Array<Array<Record<string, unknown> | null>> };
    expect(sheet.data?.[4]?.[0]).toMatchObject({ f: '=SUM(A1:A3)', v: 3, m: '3' });
  });
});
