// Tipos do bundle de navegador do tesseract.js (parecer do Elo, 4.1): importamos o arquivo pronto, que só exporta
// `default`, e não a entrada CommonJS do pacote (que levaria o package.json inteiro, com mais URLs, para o bundle).
declare module 'tesseract.js/dist/tesseract.esm.min.js' {
  const Tesseract: { createWorker: (...args: unknown[]) => Promise<unknown> };
  export default Tesseract;
}
