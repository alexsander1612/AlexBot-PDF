/**
 * Previews das ops pendentes do modo Preencher e assinar (o OpsLayer os desenha em qualquer modo).
 * Mesma geometria do handler (core/edit/handlers/form.ts), para o que se vê ser o que vai para o arquivo.
 * Enquanto um item é arrastado, o preview usa o retângulo provisório da store.
 */
import { useEffect, useState, type ComponentType } from 'react';
import type { PageViewport } from '../../../core/pdf/engine';
import type { EditOp } from '../../../core/edit/ops';
import { useFillSign } from './store';
import { rectToBox, fitTextSize, hojeBR, TEXT_FONT, LINE_H } from './geom';

type P = { op: EditOp; viewport: PageViewport };
const INK = 'var(--annot-ink-black)';

function useRect(op: EditOp) {
  const drag = useFillSign(s => (s.drag && s.drag.id === op.id ? s.drag.rect : null));
  return drag ?? ('rect' in op ? op.rect : null);
}

/** Desenho de uma marca numa caixa de w×h px (y para baixo). */
export function GlyphSvg({ glyph, w, h }: { glyph: 'check' | 'cross' | 'dot' | 'line'; w: number; h: number }) {
  const s = Math.min(w, h);
  const sw = glyph === 'line' ? Math.max(0.8, Math.min(h * 0.2, 3)) : Math.max(0.8, s * 0.12);
  const Y = (v: number) => h - v * h;   // as frações do handler são com y para cima
  return (
    <svg width={w} height={h} className="block overflow-visible" aria-hidden>
      {glyph === 'check' && <polyline points={`${w * 0.15},${Y(0.52)} ${w * 0.4},${Y(0.2)} ${w * 0.88},${Y(0.82)}`} fill="none" stroke={INK} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" />}
      {glyph === 'cross' && <path d={`M${w * 0.18},${Y(0.18)} L${w * 0.82},${Y(0.82)} M${w * 0.18},${Y(0.82)} L${w * 0.82},${Y(0.18)}`} stroke={INK} strokeWidth={sw} strokeLinecap="round" />}
      {glyph === 'dot' && <circle cx={w / 2} cy={h / 2} r={s * 0.3} fill={INK} />}
      {glyph === 'line' && <line x1={0} y1={h / 2} x2={w} y2={h / 2} stroke={INK} strokeWidth={sw} strokeLinecap="round" />}
    </svg>
  );
}

/** Texto ajustado à caixa (mesmo tamanho que o handler calcula). */
export function FittedText({ text, w, h }: { text: string; w: number; h: number }) {
  const size = Math.min(fitTextSize(text, w, h), 200);
  return (
    <div className="flex h-full w-full flex-col justify-center overflow-visible whitespace-pre" style={{ font: `${size}px/${LINE_H} ${TEXT_FONT}`, color: INK }}>
      {text}
    </div>
  );
}

export const stampText = (op: EditOp) => (op.kind === 'stamp' && (op.glyph === 'date' || op.glyph === 'text') ? (op.text ?? (op.glyph === 'date' ? hojeBR() : '')) : '');

function StampPreview({ op, viewport }: P) {
  const rect = useRect(op);
  if (op.kind !== 'stamp' || !rect) return null;
  const b = rectToBox(rect, viewport);
  return (
    <div className="absolute" style={b}>
      {op.glyph === 'date' || op.glyph === 'text' ? <FittedText text={stampText(op)} w={b.width} h={b.height} /> : <GlyphSvg glyph={op.glyph} w={b.width} h={b.height} />}
    </div>
  );
}

/**
 * URL temporária (blob:) para os bytes PNG. G73: criada e revogada no MESMO efeito (o useMemo + efeito separado
 * vazava URLs no modo estrito/renderizações descartadas e podia revogar uma URL ainda em uso).
 */
export function usePngUrl(png: Uint8Array | undefined) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    if (!png) { setUrl(''); return; }
    const u = URL.createObjectURL(new Blob([png], { type: 'image/png' }));
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [png]);
  return url;
}

function ImagePreview({ op, viewport }: P) {
  const rect = useRect(op);
  const url = usePngUrl(op.kind === 'image' ? op.png : undefined);
  if (op.kind !== 'image' || !rect) return null;
  if (!url) return null;
  return <img src={url} alt="" draggable={false} className="absolute select-none object-contain" style={rectToBox(rect, viewport)} />;
}

export const fillsignPreviews: Partial<Record<EditOp['kind'], ComponentType<P>>> = {
  stamp: StampPreview,
  image: ImagePreview,
};
