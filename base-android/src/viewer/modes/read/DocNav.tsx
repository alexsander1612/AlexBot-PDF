import { MessageSquareText, PenTool, Layers, Share2, Headphones } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { ViewerCtx } from '../../types';
import { share as shareFile } from '../../../core/files';
import { modoPC } from '../../../ui/plataforma.ts';
import { FALHA_SALVAR_COPIA_LEITOR, ROTULO_SALVAR_COPIA } from '../../../desktop/textos';
import TtsBar from '../../tts/TtsBar';
import { startReading } from '../../tts/store';
import TtsNotice from '../../tts/TtsNotice';
import { getSetting, setSetting } from '../../../core/settings';

/** Barra inferior do modo leitura: ouvir (leitura em voz, D18), atalhos para os outros modos e ferramentas. */
export default function DocNav({ ctx }: { ctx: ViewerCtx }) {
  const nav = useNavigate();
  const organize = () => {
    // anotações e operações de páginas nunca vão na mesma gravação
    if (ctx.ops.length) { ctx.toast('Salve as alterações antes de organizar as páginas.'); return; }
    nav(`/ferramentas/organizar/${ctx.doc.id}`);
  };
  // Compartilhar (Android) ou Salvar uma cópia (PC): o mesmo share do core. Erro vira aviso com o motivo.
  const share = async () => {
    try { await shareFile(ctx.doc); } catch (e) { ctx.toast(`${modoPC() ? FALHA_SALVAR_COPIA_LEITOR : 'Não foi possível compartilhar'}: ${(e as Error).message}`, 'error'); }
  };
  const [notice, setNotice] = useState(false);
  const read = () => {
    startReading(ctx).catch(() => ctx.toast('Não foi possível iniciar a leitura em voz.', 'error'));
  };
  // A-07: na primeira vez, explica que o texto vai para o motor de voz do celular antes de ler
  const listen = () => {
    getSetting('ttsNoticeSeen')
      .then(seen => { if (seen) read(); else setNotice(true); })
      .catch(() => setNotice(true));
  };
  const acceptNotice = () => {
    setNotice(false);
    setSetting('ttsNoticeSeen', true).catch(() => undefined);   // se não gravar, o aviso só aparece de novo
    read();
  };
  // G83: 5 itens em 360 px = 72 px cada. Rótulo de UMA palavra no celular (Material: barra inferior com rótulos
  // curtos); o nome completo aparece a partir da largura sm. O-3 (WCAG 2.5.3): o nome acessível COMEÇA pelo rótulo
  // que se vê no celular, para quem usa comando de voz ("tocar em Enviar").
  const items = [
    { l: 'Ouvir', i: <Headphones />, f: listen },
    { l: 'Comentar', i: <MessageSquareText />, f: () => ctx.setMode('comment') },
    { l: 'Preencher e assinar', s: 'Assinar', a: 'Assinar (preencher e assinar)', i: <PenTool />, f: () => ctx.setMode('fillsign') },
    { l: 'Organizar', i: <Layers />, f: organize },
    // Compartilhar no Android; no PC, "Salvar uma cópia" (o mesmo share do core, que no PC vira o download "Salvar como").
    modoPC()
      ? { l: ROTULO_SALVAR_COPIA, s: 'Salvar', a: ROTULO_SALVAR_COPIA, i: <Share2 />, f: share }
      : { l: 'Compartilhar', s: 'Enviar', a: 'Enviar (compartilhar)', i: <Share2 />, f: share },
  ];
  return (
    <nav aria-label="Ferramentas do documento" className="flex justify-around bg-bg pb-[env(safe-area-inset-bottom)]">
      <TtsBar ctx={ctx} />
      <TtsNotice open={notice} onAccept={acceptNotice} onCancel={() => setNotice(false)} />
      {items.map(b => (
        <button key={b.l} type="button" aria-label={b.a ?? b.l} onClick={b.f}
          className="flex h-bottomnav min-w-0 flex-1 flex-col items-center justify-center gap-1 px-0.5 text-text-muted [&>svg]:h-5 [&>svg]:w-5 [&>svg]:shrink-0">
          {b.i}
          <span aria-hidden className="max-w-full truncate whitespace-nowrap text-xs sm:hidden">{b.s ?? b.l}</span>
          <span aria-hidden className="hidden max-w-full truncate whitespace-nowrap text-xs sm:inline">{b.l}</span>
        </button>
      ))}
    </nav>
  );
}
