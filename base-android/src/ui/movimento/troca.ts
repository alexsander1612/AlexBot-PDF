/**
 * Troca de tela: a lógica PURA (Ritmo, Fase C onda 1). Sem DOM e sem React, testada em tests/movimento.test.ts.
 * O componente que a usa é `TrocaDeTela.tsx`.
 *
 * Linguagem aprovada no protótipo (replica/design/prototipo-3d/index.html, JS 4a):
 *   frente  a tela nova vem do fundo e da direita, girando de leve; a antiga recua para o fundo à esquerda
 *   volta   o inverso exato (a antiga sai por cima, para a direita)
 *   aba     vem do fundo, sem lado
 */
import { MEDIDAS } from './tempos.ts';

/** Sentido de uma troca com profundidade. */
export type Direcao = 'frente' | 'volta' | 'aba';
/**
 * Como trocar: uma `Direcao` (profundidade), `'simples'` (só um esmaecer curto de quem entra, sem manter a tela que
 * sai: para o leitor de PDF e telas pesadas) ou `'nenhuma'` (troca seca).
 */
export type ModoTroca = Direcao | 'simples' | 'nenhuma';

export interface EntradaDaDirecao {
  /** `history.state.idx` do React Router da tela que estava (use `routerIdx` de src/app/backStack.ts). */
  idxDe: number;
  /** idx da tela que chega. */
  idxPara: number;
  /** A tela que estava é uma das abas da barra inferior? */
  deAba: boolean;
  /** A tela que chega é uma das abas? */
  paraAba: boolean;
}

/**
 * Sentido da troca, derivado do histórico:
 *  - entre duas abas: 'aba';
 *  - o idx diminuiu (voltar do Android, navigate(-1)): 'volta';
 *  - o idx aumentou (navigate para uma tela nova): 'frente';
 *  - o idx ficou igual (navigate com replace): chegar numa aba é 'volta' (é para onde o voltar leva quando não há
 *    histórico, ver `backAction`); qualquer outra substituição é 'frente' (ex.: Convertendo → Resultado).
 */
export function direcaoDaTroca(e: EntradaDaDirecao): Direcao {
  if (e.deAba && e.paraAba) return 'aba';
  if (e.idxPara < e.idxDe) return 'volta';
  if (e.idxPara > e.idxDe) return 'frente';
  return e.paraAba ? 'volta' : 'frente';
}

export interface PlanoDaTroca {
  /** O que a tela que entra faz. */
  entrada: 'profundidade' | 'esmaecer' | 'nada';
  /** A tela que sai continua desenhada (inerte) até a saída acabar? */
  manterSaida: boolean;
  /** A tela que sai fica por cima da que entra (só no voltar). */
  saidaPorCima: boolean;
}

/**
 * Decide o que de fato anima.
 * @param reduz    "reduzir animações" ligado (sistema ou app): vira só um esmaecer curto de quem entra
 * @param animavel há Web Animations API e o app está em primeiro plano; se não, a troca é seca
 */
export function planoDaTroca(modo: ModoTroca, reduz: boolean, animavel: boolean): PlanoDaTroca {
  if (modo === 'nenhuma' || !animavel) return { entrada: 'nada', manterSaida: false, saidaPorCima: false };
  if (reduz || modo === 'simples') return { entrada: 'esmaecer', manterSaida: false, saidaPorCima: false };
  return { entrada: 'profundidade', manterSaida: true, saidaPorCima: modo === 'volta' };
}

/** Pose de uma tela na troca: deslocamento lateral, recuo e giro, vistos de uma câmera a `perspectiva` px. */
export function poseTela(ladoPx: number, fundoPx: number, giroGraus: number, perspectivaPx: number = MEDIDAS.telaPerspectivaPx): string {
  const n = (v: number): number => Math.round(v * 100) / 100 || 0;   // duas casas, e nunca "-0"
  return `perspective(${n(perspectivaPx)}px) translate3d(${n(ladoPx)}px,0,${n(-fundoPx)}px) rotateY(${n(giroGraus)}deg)`;
}

/** As quatro poses da troca (iguais às do protótipo aprovado). */
export const POSES = Object.freeze({
  /** no lugar */
  frente: poseTela(0, 0, 0),
  /** de onde chega quem está adiante no fluxo */
  direita: poseTela(MEDIDAS.telaLadoPx, MEDIDAS.telaFundoPx, MEDIDAS.telaGiroGraus),
  /** para onde recua quem fica para trás */
  esquerda: poseTela(-MEDIDAS.telaLadoPx * 0.7, MEDIDAS.telaFundoPx * 1.3, -MEDIDAS.telaGiroGraus * 0.7),
  /** troca entre abas */
  fundo: poseTela(0, MEDIDAS.telaFundoPx * 0.6, 0),
});

