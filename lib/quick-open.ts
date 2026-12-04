export interface QuickOpenEntry {
  workspaceId: string;
  workspaceName: string;
  relativePath: string;
  name: string;
}

export interface QuickOpenQuery {
  query: string;
  regex: boolean;
  caseSensitive: boolean;
  workspaceId?: string;
}

export interface QuickOpenMatchResult {
  matches: QuickOpenEntry[];
  total: number;
  error?: string;
}

function normalize(value: string, caseSensitive: boolean) {
  const slashed = value.replaceAll("\\", "/");
  return caseSensitive ? slashed : slashed.toLowerCase();
}

function plainScore(entry: QuickOpenEntry, needle: string, caseSensitive: boolean) {
  const path = normalize(entry.relativePath, caseSensitive);
  const name = caseSensitive ? entry.name : entry.name.toLowerCase();
  const closeness = Math.min(path.length, 500) / 1000;
  if (name === needle) return 4000 - closeness;
  if (name.startsWith(needle)) return 3000 - closeness;
  if (name.includes(needle)) return 2000 - closeness;
  if (path === needle) return 1500 - closeness;
  if (path.includes(needle)) return 1000 - closeness;
  return 0;
}

export function matchQuickOpen(entries: QuickOpenEntry[], options: QuickOpenQuery, limit = 50): QuickOpenMatchResult {
  const scoped = options.workspaceId && options.workspaceId !== "all"
    ? entries.filter((entry) => entry.workspaceId === options.workspaceId)
    : entries;
  const sorted = [...scoped].sort((a, b) => a.relativePath.localeCompare(b.relativePath) || a.workspaceName.localeCompare(b.workspaceName) || a.name.localeCompare(b.name));
  const query = options.query.trim();
  if (!query) return { matches: sorted.slice(0, limit), total: sorted.length };

  if (options.regex) {
    let expression: RegExp;
    try {
      expression = new RegExp(query, options.caseSensitive ? "" : "i");
    } catch (error) {
      return { matches: [], total: 0, error: error instanceof Error ? error.message : String(error) };
    }
    const hits = sorted.flatMap((entry) => {
      const nameHit = expression.test(entry.name);
      const pathHit = expression.test(entry.relativePath);
      if (!nameHit && !pathHit) return [];
      return [{ entry, score: (nameHit ? 2 : 1) - Math.min(entry.relativePath.length, 500) / 10000 }];
    });
    hits.sort((a, b) => b.score - a.score || a.entry.relativePath.localeCompare(b.entry.relativePath) || a.entry.workspaceName.localeCompare(b.entry.workspaceName));
    return { matches: hits.slice(0, limit).map((hit) => hit.entry), total: hits.length };
  }

  const needle = normalize(query, options.caseSensitive);
  const hits = sorted.flatMap((entry) => {
    const score = plainScore(entry, needle, options.caseSensitive);
    return score > 0 ? [{ entry, score }] : [];
  });
  hits.sort((a, b) => b.score - a.score || a.entry.relativePath.localeCompare(b.entry.relativePath) || a.entry.workspaceName.localeCompare(b.entry.workspaceName));
  return { matches: hits.slice(0, limit).map((hit) => hit.entry), total: hits.length };
}

export const QUICK_OPEN_DEFAULT_WIDTH = 960;
export const QUICK_OPEN_MIN_WIDTH = 420;
export const QUICK_OPEN_GUTTER = 20;

export function clampQuickOpenWidth(width: number, maxWidth: number) {
  const max = Math.max(0, maxWidth);
  const min = Math.min(QUICK_OPEN_MIN_WIDTH, max);
  if (!Number.isFinite(width)) return Math.round(min);
  return Math.round(Math.min(Math.max(width, min), max));
}

export function layoutQuickOpenWidth(preferredLeft: number, preferredWidth: number, viewportWidth: number) {
  const gutter = QUICK_OPEN_GUTTER;
  const maxWidth = Math.max(0, viewportWidth - gutter * 2);
  const width = clampQuickOpenWidth(preferredWidth, maxWidth);
  const minLeft = Math.min(gutter, Math.max(0, viewportWidth - width));
  const maxLeft = Math.max(minLeft, viewportWidth - gutter - width);
  const left = Math.round(Math.min(Math.max(preferredLeft, minLeft), maxLeft));
  return { left, width };
}
