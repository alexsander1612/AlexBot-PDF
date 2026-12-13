// Peças em RELEVO do visual preto e dourado (Prisma, Fase C onda 1; fase-c-visual.md 4.1).
//   Tecla    botão ou link com base (espessura), face que afunda e reflexo dourado que segue o dedo
//   Linhas   título + segunda linha, para dentro de Tecla ou Painel
//   Painel   a mesma face, parada (sem toque)
//   Placa    rótulo sólido de borda dourada, para ficar por cima da cena 3D
//   Medalha  mini esfera dourada com ícone
//   Pilha    três folhas em perspectiva (decoração)
// Estilo em ./cena/relevo.css (só tokens). Limite de desempenho: no máximo ~12 Teclas por tela; listas
// grandes usam linha plana (fase-c-visual.md, seção 5). Não mexe em primitives.tsx (onda 2).
import clsx from 'clsx';
import type { AnchorHTMLAttributes, ButtonHTMLAttributes, HTMLAttributes, ReactNode } from 'react';
import { useToque } from './movimento/useToque';
import './cena/relevo.css';

/* ---------- Tecla ---------- */
export type VarianteTecla = 'padrao' | 'ouro' | 'borda-ouro';
type EventosDoToque = 'onPointerDown' | 'onPointerEnter' | 'onPointerMove' | 'onPointerUp' | 'onPointerCancel' | 'onPointerLeave';

interface TeclaComum {
  /** `padrao` (face escura), `ouro` (ação principal da tela; uma por tela) ou `borda-ouro` (destaque). */
  variante?: VarianteTecla;
  /** Centraliza o conteúdo da face (botões de rodapé, atalhos curtos). */
  centro?: boolean;
  /** Leve inclinação sob o dedo. Só nas teclas de destaque (no máximo 3 por tela; fase-c-visual.md, seção 5). */
  inclina?: boolean;
  /** Classes do elemento de fora (margem, largura, posição na grade). */
  className?: string;
  /** Classes da face (altura mínima maior, direção do conteúdo). A altura mínima padrão é 52 px. */
  classeFace?: string;
  children?: ReactNode;
}
/** Tecla que é botão: todos os atributos de `<button>` (onClick, disabled, aria-*), menos os eventos de ponteiro. */
export type TeclaBotaoProps = TeclaComum & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className' | 'children' | EventosDoToque> & { href?: undefined };
/** Tecla que é link: passe `href` (com o HashRouter do app, `#/rota`). Atributos de `<a>`, menos os eventos de ponteiro. */
export type TeclaLinkProps = TeclaComum & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'className' | 'children' | EventosDoToque> & { href: string };
export type TeclaProps = TeclaBotaoProps | TeclaLinkProps;

/**
 * Botão ou link em relevo. Alvo de toque: largura do contêiner × 57 px no mínimo (face de 52 + 5 de espessura).
 * Foco visível pelo anel verde-água. Desligada: `disabled` (só botão).
 *
 *   <Tecla variante="ouro" centro onClick={converter}>Converter em PDF</Tecla>
 *   <Tecla variante="borda-ouro" inclina href="#/ferramentas/converter">
 *     <Medalha><ArrowRight size={22} aria-hidden /></Medalha>
 *     <Linhas titulo="PDF em outro formato" legenda="Word, Excel, PowerPoint, imagem, texto" />
 *   </Tecla>
 */
export function Tecla(props: TeclaProps) {
  // Toque: do Ritmo (src/ui/movimento/useToque). Ele afunda a face no próprio pointerdown, move o reflexo
  // (--gx/--gy) e, com `inclina`, inclina o cartão (--rx/--ry). Quem age continua sendo o clique.
  const desligada = props.href === undefined && props.disabled === true;
  const { estado, reflexo, eventos } = useToque<HTMLElement>({ desligado: desligada, inclina: props.inclina === true });
  const classe = clsx('rv-tecla', props.variante === 'ouro' && 'rv-tecla--ouro', props.variante === 'borda-ouro' && 'rv-tecla--borda-ouro', props.className);
  const face = <span className={clsx('rv-face', props.centro && 'rv-face--centro', props.classeFace)}>{props.children}</span>;
  const marcas = { 'data-toque': estado, 'data-reflexo': reflexo ? '' : undefined };
  if (props.href !== undefined) {
    const { variante: _v, centro: _c, inclina: _i, className: _k, classeFace: _f, children: _ch, ...resto } = props;
    return <a draggable={false} {...resto} className={classe} {...marcas} {...eventos}>{face}</a>;
  }
  const { variante: _v, centro: _c, inclina: _i, className: _k, classeFace: _f, children: _ch, href: _h, ...resto } = props;
  return <button type="button" {...resto} className={classe} {...marcas} {...eventos}>{face}</button>;
}

