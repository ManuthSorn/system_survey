import { QuestionDef } from '../types/survey';

export interface AnswerCellLike {
  value: unknown;
  textValue: string | null;
  numericValue: number | null;
}

export interface CategoryLike {
  key: string;
  label: string;
  code?: number | string;
}

export const NA_KEY = '__NA__';
export const OTHER_KEY = '__OTHER__';
export const NA_CATEGORY: CategoryLike = { key: NA_KEY, label: '(No answer)' };
export const OTHER_CATEGORY: CategoryLike = { key: OTHER_KEY, label: 'Other' };

const CHOICE_TYPES = new Set(['SINGLE_CHOICE', 'MULTIPLE_CHOICE', 'DROPDOWN']);

export function isChoiceQuestion(q: QuestionDef | undefined): boolean {
  return Boolean(q && CHOICE_TYPES.has(q.type));
}

export function isNumericQuestion(q: QuestionDef | undefined): boolean {
  return Boolean(q && (q.type === 'NUMBER' || q.type === 'RATING'));
}

export function unwrapAnswerRaw(raw: unknown): unknown {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    if ('special' in obj) return obj;
    if ('value' in obj) return obj.value;
  }
  return raw;
}

export function extractNumericAnswer(
  raw: unknown,
  ans?: AnswerCellLike
): number | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const unwrapped = unwrapAnswerRaw(raw);
  if (unwrapped && typeof unwrapped === 'object' && !Array.isArray(unwrapped)) {
    if ('special' in (unwrapped as Record<string, unknown>)) return null;
  }
  if (Array.isArray(unwrapped)) {
    if (unwrapped.length === 0) return null;
    return extractNumericAnswer(unwrapped[0], ans);
  }
  if (typeof unwrapped === 'number') {
    return Number.isFinite(unwrapped) ? unwrapped : null;
  }
  if (typeof unwrapped === 'string') {
    const trimmed = unwrapped.trim();
    if (trimmed === '') return null;
    const n = Number(trimmed);
    if (Number.isFinite(n)) return n;
  }
  if (ans && typeof ans.numericValue === 'number' && Number.isFinite(ans.numericValue)) {
    return ans.numericValue;
  }
  return null;
}

/**
 * Returns every candidate string representation of an answer (option id, code,
 * label, special code, YES/NO variants). Used by filtering and quota matching.
 */
export function answerCandidates(q: QuestionDef | undefined, raw: unknown): string[] {
  const out = new Set<string>();
  const push = (v: unknown) => {
    if (v === undefined || v === null) return;
    const s = String(v);
    if (s !== '') out.add(s);
  };
  const addOptionMatches = (value: unknown) => {
    if (!q?.options) return;
    const sv = String(value);
    const opt = q.options.find(
      (o) => o.id === sv || String(o.code) === sv || o.label === sv
    );
    if (opt) {
      push(opt.id);
      push(opt.code);
      push(opt.label);
    }
  };

  const visit = (value: unknown) => {
    if (value === undefined || value === null) return;
    if (Array.isArray(value)) {
      value.forEach((item) => visit(item));
      return;
    }
    if (typeof value === 'object') {
      const obj = value as Record<string, unknown>;
      if (typeof obj.special === 'string') {
        push(obj.special);
        const sp = (q?.specialAnswers || []).find(
          (s) => s.code === obj.special || s.id === obj.special
        );
        if (sp) {
          push(sp.code);
          push(sp.id);
          push(sp.label);
        }
        if (typeof obj.label === 'string') push(obj.label);
        return;
      }
      if ('value' in obj) visit(obj.value);
      if (typeof obj.otherText === 'string') push(obj.otherText);
      return;
    }
    push(value);
    addOptionMatches(value);
  };

  visit(raw);
  if (q?.type === 'YES_NO') {
    const vals = Array.from(out).map((v) => v.toUpperCase());
    if (vals.includes('YES') || vals.includes('1')) {
      out.add('YES');
      out.add('1');
    }
    if (vals.includes('NO') || vals.includes('0')) {
      out.add('NO');
      out.add('0');
    }
  }
  return Array.from(out);
}

export function predefinedCategories(q: QuestionDef): CategoryLike[] {
  const out: CategoryLike[] = [];
  if (q.type === 'SINGLE_CHOICE' || q.type === 'MULTIPLE_CHOICE' || q.type === 'DROPDOWN') {
    for (const o of q.options || []) {
      out.push({ key: `opt:${o.id}`, label: o.label, code: o.code });
    }
    for (const s of q.specialAnswers || []) {
      out.push({ key: `sp:${s.code}`, label: s.label, code: s.code });
    }
  } else if (q.type === 'YES_NO') {
    out.push({ key: 'yes:YES', label: 'Yes' }, { key: 'yes:NO', label: 'No' });
  }
  return out;
}

