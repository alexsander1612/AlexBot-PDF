/**
 * Fase C (C10, Íris): conversões de pixels puras (node e worker). Sem canvas.
 */

/** RGBA → RGB sobre branco (a transparência vira papel branco, como no PDF). */
export function rgbaParaRgb(rgba: Uint8Array, largura: number, altura: number): Uint8Array {
  const n = largura * altura;
  if (rgba.length < n * 4) throw new RangeError('pixels insuficientes');
  const rgb = new Uint8Array(n * 3);
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const a = rgba[j + 3];
    if (a === 255) { rgb[i * 3] = rgba[j]; rgb[i * 3 + 1] = rgba[j + 1]; rgb[i * 3 + 2] = rgba[j + 2]; continue; }
    for (let c = 0; c < 3; c++) rgb[i * 3 + c] = Math.round((rgba[j + c] * a + 255 * (255 - a)) / 255);
  }
  return rgb;
}

/**
 * Reduz RGB por média de blocos (área) até caber em `alvoMp` megapixels. Não amplia. Devolve o próprio RGB se já couber.
 * Custa uma passada sobre os pixels de origem.
 */
export function reduzirRgb(rgb: Uint8Array, largura: number, altura: number, alvoMp: number): { rgb: Uint8Array; largura: number; altura: number } {
  const mp = (largura * altura) / 1_000_000;
  if (!(mp > alvoMp)) return { rgb, largura, altura };
  const s = Math.sqrt(alvoMp / mp);
  const nw = Math.max(1, Math.floor(largura * s)), nh = Math.max(1, Math.floor(altura * s));
  const out = new Uint8Array(nw * nh * 3);
  const fx = largura / nw, fy = altura / nh;
  for (let y = 0; y < nh; y++) {
    const y0 = Math.floor(y * fy), y1 = Math.max(y0 + 1, Math.floor((y + 1) * fy));
    for (let x = 0; x < nw; x++) {
      const x0 = Math.floor(x * fx), x1 = Math.max(x0 + 1, Math.floor((x + 1) * fx));
      let r = 0, g = 0, b = 0, k = 0;
      for (let yy = y0; yy < y1 && yy < altura; yy++) {
        for (let xx = x0; xx < x1 && xx < largura; xx++) {
          const p = (yy * largura + xx) * 3;
          r += rgb[p]; g += rgb[p + 1]; b += rgb[p + 2]; k++;
        }
      }
      const q = (y * nw + x) * 3;
      out[q] = Math.round(r / k); out[q + 1] = Math.round(g / k); out[q + 2] = Math.round(b / k);
    }
  }
  return { rgb: out, largura: nw, altura: nh };
}
