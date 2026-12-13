/**
 * Opções OBRIGATÓRIAS do tesseract.js 7 (C03, Íris; parecer do Elo, seção 4.1; decisão D121).
 * Ponto ÚNICO onde o worker do OCR é configurado. Tudo local: nada vem de CDN, nada vai para o IndexedDB.
 * Puro: roda no node (tests/convert-ocr.test.ts falha se alguma opção obrigatória faltar ou apontar para fora).
 *
 * Sem estas opções a biblioteca monta endereços de CDN para o worker, o núcleo e os dados (E-C1).
 * Os caminhos abaixo são RELATIVOS à pasta do app (public/vendor/, copiados por scripts/copy-assets.mjs);
 * viram URL absoluta em tempo de execução, sobre o endereço do próprio app. Não existe URL literal neste arquivo.
 */
import { ErroOcr } from './erros.ts';

/** Idiomas embarcados (dados 4.0.0_best_int). A ordem importa: o primeiro é o principal. */
export const IDIOMAS_OCR = ['por', 'eng'] as const;
/** OEM 1 = só LSTM. Os núcleos e dados do motor antigo não são embarcados. */
export const OEM_SO_LSTM = 1;

export const CAMINHOS_OCR = {
  /** Arquivo do worker (tesseract.js/dist/worker.min.js). */
  worker: 'vendor/tesseract/worker.min.js',
  /** PASTA dos núcleos: o worker escolhe um dos três conforme o aparelho. */
  nucleo: 'vendor/tesseract/core',
  /** Pasta dos dados treinados já DESCOMPACTADOS: <idioma>.traineddata (o AGP descompacta os *.gz do APK). */
  dados: 'vendor/tessdata',
} as const;

/** Os três núcleos que precisam existir na pasta (ordem em que o worker tenta). */
export const NUCLEOS_OCR = [
  'tesseract-core-relaxedsimd-lstm.wasm.js',
  'tesseract-core-simd-lstm.wasm.js',
  'tesseract-core-lstm.wasm.js',
] as const;

/** Lista exata do que vai para os assets (caminho relativo a public/). Usada no teste e no pedido ao copy-assets. */
export const ARQUIVOS_OCR: readonly string[] = [
  CAMINHOS_OCR.worker,
  ...NUCLEOS_OCR.map(n => `${CAMINHOS_OCR.nucleo}/${n}`),
  ...IDIOMAS_OCR.map(i => `${CAMINHOS_OCR.dados}/${i}.traineddata`),
];

export interface MensagemTesseract { status?: string; progress?: number; workerId?: string; jobId?: string; userJobId?: string }

export interface OpcoesWorkerOcr {
  workerPath: string;
  corePath: string;
  langPath: string;
  workerBlobURL: false;
  gzip: false;
  cacheMethod: 'none';
  legacyCore: false;
  legacyLang: false;
  logger: (m: MensagemTesseract) => void;
  errorHandler: (e: unknown) => void;
}

export interface ChamadaCreateWorker {
  idiomas: string[];
  oem: typeof OEM_SO_LSTM;
  opcoes: OpcoesWorkerOcr;
}

/**
 * Monta os argumentos do `createWorker`. `base` é o endereço do app (document.baseURI): respeita o base './' do Vite
 * e o https://localhost do Capacitor, igual ao `local()` de src/core/pdf/engine.ts.
 */
export function montarOpcoes(
  base: string,
  ganchos: { progresso: (m: MensagemTesseract) => void; erro: (e: unknown) => void },
): ChamadaCreateWorker {
  const local = (p: string) => new URL(p, base).href;
  const chamada: ChamadaCreateWorker = {
    idiomas: [...IDIOMAS_OCR],
    oem: OEM_SO_LSTM,
    opcoes: {
      workerPath: local(CAMINHOS_OCR.worker),
      corePath: local(CAMINHOS_OCR.nucleo),
      langPath: local(CAMINHOS_OCR.dados),
      workerBlobURL: false,
      gzip: false,
      cacheMethod: 'none',
      legacyCore: false,
      legacyLang: false,
      logger: ganchos.progresso,
      errorHandler: ganchos.erro,
    },
  };
  conferirOpcoes(chamada, base);
  return chamada;
}

/**
 * Trava de segurança (falha fechada): lança se alguma opção obrigatória faltar, estiver com outro valor,
 * ou se algum caminho sair da origem do app. O motor chama isto SEMPRE antes do `createWorker`.
 */
export function conferirOpcoes(chamada: ChamadaCreateWorker, base: string): void {
  const falha = (m: string): never => { throw new ErroOcr('INTERNO', undefined, `opções do OCR recusadas: ${m}`); };
  const o = chamada?.opcoes as Partial<Record<keyof OpcoesWorkerOcr, unknown>> | undefined;
  if (!o) return falha('sem opções');
  const origem = new URL(base);
  for (const chave of ['workerPath', 'corePath', 'langPath'] as const) {
    const v = o[chave];
    if (typeof v !== 'string' || !v) return falha(`${chave} ausente`);
    let u: URL;
    try { u = new URL(v); } catch { return falha(`${chave} não é URL absoluta`); }
    if (u.protocol !== origem.protocol || u.host !== origem.host) return falha(`${chave} fora da origem do app`);
    if (/^(blob|data|javascript):/i.test(u.protocol)) return falha(`${chave} com esquema proibido`);
    if (u.username || u.password) return falha(`${chave} com credenciais`);
  }
  if (!String(o.workerPath).endsWith('/' + CAMINHOS_OCR.worker)) return falha('workerPath diferente do embarcado');
  // corePath tem de ser PASTA: se terminar em "js" a biblioteca carrega aquele arquivo e ignora a escolha por aparelho.
  if (/js$/i.test(String(o.corePath)) || !String(o.corePath).endsWith('/' + CAMINHOS_OCR.nucleo)) return falha('corePath tem de ser a pasta dos núcleos');
  if (!String(o.langPath).endsWith('/' + CAMINHOS_OCR.dados)) return falha('langPath diferente do embarcado');
  if (o.workerBlobURL !== false) return falha('workerBlobURL tem de ser false');
  if (o.gzip !== false) return falha('gzip tem de ser false');
  if (o.cacheMethod !== 'none') return falha("cacheMethod tem de ser 'none'");
  if (o.legacyCore !== false || o.legacyLang !== false) return falha('motor antigo não é embarcado');
  if (typeof o.logger !== 'function') return falha('logger ausente');
  if (typeof o.errorHandler !== 'function') return falha('errorHandler ausente');
  if (chamada.oem !== OEM_SO_LSTM) return falha('OEM tem de ser 1 (só LSTM)');
  const idiomas = chamada.idiomas;
  if (!Array.isArray(idiomas) || idiomas.length !== IDIOMAS_OCR.length || idiomas.some((i, n) => i !== IDIOMAS_OCR[n])) return falha('idiomas diferentes de por+eng');
}
