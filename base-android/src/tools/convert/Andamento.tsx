/**
 * Fase C (C14, Luna; movimento e progresso, Ritmo): tela "Convertendo" (andamento) e o roteamento entre andamento e resultado.
 * Sem barra de cima (fase-c-visual.md, 6.4): sair pelo voltar do Android pergunta "Cancelar a conversão?".
 *
 * Número e barra: o real vem do núcleo aos saltos; o mostrado persegue o real (progresso.ts), nunca passa dele e só
 * chega a 100% quando o real chegou. Ao concluir cada etapa, o sinal dela assenta (pulsar); a onda da cena sai na
 * troca de etapa e nos 100% (a cena lê o progresso mostrado). Nos 100%, o andamento fica um instante (MEDIDAS.conclusaoPausaMs)
 * para a onda aparecer antes da tela de resultado; com "reduzir animações" não espera.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import { Check } from 'lucide-react';
import { backStack } from '../../app/backStack';
import { CenaConvertendo } from '../../ui/cena';
import { Button, Dialog } from '../../ui/primitives';
import { Tecla } from '../../ui/relevo';
import { MEDIDAS, cancelarAnimacoes, pulsar, reduzirAnimacoes, useProgressoMostrado } from '../../ui/movimento';
import { Resultado } from './Resultado';
import { trabalho } from './trabalho';
import { TEXTOS } from './avisos';
import { anuncioDaEtapa, estadoDasEtapas, legendaDoProgresso, nomeCurto, pdfsPodemFicar } from './regras';
import { criarFimDaOnda, type FimDaOnda } from './fimDaOnda';

/** Tela de andamento visível enquanto há trabalho ou resultado: mostra o andamento (sem barra) ou o resultado/erro. */
export function TrabalhoEmCurso() {
  const fase = trabalho(s => s.fase);
  // Depois de concluir, o andamento segura a tela até a onda dos 100% (ver Andamento) e só então abre o resultado.
  const [ondaFechada, setOndaFechada] = useState(false);
  const fechar = useCallback(() => setOndaFechada(true), []);
  useEffect(() => { if (fase !== 'resultado') setOndaFechada(false); }, [fase]);
  if (fase === 'andamento' || (fase === 'resultado' && !ondaFechada)) {
    return <Andamento saindo={fase === 'resultado'} aoFecharOnda={fechar} />;
  }
  return <Resultado />;
}

/** Propriedades: `saindo` (a tela começa a sair) e `aoFecharOnda` (avisa quando a onda dos 100% terminou e a tela pode trocar). */
export interface AndamentoProps {
  /** A conversão já terminou (o núcleo entregou o resultado): a tela mostra 100% e não aceita cancelar. */
  saindo?: boolean;
  /** Chamado quando a onda dos 100% já pode sair e a tela de resultado pode abrir. */
  aoFecharOnda?: () => void;
}

/**
 * Andamento da conversão. Como faz: o número anda pelo perseguidor (rAF). Quando ele chega a 100%, o controlador de
 * fimDaOnda.ts libera a troca para o resultado; se os quadros pararem, a segurança de 2 s libera mesmo assim.
 */
