/**
 * Troca de tela com profundidade (Ritmo, Fase C onda 1). Invólucro para as rotas do react-router.
 * AINDA NÃO ESTÁ LIGADO NAS ROTAS: isso é a onda 2 (src/main.tsx e src/pages/Shell.tsx).
 *
 * Papel: explicar a relação de espaço entre as telas (adiante, atrás, ao lado), como no protótipo aprovado.
 *
 * Regras que o componente garante:
 *  - O estado muda na hora: a tela nova já está montada, com foco e toque, quando a animação começa. Nada espera
 *    a animação acabar; se ela falhar ou for cancelada, a tela já está certa (nenhum preenchimento permanente).
 *  - Só `transform` e `opacity` animam. Quem entra: `--t-tela` com `--curva-entra`; quem sai: `--t-tela-sai` com
 *    `--curva-sai` (mais curta); a opacidade é linear e curta (`--t-rapido`).
 *  - A tela que sai continua desenhada só até a saída acabar, `inert` e fora do leitor de tela.
 *  - Interrompível: uma troca nova no meio (toque ou voltar do Android) parte de onde cada tela ESTAVA, sem
 *    recomeçar. Voltar para a tela que ainda estava saindo a reaproveita, sem remontar.
 *  - Sentido derivado do histórico (`history.state.idx` do React Router): ver `direcaoDaTroca` em troca.ts.
 *  - Foco: se o foco estava na tela que saiu (ou em lugar nenhum), vai para a tela nova; foco que a própria tela
 *    nova pediu (autoFocus) ou que está fora do invólucro (barra inferior) é respeitado.
 *  - "Reduzir animações": só um esmaecer curto de quem entra, sem deslocamento e sem manter a tela antiga.
 *
 * Exemplo de uso (onda 2). Em src/main.tsx, no lugar do <Suspense><Routes>…:
 *
 *   const ABAS = ['/inicio', '/arquivos', '/favoritos', '/ferramentas'];
 *   function Telas() {
 *     const local = useLocation();
 *     return (
 *       <TrocaDeTela
 *         chave={chaveDaTela(local.pathname, ABAS)}
 *         ehAba={k => k === '/abas'}
 *         // a leitura vem primeiro: entrar e sair do leitor é só um esmaecer, sem duas telas pesadas ao mesmo tempo
 *         modo={(de, para, sugerido) => (de.startsWith('/ver/') || para.startsWith('/ver/') ? 'simples' : sugerido)}>
 *         <Suspense fallback={<Loading />}>
 *           <Routes location={local}>…as rotas de hoje…</Routes>
 *         </Suspense>
 *       </TrocaDeTela>
 *     );
 *   }
 *
 * O `location={local}` é o que permite à tela antiga continuar mostrando a rota antiga enquanto sai, e o <Suspense>
 * DENTRO do invólucro dá a cada camada a sua espera (uma tela que ainda carrega não esconde a que sai).
 *
 * E em src/pages/Shell.tsx, para as abas (a barra inferior fica FORA do invólucro e não se mexe):
 *
 *   const conteudo = useOutlet();
 *   <div className="mx-auto max-w-[960px]">
 *     <TrocaDeTela chave={tab} ehAba={() => true}>{conteudo}</TrocaDeTela>
 *   </div>
 *
 * Cuidados de integração (só dá para conferir com o app montado):
 *  - Durante a troca a camada tem `transform`; um filho `position: fixed` passa a se prender à camada, não à janela.
 *    A barra inferior e os avisos ficam fora do invólucro; tela com botão flutuante fixo deve usar `'simples'`.
 *  - A camada é um item de flex esticado para que o `min-h-full` das telas continue valendo.
 *  - Parâmetro que muda dentro da mesma tela não deve mudar a `chave` (senão a tela é remontada).
 */
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { routerIdx } from '../../app/backStack.ts';
import { temAnimacaoPorScript, useReduzirAnimacoes } from './reduzir.ts';
import { tempos } from './tempos.ts';
import {
  POSES, avancarPilha, concluirSaida, direcaoDaTroca, pilhaInicial, planoDaTroca, posesDaDirecao,
  type Direcao, type ModoTroca, type Pilha,
} from './troca.ts';

export interface TrocaDeTelaProps {
  /** Identidade da tela. Quando muda, há troca; enquanto é a mesma, o conteúdo só é atualizado. */
  chave: string;
  /** A tela (as <Routes location={...}> ou o `useOutlet()`). */
  children: ReactNode;
  /** Diz se uma chave é uma aba da barra inferior (troca entre abas vem do fundo, sem lado). */
  ehAba?: (chave: string) => boolean;
  /** Permite trocar o modo sugerido pelo histórico: `'simples'` para telas pesadas, `'nenhuma'` para troca seca. */
  modo?: (de: string, para: string, sugerido: Direcao) => ModoTroca;
  /** Classe do contêiner. */
  className?: string;
  /** Classe de cada camada (a que vale e a que sai). */
  classeCamada?: string;
}

