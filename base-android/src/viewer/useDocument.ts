/**
 * Documento aberto: leitura, senha, ops pendentes com desfazer/refazer, rascunhos e save().
 * save() é o ÚNICO caminho de gravação do visualizador:
 *   applyEdits no worker → saveBytes (ou saveNew, como cópia) → recarrega no pdf.js → limpa ops e rascunho.
 * Também: proporção de cada página (em segundo plano, para a rolagem não pular), aviso de XFA e
 * miniatura da 1ª página para a lista (tabela thumbs, v3).
 * PDF aberto com senha (I-01): sem miniatura e sem rascunho no banco (as ops ficam só na memória).
 * Decisões puras (histórico depois do save, trava, rascunho, mensagens) em ./saveLogic.ts.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { db, DocumentRow, getThumbUrl, setThumbUrl } from '../core/db';
import { keepReceived, NOT_ALLOWED_CODE, readBytes, receivedEditPlan, saveBytes, saveNew, scanDevice } from '../core/files';
import { hasXfa, loadPdf, NeedPasswordError, PDFDocumentProxy, XFA_WARNING } from '../core/pdf/engine';
import { renderThumb } from '../core/pdf/thumbs';
import { THUMB_WIDTH } from '../core/pdf/thumbQueue';
import { applyEditsComAvisos, AVISO_FONTE_TROCADA } from '../core/edit';

/* Texto do aviso quando a fonte de um texto livre falhou e alguns caracteres foram trocados (padrão: português simples). */
const TEXTO_AVISO_FONTE_TROCADA = 'Alguns caracteres do texto não puderam usar a fonte escolhida e foram trocados por outra. Confira o resultado.';
import type { EditOp } from '../core/edit/ops';
import { afterSave, coalesceStep, createSaveGate, patchOp, splitPushArgs, type ChangeOpts, draftAction, isNotAllowed, lostDuringSave, needsBigWarning, needsFlush, saveMessage, touchesSaving, type Hist } from './saveLogic';

const emptyHist: Hist = { ops: [], past: [], future: [] };
const copyName = (name: string) => name.replace(/(\.pdf)?$/i, ' (cópia).pdf');

export interface SaveOpts { asCopy?: boolean; flattenForms?: boolean }
export interface Draft {
  ops: EditOp[]; updatedAt: number;
  /** ops descartadas por apontarem para páginas que não existem mais */
  dropped: number;
  /** o arquivo foi alterado depois do rascunho */
  stale: boolean;
}

/** Proporções (altura/largura) de todas as páginas, em lotes, sem travar a abertura. */
async function pageRatios(p: PDFDocumentProxy, first: number, onBatch: (r: number[]) => void, alive: () => boolean) {
  const r = new Array<number>(p.numPages).fill(first);
  for (let i = 0; i < p.numPages; i++) {
    if (!alive()) return;
    try { const v = (await p.getPage(i + 1)).getViewport({ scale: 1 }); r[i] = v.height / v.width; } catch { /* fica a da 1ª */ }
    if (i % 40 === 39 || i === p.numPages - 1) { onBatch(r.slice()); await new Promise(res => setTimeout(res, 0)); }
  }
}