export function categoriesFor(
  q: QuestionDef,
  ans: AnswerCellLike | undefined
): CategoryLike[] {
  const raw = ans?.value;
  if (raw === undefined || raw === null || raw === '') return [NA_CATEGORY];
  if (Array.isArray(raw) && raw.length === 0) return [NA_CATEGORY];

  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    if (typeof obj.special === 'string' && obj.special) {
      const matched = (q.specialAnswers || []).find(
        (s) => s.code === obj.special || s.id === obj.special
      );
      return [
        {
          key: `sp:${obj.special}`,
          label: matched?.label || String(obj.label || obj.special),
          code: obj.special,
        },
      ];
    }
  }

  const unwrapped = unwrapAnswerRaw(raw);
  const optKey = (o: { id: string; label: string; code: number }): CategoryLike => ({
    key: `opt:${o.id}`,
    label: o.label,
    code: o.code,
  });

  if (q.type === 'SINGLE_CHOICE' || q.type === 'DROPDOWN') {
    const val = String(unwrapped ?? '');
    if (val === '__OTHER__') {
      const label = (raw as { otherText?: string })?.otherText || 'Other';
      return [{ key: OTHER_KEY, label }];
    }
    const opt = (q.options || []).find(
      (o) => o.id === val || String(o.code) === val || o.label === val
    );
    if (opt) return [optKey(opt)];
    return [{ key: `val:${val}`, label: val || '(No answer)' }];
  }

  if (q.type === 'MULTIPLE_CHOICE') {
    const arr = Array.isArray(unwrapped)
      ? unwrapped.map(String)
      : [String(unwrapped ?? '')];
    const out: CategoryLike[] = [];
    const seen = new Set<string>();
    for (const id of arr) {
      if (!id) continue;
      if (id === '__OTHER__') {
        const label = (raw as { otherText?: string })?.otherText || 'Other';
        if (!seen.has(OTHER_KEY)) {
          seen.add(OTHER_KEY);
          out.push({ key: OTHER_KEY, label });
        }
        continue;
      }
      const opt = (q.options || []).find(
        (o) => o.id === id || String(o.code) === id || o.label === id
      );
      const cat = opt ? optKey(opt) : { key: `val:${id}`, label: id };
      if (!seen.has(cat.key)) {
        seen.add(cat.key);
        out.push(cat);
      }
    }
    return out.length > 0 ? out : [NA_CATEGORY];
  }

  if (q.type === 'YES_NO') {
    const val = String(unwrapped ?? '').toUpperCase();
    const normalized = val === '1' || val === 'TRUE' ? 'YES' : val === '0' || val === 'FALSE' ? 'NO' : val;
    return [
      {
        key: `yes:${normalized}`,
        label: normalized === 'YES' ? 'Yes' : normalized === 'NO' ? 'No' : val,
      },
    ];
  }

  if (q.type === 'GRID_SINGLE' || q.type === 'GRID_MULTI') {
    const obj = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
    const gridVals =
      obj.values && typeof obj.values === 'object'
        ? (obj.values as Record<string, unknown>)
        : obj;
    const out: CategoryLike[] = [];
    for (const row of q.gridRows || []) {
      const chosen = gridVals[row.id];
      const chosenArr = Array.isArray(chosen) ? chosen.map(String) : chosen ? [String(chosen)] : [];
      for (const colId of chosenArr) {
        const col = (q.gridColumns || []).find((c) => c.id === colId);
        out.push({
          key: `grid:${row.id}:${colId}`,
          label: `${row.label}: ${col?.label || colId}`,
          code: col?.code,
        });
      }
    }
    return out.length > 0 ? out : [NA_CATEGORY];
  }

  if (q.type === 'PHOTO_HEATMAP') {
    const obj = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
    const points = Array.isArray(obj.points) ? (obj.points as Array<Record<string, unknown>>) : [];
    if (points.length === 0) return [NA_CATEGORY];
    const out: CategoryLike[] = [];
    for (const pt of points) {
      const zoneId = pt.zoneId ? String(pt.zoneId) : '';
      const zoneLabel = pt.zoneLabel ? String(pt.zoneLabel) : '';
      out.push({
        key: zoneId ? `zone:${zoneId}` : 'point',
        label: zoneId ? zoneLabel || zoneId : 'Photo point',
      });
    }
    return out.length > 0 ? out : [NA_CATEGORY];
  }

  if (q.type === 'GPS') {
    return [{ key: 'gps', label: ans?.textValue || 'Location captured' }];
  }

  const text = ans?.textValue ?? String(unwrapped ?? '');
  return [{ key: `val:${text}`, label: text || '(No answer)' }];
}

