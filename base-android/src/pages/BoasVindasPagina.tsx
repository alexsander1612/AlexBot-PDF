/**
 * Boas-vindas (rota /boas-vindas, fora do Shell): o AlexBot explica o cuidado de não deixar documentos na internet e
 * por que este aplicativo é mais seguro por não usar a rede. Abre sozinha ao iniciar o app, a menos que a pessoa a
 * desligue aqui mesmo; volta a qualquer momento pelo botão do menu superior do Início (e o interruptor reabilita).
 * Só tokens; 48 px de toque; 360 e 1440 px; sem links externos (o app não tem rede).
 */
import { ArrowLeft, CloudOff, ShieldAlert, ShieldCheck, UserCheck } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useSetting } from '../core/settings';
import { AppBar } from '../ui/chrome';
import FalaAlexBot from '../ui/apresentador/FalaAlexBot';
import { AVISO_REATIVADA, CUIDADOS, FALA_BOASVINDAS, GARANTIAS, ROTULO_NAO_MOSTRAR, SEUS_CUIDADOS, TITULO_BOASVINDAS, type Topico } from '../ui/apresentador/boasvindas';
import { Button, IconButton, Switch } from '../ui/primitives';
import { Linhas, Painel } from '../ui/relevo';

function Bloco({ icone, titulo, itens, className = 'mt-6' }: { icone: ReactNode; titulo: string; itens: Topico[]; className?: string }) {
  return (
    <section aria-labelledby={`bv-${titulo}`} className={className}>
      <h2 id={`bv-${titulo}`} className="mb-2 flex items-center gap-2 font-hud text-hud-md uppercase text-ouro-claro">
        <span className="[&>svg]:h-5 [&>svg]:w-5" aria-hidden>{icone}</span>{titulo}
      </h2>
      <ul className="flex flex-col gap-3">
        {itens.map(t => (
          <Painel como="li" key={t.titulo}><Linhas titulo={t.titulo} legenda={t.texto} /></Painel>
        ))}
      </ul>
    </section>
  );
}

export default function BoasVindasPagina() {
  const nav = useNavigate();
  const { state } = useLocation();
  const [ocultar, setOcultar, carregou] = useSetting('boasVindasOcultar');
  const aoIniciar = (state as { aoIniciar?: boolean } | null)?.aoIniciar === true;
  // Aberta pelo botão do menu superior: isso reativa as boas-vindas (o interruptor volta a "desligado").
  const [reativada, setReativada] = useState(false);
  useEffect(() => {
    if (aoIniciar || !carregou || !ocultar) return;
    setReativada(true);
    void setOcultar(false).catch(() => undefined);
  }, [aoIniciar, carregou]); // eslint-disable-line react-hooks/exhaustive-deps
  const seguir = () => (aoIniciar || window.history.length <= 1 ? nav('/inicio', { replace: true }) : nav(-1));

  return (
    <div className="min-h-full bg-surface md:bg-bg">
      <AppBar title={TITULO_BOASVINDAS}
        leading={aoIniciar ? undefined : <IconButton label="Voltar" onClick={seguir}><ArrowLeft className="h-5 w-5" /></IconButton>} />
      {/* No PC: duas colunas (fala e "por que é mais seguro" à esquerda; o resto e o botão à direita), por src/styles/pc.css.
          A ordem do texto é a mesma do celular (é a que o leitor de tela segue). */}
      <main className="bv-principal mx-auto max-w-[720px] px-4 pb-[max(env(safe-area-inset-bottom),24px)]">
        <div className="bv-colunas">
          {/* A classe bv-fala é a que a grade do PC usa (pc.css): fica escrita aqui, na página. */}
          <FalaAlexBot nomeRegiao="O AlexBot dá as boas-vindas" texto={FALA_BOASVINDAS} classe="bv-fala flex items-end gap-2 pt-4" />

          <Bloco className="bv-cuidados mt-6" icone={<ShieldAlert />} titulo="O cuidado com seus documentos" itens={CUIDADOS} />
          <Bloco className="bv-garantias mt-6" icone={<CloudOff />} titulo="Por que este app é mais seguro" itens={GARANTIAS} />
          <Bloco className="bv-seus mt-6" icone={<UserCheck />} titulo="O que continua com você" itens={SEUS_CUIDADOS} />

          <div className="bv-acoes">
            <div className="mt-6 flex items-center gap-3 rounded-md border border-border bg-surface-2 px-4 py-2">
              <ShieldCheck className="h-5 w-5 flex-none text-fita" aria-hidden />
              <span id="bv-nao-mostrar" className="min-w-0 flex-1 text-base">{ROTULO_NAO_MOSTRAR}</span>
              <Switch checked={ocultar} onChange={v => { void setOcultar(v).catch(() => undefined); }} label={ROTULO_NAO_MOSTRAR} />
            </div>
            {reativada && <p role="status" className="mt-2 text-sm text-ouro-claro">{AVISO_REATIVADA}</p>}
            <p className="mt-2 text-sm text-text-muted">
              {ocultar ? 'Esta tela não vai mais abrir sozinha. Para reativar, clique em “Boas-vindas” no topo do Início.'
                : 'Esta tela abre sempre que você inicia o aplicativo. Ligue o interruptor para ela não aparecer mais.'}
            </p>

            <div className="mt-4">
              <Button onClick={seguir} className="w-full">{aoIniciar ? 'Entendi, começar' : 'Entendi'}</Button>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
