/**
 * Fase C (C14, Luna): /ferramentas/converter/:id? : PDF em outro formato.
 *  - sem :id, escolhe o PDF (DocPicker); com :id, lê o arquivo (useSource, com senha) e mostra os formatos;
 *  - DOCX, ODT e RTF abrem a tela de opções (modo do Word, intervalo de páginas, OCR); os demais convertem direto;
 *  - OCR com mais de 20 páginas pede confirmação; acima de 100 não converte (limite por trabalho);
 *  - andamento e resultado são estados desta mesma página, guiados pelo store (ver Andamento.tsx e Resultado.tsx).
 */
import { useEffect, useMemo, useState } from 'react';
import clsx from 'clsx';
import { useNavigate, useParams } from 'react-router-dom';
import { FileText } from 'lucide-react';
import type { FormatoSaida } from '../../core/convert';
import { SAIDAS } from '../../core/convert/formatos';
import { showToast } from '../../app/toast';
import { Button, Dialog, Switch, TextField } from '../../ui/primitives';
import { Tecla } from '../../ui/relevo';
import DocPicker from '../ui/DocPicker';
import { Notice, PasswordDialog, ToolFrame, Working, useSource } from '../ui/common';
import { TrabalhoEmCurso } from './Andamento';
import { trabalho } from './trabalho';
import { ROTA_CONVERTER } from './rotas';
import { TEXTOS, fraseDoCancelado } from './avisos';
import {
  MODOS_WORD, MODO_PADRAO, agruparSaidas, pareceEscaneado, paginasDeAmostra, paginasDoIntervalo,
  paginasEscolhidas, pedidoDePdf, plural, rotuloDaTecla, nomeCurto, ocrRodaEm, saidasDoPdf, situacaoOcr, temTelaDeOpcoes,
  tamanhoLegivel, type ModoWord,
} from './regras';


const TITULO_OPCOES: Partial<Record<FormatoSaida, string>> = { docx: 'PDF em Word', odt: 'PDF em ODT', rtf: 'PDF em RTF' };

interface Pendente { formato: FormatoSaida; paginas: number[] | undefined; ocr: boolean; modo: ModoWord }

export default function ConverterPagina() {
  const { id } = useParams();
  const nav = useNavigate();
  const fase = trabalho(s => s.fase);
  const emCurso = fase === 'andamento' || fase === 'resultado' || fase === 'erro';

  // Cancelou: volta à tela de origem com o aviso (o arquivo escolhido continua aberto aqui).
  useEffect(() => {
    if (fase !== 'cancelado') return;
    showToast({ text: fraseDoCancelado(trabalho.getState().pdfsFicaram), tone: 'info' });
    trabalho.getState().limpar();
  }, [fase]);

  if (!id) {
    if (emCurso) return <TrabalhoEmCurso />;
    return (
      <ToolFrame title="PDF em outro formato">
        <DocPicker intro="Escolha o PDF que você quer converter." onPick={([d]) => d && nav(`${ROTA_CONVERTER}/${d.id}`, { replace: true })} />
      </ToolFrame>
    );
  }
  return <PdfParaOutro id={id} emCurso={emCurso} />;
}