/** De onde vem quem entra e para onde vai quem sai, em cada sentido. */
export function posesDaDirecao(d: Direcao): { vem: string; vai: string } {
  if (d === 'frente') return { vem: POSES.direita, vai: POSES.esquerda };
  if (d === 'volta') return { vem: POSES.esquerda, vai: POSES.direita };
  return { vem: POSES.fundo, vai: POSES.fundo };
}

/* ---------- pilha de camadas: quem está valendo e quem ainda está saindo ---------- */

export interface CamadaSaindo<T> {
  id: number;
  chave: string;
  /** O conteúdo como estava quando a tela deixou de valer (congelado). */
  conteudo: T;
}

export interface Pilha<T> {
  /** A tela que vale (a verdade; a animação só mostra). */
  atual: { id: number; chave: string };
  /** No máximo UMA tela saindo: uma troca nova encerra a saída anterior na hora. */
  saindo: CamadaSaindo<T> | null;
  /** Conta as trocas; muda a cada troca (é o gatilho da animação). */
  serie: number;
  proximoId: number;
  /** Plano e sentido da última troca. */
  plano: PlanoDaTroca;
  direcao: Direcao;
}

const PLANO_PARADO: PlanoDaTroca = Object.freeze({ entrada: 'nada', manterSaida: false, saidaPorCima: false });

export function pilhaInicial<T>(chave: string): Pilha<T> {
  return { atual: { id: 1, chave }, saindo: null, serie: 0, proximoId: 2, plano: PLANO_PARADO, direcao: 'frente' };
}

/**
 * A tela `chave` passa a valer. Devolve a MESMA pilha se a chave não mudou.
 *  - Quem valia vira a camada que sai (com o `congelado` que tinha), se o plano mantiver a saída.
 *  - Se a tela pedida é justamente a que estava saindo (o usuário mudou de ideia no meio), ela é REAPROVEITADA com o
 *    mesmo id: não é remontada e a animação continua de onde ela estava.
 *  - Uma saída mais antiga que ainda estivesse em curso é descartada (nunca há três telas desenhadas).
 */
export function avancarPilha<T>(p: Pilha<T>, chave: string, congelado: T, plano: PlanoDaTroca, direcao: Direcao): Pilha<T> {
  if (chave === p.atual.chave) return p;
  const revive = p.saindo !== null && p.saindo.chave === chave;
  const atual = revive && p.saindo ? { id: p.saindo.id, chave } : { id: p.proximoId, chave };
  return {
    atual,
    saindo: plano.manterSaida ? { id: p.atual.id, chave: p.atual.chave, conteudo: congelado } : null,
    serie: p.serie + 1,
    proximoId: revive ? p.proximoId : p.proximoId + 1,
    plano,
    direcao,
  };
}

/** A saída da troca `serie` acabou: tira a camada. Não faz nada se outra troca já começou (o aviso chegou atrasado). */
export function concluirSaida<T>(p: Pilha<T>, serie: number): Pilha<T> {
  return p.serie === serie && p.saindo ? { ...p, saindo: null } : p;
}

/**
 * Chave de tela para o invólucro das rotas: todas as abas (que vivem dentro do Shell) viram UMA chave, para o
 * invólucro de fora não animar a troca entre elas (quem anima essa é o invólucro de dentro do Shell).
 *   chaveDaTela('/arquivos', ['/inicio', '/arquivos'])  →  '/abas'
 *   chaveDaTela('/ver/12', [...])                        →  '/ver/12'
 */
export function chaveDaTela(pathname: string, abas: readonly string[], chaveDasAbas: string = '/abas'): string {
  return abas.includes(pathname) ? chaveDasAbas : pathname;
}

/** Chave do invólucro de fora para todas as abas (ver `chaveDaTela`). */
export const CHAVE_ABAS = '/abas';

/**
 * Modo de cada troca no app (usado por src/app/Telas.tsx).
 *  - Entrar ou sair das abas: esmaecer. A barra inferior fica fora da camada que se move, e uma camada com
 *    `transform` a prenderia (position: fixed deixa de ser fixo dentro dela). A troca entre abas é feita pelo Shell.
 *  - Leitor (/ver/:id): esmaecer. A leitura do PDF vem primeiro: nada de deslocar a tela do documento enquanto o
 *    pdf.js desenha (regra do Ritmo, animação de aplicativo).
 *  - Resto (ferramentas, Ajustes, Sobre): a profundidade do protótipo, com o sentido vindo do histórico.
 */
export function modoDaTelaNoApp(de: string, para: string, sugerido: Direcao): ModoTroca {
  const leitura = (chave: string): boolean => chave.startsWith('/ver/');
  if (de === CHAVE_ABAS || para === CHAVE_ABAS || leitura(de) || leitura(para)) return 'simples';
  return sugerido;
}
