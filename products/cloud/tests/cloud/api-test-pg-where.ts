/**
 * SQL clause evaluation helpers for the in-memory `ApiTestPgClient` test harness.
 */
export type Row = Record<string, unknown>;

export function colName(expr: string): string {
  const cleaned = expr.trim().replace(/\s+as\s+"[^"]+"$/i, '');
  const m = [...cleaned.matchAll(/"([^"]+)"/g)];
  if (m.length > 0) return m[m.length - 1][1];
  const dot = cleaned.lastIndexOf('.');
  return dot >= 0 ? cleaned.slice(dot + 1) : cleaned;
}

export function qualifiedCol(expr: string): { table?: string; col: string } {
  const trimmed = expr.trim().replace(/\s+as\s+"[^"]+"$/i, '').trim();
  const m = [...trimmed.matchAll(/"([^"]+)"/g)];
  if (m.length >= 2) return { table: m[m.length - 2][1], col: m[m.length - 1][1] };
  return { col: m.length === 1 ? m[0][1] : trimmed };
}

function evalJoinedOperand(rowMap: Map<string, Row | null>, expr: string, params: unknown[]): unknown {
  const t = expr.trim();
  const qm = /^"([^"]+)"\."([^"]+)"$/.exec(t);
  if (qm) return rowMap.get(qm[1])?.[qm[2]] ?? null;
  return evalSc(t, params);
}

export function evalJoinedW(rowMap: Map<string, Row | null>, raw: string, params: unknown[]): boolean {
  const terms = splitLogical(stripP(raw), 'and');
  if (terms.length > 1) return terms.every((t) => evalJoinedW(rowMap, t, params));
  const term = stripP(terms[0]);
  let m: RegExpExecArray | null;
  if ((m = /^([\s\S]+?)\s+is\s+null$/i.exec(term))) return evalJoinedOperand(rowMap, m[1], params) == null;
  if ((m = /^([\s\S]+?)\s+is\s+not\s+null$/i.exec(term))) return evalJoinedOperand(rowMap, m[1], params) != null;
  if ((m = /^([\s\S]+?)\s+in\s*\(([\s\S]+)\)$/i.exec(term))) {
    const lv = evalJoinedOperand(rowMap, m[1], params);
    return lv != null && splitTop(m[2], ',').map((v) => evalJoinedOperand(rowMap, v, params)).includes(lv);
  }
  if ((m = /^([\s\S]+?)\s*=\s*([\s\S]+)$/.exec(term))) {
    const lv = evalJoinedOperand(rowMap, m[1], params);
    const rv = evalJoinedOperand(rowMap, m[2], params);
    return lv !== null && rv !== null && lv === rv;
  }
  throw new Error(`Unsupported joined WHERE: ${term}`);
}

export function splitTop(input: string, sep: string): string[] {
  const out: string[] = [];
  let d = 0, sq = false, dq = false, st = 0;
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (c === "'" && !dq) sq = !sq;
    else if (c === '"' && !sq) dq = !dq;
    else if (!sq && !dq) {
      if (c === '(') d++;
      else if (c === ')') d--;
      else if (d === 0 && input.slice(i, i + sep.length) === sep) {
        out.push(input.slice(st, i));
        st = i + sep.length;
        i += sep.length - 1;
      }
    }
  }
  out.push(input.slice(st));
  return out;
}

export function splitTuples(input: string): string[] {
  const out: string[] = [];
  let d = 0, sq = false, dq = false, st = -1;
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (c === "'" && !dq) sq = !sq;
    else if (c === '"' && !sq) dq = !dq;
    else if (!sq && !dq) {
      if (c === '(') { if (d === 0) st = i + 1; d++; }
      else if (c === ')') { d--; if (d === 0 && st >= 0) { out.push(input.slice(st, i)); st = -1; } }
    }
  }
  return out;
}

