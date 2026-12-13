import React, { lazy, Suspense } from 'react';
import ReactDOM from 'react-dom/client';
import { HashRouter, Routes, Route, Navigate } from 'react-router-dom';
import './styles/index.css';
import { iniciarReduzirAnimacoes } from './core/settings';
import Shell from './pages/Shell';
import Telas from './app/Telas';
import OpenWithListener from './app/OpenWithListener';
import { GlobalToast, showToast } from './app/toast';
import ApresentadorGlobal from './app/ApresentadorGlobal';
import PcBarra from './app/PcBarra';
import { aplicarModoPC } from './ui/plataforma';
import AbrirBoasVindas from './app/AbrirBoasVindas';
import { runStartupTasks } from './app/startup';
import { configurarGravador } from './core/convert';
import { aparelho, ehSemAplicativo } from './core/files/converted';
import { registrarPdfGravado } from './core/files';
import { configurarPonteConversao, resultadoDeAbrir } from './tools/convert/ponte';
import { ehPdfPcDesktop, instalarSeletorDaJanela, ligarAvisoDeRecusa, ponteOuWeb } from './desktop/ponte';
import { acompanharSalvosPc, ligarConvertidosPc } from './desktop/convertidosPc';

const HomePage = lazy(() => import('./pages/HomePage'));
const FilesPage = lazy(() => import('./pages/FilesPage'));
const ViewerPage = lazy(() => import('./pages/ViewerPage'));
const DesignPage = lazy(() => import('./pages/DesignPage'));
const ToolsPage = lazy(() => import('./tools/ToolsPage'));
const ToolRoute = lazy(() => import('./tools/ToolRoute'));
const SettingsPage = lazy(() => import('./settings/SettingsPage'));
const SobrePagina = lazy(() => import('./pages/SobrePagina'));
const BoasVindasPagina = lazy(() => import('./pages/BoasVindasPagina'));
// Procurar PDFs: só existe no PC (a própria tela manda o Android de volta para Arquivos).
const ProcurarPage = lazy(() => import('./pages/procurar/ProcurarPage'));

// Modo PC (Electron): marca o <html> antes de qualquer tela, para o CSS e a regra de movimento já saberem.
aplicarModoPC();
// Só tema escuro (D118): a classe `dark` é fixa no index.html. Aqui só entra a preferência "Reduzir animações" (D119).
void iniciarReduzirAnimacoes();
// Conversões (Fase C): liga o gravador do PC; PDFs de saída entram na lista do app.
configurarGravador(aparelho().gravador({ registrarPdf: registrarPdfGravado }));
configurarPonteConversao({
  abrirConvertido: async a => { try { await aparelho().abrir(a.caminho); return 'aberto'; } catch (e) { return ehSemAplicativo(e) ? 'sem-aplicativo' : resultadoDeAbrir(e); } },
  compartilharConvertidos: async lista => { try { for (const a of lista) await aparelho().compartilhar(a.caminho, a.nome, a.mime); return 'ok'; } catch { return 'falhou'; } },
  telaAcesa: ligada => { void aparelho().telaAcesa(ligada).catch(() => undefined); },
});

// PDF PC (Electron): bloco que só roda com a ponte do Windows. Faz: troca os seletores de arquivo pela janela do Windows,
// liga os avisos de recusa (toast), e liga Abrir/Mostrar na pasta da conversão e os downloads salvos pelo principal.
// No Android e no navegador, o if é falso e nada disso roda.
if (ehPdfPcDesktop()) {
  instalarSeletorDaJanela(ponteOuWeb());
  // Arquivo recusado aparece como aviso na tela (toast), com o nome e o motivo. Nunca some em silêncio.
  ligarAvisoDeRecusa(texto => showToast({ text: texto, tone: 'error' }));
  // Abrir e Mostrar na pasta do convertido, e os downloads salvos pelo principal (Salvar uma cópia, conversões).
  ligarConvertidosPc();
  acompanharSalvosPc();
}

const Loading = () => <div className="min-h-full bg-bg" aria-busy="true" />;

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <HashRouter>
      <OpenWithListener />
      <GlobalToast />
      <AbrirBoasVindas />
      <ApresentadorGlobal />
      <PcBarra />
      <Telas>{loc => (
      <Suspense fallback={<Loading />}>
        <Routes location={loc}>
          <Route element={<Shell />}>
            <Route path="/inicio" element={<HomePage />} />
            <Route path="/arquivos" element={<FilesPage />} />
            <Route path="/favoritos" element={<FilesPage onlyFavorites />} />
            <Route path="/ferramentas" element={<ToolsPage />} />
          </Route>
          <Route path="/ferramentas/:tool/:id?" element={<ToolRoute />} />
          <Route path="/procurar" element={<ProcurarPage />} />
          <Route path="/config" element={<SettingsPage />} />
          <Route path="/sobre" element={<SobrePagina />} />
          <Route path="/boas-vindas" element={<BoasVindasPagina />} />
          <Route path="/ver/:id" element={<ViewerPage />} />
          <Route path="/design" element={<DesignPage />} />
          <Route path="*" element={<Navigate to="/arquivos" replace />} />
        </Routes>
      </Suspense>
      )}</Telas>
    </HashRouter>
  </React.StrictMode>
);
runStartupTasks();