interface Pose { transform: string; opacity: string }

const ESTILO_RAIZ: CSSProperties = { position: 'relative', display: 'flex', minHeight: '100%', overflowX: 'clip' };
const ESTILO_ATUAL: CSSProperties = { flex: '1 1 0%', minWidth: 0, outline: 'none' };
const ESTILO_ATUAL_EM_TROCA: CSSProperties = { ...ESTILO_ATUAL, position: 'relative', zIndex: 1 };
const ESTILO_SAINDO: CSSProperties = {
  position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, overflow: 'hidden', pointerEvents: 'none', outline: 'none', zIndex: 0,
};
const ESTILO_SAINDO_POR_CIMA: CSSProperties = { ...ESTILO_SAINDO, zIndex: 2 };
/** Folga da rede de segurança, caso o evento de fim da animação não venha. */
const FOLGA_FIM_MS = 150;

const idxAgora = (): number => (typeof window === 'undefined' ? 0 : routerIdx(window.history.state));
const rolagemAgora = (): number => (typeof window === 'undefined' ? 0 : window.scrollY);
const emPrimeiroPlano = (): boolean => typeof document !== 'undefined' && !document.hidden;

/** LEITURA: onde está uma camada que ainda se move (null se está parada). */
function lerPose(el: HTMLElement, anims: Animation[] | undefined): Pose | null {
  if (!anims || !anims.some(a => a.playState === 'running')) return null;
  const cs = getComputedStyle(el);
  return { transform: cs.transform, opacity: cs.opacity };
}

