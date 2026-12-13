import type { PageViewport } from '../core/pdf/engine';
import type { EditOp } from '../core/edit/ops';
import { allPreviews } from './modes/registry';

/** Desenha as ops pendentes de uma página, de qualquer modo, pelo registro de previews. */
export default function OpsLayer({ ops, viewport }: { ops: EditOp[]; viewport: PageViewport }) {
  if (!ops.length) return null;
  return (
    <div className="pointer-events-none absolute inset-0 z-[1]" aria-hidden>
      {ops.map(op => { const P = allPreviews[op.kind]; return P ? <P key={op.id} op={op} viewport={viewport} /> : null; })}
    </div>
  );
}
