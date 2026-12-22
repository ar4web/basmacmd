export const PALETTE = ['#34d399', '#e7b958', '#38bdf8', '#a78bfa', '#fb7185', '#fbbf24', '#2dd4bf', '#f472b6', '#818cf8', '#4ade80', '#fb923c', '#94a3b8'];

export function sarCompact(v: number): string {
  const abs = Math.abs(v);
  if (abs >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${(v / 1_000).toFixed(0)}K`;
  return `${v.toFixed(0)}`;
}
