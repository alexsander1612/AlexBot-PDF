/**
 * OCR 100% local das conversões (C03, Íris). API pública do pacote `ocr/`.
 *
 *   const motor = criarMotorOcr();
 *   const pagina = await motor.reconhecer(imageDataOuCanvasOuBlobPng, { dpi: 200, progresso, sinal });
 *   const itens = paraItens(pagina);      // ItemTexto[] em pontos, com confiança
 *   motor.encerrar();                      // SEMPRE, no fim do trabalho (libera ~150 MB)
 */
export { criarMotorOcr, capturarWorker } from './motor.ts';
export type { MotorOcr, ImagemOcr, OpcoesDaPagina, ProgressoOcr, AmbienteOcr, BibliotecaTesseract, WorkerTesseract } from './motor.ts';
export { deTesseract, paraItens, tamanhoEmPontos, LIMIAR_CONFIANCA, FONTE_OCR } from './paraItens.ts';
export type { PaginaOcr, LinhaOcr, PalavraOcr, CaixaPx, ItemTextoOcr, PaginaTess } from './paraItens.ts';
export { precisaDeOcr, contarCaracteres, coberturaDaMaiorImagem, coberturaDoConteudo, MIN_CARACTERES_COM_TEXTO, MIN_COBERTURA_DA_IMAGEM, MIN_COBERTURA_DA_PAGINA } from './detectar.ts';
export type { PaginaParaDetectar } from './detectar.ts';
export { montarOpcoes, conferirOpcoes, ARQUIVOS_OCR, CAMINHOS_OCR, NUCLEOS_OCR, IDIOMAS_OCR, OEM_SO_LSTM } from './opcoes.ts';
export type { OpcoesWorkerOcr, ChamadaCreateWorker } from './opcoes.ts';
export { LIMITES_OCR, limiteDaPagina, comLimite } from './tempo.ts';
export { ErroOcr, FRASES_OCR, comoErroOcr } from './erros.ts';
export type { CodigoErroOcr } from './erros.ts';
export { lerCabecalho, conferirDimensoes } from './imagem.ts';
/** Etapa de OCR do orquestrador (C10): implementa o EtapaOcr do contrato. */
export { criarEtapaOcr } from './etapa.ts';
