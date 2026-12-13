/**
 * Fase C (C14, Luna): tela Resultado da conversão: sucesso, sucesso com ressalvas (avisos do núcleo), vários
 * arquivos e erro (frase do ConvertError). O voltar desta tela leva ao Início, não ao andamento (fase-c-visual.md, 6.5).
 */
import { useNavigate, useNavigationType } from 'react-router-dom';
import { FileText } from 'lucide-react';
import type { ArquivoGerado } from '../../core/convert';
import { ponteConversao, type ArquivoParaPonte } from './ponte';
import { Cena, CenaResultado } from '../../ui/cena';
import { Button } from '../../ui/primitives';
import { Tecla } from '../../ui/relevo';
import { modoPC, textoDePlataforma } from '../../ui/plataforma.ts';
import { useEntradaEscalonada } from '../../ui/movimento';
import { showToast } from '../../app/toast';
import { Notice, ToolFrame } from '../ui/common';
import { trabalho } from './trabalho';
import { TEXTOS, TITULO_ERRO, dicaDoErroNaTela, fraseDoAviso, fraseDoErro } from './avisos';
import { nomeCurto, pastaComum, podeCompartilhar, resumoDoJuntado, resumoDoResultado, tamanhoLegivel } from './regras';

/** Só os três campos que a ponte recebe (o restante do arquivo gerado, como tamanho, não sai desta tela). */
const paraPonte = (a: ArquivoGerado): ArquivoParaPonte => ({ caminho: a.caminho, nome: a.nome, mime: a.mime });

/**
 * Abre o arquivo convertido pela ponte (no PC, o principal abre o arquivo salvo). Faz: mostra um aviso conforme o
 * resultado. `unico`: só um arquivo na tela; a frase de "sem aplicativo" então aponta para o botão Compartilhar (Android).
 */
async function abrirArquivo(a: ArquivoGerado, unico: boolean): Promise<void> {
  const r = await ponteConversao().abrirConvertido(paraPonte(a));
  if (r === 'sem-aplicativo') showToast({ text: unico ? TEXTOS.semAplicativoCompartilhar : TEXTOS.semAplicativo, tone: 'info' });
  else if (r === 'falhou') showToast({ text: TEXTOS.abrirFalhou, tone: 'error' });
  else if (r === 'nao-salvo') showToast({ text: TEXTOS.naoSalvo, tone: 'error' });
}

/** PC: mostra o arquivo salvo na pasta (Explorer com o arquivo selecionado). Faz o mesmo que abrirArquivo, com os avisos do próprio botão. */
async function mostrarNaPasta(a: ArquivoGerado): Promise<void> {
  const r = await ponteConversao().mostrarNaPasta(paraPonte(a));
  if (r === 'nao-salvo') showToast({ text: TEXTOS.naoSalvo, tone: 'error' });
  else if (r === 'falhou') showToast({ text: TEXTOS.mostrarFalhou, tone: 'error' });
}

/** A ponte envia um arquivo por vez (um seletor por arquivo): só compartilha quando há exatamente 1. */
async function compartilhar(arquivos: ArquivoGerado[]): Promise<void> {
  if (!podeCompartilhar(arquivos.length)) return;
  const r = await ponteConversao().compartilharConvertidos(arquivos.map(paraPonte));
  if (r === 'falhou') showToast({ text: TEXTOS.compartilharFalhou, tone: 'error' });
}

