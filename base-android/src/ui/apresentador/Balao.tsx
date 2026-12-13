/**
 * AlexBot: o balão com a dica. O texto aparece letra por letra (a boca fala: `onDigitando`); com "Reduzir animações"
 * aparece inteiro de uma vez. Uma região `aria-live` recebe o texto COMPLETO; o texto animado fica `aria-hidden`.
 * O botão Fechar tem 48 px de toque. Com voz ligada, fala a dica pelo TTS do PC.
 */
import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useReduzirAnimacoes } from '../movimento/reduzir.ts';
import { DIGITACAO_MS, textoAte, totalDeCaracteres } from './regras.ts';
import { calarAlexBot, falarComAlexBot } from './voz.ts';

interface Props {
  texto: string;
  /** Voz ligada em Ajustes: fala o texto. */
  falar: boolean;
  onFechar: () => void;
  /** Avisa o personagem quando a digitação começa e termina (ele fala enquanto digita). */
  onDigitando: (digitando: boolean) => void;
  /** No PC o X fica acima da cabeça do personagem (ApresentadorGlobal), e não dentro do balão. Padrão: dentro. */
  fecharNoBalao?: boolean;
}

export default function Balao({ texto, falar, onFechar, onDigitando, fecharNoBalao = true }: Props) {
  const reduz = useReduzirAnimacoes();
  const total = totalDeCaracteres(texto);
  const [n, setN] = useState(reduz ? total : 0);
  const [anunciado, setAnunciado] = useState('');
  const aoDigitar = useRef(onDigitando);
  aoDigitar.current = onDigitando;

  // Digitação: uma letra por vez; com Reduzir animações, tudo de uma vez.
  useEffect(() => {
    if (reduz) { setN(total); aoDigitar.current(false); return; }
    setN(0);
    aoDigitar.current(true);
    let i = 0;
    const id = window.setInterval(() => {
      i += 1;
      setN(i);
      if (i >= total) { window.clearInterval(id); aoDigitar.current(false); }
    }, DIGITACAO_MS);
    return () => { window.clearInterval(id); aoDigitar.current(false); };
  }, [texto, reduz, total]);

  // A região viva existe antes do texto: o leitor de tela anuncia a mudança.
  useEffect(() => { setAnunciado(texto); }, [texto]);

  // Voz: fala a dica inteira quando aparece; para ao sair.
  useEffect(() => {
    if (!falar) return;
    void falarComAlexBot(texto);
    return () => { calarAlexBot(); };
  }, [texto, falar]);

  return (
    <div className={`pointer-events-auto relative max-h-[45vh] w-[min(15rem,calc(100vw-7.5rem))] overflow-y-auto rounded-[14px] rounded-br-sm border border-border bg-surface-2 py-2 text-sm leading-snug text-text shadow-card ${fecharNoBalao ? 'pl-3 pr-12' : 'px-3'}`}>
      {fecharNoBalao && (
        <button type="button" onClick={onFechar} aria-label="Fechar o AlexBot"
          className="absolute right-0 top-0 flex h-12 w-12 items-center justify-center rounded-md text-text-muted focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-[-4px] focus-visible:outline-foco">
          <X className="h-5 w-5" aria-hidden />
        </button>
      )}
      <span className="block pb-0.5 text-xs font-bold uppercase tracking-widest text-ouro-claro" aria-hidden>AlexBot</span>
      <div aria-live="polite" className="sr-only">{anunciado}</div>
      <p aria-hidden="true" className="min-h-[2.6em] whitespace-pre-wrap break-words">{textoAte(texto, n)}</p>
      <span aria-hidden className="absolute -right-[7px] bottom-3 h-3 w-3 rotate-45 border-b border-r border-border bg-surface-2" />
    </div>
  );
}
