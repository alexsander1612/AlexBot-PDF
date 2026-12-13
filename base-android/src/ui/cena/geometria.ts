// Lógica PURA da cena 3D (Prisma, Fase C onda 1). Sem DOM, sem React e sem imports:
// roda direto no terminal (tests/cena.test.ts) e é a fonte única dos números que o componente usa.
//
// Convenções (as do CSS): x cresce para a direita, y para BAIXO, z para quem olha. Ângulos em graus.
// As distâncias, graus e tetos abaixo são os do protótipo aprovado (objeto TEMPO, D116); durações e
// curvas NÃO moram aqui: vêm dos tokens --t-* e --curva-* no CSS.

/* ---------- variantes ---------- */
export type VarianteCena = 'alta' | 'progresso' | 'media' | 'logo';

/** Altura (px) e escala do palco de cada variante. O CSS (cena.css) repete estes números: o teste confere os dois. */
export const VARIANTES: Readonly<Record<VarianteCena, { altura: number; escala: number }>> = {
  alta: { altura: 286, escala: 1 },
  progresso: { altura: 286, escala: 1 },
  media: { altura: 214, escala: 0.66 },
  logo: { altura: 236, escala: 0.74 },
};

/* ---------- utilidades ---------- */
export function limitar(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.min(max, Math.max(min, v));
}

/* ---------- órbitas: inclinação, inversa e posição do satélite ---------- */
export type Eixo = 'X' | 'Y' | 'Z';
export interface Rotacao { eixo: Eixo; graus: number }
export type Vetor = readonly [number, number, number];

export interface Orbita {
  id: 1 | 2 | 3;
  /** Diâmetro do trilho, em px. */
  diametro: number;
  /** Inclinação do plano da órbita, na ordem em que aparece no `transform` do CSS. */
  inclinacao: readonly Rotacao[];
  /** Onde o satélite fica na pose parada (graus a partir do topo do trilho, sentido horário). */
  anguloParado: number;
  /** +1 gira no sentido horário, -1 no contrário. */
  sentido: 1 | -1;
}

export const RAIO_NUCLEO = 69;

export const ORBITAS: readonly Orbita[] = [
  { id: 1, diametro: 246, inclinacao: [{ eixo: 'X', graus: 74 }, { eixo: 'Y', graus: -10 }], anguloParado: 35, sentido: 1 },
  { id: 2, diametro: 266, inclinacao: [{ eixo: 'Z', graus: -38 }, { eixo: 'X', graus: 77 }], anguloParado: 200, sentido: -1 },
  { id: 3, diametro: 202, inclinacao: [{ eixo: 'Z', graus: 52 }, { eixo: 'X', graus: 68 }], anguloParado: 300, sentido: 1 },
];

/** Lista de rotações no formato do `transform` do CSS: "rotateX(74deg) rotateY(-10deg)". */
export function rotacoesCss(rs: readonly Rotacao[]): string {
  return rs.map(r => `rotate${r.eixo}(${r.graus === 0 ? 0 : r.graus}deg)`).join(' ');
}

/** A sequência que desfaz `rs`: ordem contrária, ângulos com o sinal trocado. É o que põe a bolinha do satélite de frente. */
export function inverterRotacoes(rs: readonly Rotacao[]): Rotacao[] {
  return [...rs].reverse().map(r => ({ eixo: r.eixo, graus: r.graus === 0 ? 0 : -r.graus }));
}

