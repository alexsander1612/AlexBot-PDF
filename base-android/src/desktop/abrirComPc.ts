/**
 * "Abrir com" e arquivos iniciais do PDF PC (Electron). Só age com a ponte do Windows (window.pdfpc).
 * Quem chama: OpenWithListener.tsx, ao montar (uma vez). Quando o Windows entrega um arquivo (clique com o botão
 * direito, "Abrir com" ou segunda instância), a fila chega pelo aviso aoAbrirCom e é tratada aqui.
 *   - PDF: entra na lista pelo pickFiles do core (a fila entra no lugar da janela) e abre no visualizador (/ver/:id).
 *   - Outro formato: vai para "Outro formato em PDF" (ROTA_PARA_PDF) com o arquivo já no input; a conversão só
 *     começa quando a pessoa toca em Converter (ela confirma o que vai sair).
 */
import { ROTA_PARA_PDF } from '../tools/convert/rotas';
import { ApiPdfPc, ArquivoAberto, arquivosDaPonte, entregarArquivos, ehPdfPcDesktop, ponteOuWeb, prepararProximoSeletor } from './ponte';

// Rota da tela inicial (boas-vindas). Enquanto a tela estiver nela, a abertura espera.
const ROTA_BOAS_VINDAS = '#/boas-vindas';
const PAUSA_BOAS_VINDAS_MS = 500;        // intervalo ao esperar a tela de boas-vindas sair
const TENTATIVAS_BOAS_VINDAS = 1200;     // 1200 x 500 ms = até 10 minutos (teto de segurança)
const PAUSA_ESTAVEL_MS = 1500;           // a rota precisa ficar parada este tempo
const TENTATIVAS_ESTAVEL = 10;           // quantas vezes conferir antes de desistir de esperar
const TENTATIVAS_INPUT = 50;             // espera pelo input de arquivo da tela de conversão
const PAUSA_INPUT_MS = 100;              // intervalo entre as tentativas do input (50 x 100 ms = 5 s)

/** Arquivo é PDF pela extensão (sem diferenciar maiúsculas). */
const ehPdf = (nome: string): boolean => /\.pdf$/i.test(nome);

/** Espera `ms` milissegundos. Usada pelas esperas abaixo. */
const pausa = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * Espera a tela inicial (boas-vindas) sair e a rota ficar parada por um tempo. Faz: confere o hash a cada pausa; se a
 * rota não mudar durante a pausa e não for mais a de boas-vindas, devolve. Sem isso, um redirecionamento que chega
 * depois da navegação do "Abrir com" desfaz a abertura (visto no teste de DOCX em 11/12/2026).
 */
async function aguardarTelaEstavel(): Promise<void> {
  for (let i = 0; i < TENTATIVAS_BOAS_VINDAS && location.hash.startsWith(ROTA_BOAS_VINDAS); i++) await pausa(PAUSA_BOAS_VINDAS_MS);
  for (let i = 0; i < TENTATIVAS_ESTAVEL; i++) {
    const antes = location.hash;
    await pausa(PAUSA_ESTAVEL_MS);
    if (location.hash === antes && !antes.startsWith(ROTA_BOAS_VINDAS)) return;
  }
}

/**
 * Espera a tela de conversão montar o input de arquivo e entrega os arquivos a ele. Faz: procura o input a cada
 * intervalo; ao achar, entrega e devolve true. Se o input não aparecer no prazo, devolve false.
 */
async function entregarQuandoPronto(arquivos: File[]): Promise<boolean> {
  for (let i = 0; i < TENTATIVAS_INPUT; i++) {
    const input = document.querySelector<HTMLInputElement>('input[type=file]');
    if (input) { entregarArquivos(input, arquivos); return true; }
    await pausa(PAUSA_INPUT_MS);
  }
  return false;
}

/**
 * Liga o "Abrir com" e pega o que já chegou (arquivos iniciais). Devolve a função que desliga.
 * Faz: trata a fila agora e a cada aviso aoAbrirCom. Sem a ponte do Windows, não faz nada e devolve uma função vazia.
 * `ponte` é injetável para teste; no app, é a ponte do Windows (ou o substituto web).
 */
export function iniciarAbrirComPc(navegar: (rota: string) => void, ponte: ApiPdfPc = ponteOuWeb()): () => void {
  if (!ehPdfPcDesktop()) return () => {};
  let ativo = true;

  // Trata uma fila: lê os arquivos pelo id, separa PDF de outros formatos e leva cada um para o lugar certo.
  // Se der erro, registra um aviso no console (sem caminho) em vez de deixar a Promise falhar sem registro.
  const tratar = async (): Promise<void> => {
    try {
      const lista: ArquivoAberto[] = await ponte.arquivosIniciais();
      if (lista.length === 0) return;
      const arquivos = await arquivosDaPonte(ponte, lista);
      if (arquivos.length === 0) return;
      if (arquivos.every((f) => ehPdf(f.name))) {
        prepararProximoSeletor(arquivos);
        // Carregado só aqui (import dinâmico): o módulo de arquivos puxa o Capacitor e o banco, e o teste em Node
        // precisa carregar este arquivo sem eles. Não muda o app: o módulo já vem no mesmo bundle.
        const { pickFiles } = await import('../core/files');
        const linhas = await pickFiles(); // o clique do pickFiles recebe a fila, sem janela
        await aguardarTelaEstavel();
        if (ativo && linhas[0]) navegar(`/ver/${linhas[0].id}`);
        return;
      }
      await aguardarTelaEstavel();
      navegar(ROTA_PARA_PDF);
      const entregue = await entregarQuandoPronto(arquivos);
      if (!entregue) console.warn('[pdfpc] a tela de conversão não ficou pronta para receber os arquivos');
    } catch (erro) {
      console.warn('[pdfpc] o "Abrir com" não foi concluído:', (erro as Error)?.message ?? 'erro desconhecido');
    }
  };

  // O aviso de "Abrir com" chama tratar de novo; a função devolvida tira o ouvinte e para a abertura.
  const cancelarAviso = ponte.aoAbrirCom(() => { void tratar(); });
  void tratar();
  return () => { ativo = false; cancelarAviso(); };
}
