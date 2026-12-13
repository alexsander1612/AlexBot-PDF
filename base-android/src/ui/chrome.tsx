// Moldura do app (Luna): barra de cima, barra inferior e rótulo de seção. Visual preto e dourado da Fase C
// (replica/design/fase-c-visual.md, tabela 4.2). Peças PLANAS: sem relevo, sem 3D e sem desfoque de fundo.
import clsx from 'clsx';
import { ReactNode } from 'react';
import { Home, Folder, LayoutGrid, Bot } from 'lucide-react';

/* ---------- BottomNav (vira trilho lateral no desktop) ---------- */
export type Tab = 'inicio' | 'arquivos' | 'ferramentas';
const tabs: { id: Tab; label: string; icon: ReactNode }[] = [
  { id: 'inicio', label: 'Início', icon: <Home /> },
  { id: 'arquivos', label: 'Arquivos', icon: <Folder /> },
  { id: 'ferramentas', label: 'Ferramentas', icon: <LayoutGrid /> },
];
/** Botão do AlexBot na barra: não é aba (não navega), só mostra ou esconde o apresentador. */
export interface AlexBotBotao { ligado: boolean; onAlternar: () => void }
export function BottomNav({ value, onChange, alexbot }: { value: Tab; onChange: (t: Tab) => void; alexbot?: AlexBotBotao }) {
  return (
    <nav aria-label="Navegação principal"
      className="barra-inferior fixed inset-x-0 bottom-0 z-20 flex h-bottomnav border-t border-border bg-barra pb-[env(safe-area-inset-bottom)] shadow-barra
                 md:inset-y-0 md:left-0 md:right-auto md:h-auto md:w-20 md:flex-col md:justify-start md:gap-2 md:border-r md:border-t-0 md:pt-4">
      {tabs.map(t => {
        const on = t.id === value;
        return (
          // O contorno de foco fica por dentro do botão: por fora ele seria cortado pela borda da tela.
          <button key={t.id} onClick={() => onChange(t.id)} aria-current={on ? 'page' : undefined}
            className={clsx('relative flex flex-1 flex-col items-center justify-center gap-1 text-xs transition-colors duration-fast focus-visible:[outline-offset:-4px]',
              'md:min-h-[56px] md:flex-none md:py-2',
              on ? 'font-bold text-ouro-claro' : 'text-text-muted')}>
            {/* Marca dourada da aba ativa: 3 px no topo (celular) ou na borda esquerda (trilho do desktop). Só decoração: quem diz "ativa" é o aria-current. */}
            {on && <span aria-hidden className="pointer-events-none absolute inset-x-[28%] -top-px h-[3px] rounded-b-sm bg-accent shadow-brilho-ouro md:hidden" />}
            {on && <span aria-hidden className="pointer-events-none absolute inset-y-2 left-0 hidden w-[3px] rounded-r-sm bg-accent shadow-brilho-ouro md:block" />}
            <span className="flex h-6 items-center justify-center [&>svg]:h-5 [&>svg]:w-5" aria-hidden>{t.icon}</span>
            <span>{t.label}</span>
          </button>
        );
      })}
      {alexbot && (
        <button type="button" onClick={alexbot.onAlternar} aria-pressed={alexbot.ligado}
          aria-label={alexbot.ligado ? 'AlexBot: esconder o apresentador' : 'AlexBot: mostrar o apresentador'}
          className={clsx('flex flex-1 flex-col items-center justify-center gap-1 text-xs transition-colors duration-fast focus-visible:[outline-offset:-4px]',
            'md:min-h-[56px] md:flex-none md:py-2', alexbot.ligado ? 'text-ouro-claro' : 'text-text-muted')}>
          <span className="flex h-6 items-center justify-center [&>svg]:h-5 [&>svg]:w-5" aria-hidden><Bot /></span>
          <span>AlexBot</span>
        </button>
      )}
    </nav>
  );
}

/* ---------- AppBar ---------- */
/**
 * Barra de cima. Título de texto simples (rótulo curto) sai em Chakra Petch dourada, maiúsculas só por CSS.
 * Título que é um elemento (campo de busca, contagem da seleção) segue em Atkinson: fonte de título não entra em
 * campo de formulário nem em frase.
 * Fundo opaco (`bg` + degradê do topo): a barra é fixa no alto e o conteúdo rola por baixo dela.
 */
export function AppBar({ title, leading, actions }: { title: ReactNode; leading?: ReactNode; actions?: ReactNode }) {
  const rotulo = typeof title === 'string';
  return (
    <header className="sticky top-0 z-10 flex h-appbar items-center gap-1 border-b border-border bg-bg bg-g-topo px-1 pt-[env(safe-area-inset-top)]">
      {leading ?? <span className="w-3" />}
      <h1 className={clsx('min-w-0 flex-1 truncate', rotulo ? 'font-hud text-hud-md uppercase text-ouro-claro' : 'text-xl tracking-[-0.01em]')}>{title}</h1>
      <div className="flex items-center">{actions}</div>
    </header>
  );
}

/* ---------- Secao ---------- */
/**
 * Rótulo de seção: Chakra Petch 12 px apagada, maiúsculas por CSS, com um filete que some à direita.
 * É um título de verdade (`h2` por padrão). Use só com rótulo curto.
 */
export function Secao({ children, id, className, nivel = 2 }: { children: ReactNode; id?: string; className?: string; nivel?: 2 | 3 }) {
  const Titulo = nivel === 3 ? 'h3' : 'h2';
  return (
    <Titulo id={id} className={clsx("flex items-center gap-2.5 font-hud text-hud-xs uppercase text-text-muted after:h-px after:min-w-4 after:flex-1 after:bg-gradient-to-r after:from-border after:to-transparent after:content-['']", className)}>
      {children}
    </Titulo>
  );
}
