// CENA 3D do visual preto e dourado (Prisma, Fase C onda 1; fase-c-visual.md 4.1). É a cena do protótipo aprovado
// (núcleo, globo de arame, três órbitas, anéis de instrumento, chão), em CSS 3D, sem biblioteca e sem canvas.
//
// Onde aparece (e só aí; fase-c-visual.md, seção 5): Início (`alta`), Convertendo (`progresso`), Resultado (`media`)
// e Sobre (`logo`). UMA cena montada por vez.
//
// O que a peça garante:
//  - decoração com aria-hidden e sem toque; o que se lê e o que se toca fica POR CIMA, plano (filhos);
//  - paralaxe por pointer events (sem sensor), com laço de quadros só enquanto a pose se move;
//  - pausa sozinha fora da vista (IntersectionObserver) e com o app em segundo plano (visibilitychange);
//  - "reduzir animações" (sistema ou interruptor do app): POSE PARADA completa, sem órbita, sem paralaxe, sem
//    chegada e sem onda; o andamento continua informado pelo número, pelas marcas e pelo brilho do núcleo;
//  - modo `leve` para quando a conversão estiver rasterizando páginas (só as três órbitas continuam girando).
// Tempo e curva são do Ritmo e vêm dos tokens (--t-*, --curva-*) no CSS; aqui não há duração escrita.
import clsx from 'clsx';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode, RefObject } from 'react';
import {
  N_MARCAS, ORBITAS, alvoParalaxe, angulosParalaxe, brilhoDoProgresso, inverterRotacoes, limitar, marcasAcesas,
  normalizarProgresso, passoParalaxe, porcento, ritmoDasOrbitas, rotacoesCss, textoDoValor, tipoDePulso, tracosDasMarcas,
} from './geometria';
import type { Ponto, VarianteCena } from './geometria';
import { useReduzMovimento } from './reduz';
import { Placa } from '../relevo';
import './cena.css';

export type { VarianteCena } from './geometria';

/* ---------- props ---------- */
interface CenaComum {
  /** Classes do contêiner (margens). A altura é da variante: não mude. */
  className?: string;
  id?: string;
  /**
   * Modo leve: use enquanto a conversão estiver rasterizando páginas (ou em qualquer trabalho pesado na tela).
   * Ficam só as três órbitas girando; saem o globo, os instrumentos, a respiração do halo, o chão, os brilhos
   * borrados, a paralaxe, a onda e a mudança de velocidade das órbitas. O andamento continua sendo mostrado.
   */
  leve?: boolean;
  /** Congela a cena onde está (por exemplo, com uma folha ou diálogo por cima). Fora da vista ela já pausa sozinha. */
  pausada?: boolean;
  /** O que fica por cima da cena, plano e legível: placa, rótulos, botão. Posicione com as classes `cena3d__fixa`, `cena3d__gatilho` e `cena3d__rotulo`, ou use as peças prontas abaixo. */
  children?: ReactNode;
}
export interface CenaDecorativaProps extends CenaComum {
  /** `alta` (286 px, Início; padrão), `media` (214 px, Resultado) ou `logo` (236 px, Sobre). */
  variante?: 'alta' | 'media' | 'logo';
  /** Brilho do núcleo, de 0 (apagado) a 1 (aceso; padrão). */
  brilho?: number;
}
export interface CenaProgressoProps extends CenaComum {
  /** Variante do Convertendo: 286 px, 60 marcas em volta, onda a cada etapa e `role="progressbar"`. */
  variante: 'progresso';
  /** Andamento REAL, de 0 a 1 (valor inválido vale 0). A cena não inventa andamento: mostra o que recebe. */
  progresso: number;
  /** Índice da etapa em curso (0, 1, 2…). Quando aumenta, a cena solta uma onda discreta; nos 100% solta a onda forte. */
  etapa?: number;
  /** Nome acessível da barra de andamento (ex.: "Andamento da conversão"). */
  rotulo: string;
  /** Complemento lido junto com a porcentagem (ex.: "página 3 de 12"). */
  legenda?: string;
}
export type CenaProps = CenaDecorativaProps | CenaProgressoProps;

