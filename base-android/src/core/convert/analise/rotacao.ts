/**
 * Correção do motor (Lia, 11/12/2026), item 4 do pedido do Ale: página girada 90 ou 270 graus. CÓDIGO PURO.
 *
 * O pdf.js entrega as coordenadas já no quadro da tela (com o /Rotate da página). Numa página girada, o texto sai
 * na vertical para a análise, que supõe texto na horizontal: a tabela sai embaralhada e sem aviso. Aqui o quadro
 * da página é girado de volta, para que o texto corra na horizontal (sentido de leitura). Só a ANÁLISE usa isso;
 * o render e o quadro da janela não mudam.
 *
 * Imagens da página são levadas pela caixa (posição e tamanho), mas os pixels não são girados: uma figura
 * girada continua com a orientação dos pixels (limite conhecido, registrado no CORRECOES.md).
 */
import type { ImagemPosta, ItemTexto, PaginaCrua, Traco } from '../contrato.ts';

/** Fração mínima dos itens com o mesmo giro para a página ser tratada como girada (60%). */
const FRACAO_GIRO = 0.6;
/** Graus de uma volta completa, para normalizar a rotação do item (sempre entre 0 e 360). */
const VOLTA = 360;
/** Graus de meia volta, para converter graus em radianos (graus × π / 180). */
const MEIA_VOLTA = 180;

/**
 * Gira a página de volta para o sentido de leitura. Como faz: descobre o giro dominante; se houver, calcula o seno e
 * o cosseno do giro e leva cada ponto (texto, traço, imagem, etiqueta) para o novo quadro, deslocado para começar em
 * zero. Para texto, a altura de subida (base − y) é mantida, para a linha continuar com a mesma forma depois do giro.
 */
export function paraSentidoDeLeitura(p: PaginaCrua): PaginaCrua {
  const giro = giroDominante(p.itens);
  if (giro === null) return p;
  const rad = (giro * Math.PI) / MEIA_VOLTA;
  const c = Math.cos(rad), s = Math.sin(rad);
  const gira = (x: number, y: number): [number, number] => [c * x + s * y, -s * x + c * y];

  // Quadro da página depois do giro: cantos da página, deslocados para começar em zero.
  const cantos = [gira(0, 0), gira(p.largura, 0), gira(p.largura, p.altura), gira(0, p.altura)];
  const minX = Math.min(...cantos.map(q => q[0])), minY = Math.min(...cantos.map(q => q[1]));
  const maxX = Math.max(...cantos.map(q => q[0])), maxY = Math.max(...cantos.map(q => q[1]));
  const ponto = (x: number, y: number): [number, number] => {
    const [u, v] = gira(x, y);
    return [u - minX, v - minY];
  };
  const caixa = (x: number, y: number, w: number, h: number): { x: number; y: number; largura: number; altura: number } => {
    const pts = [ponto(x, y), ponto(x + w, y), ponto(x + w, y + h), ponto(x, y + h)];
    const xs = pts.map(q => q[0]), ys = pts.map(q => q[1]);
    const x0 = Math.min(...xs), y0 = Math.min(...ys);
    return { x: x0, y: y0, largura: Math.max(...xs) - x0, altura: Math.max(...ys) - y0 };
  };

  // Itens, traços e imagens inválidos passam como estão: a análise os descarta depois (limparItens etc.).
  const itens: ItemTexto[] = (Array.isArray(p.itens) ? p.itens : []).map(it => {
    if (!ehObjeto(it) || !numeros(it.x, it.y)) return it;
    // A origem do texto é (x, base); a altura de subida (base - y) é a mesma no quadro novo.
    const [ox, oy] = ponto(it.x, it.base ?? it.y);
    const subida = (it.base ?? it.y) - it.y;
    const novo: ItemTexto = { ...it, x: ox, y: oy - subida, base: oy, rotacao: ((it.rotacao - giro) % VOLTA + VOLTA) % VOLTA };
    return novo;
  });
  const tracos: Traco[] = (Array.isArray(p.tracos) ? p.tracos : []).map(t => {
    if (!ehObjeto(t) || !numeros(t.x1, t.y1, t.x2, t.y2)) return t;
    const [x1, y1] = ponto(t.x1, t.y1), [x2, y2] = ponto(t.x2, t.y2);
    return { x1, y1, x2, y2 };
  });
  const imagens: ImagemPosta[] = (Array.isArray(p.imagens) ? p.imagens : []).map(im => {
    if (!ehObjeto(im) || !numeros(im.x, im.y, im.largura, im.altura)) return im;
    return { ...im, ...caixa(im.x, im.y, im.largura, im.altura) };
  });
  const etiquetas = Array.isArray(p.etiquetas)
    ? p.etiquetas.map((e: unknown) => {
      const o = e as { x?: number; y?: number; largura?: number; altura?: number };
      if (typeof o?.x !== 'number' || typeof o?.y !== 'number' || typeof o?.largura !== 'number' || typeof o?.altura !== 'number') return e;
      return { ...o, ...caixa(o.x, o.y, o.largura, o.altura) };
    })
    : p.etiquetas;

  const saida: PaginaCrua = { ...p, largura: maxX - minX, altura: maxY - minY, itens, tracos, imagens };
  if (etiquetas !== undefined) saida.etiquetas = etiquetas;
  return saida;
}

/**
 * Giro (90 ou 270) que a maioria dos itens tem. Como faz: conta os itens com texto por giro; precisa de pelo menos
 * FRACAO_GIRO do total. Empate entre 90 e 270 fica com 90 (regra fixa, para a decisão ser sempre a mesma).
 * Null: poucos itens girados (página normal ou texto espalhado em vários giros).
 */
export function giroDominante(itens: readonly ItemTexto[]): 90 | 270 | null {
  let total = 0, n90 = 0, n270 = 0;
  for (const it of itens) {
    if (!ehObjeto(it) || typeof it.texto !== 'string' || it.texto.trim() === '') continue;
    total++;
    if (it.rotacao === 90) n90++;
    else if (it.rotacao === 270) n270++;
  }
  if (total === 0) return null;
  if (n90 >= FRACAO_GIRO * total && n90 >= n270) return 90;
  if (n270 >= FRACAO_GIRO * total) return 270;
  return null;
}

/** Objeto de verdade (não null, não número, não texto). */
function ehObjeto(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

/** Todos os valores são números finitos. */
function numeros(...vs: unknown[]): boolean {
  return vs.every(v => typeof v === 'number' && Number.isFinite(v));
}
