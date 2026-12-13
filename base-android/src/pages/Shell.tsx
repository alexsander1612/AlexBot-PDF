import { useLocation, useNavigate, useOutlet } from 'react-router-dom';
import { BottomNav, Tab } from '../ui/chrome';
import { TrocaDeTela } from '../ui/movimento';
import { useSetting } from '../core/settings'; // sem efeito visual hoje (o main.tsx já carrega e aplica os ajustes); mantida para não mudar a ordem de carga

const map: Record<Tab, string> = { inicio: '/inicio', arquivos: '/arquivos', ferramentas: '/ferramentas' };
/** Rotas do Shell que pertencem a uma aba sem ter o prefixo dela. */
const extra: Record<string, Tab> = { '/favoritos': 'arquivos' };

/**
 * Moldura das abas (Início, Arquivos, Favoritos, Ferramentas).
 *
 *   invólucro              sem fundo próprio: quem aparece atrás é o fundo do app (body::before, em styles/index.css);
 *   │                      só reserva o lugar da barra (embaixo no celular, à esquerda no desktop)
 *   ├─ área das telas      coluna central de até 960 px; é AQUI que a tela da aba é desenhada
 *   └─ BottomNav           position: fixed, irmã da área das telas, FORA de qualquer camada animada
 *
 * A troca entre abas (Ritmo): a chave é `tab` (e não o caminho), então /arquivos e /favoritos são a mesma aba e
 * não animam entre si. Vem do fundo, sem lado (`ehAba`). A troca de entrada e saída das abas, com outras telas,
 * é feita pelo invólucro das rotas (src/app/Telas.tsx), que esmaece para não mover a barra.
 */
export default function Shell() {
  const loc = useLocation(); const nav = useNavigate();
  const conteudo = useOutlet();
  const [alexbot, setAlexbot, alexbotCarregou] = useSetting('apresentadorMostrar');
  const tab = extra[loc.pathname] ?? (Object.keys(map) as Tab[]).find(k => loc.pathname.startsWith(map[k])) ?? 'inicio';
  return (
    <div className="moldura-shell min-h-full pb-bottomnav md:pb-0 md:pl-20">
      {/* A barra (BottomNav) fica fora desta camada: dentro de uma camada com transform ela deixaria de ser fixa na janela. */}
      {/* No PC a barra lateral (PcBarra, global) faz o papel do trilho; o CSS de src/styles/pc.css troca a largura. */}
      <div className="moldura-conteudo mx-auto max-w-[960px]">
        <TrocaDeTela chave={tab} ehAba={() => true}>{conteudo}</TrocaDeTela>
      </div>
      <BottomNav value={tab} onChange={t => nav(map[t], { replace: true })}
        alexbot={alexbotCarregou ? { ligado: alexbot, onAlternar: () => { void setAlexbot(!alexbot).catch(() => undefined); } } : undefined} />
    </div>
  );
}
