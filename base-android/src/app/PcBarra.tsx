/**
 * Barra lateral do PC (Electron): marca com o orbe pequeno animado, Início, Arquivos, Favoritos, Ferramentas,
 * Procurar PDFs, AlexBot (acima de Configurações) e a engrenagem de Configurações.
 *
 * Camada GLOBAL, fora das rotas (como o AlexBot): aparece também em Configurações e Sobre. No celular não desenha nada.
 * O CSS fica em src/styles/pc.css e só vale com html[data-plataforma="pc"] e janela de 768 px ou mais.
 * Por que replace nas abas: é o mesmo histórico da barra de baixo do celular (src/pages/Shell.tsx).
 */
import { useLocation, useNavigate } from 'react-router-dom';
import { Bot, Folder, Home, LayoutGrid, ScanSearch, Settings, Star } from 'lucide-react';
import { useSetting } from '../core/settings';
import { modoPC } from '../ui/plataforma';

/** Evento que pede ao AlexBot para explicar a tela atual (ouvido por ApresentadorGlobal). */
export const EVENTO_EXPLICAR_ALEXBOT = 'pdfpc:alexbot-explicar';

const ITENS = [
  { rota: '/inicio', rotulo: 'Início', Icone: Home },
  { rota: '/arquivos', rotulo: 'Arquivos', Icone: Folder },
  { rota: '/favoritos', rotulo: 'Favoritos', Icone: Star },
  { rota: '/ferramentas', rotulo: 'Ferramentas', Icone: LayoutGrid },
  // Procurar PDFs: entre Ferramentas e o AlexBot (pedido do Ale, 12/12/2026).
  { rota: '/procurar', rotulo: 'Procurar PDFs', Icone: ScanSearch },
] as const;

/** No celular não monta nada (nem lê os ajustes). */
export default function PcBarra() {
  if (!modoPC()) return null;
  return <BarraDoPc />;
}

function BarraDoPc() {
  const loc = useLocation();
  const nav = useNavigate();
  const [mostrar, setMostrar] = useSetting('apresentadorMostrar');

  // A aba ativa: a rota exata ou uma sub-rota (ex.: /ferramentas/:tool). Configurações tem a sua.
  const ativa = ITENS.find(i => loc.pathname === i.rota || loc.pathname.startsWith(`${i.rota}/`))?.rota
    ?? (loc.pathname === '/config' ? '/config' : null);

  // Liga o AlexBot se estiver escondido (o ApresentadorGlobal abre o balão ao ligar); se já está, pede a explicação.
  const alexbot = () => {
    if (!mostrar) { void setMostrar(true).catch(() => undefined); return; }
    window.dispatchEvent(new Event(EVENTO_EXPLICAR_ALEXBOT));
  };

  return (
    <nav className="pc-barra" aria-label="Navegação principal">
      <div className="pc-marca">
        <span className="pc-medalha" aria-hidden="true" />
        <span className="pc-marca-texto font-hud text-ouro-claro">PDF PC</span>
      </div>
      {ITENS.map(({ rota, rotulo, Icone }) => (
        <button key={rota} type="button" className="pc-item" title={rotulo}
          aria-current={ativa === rota ? 'page' : undefined} onClick={() => nav(rota, { replace: true })}>
          <Icone className="pc-ic" aria-hidden="true" />
          <span className="pc-rotulo">{rotulo}</span>
        </button>
      ))}
      <div className="pc-espaco" />
      <button type="button" className="pc-item" title="AlexBot"
        aria-pressed={!!mostrar} aria-label={mostrar ? 'AlexBot: explicar esta tela' : 'AlexBot: mostrar o apresentador'}
        onClick={alexbot}>
        <Bot className="pc-ic" aria-hidden="true" />
        <span className="pc-rotulo">AlexBot</span>
      </button>
      <button type="button" className="pc-item" title="Configurações"
        aria-current={ativa === '/config' ? 'page' : undefined} onClick={() => nav('/config')}>
        <Settings className="pc-ic" aria-hidden="true" />
        <span className="pc-rotulo">Configurações</span>
      </button>
    </nav>
  );
}
