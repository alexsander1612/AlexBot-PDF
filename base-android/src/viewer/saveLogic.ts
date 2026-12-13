/**
 * Lógica pura do save() e do rascunho do visualizador (sem React, sem banco): testada em tests/salvar.test.ts.
 * - afterSave: tira do histórico SÓ as ops que foram gravadas, comparando o objeto (G04/I3): o que o usuário fez durante a
 *   gravação continua pendente. touchesSaving/lostDuringSave: trava e aviso para o que está sendo gravado.
 * - createSaveGate: trava contra um segundo save enquanto o primeiro roda (G04).
 * - draftAction / needsFlush: quando e como gravar o rascunho (G05) e nunca em claro para PDF com senha (G07/I-01).
 * - saveMessage: texto honesto depois de gravar (G03/I-04).
 * - backStep: o que o botão voltar do Android faz no visualizador (G05, D22).
 */
import type { EditOp } from '../core/edit/ops';
import { textoDePlataforma } from '../ui/plataforma.ts';

export interface Hist { ops: EditOp[]; past: EditOp[][]; future: EditOp[][] }

const sameList = (a: EditOp[], b: EditOp[]) => a.length === b.length && a.every((o, i) => o === b[i]);

/**
 * Histórico depois de gravar as ops `saved` (os OBJETOS que foram para o arquivo, não os ids: I3).
 * - Lista atual: sai só o objeto exato que foi gravado. Uma op com o mesmo id e objeto diferente (nota movida ou
 *   editada durante a gravação) continua pendente; ver lostDuringSave para o aviso.
 * - Passado/futuro: saem TODAS as versões das ops gravadas (mesmo id): desfazer não pode trazer de volta um estado
 *   que já está no arquivo, nem uma versão antiga que, regravada, duplicaria a anotação.
 * Fotos repetidas em sequência ou iguais à lista atual somem, para o desfazer nunca virar um toque sem efeito.
 */
export function afterSave(h: Hist, saved: ReadonlySet<EditOp>): Hist {
  const ids = new Set(Array.from(saved, o => o.id));
  const keepCur = (l: EditOp[]) => (l.some(o => saved.has(o)) ? l.filter(o => !saved.has(o)) : l);
  const keepOld = (l: EditOp[]) => (l.some(o => ids.has(o.id)) ? l.filter(o => !ids.has(o.id)) : l);
  const ops = keepCur(h.ops);
  if (!ops.length) return { ops: [], past: [], future: [] };
  const clean = (stack: EditOp[][]) => {
    const out: EditOp[][] = [];
    for (const s of stack.map(keepOld)) if (!sameList(s, ops) && !(out.length && sameList(out[out.length - 1], s))) out.push(s);
    return out;
  };
  return { ops, past: clean(h.past), future: clean(h.future) };
}

/**
 * Quantas ops gravadas NÃO estão mais (como o mesmo objeto) na lista atual: foram mudadas, apagadas ou desfeitas
 * durante a gravação. O arquivo ficou com a versão antiga; o usuário precisa ser avisado (nunca some em silêncio).
 */
export function lostDuringSave(ops: readonly EditOp[], saved: ReadonlySet<EditOp>): number {
  const cur = new Set(ops);
  let n = 0;
  for (const o of saved) if (!cur.has(o)) n++;
  return n;
}

/**
 * Trava de edição durante a gravação (I3): a mudança que tira da lista uma op que está sendo gravada (mover, editar,
 * apagar, desfazer ou refazer) é recusada; mexer no que foi feito depois de tocar em Salvar continua livre.
 */
export function touchesSaving(next: readonly EditOp[], saving: ReadonlySet<EditOp> | null): boolean {
  if (!saving || !saving.size) return false;
  return lostDuringSave(next, saving) > 0;
}

/** Trava de gravação: enter() devolve false se já há uma gravação em andamento. */
export function createSaveGate() {
  let busy = false;
  return {
    enter(): boolean { if (busy) return false; busy = true; return true; },
    leave(): void { busy = false; },
    get busy() { return busy; },
  };
}

/**
 * O que fazer com o rascunho guardado no banco (db.drafts).
 * PDF aberto com senha: nunca guarda (as ops têm texto do usuário em claro) e apaga o que existir (I-01).
 */
export function draftAction(ops: readonly EditOp[], hasPassword: boolean): 'put' | 'delete' {
  return !hasPassword && ops.length ? 'put' : 'delete';
}

/**
 * Ao desmontar (sair do visualizador, trocar de documento): grava na hora se as ops mudaram desde a última
 * gravação do rascunho. Não grava se a oferta de "Recuperar" ainda está aberta ou se o usuário escolheu Descartar.
 */
