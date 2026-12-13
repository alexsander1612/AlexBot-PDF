/**
 * Fase C (C14, Luna): /ferramentas/para-pdf : outro formato em PDF.
 * O seletor do sistema (input file multiple, sem abrir a câmera) escolhe um ou vários arquivos. Cada um é triado pelos
 * primeiros bytes e pelo tamanho; o recusado fica na lista com o motivo e os outros seguem. Os bytes só são lidos
 * de verdade quando a conversão começa.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import clsx from 'clsx';
import { useNavigate } from 'react-router-dom';
import { ArrowDown, ArrowUp, FilePlus2, FileText, X } from 'lucide-react';
import { showToast } from '../../app/toast';
import { Tecla, Linhas, Medalha } from '../../ui/relevo';
import { Notice, ToolFrame, Working } from '../ui/common';
import { Button } from '../../ui/primitives';
import { TrabalhoEmCurso } from './Andamento';
import { trabalho } from './trabalho';
import { ROTA_PARA_PDF } from './rotas';
import { AVISO_TETOS_JUNTAR, FRASE_JUNTAR_ESTOURA, MOTIVO_RECUSA, TEXTOS, fraseDoCancelado } from './avisos';
import type { FormatoEntrada } from '../../core/convert';
import {
  GRUPOS_DE_ENTRADA, aceitaDoSeletor, excedeTetoJuntar, moverItem, pedidoDeArquivos, plural, rotuloConverter, tamanhoLegivel, triarArquivo,
} from './regras';


interface Item { id: number; file: File; nome: string; tamanho: number; formato: FormatoEntrada | null; motivo: 'formato' | 'tamanho' | null }

const ACEITA = aceitaDoSeletor();
const TAMANHO_DE_TRIAGEM = 4096;

export default function ParaPdfPagina() {
  const nav = useNavigate();
  const fase = trabalho(s => s.fase);
  const emCurso = fase === 'andamento' || fase === 'resultado' || fase === 'erro';
  // Cancelou: aviso e volta ao estado de escolha (os arquivos escolhidos continuam aqui).
  useEffect(() => {
    if (fase !== 'cancelado') return;
    showToast({ text: fraseDoCancelado(trabalho.getState().pdfsFicaram), tone: 'info' });
    trabalho.getState().limpar();
  }, [fase]);
  const [itens, setItens] = useState<Item[]>([]);
  const [lendo, setLendo] = useState(false);
  const [preparando, setPreparando] = useState(false);
  const [juntar, setJuntar] = useState(false);
  const [anuncio, setAnuncio] = useState('');
  /** Depois de mover, o foco vai para o botão da mesma direção (ou o outro, se esta acabou de desligar). */
  const [foco, setFoco] = useState<{ id: number; dir: -1 | 1 } | null>(null);
  const seq = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listaRef = useRef<HTMLUListElement>(null);

  const aceitos = useMemo(() => itens.filter(i => i.formato !== null), [itens]);
  const todosRecusados = itens.length > 0 && aceitos.length === 0;
  // Juntar: a soma dos arquivos aceitos não pode passar do teto do núcleo (o aviso aparece antes de começar).
  const somaBytes = useMemo(() => aceitos.reduce((t, i) => t + i.tamanho, 0), [aceitos]);
  const estourouJuntar = juntar && aceitos.length > 1 && excedeTetoJuntar(somaBytes);

  const abrirSeletor = () => inputRef.current?.click();

  const escolhidos = async (lista: FileList | null) => {
    if (!lista || lista.length === 0) return;
    const arquivos = Array.from(lista);
    setLendo(true);
    try {
      const novos = await Promise.all(arquivos.map(async (file): Promise<Item> => {
        const inicio = new Uint8Array(await file.slice(0, TAMANHO_DE_TRIAGEM).arrayBuffer());
        const t = triarArquivo(file.size, inicio, file.name);
        return {
          id: ++seq.current, file, nome: file.name, tamanho: file.size,
          formato: t.ok ? t.formato : null, motivo: t.ok ? null : t.motivo,
        };
      }));
      setItens(novos);
    } catch {
      showToast({ text: TEXTOS.erroSeletor, tone: 'error' });
    } finally {
      setLendo(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const remover = (id: number) => setItens(lista => lista.filter(i => i.id !== id));

  /** Ordem da junção = ordem da lista. Move o item uma posição; o anúncio diz a nova posição (leitor de tela). */
  const mover = (id: number, delta: -1 | 1) => {
    const i = itens.findIndex(x => x.id === id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= itens.length) return;
    setItens(lista => moverItem(lista, i, delta));
    setAnuncio(`${itens[i].nome}, posição ${j + 1} de ${itens.length}`);
    setFoco({ id, dir: delta });
  };

  useEffect(() => {
    if (!foco) return;
    const botao = (d: -1 | 1) => listaRef.current?.querySelector<HTMLButtonElement>(`button[data-mover="${foco.id}:${d}"]`) ?? null;
    const outro = (foco.dir === -1 ? 1 : -1) as -1 | 1;
    const alvo = [botao(foco.dir), botao(outro)].find(b => b && !b.disabled);
    alvo?.focus();
    setFoco(null);
  }, [itens, foco]);

  const mostraOrdem = juntar && aceitos.length > 1;

  const converter = async () => {
    if (aceitos.length === 0 || preparando || estourouJuntar) return;
    const lista = aceitos;
    const n = lista.length;
    const junta = juntar && n > 1;
    // Os bytes são lidos a cada pedido: o núcleo transfere o buffer ao worker, então "Tentar de novo" lê de novo.
    const montar = async () => pedidoDeArquivos({
      arquivos: await Promise.all(lista.map(async i => ({ nome: i.nome, bytes: new Uint8Array(await i.file.arrayBuffer()) }))),
      para: 'pdf', juntar: junta,
    });
    setPreparando(true);
    try {
      const pedido = await montar();
      trabalho.getState().iniciar(pedido, {
        origem: n === 1 ? lista[0].nome : `${n} arquivos`,
        destino: junta ? 'um PDF' : 'PDF',
        para: 'pdf', arquivos: n, ocr: false, rota: ROTA_PARA_PDF, juntar: junta, refazer: montar,
      });
    } catch {
      showToast({ text: TEXTOS.erroSeletor, tone: 'error' });
    } finally {
      setPreparando(false);
    }
  };

  if (emCurso) return <TrabalhoEmCurso />;

  return (
    <ToolFrame title="Outro formato em PDF">
      <div className="space-y-4 p-4">
        <input ref={inputRef} type="file" multiple accept={ACEITA} className="sr-only" tabIndex={-1}
          aria-label={TEXTOS.escolherArquivos} onChange={e => void escolhidos(e.target.files)} />

        {lendo && <Working label={TEXTOS.lendoArquivos} />}

        {itens.length === 0 && !lendo && (
          <Tecla variante="borda-ouro" inclina onClick={abrirSeletor} className="w-full">
            <Medalha><FilePlus2 className="h-5 w-5" aria-hidden /></Medalha>
            <Linhas titulo={TEXTOS.escolherArquivos} legenda={TEXTOS.escolherArquivosDica} />
          </Tecla>
        )}

        {itens.length > 0 && (
          <section aria-label="Arquivos escolhidos" className="rounded-md border border-border">
            <div className="flex items-center justify-between gap-3 border-b border-border px-3 py-2">
              <h2 className="text-sm font-semibold">{itens.length} {plural(itens.length, 'arquivo escolhido', 'arquivos escolhidos')}</h2>
              <Button variant="ghost" size="sm" onClick={abrirSeletor}>Trocar</Button>
            </div>
            {mostraOrdem && <p className="border-b border-border px-3 py-2 text-xs text-text-muted">A ordem desta lista é a ordem das páginas no PDF.</p>}
            <ul ref={listaRef} className="divide-y divide-border">
              {itens.map((i, idx) => (
                <li key={i.id} className="flex min-h-14 items-center gap-3 px-3 py-2">
                  <FileText className="h-5 w-5 shrink-0 text-text-muted" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{i.nome}</span>
                    <span className={clsx('block text-xs', i.motivo ? 'text-danger' : 'text-text-muted')}>
                      {i.motivo ? MOTIVO_RECUSA[i.motivo] : tamanhoLegivel(i.tamanho)}
                    </span>
                  </span>
                  {mostraOrdem && (
                    <span className="flex shrink-0 items-center">
                      <button type="button" data-mover={`${i.id}:-1`} aria-label={`Mover ${i.nome} para cima`}
                        disabled={idx === 0} onClick={() => mover(i.id, -1)}
                        className="flex h-12 w-12 items-center justify-center rounded-md text-text-muted disabled:opacity-40">
                        <ArrowUp className="h-5 w-5" aria-hidden />
                      </button>
                      <button type="button" data-mover={`${i.id}:1`} aria-label={`Mover ${i.nome} para baixo`}
                        disabled={idx === itens.length - 1} onClick={() => mover(i.id, 1)}
                        className="flex h-12 w-12 items-center justify-center rounded-md text-text-muted disabled:opacity-40">
                        <ArrowDown className="h-5 w-5" aria-hidden />
                      </button>
                    </span>
                  )}
                  <button type="button" aria-label={`Remover ${i.nome}`} onClick={() => remover(i.id)}
                    className="flex h-12 w-12 shrink-0 items-center justify-center rounded-md text-text-muted">
                    <X className="h-5 w-5" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
            <p aria-live="polite" className="sr-only">{anuncio}</p>
          </section>
        )}

        {todosRecusados && <Notice tone="warning">{TEXTOS.nenhumConvertivel}</Notice>}

        {juntar && aceitos.length > 1 && (
          <Notice tone={estourouJuntar ? 'warning' : 'info'}>
            {estourouJuntar ? FRASE_JUNTAR_ESTOURA : AVISO_TETOS_JUNTAR}
          </Notice>
        )}

        <section aria-labelledby="como-gerar" className="space-y-2">
          <h2 id="como-gerar" className="font-hud text-hud-xs uppercase text-text-muted">{TEXTOS.comoGerar}</h2>
          <fieldset className="grid grid-cols-2 gap-2">
            <legend className="sr-only">{TEXTOS.comoGerar}</legend>
            {[{ v: false, t: TEXTOS.umPdfPorArquivo }, { v: true, t: TEXTOS.juntarEmUmPdf }].map(op => (
              <label key={op.t} className={clsx('flex min-h-tap cursor-pointer items-center justify-center rounded-md border px-3 text-center text-sm font-semibold',
                'has-[:focus-visible]:outline has-[:focus-visible]:outline-[3px] has-[:focus-visible]:outline-offset-[3px] has-[:focus-visible]:outline-foco',
                juntar === op.v ? 'border-accent bg-accent-soft text-accent' : 'border-border')}>
                <input type="radio" name="modo-pdf" className="sr-only" checked={juntar === op.v} onChange={() => setJuntar(op.v)} />
                <span>{op.t}</span>
              </label>
            ))}
          </fieldset>
        </section>

        <section aria-labelledby="formatos-aceitos" className="space-y-2">
          <h2 id="formatos-aceitos" className="font-hud text-hud-xs uppercase text-text-muted">{TEXTOS.formatosAceitos}</h2>
          <dl className="space-y-2 text-sm">
            {GRUPOS_DE_ENTRADA.map(g => (
              <div key={g.titulo}>
                <dt className="font-semibold">{g.titulo}</dt>
                <dd className="text-text-muted">{g.formatos.map(f => f.toUpperCase()).join(', ')}</dd>
              </div>
            ))}
          </dl>
        </section>

        <p className="text-sm text-text-muted">{TEXTOS.tudoNoAparelho}</p>
      </div>

      <div className="px-4 pb-6">
        <Tecla variante="ouro" centro disabled={aceitos.length === 0 || preparando || estourouJuntar} onClick={() => void converter()} className="w-full">
          {rotuloConverter(aceitos.length, juntar)}
        </Tecla>
      </div>
    </ToolFrame>
  );
}