export function Andamento({ saindo = false, aoFecharOnda }: AndamentoProps) {
  const meta = trabalho(s => s.meta);
  const progresso = trabalho(s => s.progresso);
  const cancelando = trabalho(s => s.cancelando);
  const cancelar = trabalho(s => s.cancelar);
  const [perguntar, setPerguntar] = useState(false);
  const saindoRef = useRef(saindo);
  saindoRef.current = saindo;

  // O voltar do Android (e o Esc) não sai daqui: a camada crítica abre a pergunta de cancelar (não durante a saída).
  useEffect(() => backStack.push('critico', () => undefined, () => { if (!saindoRef.current) setPerguntar(true); }), []);

  const etapa = progresso?.etapa ?? 0;
  // Ao sair, o andamento real é 100% por definição (a conversão terminou); o número sobe até lá com a folga curta.
  const real = saindo ? 1 : (progresso?.fracao ?? 0);
  // 100 degraus: a porcentagem é inteira, então não há o que mostrar entre um degrau e outro.
  const mostrado = useProgressoMostrado(real, { degraus: 100 });
  // Modo leve (sem paralaxe e sem globo) enquanto rasteriza páginas: etapas Lendo e Analisando.
  const leve = !!progresso && progresso.unidade === 'pagina' && progresso.etapa <= 1;
  const legenda = progresso ? legendaDoProgresso(progresso) : TEXTOS.preparando;
  const etapas = estadoDasEtapas(etapa, saindo);
  // Com PDF já pronto, o cancelamento não o apaga: o texto do diálogo diz isso (não promete descarte).
  const gravados = trabalho(s => s.gravados);
  const pdfsFicam = pdfsPodemFicar(meta?.para, gravados);

  /* Pulso de cada etapa concluída: o sinal dela assenta. Ao sair, a última etapa também conta como concluída. */
  const sinais = useRef<(HTMLSpanElement | null)[]>([]);
  const feitasAntes = useRef(saindo ? etapas.length : etapa);
  const vivas = useRef<Animation[]>([]);
  useEffect(() => {
    const feitas = saindo ? etapas.length : etapa;
    const antes = feitasAntes.current;
    feitasAntes.current = feitas;
    for (let i = antes; i < feitas; i++) vivas.current.push(...pulsar(sinais.current[i]));
  }, [etapa, saindo, etapas.length]);
  useEffect(() => () => cancelarAnimacoes(vivas.current), []);

  /* Nos 100%, segura a tela para a onda aparecer; com "reduzir animações", o estado muda na hora. Se o número não
     chegar a 100% (o número anda por quadros, que podem parar), a tela abre mesmo assim (fimDaOnda.ts, defeito de 11/12). */
  const fim = useRef<FimDaOnda | null>(null);
  useEffect(() => {
    if (!saindo || !aoFecharOnda) return;
    const controle = criarFimDaOnda({
      pausaMs: MEDIDAS.conclusaoPausaMs, segurancaMs: MEDIDAS.conclusaoSegurancaMs, reduz: reduzirAnimacoes(),
      aoFechar: aoFecharOnda,
      agendar: (fn, ms) => setTimeout(fn, ms),
      cancelar: id => clearTimeout(id as ReturnType<typeof setTimeout>),
    });
    fim.current = controle;
    return () => { controle.parar(); if (fim.current === controle) fim.current = null; };
  }, [saindo, aoFecharOnda]);
  useEffect(() => { fim.current?.mostrado(mostrado); }, [mostrado]);

  return (
    <div className="mx-auto flex w-full max-w-[960px] flex-col gap-4 p-4">
      <h1 tabIndex={-1} className="text-center font-hud text-hud-md uppercase text-ouro-claro">Convertendo</h1>
      <CenaConvertendo progresso={mostrado} etapa={etapa} legenda={legenda} leve={leve} pausada={perguntar} />
      <p role="status" className="sr-only">{anuncioDaEtapa(etapa)}</p>

      <div className="flex min-h-12 items-center justify-center gap-3 rounded-md border border-border bg-surface px-3 py-2 text-sm">
        <span className="min-w-0 truncate font-medium" title={meta?.origem}>{meta?.origem}</span>
        <span className="sr-only">para</span>
        <span aria-hidden className="text-text-muted">→</span>
        <span className="shrink-0 font-semibold text-accent">{meta ? nomeCurto(meta.para) : ''}</span>
      </div>

      <ol aria-label="Etapas da conversão" className="divide-y divide-border rounded-md border border-border">
        {etapas.map((e, i) => (
          <li key={e.nome} data-estado={e.estado} className="flex min-h-12 items-center gap-3 px-3 py-2 text-sm">
            <span ref={no => { sinais.current[i] = no; }}
              className={clsx('flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold',
                e.estado === 'feita' && 'bg-ouro-claro text-on-accent',
                e.estado === 'agora' && 'bg-success text-bg',
                e.estado === 'pendente' && 'border border-border text-text-muted')} aria-hidden>
              {e.estado === 'feita' ? <Check className="h-4 w-4" /> : i + 1}
            </span>
            <span className={clsx('flex-1', e.estado === 'pendente' && 'text-text-muted')}>{e.nome}</span>
            <span className="sr-only">{e.estado === 'feita' ? '(feita)' : e.estado === 'agora' ? '(em andamento)' : '(pendente)'}</span>
          </li>
        ))}
      </ol>

      <p className="text-sm text-text-muted">{TEXTOS.mantenhaTela}</p>

      <div className="pb-4">
        <Tecla variante="padrao" centro disabled={cancelando || saindo} onClick={() => setPerguntar(true)} className="w-full">
          {cancelando ? TEXTOS.cancelando : 'Cancelar'}
        </Tecla>
      </div>

      <Dialog open={perguntar} onClose={() => setPerguntar(false)} title={TEXTOS.cancelarTitulo} dismiss="critico"
        actions={<>
          <Button variant="secondary" onClick={() => setPerguntar(false)}>{TEXTOS.continuar}</Button>
          <Button variant="danger" onClick={() => { setPerguntar(false); cancelar(); }}>{TEXTOS.confirmarCancelar}</Button>
        </>}>
        <p>{pdfsFicam ? TEXTOS.cancelarTextoComPdf : TEXTOS.cancelarTexto}</p>
      </Dialog>
    </div>
  );
}