export function questionMeta(q: QuestionDef) {
  return {
    stableId: q.stableId,
    code: q.code,
    label: q.label,
    type: q.type,
    isMultipleAnswer: q.type === 'MULTIPLE_CHOICE',
  };
}

function uniqueCategories(cats: CategoryLike[]): CategoryLike[] {
  const seen = new Set<string>();
  const out: CategoryLike[] = [];
  for (const c of cats) {
    if (seen.has(c.key)) continue;
    seen.add(c.key);
    out.push(c);
  }
  return out;
}

function cartesian<T>(lists: T[][]): T[][] {
  if (lists.length === 0) return [[]];
  let result: T[][] = [[]];
  for (const list of lists) {
    const next: T[][] = [];
    for (const prefix of result) {
      for (const item of list) next.push([...prefix, item]);
    }
    result = next;
  }
  return result;
}

function pathKeyFor(cats: CategoryLike[]): string {
  return cats.map((c) => c.key).join('\u0001');
}

function prefixKeysFor(cats: CategoryLike[]): string[] {
  const keys: string[] = [];
  let acc = '';
  for (let i = 0; i < cats.length; i += 1) {
    acc = i === 0 ? cats[i].key : `${acc}\u0001${cats[i].key}`;
    keys.push(acc);
  }
  return keys;
}

interface TreeNode {
  key: string;
  label: string;
  code?: number | string;
  count: number;
  depth: number;
  dimensionIndex: number;
  dimensionStableId: string;
  dimensionCode: string;
  dimensionLabel: string;
  valueKey: string;
  isLeaf: boolean;
  isSubtotal: boolean;
  pathKeys: string[];
  children: TreeNode[];
}

export interface CrosstabResult {
  rowDimensions: ReturnType<typeof questionMeta>[];
  colDimensions: ReturnType<typeof questionMeta>[];
  rowTree: TreeNode[];
  colTree: TreeNode[];
  rowNodes: TreeNode[];
  colNodes: TreeNode[];
  matrix: number[][];
  matrixRowPercent: number[][];
  matrixColPercent: number[][];
  matrixTotalPercent: number[][];
  leafRows: Array<{ key: string; label: string; labels: string[]; categories: CategoryLike[]; count: number }>;
  leafCols: Array<{ key: string; label: string; labels: string[]; categories: CategoryLike[]; count: number }>;
  counts: number[][];
  rowTotals: number[];
  colTotals: number[];
  grandTotal: number;
  cellTotal: number;
  rowPercent: number[][];
  colPercent: number[][];
  totalPercent: number[][];
  totalResponses: number;
  rowQuestion?: ReturnType<typeof questionMeta>;
  colQuestion?: ReturnType<typeof questionMeta>;
  rowCategories?: CategoryLike[];
  colCategories?: CategoryLike[];
}

