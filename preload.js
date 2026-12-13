'use strict';
/**
 * Preload do PDF PC (Electron). Roda antes da página, com acesso ao ipcRenderer, e expõe só window.pdfpc
 * (onze funções) pelo contextBridge. A página (o app em base-android) não tem require, ipcRenderer nem caminho de
 * arquivo: recebe ids opacos e bytes lidos pelo processo principal (main.js), que confere tudo.
 * Quem carrega: o Electron, pela opção preload da janela (criarJanela no main.js).
 */
const { contextBridge, ipcRenderer } = require('electron');

// Canal de aviso: liga um ouvinte e devolve a função que o tira. Se quem chama não passou função, devolve uma função vazia.
function ouvirCanal(canal, chamar, transformar = () => undefined) {
  if (typeof chamar !== 'function') return () => {};
  const ouvinte = (_evento, dados) => chamar(transformar(dados));
  ipcRenderer.on(canal, ouvinte);
  return () => ipcRenderer.removeListener(canal, ouvinte);
}

// Texto vindo do principal ou vazio: a página nunca recebe tipo inesperado.
const textoOuVazio = (valor) => (typeof valor === 'string' ? valor : '');

// Número vindo do principal ou zero: contador nunca chega à página como outro tipo.
const numeroOuZero = (valor) => (Number.isFinite(valor) ? valor : 0);

contextBridge.exposeInMainWorld('pdfpc', {
  // Chamadas (pedido e resposta): cada uma vira um pdfpc:* no main.js, que confere o remetente antes de responder.
  versao: () => ipcRenderer.invoke('pdfpc:versao'),
  abrirArquivos: () => ipcRenderer.invoke('pdfpc:abrir-arquivos'),
  arquivosIniciais: () => ipcRenderer.invoke('pdfpc:arquivos-iniciais'),
  lerArquivo: (id) => ipcRenderer.invoke('pdfpc:ler-arquivo', id),

  // "Abrir com": o aviso não leva dados; a página chama arquivosIniciais() para pegar a fila.
  aoAbrirCom: (chamar) => ouvirCanal('pdfpc:abrir-com', () => chamar()),

  // Arquivo salvo pelo app: mostrar no Explorer ou abrir com o programa padrão, sempre pelo id (nunca por caminho).
  mostrarNaPasta: (id) => ipcRenderer.invoke('pdfpc:mostrar-na-pasta', id),
  abrir: (id) => ipcRenderer.invoke('pdfpc:abrir-salvo', id),

  // Escaneamento de PDFs do PC (só nomes; o principal faz e devolve id, nome, pasta, tamanho e data).
  // escanearPdfs espera a lista inteira; aoProgressoEscaneamento avisa o andamento; cancelarEscaneamento pede parada.
  escanearPdfs: () => ipcRenderer.invoke('pdfpc:escanear'),
  aoProgressoEscaneamento: (chamar) => ouvirCanal('pdfpc:escanear-progresso', chamar, (dados) => ({
    pastasVistas: numeroOuZero(dados?.pastasVistas),
    pdfsAchados: numeroOuZero(dados?.pdfsAchados),
    local: textoOuVazio(dados?.local),
  })),
  cancelarEscaneamento: () => { ipcRenderer.send('pdfpc:escanear-cancelar'); },

  // Download terminado: a página recebe só id (vazio se não foi concluído), nome sugerido e estado.
  aoSalvar: (chamar) => ouvirCanal('pdfpc:salvo', chamar, (dados) => ({
    id: textoOuVazio(dados?.id),
    nome: textoOuVazio(dados?.nome),
    estado: textoOuVazio(dados?.estado),
  })),
});