function PdfParaOutro({ id, emCurso }: { id: string; emCurso: boolean }) {
  const nav = useNavigate();
  const { src, submitPassword } = useSource(id);
  const [passo, setPasso] = useState<'escolher' | 'opcoes'>('escolher');
  const [formato, setFormato] = useState<FormatoSaida | null>(null);
  const [modo, setModo] = useState<ModoWord>(MODO_PADRAO);
  const [intervaloTxt, setIntervaloTxt] = useState('');
  /** null = automático (ligado se o PDF parece escaneado); true/false = escolha do usuário. */
  const [ocrManual, setOcrManual] = useState<boolean | null>(null);
  const [escaneado, setEscaneado] = useState(false);
  const [pendente, setPendente] = useState<Pendente | null>(null);

  const total = src.status === 'ready' ? src.pdf.numPages : 0;

  // Amostra as primeiras páginas: sem nenhum texto = PDF escaneado (o OCR entra por padrão).
  useEffect(() => {
    if (src.status !== 'ready') return;
    let vivo = true;
    (async () => {
      const contagens: number[] = [];
      for (const i of paginasDeAmostra(src.pdf.numPages)) {
        const pagina = await src.pdf.getPage(i + 1);
        const texto = await pagina.getTextContent();
        contagens.push(texto.items.length);
      }
      if (vivo) setEscaneado(pareceEscaneado(contagens));
    })().catch(() => { if (vivo) setEscaneado(false); });
    return () => { vivo = false; };
  }, [src]);

  const intervalo = useMemo(() => paginasDoIntervalo(intervaloTxt, total), [intervaloTxt, total]);
  const paginas = intervalo.ok ? intervalo.paginas : undefined;
  const ocrLigado = ocrManual ?? escaneado;
  const nPaginas = paginasEscolhidas(paginas, total);
  const situacaoWord = situacaoOcr(nPaginas, ocrLigado);
  const situacaoDireta = situacaoOcr(total, escaneado);

  /** `confirmado`: a pergunta do OCR já foi respondida "sim" nesta tela (diálogo abaixo). */
  const iniciar = (p: Pendente, confirmado = false) => {
    if (src.status !== 'ready') return;
    // Cópia dos bytes a cada pedido: o núcleo transfere o buffer ao worker e ele não pode ficar preso aqui.
    // `refazer` monta o pedido de novo para "Tentar de novo" (o pedido guardado já teve os bytes transferidos).
    const montar = () => pedidoDePdf({
      entrada: { nome: src.doc.name, bytes: src.bytes.slice(), senha: src.password },
      para: p.formato, paginas: p.paginas, ocr: p.ocr, modoWord: p.modo,
    });
    trabalho.getState().iniciar(montar(), {
      origem: src.doc.name, destino: SAIDAS[p.formato].rotulo, para: p.formato, arquivos: 1, ocr: p.ocr, rota: ROTA_CONVERTER,
      ocrConfirmado: confirmado, refazer: async () => montar(),
    });
  };

  /** Pede a confirmação do OCR quando passa de 20 páginas; senão começa. */
  const pedir = (p: Pendente) => {
    const n = paginasEscolhidas(p.paginas, total);
    if (situacaoOcr(n, p.ocr) === 'confirmar') setPendente(p); else iniciar(p);
  };

  if (emCurso) return <TrabalhoEmCurso />;

  const tituloPagina = passo === 'opcoes' && formato && TITULO_OPCOES[formato] ? TITULO_OPCOES[formato] : 'PDF em outro formato';
  const voltarEscolha = () => { setPasso('escolher'); setFormato(null); };

  return (
    <ToolFrame title={tituloPagina} onBack={passo === 'opcoes' ? voltarEscolha : undefined}>
      <div className="space-y-4 p-4">
        {src.status === 'loading' && <Working label={TEXTOS.lendoArquivo} />}
        {src.status === 'idle' && <Working label={TEXTOS.lendoArquivo} />}
        {src.status === 'error' && <>
          <Notice tone="error">{TEXTOS.erroAbrirPdf}</Notice>
          <Button variant="secondary" onClick={() => nav(ROTA_CONVERTER, { replace: true })}>Escolher outro PDF</Button>
        </>}
        {src.status === 'password' && <PasswordDialog open name={src.doc.name} wrong={src.wrong} onSubmit={submitPassword} onCancel={() => nav(ROTA_CONVERTER, { replace: true })} />}

        {src.status === 'ready' && passo === 'escolher' && (
          <>
            <ArquivoPainel nome={src.doc.name} paginas={total} bytes={src.bytes.byteLength} onTrocar={() => nav(ROTA_CONVERTER, { replace: true })} />
            {escaneado && <Notice tone="info">{TEXTOS.escaneado}</Notice>}
            {escaneado && situacaoDireta === 'bloqueado' && <Notice tone="warning">{TEXTOS.ocrLimite}</Notice>}
            <Formatos onEscolher={f => {
              setFormato(f);
              if (temTelaDeOpcoes(f)) { setPasso('opcoes'); return; }
              // OCR só onde a saída tem texto (JPG/PNG/WEBP/TIFF são página inteira: sem OCR, sem pergunta).
              pedir({ formato: f, paginas: undefined, ocr: escaneado && ocrRodaEm(f), modo: MODO_PADRAO });
            }} bloqueado={escaneado && situacaoDireta === 'bloqueado'} />
            <p className="text-sm text-text-muted">{TEXTOS.tudoNoAparelho}</p>
          </>
        )}

        {src.status === 'ready' && passo === 'opcoes' && formato && (
          <>
            <ArquivoPainel nome={src.doc.name} paginas={total} bytes={src.bytes.byteLength} onTrocar={() => nav(ROTA_CONVERTER, { replace: true })} />

            <section aria-labelledby="como-converter">
              <h2 id="como-converter" className="mb-2 font-hud text-hud-xs uppercase text-text-muted">{TEXTOS.comoConverter}</h2>
              <div role="radiogroup" aria-labelledby="como-converter" className="grid grid-cols-1 gap-3">
                {MODOS_WORD.map(m => (
                  <button key={m.id} type="button" role="radio" aria-checked={modo === m.id} onClick={() => setModo(m.id)}
                    className={clsx('flex min-h-[72px] w-full flex-col items-start gap-1 rounded-md border-2 px-4 py-3 text-left',
                      modo === m.id ? 'border-accent bg-accent-soft' : 'border-border bg-surface')}>
                    <span className="font-semibold">{m.nome}</span>
                    <span className="text-sm text-text-muted">{m.descricao}</span>
                  </button>
                ))}
              </div>
            </section>

            <section aria-labelledby="secao-paginas" className="space-y-2">
              <h2 id="secao-paginas" className="font-hud text-hud-xs uppercase text-text-muted">{TEXTOS.paginas}</h2>
              <TextField id="intervalo-paginas" label={TEXTOS.paginas} placeholder={TEXTOS.paginasTodas} inputMode="text" autoComplete="off"
                value={intervaloTxt} onChange={e => setIntervaloTxt(e.target.value)}
                error={intervaloTxt.trim() && !intervalo.ok ? intervalo.erro : undefined} />
              <p className="text-sm text-text-muted">{TEXTOS.paginasDica}</p>
            </section>

            <section aria-labelledby="secao-ocr" className="space-y-2">
              <h2 id="secao-ocr" className="font-hud text-hud-xs uppercase text-text-muted">Páginas escaneadas</h2>
              <div className="flex min-h-12 items-center justify-between gap-3">
                <span className="font-medium">{TEXTOS.ocrTitulo}</span>
                <Switch checked={ocrLigado} onChange={v => setOcrManual(v)} label={TEXTOS.ocrTitulo} />
              </div>
              <p className="text-sm text-text-muted">{TEXTOS.ocrDica}</p>
              {escaneado && ocrLigado && <Notice tone="info">{TEXTOS.escaneado}</Notice>}
              {escaneado && !ocrLigado && <Notice tone="warning">{TEXTOS.semOcrEscaneado}</Notice>}
              {situacaoWord === 'bloqueado' && <Notice tone="warning">{TEXTOS.ocrLimite}</Notice>}
              {situacaoWord === 'confirmar' && <p className="text-sm text-text-muted">{TEXTOS.ocrEstimativa(nPaginas)}</p>}
            </section>

            <div className="pb-4 pt-2">
              <Tecla variante="ouro" centro
                disabled={!intervalo.ok || situacaoWord === 'bloqueado'}
                onClick={() => pedir({ formato, paginas, ocr: ocrLigado, modo })}
                className="w-full">
                Converter em {nomeCurto(formato)}
              </Tecla>
            </div>
          </>
        )}
      </div>

      <Dialog open={pendente !== null} onClose={() => setPendente(null)} title={pendente ? TEXTOS.ocrConfirmarTitulo(paginasEscolhidas(pendente.paginas, total)) : ''} dismiss="dispensavel"
        actions={<>
          <Button variant="ghost" onClick={() => setPendente(null)}>{TEXTOS.sairSemConverter}</Button>
          <Button onClick={() => { if (pendente) iniciar(pendente, true); setPendente(null); }}>Converter</Button>
        </>}>
        <p>{pendente ? `${TEXTOS.ocrEstimativa(paginasEscolhidas(pendente.paginas, total))} ${TEXTOS.ocrConfirmarTexto}` : ''}</p>
      </Dialog>
    </ToolFrame>
  );
}