/* ---------- partes fixas (calculadas uma vez) ---------- */
const TRACOS = tracosDasMarcas();
const ORBITAS_CSS = ORBITAS.map(o => ({
  id: o.id,
  estilo: {
    '--d': `${o.diametro}px`,
    '--tilt': rotacoesCss(o.inclinacao),
    '--inv': rotacoesCss(inverterRotacoes(o.inclinacao)),
    '--a0': `${o.anguloParado}deg`,
    '--s': String(o.sentido),
  } as CSSProperties,
}));
/** Nomes dos @keyframes do giro contínuo (cena.css): só essas animações mudam de velocidade com o andamento. */
const GIROS = new Set(['cena3d-giro', 'cena3d-contragiro']);

/* ---------- paralaxe ---------- */
function useParalaxe(raiz: RefObject<HTMLDivElement>, ativa: boolean) {
  const estado = useRef<{ alvo: Ponto; pos: Ponto; quadro: number; antes: number }>({ alvo: { x: 0, y: 0 }, pos: { x: 0, y: 0 }, quadro: 0, antes: 0 });

  const escrever = useCallback(() => {
    const el = raiz.current;
    if (!el) return;
    const { pos } = estado.current, a = angulosParalaxe(pos);
    el.style.setProperty('--px', `${a.px.toFixed(2)}deg`);
    el.style.setProperty('--py', `${a.py.toFixed(2)}deg`);
    el.style.setProperty('--nx', pos.x.toFixed(3));
    el.style.setProperty('--ny', pos.y.toFixed(3));
  }, [raiz]);

  const pedirQuadro = useCallback(() => {
    const e = estado.current;
    if (e.quadro) return;
    const laco = (t: number): void => {
      const r = passoParalaxe(e.pos, e.alvo, t - e.antes);
      e.antes = t;
      e.pos = { x: r.x, y: r.y };
      escrever();
      e.quadro = r.parado ? 0 : requestAnimationFrame(laco);   // chegou: o laço para
    };
    e.antes = performance.now();
    e.quadro = requestAnimationFrame(laco);
  }, [escrever]);

  const zerar = useCallback(() => {
    const e = estado.current;
    if (e.quadro) { cancelAnimationFrame(e.quadro); e.quadro = 0; }
    e.alvo = { x: 0, y: 0 }; e.pos = { x: 0, y: 0 };
    escrever();
  }, [escrever]);

  // sem movimento (reduzir, leve, pausada): volta já para a pose de frente
  useEffect(() => { if (!ativa) zerar(); }, [ativa, zerar]);
  useEffect(() => {
    const e = estado.current;
    return () => { if (e.quadro) { cancelAnimationFrame(e.quadro); e.quadro = 0; } };
  }, []);

  const mirar = useCallback((ev: ReactPointerEvent<HTMLDivElement>) => {
    if (!ativa) return;
    estado.current.alvo = alvoParalaxe(ev.clientX, ev.clientY, ev.currentTarget.getBoundingClientRect());
    pedirQuadro();
  }, [ativa, pedirQuadro]);
  const soltar = useCallback(() => {
    const e = estado.current;
    if (e.alvo.x === 0 && e.alvo.y === 0 && e.pos.x === 0 && e.pos.y === 0) return;
    e.alvo = { x: 0, y: 0 };
    pedirQuadro();
  }, [pedirQuadro]);
  const subir = useCallback((ev: ReactPointerEvent<HTMLDivElement>) => { if (ev.pointerType !== 'mouse') soltar(); }, [soltar]);

  return { onPointerDown: mirar, onPointerMove: mirar, onPointerUp: subir, onPointerLeave: soltar, onPointerCancel: soltar };
}