export function findKw(input: string, kw: string): number {
  const lo = input.toLowerCase();
  let d = 0, sq = false, dq = false;
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (c === "'" && !dq) sq = !sq;
    else if (c === '"' && !sq) dq = !dq;
    else if (!sq && !dq) {
      if (c === '(') d++;
      else if (c === ')') d--;
      else if (
        d === 0 &&
        lo.slice(i, i + kw.length) === kw &&
        (i === 0 || /\s/.test(input[i - 1])) &&
        (i + kw.length === input.length || /\s/.test(input[i + kw.length]))
      ) return i;
    }
  }
  return -1;
}

export function evalSc(expr: string, params: unknown[]): unknown {
  const t = expr.trim();
  if (/^\$\d+$/.test(t)) {
    const v = params[Number(t.slice(1)) - 1];
    if (typeof v === 'string' && (v.startsWith('{') || v.startsWith('['))) {
      try { return JSON.parse(v); } catch { return v; }
    }
    return v;
  }
  if (/^null$/i.test(t)) return null;
  if (/^true$/i.test(t)) return true;
  if (/^false$/i.test(t)) return false;
  if (/^now\(\)$/i.test(t)) return new Date().toISOString();
  if (/^'([^']*)'$/.test(t)) return t.slice(1, -1);
  if (/^-?\d+(?:\.\d+)?$/.test(t)) return Number(t);
  return t;
}

function stripP(s: string): string {
  let out = s.trim();
  while (out.startsWith('(') && out.endsWith(')')) {
    let d = 0, ok = true;
    for (let i = 0; i < out.length - 1; i++) {
      if (out[i] === '(') d++;
      else if (out[i] === ')') d--;
      if (d === 0) { ok = false; break; }
    }
    if (!ok) break;
    out = out.slice(1, -1).trim();
  }
  return out;
}

function splitLogical(expr: string, op: 'and' | 'or'): string[] {
  const parts: string[] = [];
  let d = 0, sq = false, dq = false, st = 0;
  const lo = expr.toLowerCase();
  for (let i = 0; i < expr.length; i++) {
    const c = expr[i];
    if (c === "'" && !dq) sq = !sq;
    else if (c === '"' && !sq) dq = !dq;
    else if (!sq && !dq) {
      if (c === '(') d++;
      else if (c === ')') d--;
      else if (
        d === 0 &&
        lo.slice(i, i + op.length) === op &&
        i > 0 && /[\s)]/.test(expr[i - 1]) &&
        i + op.length < expr.length && /[\s(]/.test(expr[i + op.length])
      ) {
        parts.push(expr.slice(st, i).trim());
        st = i + op.length;
        i += op.length - 1;
      }
    }
  }
  parts.push(expr.slice(st).trim());
  return parts;
}