/* ---------- Linhas ---------- */
export interface LinhasProps {
  /** Primeira linha, em negrito (nome do arquivo, nome da ação). */
  titulo: ReactNode;
  /** Segunda linha, apagada (sobre a tecla dourada usa o tom próprio, com contraste conferido). */
  legenda?: ReactNode;
  className?: string;
}
/** Título + segunda linha, ocupando o espaço livre da face. Texto sempre plano. */
export function Linhas({ titulo, legenda, className }: LinhasProps) {
  return (
    <span className={clsx('rv-linhas', className)}>
      <span className="rv-linhas__t1">{titulo}</span>
      {legenda != null && legenda !== false && <span className="rv-linhas__t2 text-sm">{legenda}</span>}
    </span>
  );
}

/* ---------- Painel ---------- */
export interface PainelProps extends HTMLAttributes<HTMLElement> {
  /** Elemento HTML: `div` (padrão), `li`, `section`, `article` ou `span`. */
  como?: 'div' | 'li' | 'section' | 'article' | 'span';
}
/**
 * Superfície em relevo, parada (não é alvo de toque). Conteúdo em linha, com 12 px entre os itens.
 *
 *   <Painel><Pilha /><Linhas titulo="Contrato.pdf" legenda="12 páginas · 1,8 MB" /></Painel>
 */
export function Painel({ como = 'div', className, children, ...resto }: PainelProps) {
  const Elemento = como;
  return <Elemento {...resto} className={clsx('rv-painel', className)}>{children}</Elemento>;
}

/* ---------- Placa ---------- */
export type TamanhoPlaca = 'padrao' | 'leitura' | 'logo';
export interface PlacaProps {
  /** Texto principal, curto (até umas 4 palavras). Escreva normal: as maiúsculas são do CSS. */
  titulo: ReactNode;
  /** Linha de apoio, em texto comum. */
  legenda?: ReactNode;
  /** `padrao` (rótulo), `leitura` (número grande do andamento, sem maiúsculas forçadas) ou `logo` (marca). */
  tamanho?: TamanhoPlaca;
  /** Sem largura mínima (para caber dentro do botão redondo da cena). */
  justa?: boolean;
  className?: string;
}
const TITULO_DA_PLACA: Record<TamanhoPlaca, string> = {
  padrao: 'font-hud text-hud-md uppercase',
  leitura: 'font-hud text-hud-xl',
  logo: 'font-hud text-hud-lg uppercase',
};
/**
 * Rótulo sólido de borda dourada, feito para ficar POR CIMA da cena 3D (fora do palco: o texto nunca gira).
 * É um `<span>`: pode ir dentro de um botão.
 *
 *   <Placa titulo="Converter" legenda="tudo no PC" />
 */
export function Placa({ titulo, legenda, tamanho = 'padrao', justa = false, className }: PlacaProps) {
  return (
    <span className={clsx('rv-placa', justa && 'rv-placa--justa', className)}>
      <span className={clsx('rv-placa__titulo', TITULO_DA_PLACA[tamanho])}>{titulo}</span>
      {legenda != null && legenda !== false && <span className="rv-placa__legenda text-xs">{legenda}</span>}
    </span>
  );
}

/* ---------- Medalha ---------- */
export interface MedalhaProps { className?: string; children?: ReactNode }
/** Mini esfera dourada de 42 px. O filho é um ícone decorativo (o nome da ação fica no texto ao lado). */
export function Medalha({ className, children }: MedalhaProps) {
  return <span className={clsx('rv-medalha', className)} aria-hidden="true">{children}</span>;
}

/* ---------- Pilha ---------- */
export interface PilhaProps { grande?: boolean; className?: string }
/** Três folhas em perspectiva: decoração ao lado do nome do arquivo (onde houver miniatura de verdade, use a miniatura). */
export function Pilha({ grande = false, className }: PilhaProps) {
  return <span className={clsx('rv-pilha', grande && 'rv-pilha--grande', className)} aria-hidden="true"><span><i /><i /><i /></span></span>;
}