export function needsFlush(s: { ready: boolean; discarded: boolean; ops: readonly EditOp[]; written: readonly EditOp[] | null }): boolean {
  return s.ready && !s.discarded && s.ops !== s.written;
}

/** Mensagem depois de gravar. `pending` = ops feitas durante a gravação, que continuam por salvar. */
export function saveMessage(o: { asCopy: boolean; hasPassword: boolean; pending: number }): string {
  const base = o.asCopy
    ? (o.hasPassword ? 'Cópia salva. Ela continua protegida com a mesma senha.' : 'Cópia salva.')
    : (o.hasPassword ? 'Alterações salvas. O arquivo continua protegido com a mesma senha.' : 'Alterações salvas no arquivo.');
  if (!o.pending) return base;
  return `${base} ${o.pending === 1 ? '1 alteração feita durante a gravação continua' : `${o.pending} alterações feitas durante a gravação continuam`} por salvar.`;
}

export type BackStep = 'leave' | 'keepDraftAndLeave' | 'closeTop' | 'closeLeaveAsk' | 'closeNotAllowed' | 'closeDialog' | 'closePanel' | 'toRead' | 'ask';

/**
 * Botão voltar do Android no visualizador, nesta ordem:
 * senha pedida → sai (é o Cancelar); oferta de recuperar → sai sem decidir (o rascunho fica para a próxima);
 * camada dispensável de cima (D90) → fecha; "Salvar as alterações?" → fecha (continua editando); "Não deu para
 * gravar" → fecha (as alterações ficam); outro diálogo → fecha pelo Cancelar dele; painel → fecha;
 * modo diferente de Ler → volta ao Ler; há alterações → pergunta; senão → sai.
 */
export function backStep(s: {
  needPassword: boolean; draftOffer: boolean; leaveAsk: boolean; otherDialog: boolean; panel: boolean; mode: string; ops: number;
  /** D90: a camada de cima da pilha do voltar (src/app/backStack.ts) é dispensável (folha, menu, link...) */
  topDismissable?: boolean;
  /** D61: diálogo "Não deu para gravar neste arquivo" aberto */
  notAllowed?: boolean;
}): BackStep {
  if (s.needPassword) return 'leave';
  if (s.draftOffer) return 'keepDraftAndLeave';
  // D90: o voltar fecha primeiro a camada dispensável de cima; as críticas fazem a ação segura delas (cancelar,
  // sem perder alteração), nunca prendem o usuário
  if (s.topDismissable) return 'closeTop';
  if (s.leaveAsk) return 'closeLeaveAsk';
  if (s.notAllowed) return 'closeNotAllowed';
  if (s.otherDialog) return 'closeDialog';
  if (s.panel) return 'closePanel';
  if (s.mode !== 'read') return 'toRead';
  if (s.ops > 0) return 'ask';
  return 'leave';
}

/** O mínimo de window.history que a trava do voltar usa (testável no node com um histórico falso). */
export interface HistoryLike { readonly state: unknown; pushState(data: unknown, unused: string): void; back(): void }
export type PopResult = 'back' | 'leave' | 'ignore';

/**
 * G82: voltar do NAVEGADOR/PWA no visualizador segue a mesma regra do voltar do Android (backStep).
 * Uma entrada "sentinela" (mesma URL, state.pdfBackGuard) fica no topo do histórico enquanto a tela está aberta:
 * o voltar do navegador só tira a sentinela (popstate → 'back'), e a tela decide com backStep; se não for sair,
 * arma de novo. Para sair de verdade, requestLeave() tira a sentinela primeiro e o popstate seguinte devolve 'leave'.
 */
export function createBackGuard(h: HistoryLike) {
  let armed = false, leaving = false;
  const isGuard = (s: unknown) => !!s && typeof s === 'object' && (s as { pdfBackGuard?: boolean }).pdfBackGuard === true;
  return {
    get armed() { return armed; },
    /** Põe a sentinela (se ainda não está). Recarregar a página já em cima da sentinela não empilha outra. */
    arm() {
      if (armed || leaving) return;
      if (isGuard(h.state)) { armed = true; return; }
      const base = h.state && typeof h.state === 'object' ? h.state as object : {};
      h.pushState({ ...base, pdfBackGuard: true }, '');
      armed = true;
    },
    /** Chamar no popstate com event.state. */
    onPop(state: unknown): PopResult {
      if (isGuard(state)) { armed = true; return 'ignore'; }   // avançou de volta para a sentinela
      armed = false;
      if (leaving) { leaving = false; return 'leave'; }
      return 'back';
    },
    /** true = pode sair já; false = a saída acontece no próximo popstate (onPop devolve 'leave'). */
    requestLeave(): boolean {
      if (!armed) return true;
      leaving = true; armed = false;
      h.back();
      return false;
    },
  };
}

