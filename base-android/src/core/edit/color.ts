import type { RGB } from './ops';
/** "#ffd400" → [1, 0.83, 0] */
export function hexToRgb01(hex: string): RGB {
  const h = hex.trim().replace('#', '');
  return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) / 255) as RGB;
}