export function Resultado() {
  const nav = useNavigate();
  const fase = trabalho(s => s.fase);
  const resultado = trabalho(s => s.resultado);
  const erro = trabalho(s => s.erro);
  const meta = trabalho(s => s.meta);
  const erroAoCancelar = trabalho(s => s.erroAoCancelar);
  const tentarDeNovo = trabalho(s => s.tentarDeNovo);
  const limpar = trabalho(s => s.limpar);
  const rota = meta?.rota ?? '/ferramentas';
  // Entrada escalonada das linhas (até 12); ao voltar (POP) a tela aparece pronta, como foi deixada.
  const voltando = useNavigationType() === 'POP';
  const entrada = useEntradaEscalonada<HTMLDivElement>({ ativa: !voltando, seletor: '[data-entra]', maximo: 12, quando: resultado });

  const voltarInicio = () => { limpar(); nav('/inicio'); };
  const outroArquivo = () => { limpar(); nav(rota, { replace: true }); };

  if (fase === 'erro' && erro) {
    return (
      <ToolFrame title="Resultado" onBack={voltarInicio}>
        <div className="space-y-4 p-4">
          <Cena variante="media" brilho={0} />
          <div className="text-center">
            <p className="font-hud text-hud-sm uppercase text-text-muted">não concluído</p>
            <h1 tabIndex={-1} className="mt-1 text-xl font-bold">{TITULO_ERRO}</h1>
          </div>
          <Notice tone="error">{fraseDoErro(erro)}</Notice>
          <p className="text-sm text-text-muted">{dicaDoErroNaTela(erro.codigo, { juntar: !!meta?.juntar, aoCancelar: erroAoCancelar })}</p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Tecla variante="ouro" centro onClick={tentarDeNovo}>{TEXTOS.tentarDeNovo}</Tecla>
            <Button variant="secondary" size="lg" onClick={outroArquivo}>{TEXTOS.escolherOutro}</Button>
          </div>
        </div>
      </ToolFrame>
    );
  }

  if (fase !== 'resultado' || !resultado) return null;

  const arquivos = resultado.arquivos;
  const avisos = resultado.avisos;
  const destino = meta ? nomeCurto(meta.para) : 'PDF';
  const multiplos = arquivos.length > 1;
  const titulo = avisos.length ? TEXTOS.ressalvas : TEXTOS.concluida;

  return (
    <ToolFrame title="Resultado" onBack={voltarInicio}>
      <div ref={entrada} className="space-y-4 p-4">
        <CenaResultado />
        <div data-entra className="text-center">
          <h1 tabIndex={-1} className="text-xl font-bold">{titulo}</h1>
          <p className="mt-1 text-text-muted">{meta?.juntar ? resumoDoJuntado(meta.arquivos) : resumoDoResultado(resultado.paginas, arquivos.length, destino)}</p>
        </div>

        {multiplos ? (
          <div className="space-y-2">
          <p className="text-sm text-text-muted">{rotuloSalvo(pastaComum(arquivos.map(a => a.caminho)))}</p>
          <ul aria-label="Arquivos convertidos" className="divide-y divide-border rounded-md border border-border">
            {arquivos.map(a => (
              <li key={a.caminho} data-entra>
                <button type="button" onClick={() => void abrirArquivo(a, false)}
                  className="flex min-h-14 w-full items-center gap-3 px-3 text-left active:bg-surface">
                  <FileText className="h-5 w-5 shrink-0 text-text-muted" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{a.nome}</span>
                    <span className="block text-xs text-text-muted">{tamanhoLegivel(a.tamanho)} · {textoDePlataforma('toque para abrir', 'clique para abrir')}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <p className="text-sm text-text-muted">{TEXTOS.umPorVez}</p>
          </div>
        ) : (
          <div data-entra className="flex items-center gap-3 rounded-md border border-border bg-surface p-3">
            <FileText className="h-6 w-6 shrink-0 text-accent" aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium" title={arquivos[0]?.nome}>{arquivos[0]?.nome}</p>
              <p className="text-sm text-text-muted">{destino} · {tamanhoLegivel(arquivos[0]?.tamanho ?? 0)}</p>
              <p className="mt-1 break-all text-xs text-text-muted">{rotuloSalvo(arquivos[0]?.caminho ?? '')}</p>
            </div>
          </div>
        )}

        {avisos.length > 0 && (
          <div data-entra><Notice tone="warning">
            <ul className="list-disc space-y-1 pl-4">
              {avisos.map(a => <li key={a.codigo}>{fraseDoAviso(a)}</li>)}
            </ul>
          </Notice></div>
        )}

        {/* Abrir e, no Android, Compartilhar; no PC, Mostrar na pasta (o arquivo salvo pelo principal). */}
        {!multiplos && (
          <div data-entra className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Tecla variante="ouro" centro onClick={() => arquivos[0] && void abrirArquivo(arquivos[0], true)}>Abrir</Tecla>
            {modoPC()
              ? <Tecla variante="borda-ouro" centro onClick={() => arquivos[0] && void mostrarNaPasta(arquivos[0])}>Mostrar na pasta</Tecla>
              : <Tecla variante="borda-ouro" centro onClick={() => arquivos[0] && void compartilhar([arquivos[0]])}>Compartilhar</Tecla>}
          </div>
        )}
        <Button variant="secondary" size="lg" block onClick={outroArquivo}>{TEXTOS.converterOutro}</Button>
      </div>
    </ToolFrame>
  );
}

/** No PC o Windows pergunta onde guardar (janela Salvar como): o app só sabe o nome do arquivo. */
const rotuloSalvo = (c: string): string => (c.startsWith('download:') ? `Arquivo: ${c.slice('download:'.length)}` : ` ${c}`);