export function buildMultiCrosstab(
  rowQs: QuestionDef[],
  colQs: QuestionDef[],
  responses: Array<Record<string, unknown>>,
  answersByResponse: Map<string, Record<string, AnswerCellLike>>
): CrosstabResult {
  const totalResponses = responses.length;
  const rowDimCats: Map<string, CategoryLike>[] = rowQs.map((q) => {
    const m = new Map<string, CategoryLike>();
    for (const c of predefinedCategories(q)) m.set(c.key, c);
    return m;
  });
  const colDimCats: Map<string, CategoryLike>[] = colQs.map((q) => {
    const m = new Map<string, CategoryLike>();
    for (const c of predefinedCategories(q)) m.set(c.key, c);
    return m;
  });

  // Per-response category arrays for each dimension.
  const perResponse: Array<{
    id: string;
    rowCats: CategoryLike[][];
    colCats: CategoryLike[][];
    rowLeafKeys: string[];
    colLeafKeys: string[];
    rowPrefixes: Set<string>;
    colPrefixes: Set<string>;
  }> = [];

  for (const r of responses) {
    const answers = answersByResponse.get(String(r.id)) || {};
    const rowCats = rowQs.map((q, i) => {
      const cats = uniqueCategories(categoriesFor(q, answers[q.stableId]));
      for (const c of cats) if (!rowDimCats[i].has(c.key)) rowDimCats[i].set(c.key, c);
      return cats;
    });
    const colCats = colQs.map((q, i) => {
      const cats = uniqueCategories(categoriesFor(q, answers[q.stableId]));
      for (const c of cats) if (!colDimCats[i].has(c.key)) colDimCats[i].set(c.key, c);
      return cats;
    });

    // Combine categories across dimensions for this respondent (cartesian),
    // deduplicating identical leaf combinations.
    const rowLeafSet = new Set<string>();
    for (const combo of cartesian(rowCats)) {
      rowLeafSet.add(pathKeyFor(combo));
    }
    const colLeafSet = new Set<string>();
    for (const combo of cartesian(colCats)) {
      colLeafSet.add(pathKeyFor(combo));
    }

    const rowPrefixes = new Set<string>();
    for (const leafKey of rowLeafSet) {
      const parts = leafKey.split('\u0001');
      for (let i = 0; i < parts.length; i += 1) {
        rowPrefixes.add(parts.slice(0, i + 1).join('\u0001'));
      }
    }
    const colPrefixes = new Set<string>();
    for (const leafKey of colLeafSet) {
      const parts = leafKey.split('\u0001');
      for (let i = 0; i < parts.length; i += 1) {
        colPrefixes.add(parts.slice(0, i + 1).join('\u0001'));
      }
    }

    perResponse.push({
      id: String(r.id),
      rowCats,
      colCats,
      rowLeafKeys: Array.from(rowLeafSet),
      colLeafKeys: Array.from(colLeafSet),
      rowPrefixes,
      colPrefixes,
    });
  }

  const buildDimensionAxis = (
    dims: QuestionDef[],
    dimCats: Map<string, CategoryLike>[]
  ) => {
    // Ensure NA exists in every dimension (matching the legacy behaviour).
    const catLists = dims.map((_, i) => {
      const map = dimCats[i];
      if (!map.has(NA_KEY)) map.set(NA_KEY, NA_CATEGORY);
      return Array.from(map.values());
    });
    const combos = cartesian(catLists);
    const leaves = combos.map((combo) => {
      const key = pathKeyFor(combo);
      const labels = combo.map((c) => c.label);
      return {
        key,
        label: labels.join(' / '),
        labels,
        categories: combo,
        count: 0,
      };
    });
    const leafByKey = new Map(leaves.map((l) => [l.key, l]));

    // Build the full prefix node map for subtotals.
    const nodeMap = new Map<string, TreeNode>();
    for (const leaf of leaves) {
      let parentChildren: TreeNode[] | null = null;
      for (let depth = 0; depth < leaf.categories.length; depth += 1) {
        const cat = leaf.categories[depth];
        const key = pathKeyFor(leaf.categories.slice(0, depth + 1));
        let node = nodeMap.get(key);
        if (!node) {
          const q = dims[depth];
          node = {
            key,
            label: cat.label,
            ...(cat.code !== undefined ? { code: cat.code } : {}),
            count: 0,
            depth,
            dimensionIndex: depth,
            dimensionStableId: q.stableId,
            dimensionCode: q.code,
            dimensionLabel: q.label,
            valueKey: cat.key,
            isLeaf: depth === leaf.categories.length - 1,
            isSubtotal: depth !== leaf.categories.length - 1,
            pathKeys: leaf.categories.slice(0, depth + 1).map((c) => c.key),
            children: [],
          };
          nodeMap.set(key, node);
          if (parentChildren) parentChildren.push(node);
        }
        parentChildren = node.children;
      }
    }

    const roots: TreeNode[] = [];
    for (const leaf of leaves) {
      if (leaf.categories.length === 0) continue;
      const rootKey = leaf.categories[0].key;
      const root = nodeMap.get(rootKey);
      if (root && !roots.includes(root)) roots.push(root);
    }

    const flat: TreeNode[] = [];
    const walk = (nodes: TreeNode[]) => {
      for (const n of nodes) {
        flat.push(n);
        walk(n.children);
      }
    };
    walk(roots);

    return { leaves, leafByKey, nodeMap, roots, flat };
  };

  const rowAxis = buildDimensionAxis(rowQs, rowDimCats);
  const colAxis = buildDimensionAxis(colQs, colDimCats);

  // Count unique respondents per prefix node and per (row prefix, col prefix) pair.
  const rowNodeCounts = new Map<string, number>();
  const colNodeCounts = new Map<string, number>();
  const pairCounts = new Map<string, number>();
  for (const resp of perResponse) {
    for (const rk of resp.rowPrefixes) {
      rowNodeCounts.set(rk, (rowNodeCounts.get(rk) || 0) + 1);
    }
    for (const ck of resp.colPrefixes) {
      colNodeCounts.set(ck, (colNodeCounts.get(ck) || 0) + 1);
    }
    for (const rk of resp.rowPrefixes) {
      for (const ck of resp.colPrefixes) {
        const pairKey = `${rk}\u0002${ck}`;
        pairCounts.set(pairKey, (pairCounts.get(pairKey) || 0) + 1);
      }
    }
  }

  for (const node of rowAxis.flat) {
    node.count = rowNodeCounts.get(node.key) || 0;
  }
  for (const node of colAxis.flat) {
    node.count = colNodeCounts.get(node.key) || 0;
  }
  for (const leaf of rowAxis.leaves) {
    leaf.count = rowNodeCounts.get(leaf.key) || 0;
  }
  for (const leaf of colAxis.leaves) {
    leaf.count = colNodeCounts.get(leaf.key) || 0;
  }

  const rowNodes = rowAxis.flat;
  const colNodes = colAxis.flat;
  const matrix = rowNodes.map((rn) =>
    colNodes.map((cn) => pairCounts.get(`${rn.key}\u0002${cn.key}`) || 0)
  );
  const pct = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 1000) / 10 : 0);
  const matrixRowPercent = matrix.map((row, ri) =>
    row.map((n) => pct(n, rowNodes[ri].count))
  );
  const matrixColPercent = matrix.map((row) =>
    row.map((n, ci) => pct(n, colNodes[ci].count))
  );
  const matrixTotalPercent = matrix.map((row) =>
    row.map((n) => pct(n, totalResponses))
  );

  const leafRows = rowAxis.leaves;
  const leafCols = colAxis.leaves;
  const leafRowIndex = new Map(leafRows.map((l, i) => [l.key, i]));
  const leafColIndex = new Map(leafCols.map((l, i) => [l.key, i]));
  const counts = leafRows.map(() => leafCols.map(() => 0));
  for (const resp of perResponse) {
    for (const rk of resp.rowLeafKeys) {
      for (const ck of resp.colLeafKeys) {
        const ri = leafRowIndex.get(rk);
        const ci = leafColIndex.get(ck);
        if (ri !== undefined && ci !== undefined) counts[ri][ci] += 1;
      }
    }
  }
  const rowTotals = leafRows.map((l) => l.count);
  const colTotals = leafCols.map((l) => l.count);
  const grandTotal = totalResponses;
  const cellTotal = counts.reduce((sum, row) => sum + row.reduce((a, b) => a + b, 0), 0);
  const rowPercent = counts.map((row, ri) =>
    row.map((n) => pct(n, rowTotals[ri]))
  );
  const colPercent = counts.map((row) =>
    row.map((n, ci) => pct(n, colTotals[ci]))
  );
  const totalPercent = counts.map((row) => row.map((n) => pct(n, grandTotal)));

  const result: CrosstabResult = {
    rowDimensions: rowQs.map(questionMeta),
    colDimensions: colQs.map(questionMeta),
    rowTree: rowAxis.roots,
    colTree: colAxis.roots,
    rowNodes,
    colNodes,
    matrix,
    matrixRowPercent,
    matrixColPercent,
    matrixTotalPercent,
    leafRows: leafRows.map((l) => ({
      key: l.key,
      label: l.label,
      labels: l.labels,
      categories: l.categories,
      count: l.count,
    })),
    leafCols: leafCols.map((l) => ({
      key: l.key,
      label: l.label,
      labels: l.labels,
      categories: l.categories,
      count: l.count,
    })),
    counts,
    rowTotals,
    colTotals,
    grandTotal,
    cellTotal,
    rowPercent,
    colPercent,
    totalPercent,
    totalResponses,
  };

  if (rowQs.length === 1 && colQs.length === 1) {
    result.rowQuestion = questionMeta(rowQs[0]);
    result.colQuestion = questionMeta(colQs[0]);
    result.rowCategories = leafRows.map((l) => ({
      key: l.categories[0]?.key || l.key,
      label: l.categories[0]?.label || l.label,
      ...(l.categories[0]?.code !== undefined ? { code: l.categories[0].code } : {}),
    }));
    result.colCategories = leafCols.map((l) => ({
      key: l.categories[0]?.key || l.key,
      label: l.categories[0]?.label || l.label,
      ...(l.categories[0]?.code !== undefined ? { code: l.categories[0].code } : {}),
    }));
  }

  return result;
}