/** Painel do PDF escolhido: nome, páginas e tamanho. */
function ArquivoPainel({ nome, paginas, bytes, onTrocar }: { nome: string; paginas: number; bytes: number; onTrocar: () => void }) {
  return (
    <div className="flex items-center gap-3 rounded-md border border-border bg-surface p-3">
      <FileText className="h-6 w-6 shrink-0 text-accent" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium" title={nome}>{nome}</p>
        <p className="text-sm text-text-muted">{paginas} {plural(paginas, 'página', 'páginas')} · {tamanhoLegivel(bytes)}</p>
      </div>
      <Button variant="ghost" size="sm" onClick={onTrocar}>Trocar</Button>
    </div>
  );
}

/** Grade dos formatos de saída, nos grupos do protótipo. Cada tecla tem o rótulo para leitor de tela. */
function Formatos({ onEscolher, bloqueado }: { onEscolher: (f: FormatoSaida) => void; bloqueado: boolean }) {
  const grupos = agruparSaidas(saidasDoPdf());
  if (!grupos.length) return <Notice tone="info">Nenhum formato de conversão disponível neste PC.</Notice>;
  return (
    <div className="space-y-4">
      {grupos.map(g => (
        <section key={g.titulo} aria-labelledby={`grupo-${g.titulo}`}>
          <h2 id={`grupo-${g.titulo}`} className="mb-2 font-hud text-hud-xs uppercase text-text-muted">{g.titulo}</h2>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {g.formatos.map(f => (
              <button key={f} type="button" aria-label={rotuloDaTecla(f)} disabled={bloqueado && ocrRodaEm(f) && !temTelaDeOpcoes(f)} onClick={() => onEscolher(f)}
                className="flex min-h-tap flex-col items-start justify-center rounded-md border border-border bg-surface px-3 py-2 text-left disabled:opacity-45">
                <span className="font-hud text-hud-sm uppercase">{f}</span>
                <span className="text-xs text-text-muted">{nomeCurto(f)}</span>
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
