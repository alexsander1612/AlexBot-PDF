/** Geometria pura do modo Comentar (acerto da borracha, caixa das ops). Tudo em pontos do PDF. */
import type { EditOp, Pt, Rect } from '../../../core/edit/ops';
import type { SavedAnnot } from './saved';

const inRect = (p: Pt, r: Rect, tol: number) => p[0] >= r[0] - tol && p[0] <= r[2] + tol && p[1] >= r[1] - tol && p[1] <= r[3] + tol;

function segDist(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0], dy = b[1] - a[1]; const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}
function nearPaths(p: Pt, paths: Pt[][], tol: number): boolean {
  for (const path of paths) {
    if (path.length === 1 && Math.hypot(p[0] - path[0][0], p[1] - path[0][1]) <= tol) return true;
    for (let i = 1; i < path.length; i++) if (segDist(p, path[i - 1], path[i]) <= tol) return true;
  }
  return false;
}

/** Caixa de uma op pendente (null para as que não têm forma na página). */
export function opBox(op: EditOp): Rect | null {
  switch (op.kind) {
    case 'highlight': case 'underline': case 'strike': {
      if (!op.quads.length) return null;
      return [Math.min(...op.quads.map(q => q[0])), Math.min(...op.quads.map(q => q[1])), Math.max(...op.quads.map(q => q[2])), Math.max(...op.quads.map(q => q[3]))];
    }
    case 'ink': {
      const pts = op.paths.flat(); if (!pts.length) return null;
      return [Math.min(...pts.map(p => p[0])), Math.min(...pts.map(p => p[1])), Math.max(...pts.map(p => p[0])), Math.max(...pts.map(p => p[1]))];
    }
    case 'note': return [op.at[0] - 10, op.at[1] - 10, op.at[0] + 10, op.at[1] + 10];
    case 'freeText': return op.rect;
    default: return null;
  }
}

/** A borracha (ponto p, tolerância em pt) toca esta op pendente? */
export function hitsOp(op: EditOp, p: Pt, tol: number): boolean {
  if (op.kind === 'ink') return nearPaths(p, op.paths, tol + op.width / 2);
  if (op.kind === 'highlight' || op.kind === 'underline' || op.kind === 'strike') return op.quads.some(q => inRect(p, q, tol));
  const b = opBox(op);
  return !!b && inRect(p, b, tol);
}

/** A borracha toca esta anotação salva? */
export function hitsSaved(a: SavedAnnot, p: Pt, tol: number): boolean {
  if (!inRect(p, a.rect, tol)) return false;
  if (a.inkPaths.length) return nearPaths(p, a.inkPaths, tol + 2);
  if (a.quads.length) return a.quads.some(q => inRect(p, q, tol));
  return true;
}
