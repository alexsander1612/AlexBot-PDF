/**
 * AlexBot: o personagem. Carrega o webp do próprio app (sem rede) e desenha com o motor (motor.ts) a ~30 fps.
 * Pausa quando sai da vista, quando a aba fica oculta e com "Reduzir animações" (aí desenha a pose parada uma vez).
 * O canvas é o único elemento animado; o resto (balão, botões) é HTML comum.
 */
import { useEffect, useRef, useState } from 'react';
import { useReduzirAnimacoes } from '../movimento/reduzir.ts';
import { desenhar, POSE_PARADA, poseEm, PONTOS, type Ctx2D, type EstadoApresentador } from './motor.ts';
import { LARGURA_PERSONAGEM, LARGURA_PERSONAGEM_GRANDE, tamanhoDoCanvas } from './regras.ts';

/** Quadros por segundo (intervalo mínimo de ~33 ms). */
const INTERVALO_QUADRO_MS = 33;

/** Imagem aprovada (640 x 1012, transparente), servida pelo próprio app. */
export const IMAGEM_ALEXBOT = `${import.meta.env.BASE_URL}apresentador/alexbot.webp`;
interface Props {
  estado: EstadoApresentador;
  /** Toque no personagem (abre o balão). Sem ele, o personagem é só imagem. */
  onToque?: () => void;
  /**
   * Tamanho grande (PC, tela Início): o canvas guarda a resolução do tamanho grande e a largura CSS vem da variável
   * --alexbot-largura (pc.css). Sem a propriedade (ou falsa), o personagem fica no tamanho pequeno de sempre (92 px).
   */
  grande?: boolean;
}

export default function Apresentador({ estado, onToque, grande = false }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const estadoRef = useRef(estado);
  estadoRef.current = estado;
  const imgRef = useRef<HTMLImageElement | null>(null);
  const prontoRef = useRef(false);
  const reduz = useReduzirAnimacoes();
  const reduzRef = useRef(reduz);
  reduzRef.current = reduz;
  const [visivel, setVisivel] = useState(true);   // dentro da tela (IntersectionObserver)
  const [abaOculta, setAbaOculta] = useState(typeof document !== 'undefined' && document.hidden);

  /* Carrega a imagem e ajusta o canvas ao DPR e ao tamanho (pequeno ou grande). Refaz se o tamanho mudar. */
  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio : 1;
    const { largura, altura } = tamanhoDoCanvas(dpr, grande ? LARGURA_PERSONAGEM_GRANDE : LARGURA_PERSONAGEM);
    cv.width = largura;
    cv.height = altura;
    const img = new Image();
    imgRef.current = img;
    img.onload = () => {
      prontoRef.current = true;
      // Sem animação, desenha a pose parada já no primeiro carregamento (o loop cuida do resto).
      if (reduzRef.current) desenharQuadro(cv, img, POSE_PARADA);
    };
    img.src = IMAGEM_ALEXBOT;
    return () => { img.onload = null; prontoRef.current = false; };
  }, [grande]);

  /* Vigia a vista e a aba. */
  useEffect(() => {
    const cv = canvasRef.current;
    const io = cv && typeof IntersectionObserver === 'function'
      ? new IntersectionObserver(entradas => setVisivel(entradas.some(e => e.isIntersecting)))
      : null;
    if (cv && io) io.observe(cv);
    const aoMudarAba = () => setAbaOculta(document.hidden);
    document.addEventListener('visibilitychange', aoMudarAba);
    return () => { io?.disconnect(); document.removeEventListener('visibilitychange', aoMudarAba); };
  }, []);

  /* Animação: só enquanto está visível, com a aba aberta e sem "Reduzir animações". */
  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    if (reduz) {
      if (prontoRef.current && imgRef.current) desenharQuadro(cv, imgRef.current, POSE_PARADA);
      return;
    }
    if (!visivel || abaOculta) return;
    let rafId = 0;
    let ultimo = -Infinity;
    let vivo = true;
    const quadro = (agora: number) => {
      if (!vivo) return;
      rafId = requestAnimationFrame(quadro);
      if (!prontoRef.current || !imgRef.current || agora - ultimo < INTERVALO_QUADRO_MS) return;
      ultimo = agora;
      desenharQuadro(cv, imgRef.current, poseEm(agora / 1000, estadoRef.current));
    };
    rafId = requestAnimationFrame(quadro);
    return () => { vivo = false; cancelAnimationFrame(rafId); };
  }, [reduz, visivel, abaOculta]);

  // Largura CSS: no grande, a variável --alexbot-largura (definida em pc.css); no pequeno, 92 px como antes.
  const canvas = (
    <canvas ref={canvasRef} role="img" aria-label="AlexBot, o apresentador do aplicativo, em desenho animado"
      className="block h-auto select-none"
      style={{ width: grande ? 'var(--alexbot-largura)' : LARGURA_PERSONAGEM }} />
  );
  if (!onToque) return canvas;
  return (
    <button type="button" onClick={onToque} aria-label="Ver a dica do AlexBot"
      className="pointer-events-auto flex min-h-tap min-w-tap items-end justify-center rounded-md focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-foco">
      {canvas}
    </button>
  );
}

/** Desenha um quadro. Separado para o modo parado e o loop usarem o mesmo caminho. */
function desenharQuadro(cv: HTMLCanvasElement, img: HTMLImageElement, pose: typeof POSE_PARADA): void {
  const cx = cv.getContext('2d') as unknown as Ctx2D | null;
  if (!cx) return;
  desenhar(cx, img, pose, cv.width / PONTOS.largura, undefined, img.naturalWidth || PONTOS.largura);
}

