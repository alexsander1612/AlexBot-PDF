/**
 * Apresentador (AlexBot): motor de animação do personagem.
 * A imagem aprovada pelo usuário (public/apresentador/alexbot.webp, 640 x 1012, fundo transparente) vira um "fantoche":
 * é fatiada em faixas horizontais que se movem juntas (respiração, balanço, inclinação e aceno da cabeça), e os olhos e a
 * boca são redesenhados por cima (piscar, olhar, falar). Nada aqui toca em DOM: as funções são puras (testáveis no node)
 * e `desenhar` recebe um contexto 2D qualquer.
 */
export type EstadoApresentador = 'ocioso' | 'falando' | 'feliz' | 'pensando';

/** Pontos de referência, em pixels da imagem de 640 x 1012. */
export const PONTOS = {
  largura: 640,
  altura: 1012,
  olhoE: { x: 245, y: 171 },
  olhoD: { x: 394, y: 171 },
  olhoRx: 35,
  olhoRy: 24,
  boca: { x: 319, y: 264 },
  bocaRx: 31,
  /** Altura do pescoço: acima dele tudo é "cabeça". */
  pescoco: 395,
  /** Pele entre os olhos (cor da pálpebra, amostrada na imagem). */
  peleX: 319,
  peleY: 161,
} as const;

export interface Pose {
  /** Respiração: -1..1. */
  respirar: number;
  /** Balanço do corpo em pixels (topo do corpo; os pés ficam parados). */
  balanco: number;
  /** Inclinação da cabeça em pixels no topo da cabeça. */
  inclinar: number;
  /** Aceno da cabeça: escala vertical extra da cabeça (-0.03..0.03). */
  aceno: number;
  /** Piscar: 0 aberto .. 1 fechado. */
  piscar: number;
  /** Olhar em pixels dentro do olho. */
  olhar: { x: number; y: number };
  /** Abertura da boca 0..1. */
  boca: number;
  /** Sorriso extra 0..1 (feliz). */
  sorriso: number;
}

const TWO_PI = Math.PI * 2;
const suave = (x: number) => x * x * (3 - 2 * x);

/** Piscadas a cada ~3,6 s (com uma dupla de vez em quando); dura 0,18 s. Determinístico em `t`. */
export function piscadaEm(t: number): number {
  const ciclo = 3.6;
  const k = Math.floor(t / ciclo);
  const f = t - k * ciclo;
  const dupla = k % 4 === 3;
  const fase = (inicio: number) => {
    const d = (f - inicio) / 0.18;
    return d < 0 || d > 1 ? 0 : Math.sin(d * Math.PI);
  };
  return Math.max(fase(0.35), dupla ? fase(0.62) : 0);
}

/** Boca falando: sílabas irregulares (soma de senos retificada), sempre dentro de 0..1. */
export function bocaFalando(t: number): number {
  const v = Math.abs(Math.sin(t * 9.1)) * 0.6 + Math.abs(Math.sin(t * 5.3 + 1.2)) * 0.4;
  const pausa = Math.sin(t * 1.3) > 0.88 ? 0.15 : 1;
  return Math.min(1, Math.max(0, v * pausa));
}

export function poseEm(t: number, estado: EstadoApresentador): Pose {
  const respirar = Math.sin((t / 3.4) * TWO_PI);
  const balanco = Math.sin((t / 6.5) * TWO_PI) * 3.2;
  let inclinar = Math.sin((t / 5.1) * TWO_PI + 0.7) * 2.6;
  let aceno = Math.sin((t / 4.3) * TWO_PI) * 0.006;
  let olhar = { x: Math.sin((t / 7.7) * TWO_PI) * 3, y: Math.sin((t / 9.1) * TWO_PI + 1) * 1.5 };
  let boca = 0;
  let sorriso = 0.12;
  let piscar = piscadaEm(t);
  if (estado === 'falando') {
    boca = bocaFalando(t);
    aceno += Math.sin(t * 6.2) * 0.012;
    inclinar += Math.sin(t * 2.1) * 2.4;
  } else if (estado === 'feliz') {
    sorriso = 1;
    boca = 0.28 + Math.abs(Math.sin(t * 3)) * 0.1;
    aceno += Math.abs(Math.sin(t * 4.2)) * 0.02;
    piscar = Math.max(piscar, 0.3);
  } else if (estado === 'pensando') {
    olhar = { x: 7, y: -5 };
    inclinar += 7;
    sorriso = 0;
  }
  return { respirar, balanco, inclinar, aceno, piscar, olhar, boca, sorriso };
}

