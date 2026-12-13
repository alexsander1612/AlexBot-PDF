/**
 * Tempos e curvas do movimento (Ritmo, Fase C onda 1).
 *
 * As durações e curvas são TOKENS da Dália (`--t-*` e `--curva-*`, seção 1.5 de replica/design/fase-c-visual.md).
 * Aqui eles são lidos do CSS uma vez, no primeiro uso, e guardados. Se um token faltar ou vier com valor que o
 * navegador não aceitaria, vale a reserva (os mesmos números do protótipo aprovado), e nada quebra.
 *
 * Uso:
 *   const { t, curva } = tempos();
 *   el.animate(quadros, { duration: t.pulso, easing: curva.mola });
 *
 * `MEDIDAS` guarda o que não é duração nem curva (distâncias, graus e tetos do objeto TEMPO do protótipo).
 */

/** Durações em milissegundos. */
export interface Duracoes {
  /** resposta curta (cor, opacidade) */
  rapido: number;
  /** padrão (aviso, brilho do núcleo) */
  base: number;
  /** troca de tela: quem entra */
  tela: number;
  /** troca de tela: quem sai (mais curto) */
  telaSai: number;
  /** entrada de cada cartão, tecla ou linha */
  item: number;
  /** tecla afunda */
  aperta: number;
  /** tecla volta com mola */
  solta: number;
  /** órbitas aceleram e assentam ao chegar */
  acorda: number;
  /** etapa concluída e selo */
  pulso: number;
  /** onda dos 100% */
  onda: number;
}

/** Curvas, no formato de `easing` da Web Animations API. */
export interface Curvas {
  padrao: string;
  /** quem entra desacelera */
  entra: string;
  /** quem sai acelera */
  sai: string;
  /** assentamento: passa um pouco do ponto e volta */
  mola: string;
  /** mola da tecla */
  tecla: string;
}

export interface Tempos { t: Duracoes; curva: Curvas }

export const RESERVA_DURACOES: Readonly<Duracoes> = Object.freeze({
  rapido: 120, base: 200, tela: 300, telaSai: 160, item: 260, aperta: 90, solta: 260, acorda: 900, pulso: 420, onda: 640,
});

export const RESERVA_CURVAS: Readonly<Curvas> = Object.freeze({
  padrao: 'cubic-bezier(.2,.7,.2,1)',
  entra: 'cubic-bezier(.05,.7,.1,1)',
  sai: 'cubic-bezier(.3,0,.8,.15)',
  mola: 'cubic-bezier(.34,1.56,.64,1)',
  tecla: 'cubic-bezier(.3,2.2,.5,1)',
});

/** Nome do token CSS de cada duração e curva. */
export const TOKENS_DE_DURACAO: Readonly<Record<keyof Duracoes, string>> = Object.freeze({
  rapido: '--t-rapido', base: '--t-base', tela: '--t-tela', telaSai: '--t-tela-sai', item: '--t-item',
  aperta: '--t-aperta', solta: '--t-solta', acorda: '--t-acorda', pulso: '--t-pulso', onda: '--t-onda',
});
export const TOKENS_DE_CURVA: Readonly<Record<keyof Curvas, string>> = Object.freeze({
  padrao: '--curva', entra: '--curva-entra', sai: '--curva-sai', mola: '--curva-mola', tecla: '--curva-tecla',
});

/** Distâncias, graus e tetos (o que no protótipo ficava no objeto TEMPO). */
export const MEDIDAS = Object.freeze({
  /** troca de tela */
  telaPerspectivaPx: 900,
  telaFundoPx: 90,
  telaLadoPx: 34,
  telaGiroGraus: 7,
  /** entrada escalonada */
  itemPassoMs: 26,
  itemTetoMs: 220,
  itemMaximo: 8,
  itemSobePx: 14,
  itemFundoPx: 40,
  itemGiroGraus: 9,
  /** linhas com topo a menos disto (px) uma da outra contam como a mesma linha */
  itemFolgaLinhaPx: 4,
  /** toque */
  folgaToquePx: 16,
  inclinaCartaoGraus: 5,
  /** progresso mostrado */
  seguirMs: 140,
  progressoFolga: 0.004,
  /** conclusão */
  ondaFraca: 1.45,
  ondaForte: 1.9,
  seloAtrasoMs: 140,
  /** cena (para a Prisma) */
  paralaxeGraus: 13,
  acordaGraus: 80,
  acordaLuz: 0.6,
  orbitaGanho: 1.6,
  orbitaDegrau: 0.1,
  /** conclusão: quanto o Convertendo fica em 100% (com a onda) antes de abrir o Resultado; zero com "reduzir" */
  conclusaoPausaMs: 700,
  /** conclusão: se o número não chegar a 100% (quadros de animação parados), a tela de resultado abre mesmo assim depois disto */
  conclusaoSegurancaMs: 2000,
});