export function TrocaDeTela({ chave, children, ehAba, modo, className, classeCamada }: TrocaDeTelaProps) {
  const reduz = useReduzirAnimacoes();
  const [pilha, setPilha] = useState<Pilha<ReactNode>>(() => pilhaInicial<ReactNode>(chave));

  const raizRef = useRef<HTMLDivElement | null>(null);
  /** Elemento de cada camada, pelo id. */
  const nos = useRef(new Map<number, HTMLDivElement>());
  /** Animações em curso de cada camada: [transform, opacidade]. */
  const vivas = useRef(new Map<number, Animation[]>());
  const rede = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** Conteúdo e idx do histórico da tela que vale, como estavam no último desenho confirmado. */
  const confirmado = useRef<{ conteudo: ReactNode; idx: number }>({ conteudo: children, idx: idxAgora() });
  /** Rolagem da janela no momento em que a tela deixou de valer. */
  const rolagemAntes = useRef(0);

  /* A chave mudou: o estado muda JÁ, neste mesmo desenho (padrão do React de derivar estado da propriedade). */
  let p = pilha;
  if (p.atual.chave !== chave) {
    const de = p.atual.chave;
    const sugerido = direcaoDaTroca({
      idxDe: confirmado.current.idx, idxPara: idxAgora(), deAba: !!ehAba?.(de), paraAba: !!ehAba?.(chave),
    });
    const pedido: ModoTroca = modo ? modo(de, chave, sugerido) : sugerido;
    const plano = planoDaTroca(pedido, reduz, temAnimacaoPorScript() && emPrimeiroPlano());
    const direcao: Direcao = pedido === 'simples' || pedido === 'nenhuma' ? sugerido : pedido;
    p = avancarPilha(p, chave, confirmado.current.conteudo, plano, direcao);
    rolagemAntes.current = rolagemAgora();
    setPilha(p);
  }

  useLayoutEffect(() => {
    confirmado.current = { conteudo: children, idx: idxAgora() };
  });

  const pararTudo = (): void => {
    clearTimeout(rede.current);
    rede.current = undefined;
    for (const lista of vivas.current.values()) for (const a of lista) { a.onfinish = null; a.cancel(); }
    vivas.current.clear();
  };

  /* O movimento. Nada daqui muda o estado da navegação: só mostra a troca que já aconteceu. */
  useLayoutEffect(() => {
    if (pilha.serie === 0) return;                       // primeira tela: aparece no lugar
    const raiz = raizRef.current;
    const entra = nos.current.get(pilha.atual.id);
    const saindo = pilha.saindo;
    const sai = saindo ? nos.current.get(saindo.id) : undefined;
    if (!raiz || !entra) return;
    const serie = pilha.serie;
    const plano = pilha.plano;

    /* LEITURAS primeiro (uma leitura, uma escrita) */
    const poseEntra = lerPose(entra, vivas.current.get(pilha.atual.id));
    const poseSai = sai && saindo ? lerPose(sai, vivas.current.get(saindo.id)) : null;
    const foco = document.activeElement;
    const focoPerdido = !foco || foco === document.body || (raiz.contains(foco) && !entra.contains(foco));
    const centroDaJanela = window.innerHeight / 2 - raiz.getBoundingClientRect().top;
    const subiu = Math.max(0, rolagemAntes.current - window.scrollY);

    /* ESCRITAS */
    pararTudo();
    entra.inert = false;
    if (sai) {
      sai.inert = true;                                  // não recebe toque nem foco enquanto sai
      if (subiu > 0) sai.scrollTop = subiu;              // continua mostrando o trecho que estava à vista
    }
    if (focoPerdido) entra.focus({ preventScroll: true });
    if (plano.entrada === 'nada' || typeof entra.animate !== 'function') {
      if (saindo) setPilha(q => concluirSaida(q, serie));
      return;
    }

    const { t, curva } = tempos();
    const fim = (): void => {
      pararTudo();
      setPilha(q => concluirSaida(q, serie));
    };
    let aEntra: Animation[];
    if (plano.entrada === 'esmaecer') {
      aEntra = [entra.animate([{ opacity: poseEntra ? poseEntra.opacity : 0 }, { opacity: 1 }], { duration: t.rapido, easing: 'linear' })];
    } else {
      const { vem, vai } = posesDaDirecao(pilha.direcao);
      /* a câmera olha para o meio da JANELA, não para o meio de uma tela comprida */
      const origem = `50% ${centroDaJanela.toFixed(0)}px`;
      entra.style.transformOrigin = origem;
      if (sai && saindo) {
        sai.style.transformOrigin = origem;
        /* preenchimento só na camada que sai: ela é desmontada assim que a saída acaba */
        const aSai = [
          sai.animate([{ transform: poseSai ? poseSai.transform : POSES.frente }, { transform: vai }],
            { duration: t.telaSai, easing: curva.sai, fill: 'forwards' }),
          sai.animate([{ opacity: poseSai ? poseSai.opacity : 1 }, { opacity: 0 }],
            { duration: t.telaSai, easing: 'linear', fill: 'forwards' }),
        ];
        vivas.current.set(saindo.id, aSai);
        aSai[0].onfinish = () => setPilha(q => concluirSaida(q, serie));
      }
      aEntra = [
        entra.animate([{ transform: poseEntra ? poseEntra.transform : vem }, { transform: poseEntra ? 'none' : POSES.frente }],
          { duration: t.tela, easing: curva.entra }),
        entra.animate([{ opacity: poseEntra ? poseEntra.opacity : 0 }, { opacity: 1 }], { duration: t.rapido, easing: 'linear' }),
      ];
    }
    vivas.current.set(pilha.atual.id, aEntra);
    aEntra[0].onfinish = fim;
    rede.current = setTimeout(fim, t.tela + FOLGA_FIM_MS);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- o gatilho é a troca (serie); o resto é lido na hora
  }, [pilha.serie]);

  /* Ao desmontar: nada fica animando nem agendado. */
  useLayoutEffect(() => () => {
    clearTimeout(rede.current);
    for (const lista of vivas.current.values()) for (const a of lista) { a.onfinish = null; a.cancel(); }
    vivas.current.clear();
  }, []);

  const registrar = (id: number) => (el: HTMLDivElement | null): void => {
    if (el) nos.current.set(id, el);
    else nos.current.delete(id);
  };

  const camadaAtual = (
    <div key={p.atual.id} ref={registrar(p.atual.id)} tabIndex={-1} data-camada="atual" className={classeCamada}
      style={p.saindo ? ESTILO_ATUAL_EM_TROCA : ESTILO_ATUAL}>
      {children}
    </div>
  );
  const camadaSaindo = p.saindo ? (
    <div key={p.saindo.id} ref={registrar(p.saindo.id)} tabIndex={-1} aria-hidden data-camada="saindo" className={classeCamada}
      style={p.plano.saidaPorCima ? ESTILO_SAINDO_POR_CIMA : ESTILO_SAINDO}>
      {p.saindo.conteudo}
    </div>
  ) : null;

  /* Ordem estável pelo id: uma camada reaproveitada não é movida no DOM (a pilha visual é do z-index). */
  const saiPrimeiro = !!p.saindo && p.saindo.id < p.atual.id;
  return (
    <div ref={raizRef} className={className} style={ESTILO_RAIZ}>
      {saiPrimeiro ? camadaSaindo : camadaAtual}
      {saiPrimeiro ? camadaAtual : camadaSaindo}
    </div>
  );
}

export default TrocaDeTela;