/** Pose parada (modo "reduzir animações"): corpo neutro, olhos abertos, sorriso leve. */
export const POSE_PARADA: Pose = { respirar: 0, balanco: 0, inclinar: 0, aceno: 0, piscar: 0, olhar: { x: 0, y: 0 }, boca: 0, sorriso: 0.12 };

export const FAIXAS = 56;

export interface Faixa { sy0: number; sy1: number; dy0: number; dy1: number; dx: number }

/**
 * Calcula, de baixo para cima, onde cada faixa da imagem cai no destino. Os pés ficam ancorados; o peito respira
 * (escala vertical), a cabeça acena (escala vertical extra) e as faixas acima do pescoço se inclinam de lado.
 * As faixas são contíguas: a de cima começa onde a de baixo termina, então nunca aparece fresta.
 */
export function faixasDa(pose: Pose, n = FAIXAS): Faixa[] {
  const { altura, pescoco } = PONTOS;
  const h = altura / n;
  const lista: Faixa[] = [];
  let base: number = altura; // destino do fim da faixa atual
  for (let i = n - 1; i >= 0; i--) {
    const sy0 = i * h, sy1 = (i + 1) * h, yc = (sy0 + sy1) / 2;
    const peito = yc > 440 && yc < 760 ? suave(Math.min(1, (yc - 440) / 120)) * suave(Math.min(1, (760 - yc) / 120)) : 0;
    const cabeca = yc < pescoco ? 1 : 0;
    const escala = 1 + pose.respirar * 0.006 * (0.4 + peito) + cabeca * pose.aceno;
    const dy1 = base, dy0 = base - h * escala;
    const alto = (altura - yc) / altura; // 0 nos pés .. 1 no topo
    let dx = pose.balanco * Math.pow(alto, 1.6);
    if (yc < pescoco) dx += pose.inclinar * ((pescoco - yc) / pescoco);
    lista.push({ sy0, sy1, dy0, dy1, dx });
    base = dy0;
  }
  return lista.reverse();
}

/** Onde um ponto da imagem cai no destino (acompanha as faixas). */
export function mapear(faixas: Faixa[], x: number, y: number): { x: number; y: number } {
  const f = faixas.find(k => y >= k.sy0 && y < k.sy1) ?? faixas[faixas.length - 1];
  const t = (y - f.sy0) / (f.sy1 - f.sy0);
  return { x: x + f.dx, y: f.dy0 + (f.dy1 - f.dy0) * t };
}

export interface Ctx2D {
  clearRect(x: number, y: number, w: number, h: number): void;
  drawImage(img: unknown, sx: number, sy: number, sw: number, sh: number, dx: number, dy: number, dw: number, dh: number): void;
  save(): void; restore(): void; beginPath(): void; closePath(): void;
  ellipse(x: number, y: number, rx: number, ry: number, rot: number, a0: number, a1: number): void;
  clip(): void; fill(): void; stroke(): void; moveTo(x: number, y: number): void; quadraticCurveTo(cx: number, cy: number, x: number, y: number): void;
  fillStyle: string | CanvasGradient | CanvasPattern; strokeStyle: string | CanvasGradient | CanvasPattern; lineWidth: number; lineCap: CanvasLineCap;
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void;
}

/** Cores (da própria imagem): pele para a pálpebra, linha do traço e boca. */
export interface Cores { pele: string; traco: string; boca: string; lingua: string }
export const CORES_PADRAO: Cores = { pele: 'rgb(236,170,134)', traco: 'rgb(70,38,28)', boca: 'rgb(74,28,24)', lingua: 'rgb(186,84,86)' };