/** Teto de sanidade: nenhuma duração de interface passa disto (um token trocado por engano não trava a tela). */
const DURACAO_MAXIMA_MS = 5000;

/** Lê "120ms", "0.3s" ou ".3s". Qualquer outra coisa (vazio, negativo, absurdo) devolve a reserva. */
export function lerDuracao(texto: string | null | undefined, reserva: number): number {
  const m = /^\s*(\d*\.?\d+)\s*(ms|s)\s*$/i.exec(texto ?? '');
  if (!m) return reserva;
  const v = parseFloat(m[1]) * (m[2].toLowerCase() === 's' ? 1000 : 1);
  return Number.isFinite(v) && v >= 0 && v <= DURACAO_MAXIMA_MS ? v : reserva;
}

const CURVAS_COM_NOME = new Set(['linear', 'ease', 'ease-in', 'ease-out', 'ease-in-out']);

/**
 * Aceita só o que `element.animate` aceita sem lançar erro: os nomes padrão e `cubic-bezier(x1,y1,x2,y2)` com x1 e
 * x2 entre 0 e 1. O resto devolve a reserva (um `easing` inválido derrubaria a animação com exceção).
 */
export function lerCurva(texto: string | null | undefined, reserva: string): string {
  const v = (texto ?? '').trim().toLowerCase();
  if (CURVAS_COM_NOME.has(v)) return v;
  const m = /^cubic-bezier\(([^()]*)\)$/.exec(v);
  if (!m) return reserva;
  const partes = m[1].split(',').map(s => s.trim());
  if (partes.length !== 4 || !partes.every(s => /^-?\d*\.?\d+$/.test(s))) return reserva;
  const n = partes.map(Number);
  if (!n.every(Number.isFinite) || n[0] < 0 || n[0] > 1 || n[2] < 0 || n[2] > 1) return reserva;
  return `cubic-bezier(${n.join(',')})`;
}

/** Monta a tabela a partir de um leitor de tokens (puro: o leitor devolve o texto do token ou vazio). */
export function montarTempos(ler: (token: string) => string | null | undefined): Tempos {
  const t = { ...RESERVA_DURACOES };
  for (const k of Object.keys(TOKENS_DE_DURACAO) as (keyof Duracoes)[]) t[k] = lerDuracao(ler(TOKENS_DE_DURACAO[k]), RESERVA_DURACOES[k]);
  const curva = { ...RESERVA_CURVAS };
  for (const k of Object.keys(TOKENS_DE_CURVA) as (keyof Curvas)[]) curva[k] = lerCurva(ler(TOKENS_DE_CURVA[k]), RESERVA_CURVAS[k]);
  return { t, curva };
}

const SO_RESERVA: Tempos = { t: { ...RESERVA_DURACOES }, curva: { ...RESERVA_CURVAS } };
let guardado: Tempos | null = null;

/**
 * Tempos e curvas em vigor. Lê os tokens do `<html>` uma vez e guarda. Se a folha de tokens ainda não chegou
 * (nenhum token presente), devolve a reserva SEM guardar, e tenta de novo na próxima chamada.
 */
export function tempos(): Tempos {
  if (guardado) return guardado;
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') return SO_RESERVA;
  const estilo = getComputedStyle(document.documentElement);
  let achou = false;
  const lidos = montarTempos(token => {
    const v = estilo.getPropertyValue(token).trim();
    if (v) achou = true;
    return v;
  });
  if (!achou) return SO_RESERVA;
  guardado = lidos;
  return lidos;
}

/** Esquece o que foi lido (para o mostruário ou para um teste que troque os tokens em tempo de execução). */
export function relerTempos(): void {
  guardado = null;
}