export function computeDistribution(
  q: QuestionDef,
  responses: Array<Record<string, unknown>>,
  answersByResponse: Map<string, Record<string, AnswerCellLike>>
) {
  const map = new Map<string, CategoryLike>();
  for (const c of predefinedCategories(q)) map.set(c.key, c);
  const counts = new Map<string, number>();
  for (const r of responses) {
    const answers = answersByResponse.get(String(r.id)) || {};
    const cats = categoriesFor(q, answers[q.stableId]);
    const seen = new Set<string>();
    for (const c of cats) {
      if (seen.has(c.key)) continue;
      seen.add(c.key);
      if (!map.has(c.key)) map.set(c.key, c);
      counts.set(c.key, (counts.get(c.key) || 0) + 1);
    }
  }
  if (!map.has(NA_KEY)) map.set(NA_KEY, NA_CATEGORY);
  const totalResponses = responses.length;
  const categories = Array.from(map.values()).map((c) => {
    const count = counts.get(c.key) || 0;
    return {
      ...c,
      count,
      percent: totalResponses > 0 ? Math.round((count / totalResponses) * 1000) / 10 : 0,
    };
  });
  const missing = counts.get(NA_KEY) || 0;
  return {
    question: questionMeta(q),
    totalResponses,
    answeredResponses: Math.max(0, totalResponses - missing),
    missingResponses: missing,
    categories,
  };
}