export function useDocument(id: string, toast: (text: string, tone?: 'info' | 'error') => void) {
  const nav = useNavigate();
  const [doc, setDoc] = useState<DocumentRow | null>(null);
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [ratios, setRatios] = useState<number[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [needPassword, setNeedPassword] = useState<{ wrong: boolean } | null>(null);
  const passwordRef = useRef<string | undefined>();   // senha só em memória
  const [saving, setSaving] = useState(false);
  /** G13: tamanho do arquivo grande à espera da confirmação do usuário (null = sem aviso) */
  const [bigAsk, setBigAsk] = useState<number | null>(null);
  const bigOk = useRef(false);
  /** D61: gravação por cima recusada (G09); guarda as opções do salvar para oferecer cópia ou nova varredura */
  const [notAllowed, setNotAllowed] = useState<SaveOpts | null>(null);
  const [rescanning, setRescanning] = useState(false);
  const toastRef = useRef(toast); toastRef.current = toast;

  /* ops + histórico (cada entrada do passado/futuro é uma foto da lista de ops); atualizações puras.
     histRef é a fonte da verdade, atualizada na hora: o save() lê o que existe NO FIM da gravação (G04). */
  const histRef = useRef<Hist>(emptyHist);
  const [hist, setHistState] = useState<Hist>(emptyHist);
  /** ops que estão sendo gravadas agora (I3): não podem sair da lista até a gravação terminar */
  const savingRef = useRef<ReadonlySet<EditOp> | null>(null);
  const commit = useCallback((next: Hist) => {
    if (next !== histRef.current) { histRef.current = next; setHistState(next); }
  }, []);
  /** Mudança vinda do usuário: recusada (com aviso) se mexer no que está sendo gravado. */
  const setHist = useCallback((fn: Hist | ((h: Hist) => Hist)) => {
    const next = typeof fn === 'function' ? fn(histRef.current) : fn;
    if (next === histRef.current) return;
    if (touchesSaving(next.ops, savingRef.current)) {
      toastRef.current('Aguarde a gravação terminar para mudar o que está sendo salvo.');
      return;
    }
    commit(next);
  }, [commit]);
  const ops = hist.ops;
  /** Junção de passos (pedido da Flora): a última mudança feita com `coalesce` e a lista que ela produziu. */
  const coalesceRef = useRef<{ key: string; ops: EditOp[] } | null>(null);
  const change = useCallback((fn: (o: EditOp[]) => EditOp[], coalesce?: string) => {
    const before = histRef.current;
    setHist(h => {
      const next = fn(h.ops);
      if (next === h.ops) return h;
      return coalesceStep(h, next, coalesce, coalesceRef.current);
    });
    const after = histRef.current;
    if (after === before) { if (!coalesce) coalesceRef.current = null; return; }   // recusada (gravação) ou sem efeito
    // a junção só continua se esta mudança entrou e foi a última (qualquer outra mudança a fecha)
    coalesceRef.current = coalesce ? { key: coalesce, ops: after.ops } : null;
  }, [setHist]);
  /** push(op, ..., opts?): `opts.coalesce` igual à do update seguinte = criar + digitar num campo vazio é UM passo. */
  const push = useCallback((...args: (EditOp | ChangeOpts)[]) => {
    const { ops: o, opts } = splitPushArgs(args);
    if (o.length) change(cur => [...cur, ...o], opts?.coalesce);
  }, [change]);
  /** `opts.coalesce`: chamadas seguidas com a mesma chave, sem outra mudança no meio, viram UM passo de desfazer. */
  const update = useCallback((opId: string, patch: Partial<EditOp>, opts?: ChangeOpts) =>
    change(cur => patchOp(cur, opId, patch), opts?.coalesce), [change]);
  const remove = useCallback((opId: string) => change(cur => (cur.some(o => o.id === opId) ? cur.filter(o => o.id !== opId) : cur)), [change]);
  const undo = useCallback(() => { coalesceRef.current = null; setHist(h => (h.past.length
    ? { ops: h.past[h.past.length - 1], past: h.past.slice(0, -1), future: [...h.future, h.ops] } : h)); }, [setHist]);
  const redo = useCallback(() => { coalesceRef.current = null; setHist(h => (h.future.length
    ? { ops: h.future[h.future.length - 1], past: [...h.past, h.ops], future: h.future.slice(0, -1) } : h)); }, [setHist]);
  const clearOps = useCallback(() => commit(emptyHist), [commit]);

  /* rascunho: oferta ao reabrir; enquanto a oferta está aberta, não grava por cima */
  const [draft, setDraft] = useState<Draft | null>(null);
  const draftReady = useRef(false);
  const written = useRef<EditOp[] | null>(null);   // última lista de ops que o rascunho do banco reflete
  const discarded = useRef(false);                 // o usuário escolheu Descartar: o desmontar não regrava
  const warned = useRef(false);                    // aviso de "rascunho não guardado" já mostrado (I-01)
  const docRef = useRef<DocumentRow | null>(null); docRef.current = doc;
  const gate = useRef(createSaveGate()).current;
  /* I4/M6: geração do documento. Muda ao trocar de documento e ao desmontar; quem esperava um await confere
     se ainda é a mesma antes de mexer na tela, navegar ou guardar o pdf (senão: destroy e para). */
  const genRef = useRef(0);
  const openSeq = useRef(0);                       // M6: só a abertura mais recente vale (troca rápida, senha)
  const saveRun = useRef<{ cancelled: boolean } | null>(null);   // gravação em andamento (Descartar a cancela)
  const closedHist = useRef<{ gen: number; hist: Hist } | null>(null);   // histórico no momento da saída

  /* abrir */
  const open = useCallback(async (row: DocumentRow, pw?: string) => {
    const seq = ++openSeq.current;
    const current = () => seq === openSeq.current;
    setError(null);
    try {
      const b = await readBytes(row.uri);
      if (!current()) return;
      const p = await loadPdf(b, pw);
      if (!current()) { void p.destroy(); return; }
      const startPage = row.lastPage && row.lastPage < p.numPages ? row.lastPage + 1 : 1;
      const first = (await p.getPage(startPage)).getViewport({ scale: 1 });
      if (!current()) { void p.destroy(); return; }
      setRatios(new Array(p.numPages).fill(first.height / first.width));
      setBytes(b); setPdf(p); setNeedPassword(null); passwordRef.current = pw;
      // I-01: PDF com senha não deixa miniatura em claro no banco (apaga a que existir de antes)
      // R-2: marca 'senha' e remoção da miniatura na mesma transação (nunca fica imagem de PDF com senha)
      if (pw) await db.transaction('rw', db.documents, db.thumbs, async () => { await db.documents.update(row.id, { lastOpenedAt: Date.now(), pages: p.numPages, thumbState: 'senha' }); await setThumbUrl(row.id, undefined); });
      else await db.documents.update(row.id, { lastOpenedAt: Date.now(), pages: p.numPages });
      const d = await db.drafts.get(row.id);
      if (!current()) return;              // o pdf já foi entregue ao estado: o efeito [pdf] cuida do destroy
      if (d && d.ops.length) {
        const all = d.ops as EditOp[];
        const valid = all.filter(o => o && typeof o === 'object' && typeof o.kind === 'string' && (o.pageIndex === -1 || (o.pageIndex >= 0 && o.pageIndex < p.numPages)));
        setDraft({ ops: valid, updatedAt: d.updatedAt, dropped: all.length - valid.length, stale: row.modifiedAt > d.updatedAt });
      } else { draftReady.current = true; if (d) db.drafts.delete(row.id).catch(() => undefined); }
      if (await hasXfa(p) && current()) toastRef.current(XFA_WARNING);
      return p;
    } catch (e) {
      if (!current()) return;              // erro de uma abertura que já não vale
      if (e instanceof NeedPasswordError) setNeedPassword({ wrong: e.wrong });
      else setError((e as Error).message || 'Não foi possível abrir este PDF.');
    }
  }, []);

  useEffect(() => {
    let alive = true;
    const gen = ++genRef.current;
    bigOk.current = false; setBigAsk(null);
    draftReady.current = false; discarded.current = false; written.current = null; warned.current = false;
    savingRef.current = null;   // closedHist fica: uma gravação do documento anterior ainda pode precisar dele (conferido pela geração)
    setDraft(null); clearOps();
    (async () => {
      const row = await db.documents.get(id);
      if (!alive) return;
      if (!row) { setError('Arquivo não encontrado na lista.'); return; }
      setDoc(row);
      if (needsBigWarning(row.sizeBytes, bigOk.current)) { setBigAsk(row.sizeBytes); return; }   // G13: pergunta antes de ler
      await open(row);
    })();
    return () => {
      alive = false;
      closedHist.current = { gen, hist: histRef.current };
      genRef.current++; openSeq.current++;   // I4/M6: nada que estava esperando mexe mais nesta tela
      // G05: ao sair (ou trocar de documento) grava o rascunho na hora, sem esperar o 1 s do debounce
      const d = docRef.current, o = histRef.current.ops;
      if (d && d.id === id && needsFlush({ ready: draftReady.current, discarded: discarded.current, ops: o, written: written.current })) void writeDraft(d, o);
    };
    // writeDraft é estável
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, open, clearOps]);
  useEffect(() => () => { pdf?.destroy(); }, [pdf]);

  /* proporções de todas as páginas + miniatura para a lista, em segundo plano */
  useEffect(() => {
    if (!pdf) return;
    let alive = true;
    const isAlive = () => alive;
    const t = window.setTimeout(async () => {
      await pageRatios(pdf, ratios[0] ?? 1.414, r => { if (alive) setRatios(r); }, isAlive);
      if (passwordRef.current) return;   // I-01: sem miniatura de PDF com senha
      try {
        const row = await db.documents.get(id);
        if (alive && row && !(await getThumbUrl(id))) {
          // o usuário abriu: a miniatura sai daqui (mesmos tetos do CV8) e limpa uma marca antiga de falha
          const url = await renderThumb(pdf, 0, THUMB_WIDTH, 0.7);
          if (alive) await db.transaction('rw', db.documents, db.thumbs, async () => { await setThumbUrl(id, url); await db.documents.update(id, { thumbState: undefined }); });
        }
      } catch { /* miniatura é opcional */ }
    }, 400);
    return () => { alive = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pdf, id]);

  const unlock = (pw: string) => { if (doc) open(doc, pw); };
  /** G13: o usuário confirmou abrir o arquivo grande. */
  const confirmBig = () => { if (!doc) return; bigOk.current = true; setBigAsk(null); void open(doc); };
  const recoverDraft = (accept: boolean) => {
    if (accept && draft) {
      setHist({ ops: draft.ops, past: [[]], future: [] });
      if (passwordRef.current) { if (doc) db.drafts.delete(doc.id).catch(() => undefined); }   // I-01: segue só na memória
      else written.current = draft.ops;
    } else if (doc) db.drafts.delete(doc.id).catch(() => undefined);
    setDraft(null); draftReady.current = true;
  };
  /** "Descartar" do sair sem salvar: apaga o rascunho e impede que o desmontar o regrave. */
  const discard = async () => {
    discarded.current = true;
    if (saveRun.current) saveRun.current.cancelled = true;   // I4: gravação em andamento não chega ao arquivo
    if (doc) await db.drafts.delete(doc.id).catch(() => undefined);
  };

  /* grava as ops pendentes em db.drafts com debounce de 1 s; na hora, se o app for para segundo plano ou ao sair */
  const writeDraft = useCallback(async (d: DocumentRow, o: EditOp[], hasPassword = !!passwordRef.current) => {
    written.current = o;
    try {
      if (draftAction(o, hasPassword) === 'put') {
        await db.drafts.put({ id: d.id, documentId: d.id, updatedAt: Date.now(), ops: o });
        if (d.source === 'openWith') void keepReceived(d.uri);   // D47: o recebido não some ao fechar o app
      } else await db.drafts.delete(d.id);
    } catch { /* rascunho é proteção extra: falha aqui não interrompe a edição */ }
  }, []);
  /* I-01: avisa uma vez que, com senha, as alterações não sobrevivem a fechar o app */
  useEffect(() => {
    if (ops.length && passwordRef.current && !warned.current) {
      warned.current = true;
      toastRef.current('Rascunhos de PDF com senha não são guardados: salve antes de sair.');
    }
  }, [ops.length]);
  useEffect(() => {
    if (!doc || !draftReady.current || ops === written.current) return;
    // A-15: recebido por "Abrir com": mantém o arquivo já na 1ª alteração e grava esse 1º rascunho na hora,
    // para que sair logo em seguida (limpeza do fechamento no nativo) não leve o arquivo nem a edição.
    const plan = receivedEditPlan({ source: doc.source, hasPassword: !!passwordRef.current, opsCount: ops.length, writtenCount: written.current ? written.current.length : null });
    if (plan.keep) void keepReceived(doc.uri);   // uma chamada por caminho (inbox.ts)
    const t = setTimeout(() => writeDraft(doc, ops), plan.draftNow ? 0 : 1000);
    const flush = () => { if (document.visibilityState === 'hidden') { clearTimeout(t); writeDraft(doc, ops); } };
    document.addEventListener('visibilitychange', flush);
    window.addEventListener('pagehide', flush);
    return () => { clearTimeout(t); document.removeEventListener('visibilitychange', flush); window.removeEventListener('pagehide', flush); };
  }, [ops, doc, writeDraft]);

  /** Pipeline único de gravação. Devolve true se gravou. */
  const save = async (o: SaveOpts = {}): Promise<boolean> => {
    if (!doc || !bytes) return false;
    const snap = histRef.current.ops;            // exatamente o que vai para o arquivo
    if (!snap.length && !o.flattenForms && !o.asCopy) return true;
    if (!gate.enter()) { toast('Aguarde: a gravação anterior ainda não terminou.'); return false; }   // G04: sem reentrada
    const gen = genRef.current, d0 = doc;
    const live = () => gen === genRef.current;   // I4: mesma tela, mesmo documento
    const saved: ReadonlySet<EditOp> = new Set(snap);
    savingRef.current = saved;                   // I3: o que está sendo gravado não muda até o fim
    const run = { cancelled: false }; saveRun.current = run;
    setSaving(true);
    try {
      const password = passwordRef.current;
      // gravação com avisos: se a fonte de um texto livre falhou, a tela avisa (um aviso só, sem travar o salvamento)
      const gravado = snap.length || o.flattenForms ? await applyEditsComAvisos(bytes, snap, { password, flattenForms: o.flattenForms }) : null;
      if (run.cancelled) return false;           // I4: o usuário escolheu Descartar enquanto o worker trabalhava
      const out = gravado ? gravado.bytes : bytes;
      if (gravado?.avisos.includes(AVISO_FONTE_TROCADA)) toast(TEXTO_AVISO_FONTE_TROCADA);
      /** Histórico depois de gravar: o da tela, ou o do momento em que o usuário saiu (I4). */
      const settle = async (): Promise<Hist | null> => {
        const base = live() ? histRef.current : (closedHist.current?.gen === gen ? closedHist.current.hist : null);
        if (!base) return null;
        const lost = lostDuringSave(base.ops, saved);
        const next = afterSave(base, saved);
        if (live()) commit(next);
        else closedHist.current = { gen, hist: next };
        if (!discarded.current) await writeDraft(d0, next.ops, !!password);
        // I3: com a trava não deveria acontecer; se acontecer, avisa em vez de sumir em silêncio
        if (lost && live()) toast(`${lost === 1 ? '1 mudança feita' : `${lost} mudanças feitas`} durante a gravação não ${lost === 1 ? 'entrou' : 'entraram'} no arquivo. Confira e salve de novo.`, 'error');
        return next;
      };
      if (o.asCopy) {
        const row = await saveNew(copyName(d0.name), out);
        // ops feitas durante a gravação continuam no rascunho do ORIGINAL (são oferecidas ao reabri-lo)
        await settle();
        if (!live()) return true;                // I4: o usuário já saiu: não o puxa de volta para a cópia
        toast(saveMessage({ asCopy: true, hasPassword: !!password, pending: 0 }));
        nav(`/ver/${row.id}`, { replace: true });
        return true;
      }
      await saveBytes(d0, out);
      if (d0.source === 'openWith') void keepReceived(d0.uri);   // D47 (o nativo já mantém ao gravar; reforço barato)
      if (live()) {
        const p = await loadPdf(out, password);
        if (live()) { setBytes(out); setPdf(p); }   // o efeito de limpeza faz destroy() no pdf antigo
        else void p.destroy();                      // I4: saiu durante a recarga: o pdf.js não fica vivo
      }
      // G04: tira do histórico só o que foi gravado; o rascunho só é apagado se não sobrar nada
      const next = await settle();
      // D9/D14: o arquivo é regravado com a mesma proteção (o núcleo recifra). G03: mensagem honesta, tom info.
      if (live() && next) toast(saveMessage({ asCopy: false, hasPassword: !!password, pending: next.ops.length }));
      return true;
    } catch (e) {
      // D61: fora da lista do G09 → a tela oferece "Salvar cópia" e "Procurar PDFs de novo" (as alterações ficam)
      if (live() && !o.asCopy && isNotAllowed(e, NOT_ALLOWED_CODE)) { setNotAllowed(o); return false; }
      if (live()) toast(`Não foi possível salvar: ${(e as Error).message}`, 'error');
      return false;
    } finally {
      if (savingRef.current === saved) savingRef.current = null;
      if (saveRun.current === run) saveRun.current = null;
      gate.leave();
      setSaving(false);
    }
  };
  /** D61: escolhas do diálogo de gravação recusada. Nenhuma delas mexe nas alterações pendentes. */
  const notAllowedCopy = async () => { const o = notAllowed ?? {}; setNotAllowed(null); return save({ ...o, asCopy: true }); };
  const notAllowedRescan = async () => {
    const o = notAllowed ?? {};
    setRescanning(true);
    try { await scanDevice(); }
    catch (e) { setRescanning(false); toast(`Não foi possível procurar os PDFs: ${(e as Error).message}`, 'error'); return false; }
    setRescanning(false); setNotAllowed(null);
    return save(o);                              // recusou de novo = o diálogo volta
  };
  const notAllowedClose = () => setNotAllowed(null);
  /** Quantas alterações ainda não estão no arquivo, agora (M7: o "Salvar e sair" confere antes de sair). */
  const pendingNow = useCallback(() => histRef.current.ops.length, []);

  return {
    doc, bytes, pdf, ratios, error, needPassword, unlock, bigAsk, confirmBig,
    notAllowed: !!notAllowed, rescanning, notAllowedCopy, notAllowedRescan, notAllowedClose, password: passwordRef.current, saving,
    ops, push, update, remove, undo, redo, canUndo: hist.past.length > 0, canRedo: hist.future.length > 0,
    draft, recoverDraft, discard, save, pendingNow,
  };
}