/* ---------- a cena ---------- */
/**
 * A cena 3D. Decorativa nas variantes `alta`, `media` e `logo`; barra de andamento acessível na `progresso`.
 *
 *   <Cena variante="media"><span className="cena3d__fixa cena3d__fixa--baixo"><Placa titulo="100%" legenda="concluído" /></span></Cena>
 *   <Cena variante="progresso" progresso={0.42} etapa={1} rotulo="Andamento da conversão" legenda="página 5 de 12" leve={rasterizando} />
 */
export function Cena(props: CenaProps) {
  const { className, id, leve = false, pausada = false, children } = props;
  const variante: VarianteCena = props.variante ?? 'alta';
  const progresso = props.variante === 'progresso' ? normalizarProgresso(props.progresso) : null;
  const etapa = props.variante === 'progresso' && Number.isFinite(props.etapa) ? (props.etapa as number) : 0;
  const brilho = props.variante === 'progresso' ? brilhoDoProgresso(props.progresso) : limitar(props.brilho ?? 1, 0, 1);
  const pct = progresso === null ? 0 : porcento(progresso);
  const concluido = progresso !== null && pct >= 100;

  const raiz = useRef<HTMLDivElement>(null);
  const parada = useReduzMovimento();
  const [oculta, setOculta] = useState(false);     // app em segundo plano
  const [fora, setFora] = useState(false);         // cena fora da vista
  const emPausa = pausada || oculta || fora;
  /** Há enfeite em movimento além das órbitas? (paralaxe, onda, velocidade) */
  const viva = !parada && !leve;

  // pausa: documento oculto ou cena fora da vista
  useEffect(() => {
    const aoMudar = (): void => setOculta(document.hidden);
    aoMudar();
    document.addEventListener('visibilitychange', aoMudar);
    const el = raiz.current;
    let olho: IntersectionObserver | null = null;
    if (el && typeof IntersectionObserver !== 'undefined') {
      olho = new IntersectionObserver(entradas => {
        const ultima = entradas[entradas.length - 1];
        if (ultima) setFora(!ultima.isIntersecting);
      });
      olho.observe(el);
    }
    return () => { document.removeEventListener('visibilitychange', aoMudar); olho?.disconnect(); };
  }, []);

  const paralaxe = useParalaxe(raiz, viva && !emPausa);

  // onda: etapa concluída (discreta) ou 100% (forte). O estado é a verdade; a onda só comemora a mudança.
  const [pulso, setPulso] = useState<{ n: number; forte: boolean } | null>(null);
  const anterior = useRef({ etapa, concluido });
  useEffect(() => {
    const agora = { etapa, concluido };
    const tipo = tipoDePulso(anterior.current, agora);
    anterior.current = agora;
    if (tipo !== 'nenhum') setPulso(p => ({ n: (p?.n ?? 0) + 1, forte: tipo === 'conclusao' }));
  }, [etapa, concluido]);

  // velocidade das órbitas acompanha o andamento: muda a taxa das animações do CSS (giro e contragiro juntos,
  // para continuarem casados). Reaplica quando as animações são recriadas (sair de "reduzir" ou do modo leve).
  const ritmo = progresso !== null && viva ? ritmoDasOrbitas(progresso) : 1;
  useEffect(() => {
    const el = raiz.current;
    if (!el || parada || typeof el.getAnimations !== 'function') return;
    el.querySelectorAll<HTMLElement>('.cena3d__giro, .cena3d__sat').forEach(no => {
      no.getAnimations().forEach(a => {
        const nome = (a as Partial<CSSAnimation>).animationName;
        if (typeof nome === 'string' && GIROS.has(nome)) a.playbackRate = ritmo;
      });
    });
  }, [ritmo, parada, leve]);

  const acesas = progresso === null ? 0 : marcasAcesas(progresso);
  const classe = clsx('cena3d', `cena3d--${variante}`, leve && 'cena3d--leve', emPausa && 'cena3d--pausada', parada && 'cena3d--parada', className);
  const estilo = { '--p': String(brilho) } as CSSProperties;
  const barra = props.variante === 'progresso'
    ? { role: 'progressbar', 'aria-label': props.rotulo, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': pct, 'aria-valuetext': textoDoValor(pct, props.legenda) } as const
    : null;

  return (
    <div ref={raiz} id={id} className={classe} style={estilo} {...barra} {...paralaxe}>
      <div className="cena3d__palco" aria-hidden="true">
        <svg className="cena3d__c cena3d__instr cena3d__instr--fundo" viewBox="0 0 306 306" focusable="false">
          <circle className="cena3d__fio" cx="153" cy="153" r="151" />
          <circle className="cena3d__tracos" cx="153" cy="153" r="143" />
          <circle className="cena3d__arco" cx="153" cy="153" r="133" strokeDasharray="150 90 46 130 200 220" />
          <circle className="cena3d__arco cena3d__arco--fino" cx="153" cy="153" r="126" strokeDasharray="60 40 220 472" />
          <path className="cena3d__marca" d="M153 0v12M153 294v12M0 153h12M294 153h12" />
        </svg>
        <svg className="cena3d__c cena3d__instr cena3d__instr--meio" viewBox="0 0 214 214" focusable="false">
          <circle className="cena3d__agua" cx="107" cy="107" r="105" />
          <circle className="cena3d__fio" cx="107" cy="107" r="96" />
          <circle className="cena3d__arco cena3d__arco--fino" cx="107" cy="107" r="96" strokeDasharray="70 232 40 262" />
        </svg>
        <div className="cena3d__c cena3d__chao" />
        <div className="cena3d__c cena3d__halo" />
        {progresso !== null && (
          <svg className="cena3d__c cena3d__marcas" viewBox="-146 -146 292 292" focusable="false">
            {TRACOS.map((t, i) => (
              <line key={i} x1={t.x1} y1={t.y1} x2={t.x2} y2={t.y2} className={i < acesas ? 'cena3d__acesa' : undefined} />
            ))}
          </svg>
        )}
        {progresso !== null && viva && pulso !== null && (
          <>
            <span key={`a${pulso.n}`} className={clsx('cena3d__c cena3d__onda', pulso.forte && 'cena3d__onda--forte')} />
            {pulso.forte && <span key={`b${pulso.n}`} className="cena3d__c cena3d__onda cena3d__onda--b cena3d__onda--forte" />}
          </>
        )}
        {ORBITAS_CSS.map(o => (
          <div key={o.id} className={`cena3d__c cena3d__orbita cena3d__o${o.id}`} style={o.estilo}>
            <div className="cena3d__trilho" />
            <div className="cena3d__acorda">
              <div className="cena3d__giro">
                <div className="cena3d__sat">
                  <div className="cena3d__contra"><i /></div>
                </div>
              </div>
            </div>
          </div>
        ))}
        <div className="cena3d__c cena3d__globo">
          <div className="cena3d__eixo">
            <i className="cena3d__m" /><i className="cena3d__m" /><i className="cena3d__m" /><i className="cena3d__m" />
            <i className="cena3d__p cena3d__p--1" /><i className="cena3d__p cena3d__p--2" /><i className="cena3d__p cena3d__p--3" />
          </div>
        </div>
        <div className="cena3d__c cena3d__nucleo">
          <div className="cena3d__corpo">
            <span className="cena3d__brasa" />
            <span className="cena3d__brilho" />
            {viva && pulso !== null && pulso.forte && <span key={pulso.n} className="cena3d__clarao" />}
          </div>
        </div>
      </div>
      {children}
    </div>
  );
}
/** O mesmo componente, com o nome usado na especificação (fase-c-visual.md 4.1). */
export const Cena3D = Cena;

/* ---------- peças prontas para as quatro telas ---------- */
interface CenaDeTela { className?: string; leve?: boolean; pausada?: boolean }

export interface CenaInicioProps extends CenaDeTela {
  /** Toque na placa do centro (alvo redondo de 150 px). */
  aoConverter: () => void;
  /** Texto da placa. Padrão: "Converter". */
  titulo?: string;
  /** Segunda linha da placa. Padrão: "tudo no PC". */
  legenda?: string;
  /** Nome acessível do botão. Comece pelo texto visível. Padrão: "Converter: escolher o formato". */
  rotuloAcessivel?: string;
  /** Rótulo pequeno no canto de cima à esquerda (ex.: "Sem internet"). */
  rotuloEsquerda?: string;
  /** Rótulo pequeno no canto de baixo à direita, com ponto verde-água (ex.: "Pronto"). */
  rotuloDireita?: string;
}
/**
 * Cena do Início: variante `alta` com a placa "Converter" clicável no centro.
 *
 *   <CenaInicio aoConverter={() => navigate('/ferramentas/converter')} rotuloEsquerda="Sem internet" rotuloDireita="Pronto" />
 */
export function CenaInicio({ aoConverter, titulo = 'Converter', legenda = 'tudo no PC', rotuloAcessivel = 'Converter: escolher o formato', rotuloEsquerda, rotuloDireita, ...resto }: CenaInicioProps) {
  return (
    <Cena variante="alta" {...resto}>
      <button type="button" className="cena3d__gatilho" onClick={aoConverter} aria-label={rotuloAcessivel}>
        <Placa titulo={titulo} legenda={legenda} justa />
      </button>
      {rotuloEsquerda ? <span className="cena3d__rotulo cena3d__rotulo--e font-hud text-hud-xs uppercase">{rotuloEsquerda}</span> : null}
      {rotuloDireita ? <span className="cena3d__rotulo cena3d__rotulo--d font-hud text-hud-xs uppercase">{rotuloDireita}</span> : null}
    </Cena>
  );
}

export interface CenaConvertendoProps extends CenaDeTela {
  /** Andamento real, de 0 a 1. */
  progresso: number;
  /** Índice da etapa em curso (0, 1, 2…). */
  etapa?: number;
  /** Linha sob a porcentagem (ex.: "página 3 de 12"). Também é lida pelo leitor de tela. */
  legenda?: string;
  /** Nome acessível da barra. Padrão: "Andamento da conversão". */
  rotulo?: string;
}
/**
 * Cena do Convertendo: variante `progresso` com a porcentagem numa placa plana no centro.
 *
 *   <CenaConvertendo progresso={andamento} etapa={etapaAtual} legenda={`página ${n} de ${total}`} leve={rasterizando} />
 */
export function CenaConvertendo({ progresso, etapa, legenda, rotulo = 'Andamento da conversão', ...resto }: CenaConvertendoProps) {
  return (
    <Cena variante="progresso" progresso={progresso} etapa={etapa} rotulo={rotulo} legenda={legenda} {...resto}>
      <span className="cena3d__fixa"><Placa tamanho="leitura" titulo={`${porcento(progresso)}%`} legenda={legenda} /></span>
    </Cena>
  );
}

export interface CenaResultadoProps extends CenaDeTela {
  /** Padrão: "100%". */
  titulo?: string;
  /** Padrão: "concluído". */
  legenda?: string;
}
/** Cena do Resultado: variante `media` com o selo embaixo, que assenta uma vez ao chegar. */
export function CenaResultado({ titulo = '100%', legenda = 'concluído', ...resto }: CenaResultadoProps) {
  return (
    <Cena variante="media" {...resto}>
      <span className="cena3d__fixa cena3d__fixa--baixo"><span className="cena3d__selo"><Placa titulo={titulo} legenda={legenda} /></span></span>
    </Cena>
  );
}

export interface CenaSobreProps extends CenaDeTela {
  /** Marca na placa. Padrão: "PDF". */
  nome?: string;
}
/** Cena do Sobre: variante `logo` com a marca numa placa embaixo. */
export function CenaSobre({ nome = 'PDF', ...resto }: CenaSobreProps) {
  return (
    <Cena variante="logo" {...resto}>
      <span className="cena3d__fixa cena3d__fixa--baixo"><Placa tamanho="logo" titulo={nome} /></span>
    </Cena>
  );
}

/** Quantas marcas a variante `progresso` desenha (para quem escrever teste ou legenda). */
export const MARCAS_DA_CENA = N_MARCAS;