/** G13: a partir deste tamanho o visualizador avisa antes de abrir (pode ficar lento ou faltar memória). */
export const BIG_FILE_BYTES = 150 * 1024 * 1024;
/** Precisa do aviso "arquivo grande"? (tamanho desconhecido ou inválido não avisa; o readBytes ainda corta acima de 500 MB) */
export function needsBigWarning(sizeBytes: unknown, acknowledged: boolean): boolean {
  return !acknowledged && typeof sizeBytes === 'number' && Number.isFinite(sizeBytes) && sizeBytes >= BIG_FILE_BYTES;
}
/** Texto do aviso, em MB com vírgula (pt-BR). */
export function bigWarningText(sizeBytes: number): string {
  const mb = Math.round(sizeBytes / 1024 / 1024);
  return `Este PDF tem ${mb} MB. ${textoDePlataforma('Arquivos grandes podem demorar para abrir e deixar o aparelho lento; em celulares com pouca memória o app pode fechar.', 'Arquivos grandes podem demorar para abrir e deixar o PC lento; em PCs com pouca memória o programa pode fechar.')} Quer abrir mesmo assim?`;
}

/**
 * D61: a gravação por cima foi recusada pela lista do G09 (arquivo fora dos caminhos que o app pode regravar, por
 * exemplo logo depois de atualizar o app, antes da varredura). O nativo rejeita com code 'NOT_ALLOWED'.
 */
export function isNotAllowed(e: unknown, code = 'NOT_ALLOWED'): boolean {
  if (!e || typeof e !== 'object') return false;
  const o = e as { code?: unknown; data?: { code?: unknown } };
  return o.code === code || o.data?.code === code;
}
export const NOT_ALLOWED_TITLE = 'Não deu para gravar neste arquivo';
export const NOT_ALLOWED_TEXT = textoDePlataforma(
  'O app não tem permissão para gravar por cima deste arquivo agora. Suas alterações continuam aqui: salve uma cópia (em Documents/PDF) ou procure os PDFs do PC de novo e tente outra vez.',
  'O programa não consegue gravar por cima deste arquivo agora. Suas alterações continuam aqui: salve uma cópia (escolha outro lugar na janela Salvar como) ou procure os PDFs do PC de novo e tente outra vez.');

/**
 * Um passo do histórico de ops, com junção opcional (pedido da Flora: digitação de um campo = um passo de desfazer).
 * Com `key` igual à da última mudança e a lista atual sendo exatamente a que ela produziu (nada mudou no meio:
 * nem outra op, nem desfazer, nem gravação), substitui o topo sem criar passo novo; senão empilha normalmente.
 */
export function coalesceStep(h: Hist, next: EditOp[], key: string | undefined, last: { key: string; ops: EditOp[] } | null): Hist {
  if (key && last && last.key === key && last.ops === h.ops && h.past.length) return { ops: next, past: h.past, future: [] };
  return { ops: next, past: [...h.past, h.ops].slice(-200), future: [] };
}

/** Aplica `patch` na op `id`. Id que não está na lista devolve a MESMA lista (L-1: nada de passo de desfazer vazio). */
export function patchOp(cur: EditOp[], id: string, patch: Partial<EditOp>): EditOp[] {
  if (!cur.some(o => o.id === id)) return cur;
  return cur.map(o => (o.id === id ? ({ ...o, ...patch } as EditOp) : o));
}
/** Opções de push/update: chamadas com a mesma `coalesce`, sem outra mudança no meio, viram um passo de desfazer. */
export interface ChangeOpts { coalesce?: string }
/** Separa as ops das opções no push (a última posição pode ser `ChangeOpts`; toda EditOp tem `kind`). */
export function splitPushArgs(args: readonly (EditOp | ChangeOpts)[]): { ops: EditOp[]; opts?: ChangeOpts } {
  const last = args[args.length - 1];
  if (last && typeof last === 'object' && !('kind' in last)) return { ops: args.slice(0, -1) as EditOp[], opts: last as ChangeOpts };
  return { ops: args as EditOp[] };
}

/**
 * D5 (Otto): Esc no navegador segue a ordem do backStep, sem sair do documento nem perguntar nada.
 * Um <dialog> aberto trata o próprio Esc (dispensável fecha; crítico recusa), então aqui não se faz nada; senão fecha
 * a camada dispensável de cima (menus fora de <dialog>, ex.: paleta de carimbos) e depois o painel lateral.
 */
export type EscStep = 'none' | 'closeTop' | 'closePanel';
export function escStep(s: { dialogOpen: boolean; topDismissable: boolean; panel: boolean }): EscStep {
  if (s.dialogOpen) return 'none';
  if (s.topDismissable) return 'closeTop';
  if (s.panel) return 'closePanel';
  return 'none';
}