export function buildMultiBreakdown(
  targetQ: QuestionDef,
  splitQs: QuestionDef[],
  responses: Array<Record<string, unknown>>,
  answersByResponse: Map<string, Record<string, AnswerCellLike>>
) {
  const distribution = computeDistribution(targetQ, responses, answersByResponse);
  if (splitQs.length === 0) {
    return {
      ...distribution,
      splits: [] as Array<Record<string, unknown>>,
      splitTree: [] as Array<Record<string, unknown>>,
      splitDimensions: [] as ReturnType<typeof questionMeta>[],
      byQuestion: null as ReturnType<typeof questionMeta> | null,
      byQuestions: [] as ReturnType<typeof questionMeta>[],
    };
  }

  const cross = buildMultiCrosstab([targetQ], splitQs, responses, answersByResponse);
  const targetRows = cross.leafRows;
  const splitColNodes = cross.colNodes;

  const distributionForColNode = (colNodeKey: string) => {
    const ci = splitColNodes.findIndex((n) => n.key === colNodeKey);
    const colCount = ci >= 0 ? splitColNodes[ci].count : 0;
    return targetRows.map((row, ri) => {
      const count = ci >= 0 ? cross.matrix[ri]?.[ci] ?? 0 : 0;
      return {
        ...(row.categories[0] || { key: row.key, label: row.label }),
        count,
        percent: colCount > 0 ? Math.round((count / colCount) * 1000) / 10 : 0,
      };
    });
  };

  const makeSplitEntry = (node: TreeNode) => ({
    key: node.key,
    category: {
      key: node.valueKey,
      label: node.label,
      ...(node.code !== undefined ? { code: node.code } : {}),
    },
    pathKeys: node.pathKeys,
    pathLabels: node.pathKeys.map((pk) => {
      const n = splitColNodes.find((x) => x.key === pk);
      return n?.label || pk;
    }),
    label: node.pathKeys
      .map((pk) => splitColNodes.find((x) => x.key === pk)?.label || pk)
      .join(' / '),
    count: node.count,
    depth: node.depth,
    isSubtotal: node.isSubtotal,
    isLeaf: node.isLeaf,
    distribution: distributionForColNode(node.key),
  });

  const splits = splitColNodes.map(makeSplitEntry);

  const buildSplitTree = (nodes: TreeNode[]): Array<Record<string, unknown>> =>
    nodes.map((node) => ({
      ...makeSplitEntry(node),
      children: buildSplitTree(node.children),
    }));

  return {
    ...distribution,
    splits,
    splitTree: buildSplitTree(cross.colTree),
    splitDimensions: splitQs.map(questionMeta),
    byQuestion: questionMeta(splitQs[0]),
    byQuestions: splitQs.map(questionMeta),
  };
}