/** Desenha o personagem. `escala` = pixels do canvas por pixel da imagem. */
export function desenhar(ctx: Ctx2D, img: unknown, pose: Pose, escala: number, cores: Cores = CORES_PADRAO, imgLargura: number = PONTOS.largura): void {
  const { largura, altura } = PONTOS;
  const k = imgLargura / largura; // a imagem carregada pode ter outra resolução
  ctx.setTransform(escala, 0, 0, escala, 0, 0);
  ctx.clearRect(0, 0, largura + 20, altura + 20);
  const faixas = faixasDa(pose);
  for (const f of faixas) {
    // 0,6 px de sobreposição evita a linha de fresta entre faixas
    ctx.drawImage(img, 0, f.sy0 * k, imgLargura, (f.sy1 - f.sy0) * k, f.dx, f.dy0 - 0.3, largura, f.dy1 - f.dy0 + 0.6);
  }
  const { olhoE, olhoD, olhoRx: rx, olhoRy: ry, boca, bocaRx } = PONTOS;
  for (const o of [olhoE, olhoD]) {
    const p = mapear(faixas, o.x, o.y);
    // olhar: repinta o olho deslocado dentro de uma elipse
    if (pose.olhar.x !== 0 || pose.olhar.y !== 0) {
      ctx.save(); ctx.beginPath(); ctx.ellipse(p.x, p.y, rx * 0.8, ry * 0.8, 0, 0, Math.PI * 2); ctx.clip();
      ctx.drawImage(img, (o.x - rx) * k, (o.y - ry) * k, rx * 2 * k, ry * 2 * k, p.x - rx + pose.olhar.x, p.y - ry + pose.olhar.y, rx * 2, ry * 2);
      ctx.restore();
    }
    if (pose.piscar > 0.02) {
      const a = Math.min(1, pose.piscar);
      // pálpebra desce de cima: cobre a parte alta da elipse do olho
      const alt = ry * 2.05 * a;
      ctx.save(); ctx.beginPath(); ctx.ellipse(p.x, p.y, rx * 1.02, ry * 1.1, 0, 0, Math.PI * 2); ctx.clip();
      ctx.fillStyle = cores.pele;
      ctx.beginPath(); ctx.moveTo(p.x - rx * 1.2, p.y - ry * 1.3);
      ctx.quadraticCurveTo(p.x, p.y - ry * 1.3 + alt * 2 + 4, p.x + rx * 1.2, p.y - ry * 1.3); ctx.closePath(); ctx.fill();
      ctx.restore();
      ctx.strokeStyle = cores.traco; ctx.lineWidth = 3.2; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(p.x - rx * 0.92, p.y - ry * 1.3 + alt * 0.55);
      ctx.quadraticCurveTo(p.x, p.y - ry * 1.3 + alt * 1.35, p.x + rx * 0.92, p.y - ry * 1.3 + alt * 0.55); ctx.stroke();
    }
  }
  const pb = mapear(faixas, boca.x, boca.y);
  const abre = Math.max(0, Math.min(1, pose.boca));
  if (abre > 0.04) {
    const larg = bocaRx * (0.62 + 0.38 * abre + pose.sorriso * 0.15), alt = 2.5 + abre * 21;
    ctx.save(); ctx.fillStyle = cores.boca; ctx.beginPath(); ctx.ellipse(pb.x, pb.y + alt * 0.35, larg, alt, 0, 0, Math.PI * 2); ctx.fill();
    ctx.clip(); ctx.fillStyle = cores.lingua; ctx.beginPath(); ctx.ellipse(pb.x, pb.y + alt * 0.95, larg * 0.62, alt * 0.55, 0, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  } else if (pose.sorriso > 0.5) {
    ctx.strokeStyle = cores.traco; ctx.lineWidth = 3.4; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(pb.x - bocaRx * 0.8, pb.y - 3); ctx.quadraticCurveTo(pb.x, pb.y + 15 * pose.sorriso, pb.x + bocaRx * 0.8, pb.y - 3); ctx.stroke();
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}