/** Uma rotação aplicada a um ponto, com as mesmas matrizes do CSS (rotateX, rotateY, rotateZ). */
export function girar(p: Vetor, r: Rotacao): Vetor {
  const a = (r.graus * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const [x, y, z] = p;
  if (r.eixo === 'X') return [x, y * c - z * s, y * s + z * c];
  if (r.eixo === 'Y') return [x * c + z * s, y, -x * s + z * c];
  return [x * c - y * s, x * s + y * c, z];
}

/** `transform: A B C` num ponto = A(B(C(p))): a última da lista age primeiro. */
export function aplicarRotacoes(p: Vetor, rs: readonly Rotacao[]): Vetor {
  let v = p;
  for (let i = rs.length - 1; i >= 0; i--) v = girar(v, rs[i]!);
  return v;
}

/** Centro do satélite no espaço do palco (origem no centro do núcleo), com o giro em `anguloGraus`. */
export function posicaoSatelite(o: Orbita, anguloGraus: number = o.anguloParado): Vetor {
  return aplicarRotacoes([0, -o.diametro / 2, 0], [...o.inclinacao, { eixo: 'Z', graus: anguloGraus }]);
}

/** O satélite está atrás do núcleo e dentro do disco dele (quem olha de frente não o vê)? */
export function sateliteEncoberto(pos: Vetor, raioNucleo: number = RAIO_NUCLEO): boolean {
  return pos[2] < 0 && Math.hypot(pos[0], pos[1]) < raioNucleo;
}

/* ---------- paralaxe ---------- */
export interface Ponto { x: number; y: number }
export interface Caixa { left: number; top: number; width: number; height: number }

export const PARALAXE = {
  /** Inclinação máxima do palco, em graus, com o dedo na borda da cena. */
  graus: 13,
  /** 0..1: quanto a pose se aproxima do alvo a cada quadro de 16 ms. */
  suave: 0.14,
  /** Abaixo desta distância (soma de |dx| e |dy|) a pose encosta no alvo e o laço de quadros para. */
  repouso: 0.002,
  /** Intervalo máximo considerado entre dois quadros (ms): depois de um engasgo a cena não dá um salto. */
  tetoQuadroMs: 64,
} as const;

/** Posição do ponteiro dentro da cena, de -1 (esquerda/cima) a +1 (direita/baixo); sempre dentro desses limites. */
export function alvoParalaxe(clientX: number, clientY: number, caixa: Caixa): Ponto {
  if (!(caixa.width > 0) || !(caixa.height > 0)) return { x: 0, y: 0 };
  return {
    x: limitar(((clientX - caixa.left) / caixa.width) * 2 - 1, -1, 1),
    y: limitar(((clientY - caixa.top) / caixa.height) * 2 - 1, -1, 1),
  };
}

/** Um passo da perseguição suave (por tempo decorrido, não por contagem de quadros). `parado` = chegou: o laço pode parar. */
export function passoParalaxe(pos: Ponto, alvo: Ponto, dtMs: number, suave: number = PARALAXE.suave): Ponto & { parado: boolean } {
  const dt = limitar(dtMs, 0, PARALAXE.tetoQuadroMs) / 16;
  const f = 1 - Math.pow(1 - limitar(suave, 0, 1), dt);
  const x = pos.x + (alvo.x - pos.x) * f, y = pos.y + (alvo.y - pos.y) * f;
  if (Math.abs(alvo.x - x) + Math.abs(alvo.y - y) <= PARALAXE.repouso) return { x: alvo.x, y: alvo.y, parado: true };
  return { x, y, parado: false };
}

/** Ângulos do palco para uma pose: ponteiro à direita gira em Y positivo; ponteiro embaixo inclina em X negativo. */
export function angulosParalaxe(pos: Ponto, graus: number = PARALAXE.graus): { px: number; py: number } {
  const x = limitar(pos.x, -1, 1), y = limitar(pos.y, -1, 1);
  return { px: -y * graus || 0, py: x * graus || 0 };
}

/* ---------- andamento (variante "progresso") ---------- */
export const N_MARCAS = 60;
/** Com o andamento em 0 o núcleo não fica apagado de todo. */
export const BRILHO_MINIMO = 0.12;
export const ORBITA = { ganho: 1.6, degrau: 0.1 } as const;

/** Andamento válido: 0 a 1; valor inválido (NaN, infinito) vale 0. */
export function normalizarProgresso(p: number): number {
  return limitar(p, 0, 1);
}

/** Porcentagem inteira mostrada: arredonda para BAIXO, para só dizer 100% quando o andamento chegou de fato a 1. */
export function porcento(p: number): number {
  return Math.floor(normalizarProgresso(p) * 100 + 1e-6);
}

/** Quantas das `n` marcas em volta da cena ficam acesas. */
export function marcasAcesas(p: number, n: number = N_MARCAS): number {
  return Math.round(normalizarProgresso(p) * n);
}

/** Brilho do núcleo (variável --p do CSS) para um andamento: sobe por degraus de 1%. */
export function brilhoDoProgresso(p: number): number {
  return +(BRILHO_MINIMO + (1 - BRILHO_MINIMO) * (porcento(p) / 100)).toFixed(3);
}

/** Taxa das órbitas: aceleram com o andamento, em degraus (poucas reescritas), e voltam ao passo normal nos 100%. */
export function ritmoDasOrbitas(p: number, ganho: number = ORBITA.ganho, degrau: number = ORBITA.degrau): number {
  const pct = porcento(p);
  if (pct >= 100 || !(degrau > 0)) return 1;
  return +(1 + Math.round((ganho * pct) / 100 / degrau) * degrau).toFixed(2);
}

export interface Traco { x1: number; y1: number; x2: number; y2: number }

/** Os traços das marcas, a partir do topo e no sentido horário, num viewBox centrado em 0,0. */
export function tracosDasMarcas(n: number = N_MARCAS, raioDentro: number = 134, raioFora: number = 144): Traco[] {
  const lista: Traco[] = [];
  const r2 = (v: number) => Math.round(v * 100) / 100 || 0;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 2 * Math.PI, sn = Math.sin(a), cs = -Math.cos(a);
    lista.push({ x1: r2(sn * raioDentro), y1: r2(cs * raioDentro), x2: r2(sn * raioFora), y2: r2(cs * raioFora) });
  }
  return lista;
}

export type Pulso = 'nenhum' | 'etapa' | 'conclusao';
export interface EstadoDoAndamento { etapa: number; concluido: boolean }

/** O que a cena comemora ao passar de `antes` para `agora`: a conclusão ganha da etapa; voltar atrás não comemora nada. */
export function tipoDePulso(antes: EstadoDoAndamento, agora: EstadoDoAndamento): Pulso {
  if (agora.concluido && !antes.concluido) return 'conclusao';
  if (!agora.concluido && agora.etapa > antes.etapa) return 'etapa';
  return 'nenhum';
}

/** Frase para o leitor de tela (aria-valuetext): "42 por cento, página 5 de 12". */
export function textoDoValor(pct: number, legenda?: string): string {
  const base = `${limitar(Math.round(pct), 0, 100)} por cento`;
  const extra = (legenda ?? '').trim();
  return extra ? `${base}, ${extra}` : base;
}
