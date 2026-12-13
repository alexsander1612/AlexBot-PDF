/**
 * Troca de tela entre as rotas do app (Ritmo, Fase C onda 2). Envolve as rotas de main.tsx com TrocaDeTela.
 *
 * Uso (em src/main.tsx, no lugar do <Suspense><Routes>…</Routes></Suspense>): ver o trecho no relatório do Ritmo.
 * O filho é uma função que recebe a localização e devolve as rotas com `<Routes location={loc}>`: assim a tela que
 * sai continua mostrando a rota antiga enquanto recua, e o estado (a rota) já é o novo desde o primeiro quadro.
 *
 * Abas: entrar ou sair delas é esmaecer (ver `modoDaTelaNoApp`); a troca entre abas acontece dentro do Shell.
 * O botão voltar do Android e o histórico (idx do React Router) não mudam: este componente só mostra a troca.
 */
import type { ReactNode } from 'react';
import { useLocation, type Location } from 'react-router-dom';
import { CHAVE_ABAS, TrocaDeTela, chaveDaTela, modoDaTelaNoApp } from '../ui/movimento';

/** Caminhos das abas da barra inferior (as que vivem dentro do Shell). */
export const ROTAS_DE_ABA = ['/inicio', '/arquivos', '/favoritos', '/ferramentas'] as const;

export default function Telas({ children }: { children: (localizacao: Location) => ReactNode }) {
  const local = useLocation();
  return (
    <TrocaDeTela chave={chaveDaTela(local.pathname, ROTAS_DE_ABA, CHAVE_ABAS)} ehAba={k => k === CHAVE_ABAS} modo={modoDaTelaNoApp}>
      {children(local)}
    </TrocaDeTela>
  );
}