export function evalW(row: Row, raw: string, params: unknown[], rowsFn?: (table: string) => Row[]): boolean {
  const stripped = stripP(raw);
  const orTerms = splitLogical(stripped, 'or');
  if (orTerms.length > 1) return orTerms.some((t) => evalW(row, t, params, rowsFn));
  const terms = splitLogical(stripped, 'and');
  if (terms.length > 1) return terms.every((t) => evalW(row, t, params, rowsFn));
  const term = stripP(terms[0]);
  let m: RegExpExecArray | null;
  if ((m = /^\(\s*select\s+count\s*\(\s*\*\s*\)\s+from\s+"([^"]+)"(?:\s+(?:as\s+)?[a-z_][a-z0-9_]*)?\s+where\s+([\s\S]+?)\s*\)\s*<\s*([\s\S]+)$/i.exec(term))) {
    const [, subTable, subWhere, limitExpr] = m;
    const subRows = (rowsFn?.(subTable) ?? []).filter((r) => evalW(r, subWhere, params, rowsFn));
    return subRows.length < Number(evalSc(limitExpr, params));
  }
  if ((m = /^([\s\S]+?)\s+is\s+null$/i.exec(term))) {
    const jsonM = /^(?:"[^"]+"\.)?"([^"]+)"\s*->>\s*'([^']+)'$/i.exec(stripP(m[1]));
    if (jsonM) {
      const obj = row[jsonM[1]] as Record<string, unknown> | null | undefined;
      return obj?.[jsonM[2]] == null;
    }
    return row[colName(m[1])] == null;
  }
  if ((m = /^([\s\S]+?)\s+is\s+not\s+null$/i.exec(term))) {
    const jsonM = /^(?:"[^"]+"\.)?"([^"]+)"\s*->>\s*'([^']+)'$/i.exec(stripP(m[1]));
    if (jsonM) {
      const obj = row[jsonM[1]] as Record<string, unknown> | null | undefined;
      return obj?.[jsonM[2]] != null;
    }
    return row[colName(m[1])] != null;
  }
  if ((m = /^([\s\S]+?)\s+in\s*\(([\s\S]+)\)$/i.exec(term))) {
    return splitTop(m[2], ',').map((v) => evalSc(v, params)).includes(row[colName(m[1])]);
  }
  if ((m = /^coalesce\((?:"jobs"\.)?"result_json"->>'outputName',\s*(?:"jobs"\.)?"input_payload"->>'outputName'\)\s*=\s*(\$\d+)$/i.exec(term))) {
    const result = row.result_json as { outputName?: string } | undefined;
    const input = row.input_payload as { outputName?: string } | undefined;
    return (result?.outputName ?? input?.outputName) === evalSc(m[1], params);
  }
  if ((m = /^coalesce\(\s*(?:"[^"]+"\.)?"([^"]+)"\s*->>\s*'([^']+)'\s*,\s*('[^']*')\s*\)\s*=\s*([\s\S]+)$/i.exec(term))) {
    const obj = row[m[1]] as Record<string, unknown> | null | undefined;
    const rawVal = obj?.[m[2]];
    const actual = rawVal == null ? m[3].slice(1, -1) : String(rawVal);
    return actual === String(evalSc(m[4], params));
  }
  if ((m = /^([\s\S]+?)\s*(?:<>|!=)\s*([\s\S]+)$/.exec(term))) return row[colName(m[1])] !== evalSc(m[2], params);
  if ((m = /^([\s\S]+?)\s*>=\s*([\s\S]+)$/.exec(term))) return sortVal(row[colName(m[1])]) >= sortVal(evalSc(m[2], params));
  if ((m = /^([\s\S]+?)\s*>\s*([\s\S]+)$/.exec(term))) return sortVal(row[colName(m[1])]) > sortVal(evalSc(m[2], params));
  if ((m = /^([\s\S]+?)\s*<\s*([\s\S]+)$/.exec(term))) return sortVal(row[colName(m[1])]) < sortVal(evalSc(m[2], params));
  if ((m = /^([\s\S]+?)\s*=\s*([\s\S]+)$/.exec(term))) {
    const jsonM = /^(?:"[^"]+"\.)?"([^"]+)"\s*->>\s*'([^']+)'$/i.exec(stripP(m[1]));
    if (jsonM) {
      const obj = row[jsonM[1]] as Record<string, unknown> | null | undefined;
      const rawVal = obj?.[jsonM[2]];
      return rawVal != null && String(rawVal) === String(evalSc(m[2], params));
    }
    return row[colName(m[1])] === evalSc(m[2], params);
  }
  throw new Error(`Unsupported WHERE: ${term}`);
}

export function sortVal(v: unknown): string | number {
  if (typeof v === 'number') return v;
  if (v instanceof Date) return v.getTime();
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v)) return Date.parse(v);
  return String(v ?? '');
}

export function fmtRows(rows: readonly Row[], cols: readonly string[], rowMode?: string): unknown[] {
  return rows.map((r) =>
    rowMode === 'array'
      ? cols.map((c) => r[c] ?? null)
      : Object.fromEntries(cols.map((c) => [c, r[c] ?? null])),
  );
}
