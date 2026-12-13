// tests/convert-node.ts : ganchos de ambiente para rodar o caminho REGISTRADO do conversor no node (C15, Teo).
// Importar ANTES de qualquer módulo que carregue @cantoo/pdf-lib (a resolução de imports estáticos acontece antes da
// execução; por isso os testes que usam pdf-lib carregam com import() dinâmico, depois deste arquivo).
// Mesmos ganchos do corpus hostil (tests/malicioso/caso.ts), sem console nem leitura de arquivo:
//   - '@pdf-lib/upng': o cjs do pacote não expõe UPNG.decode no default import do node; o campo "module" (ESM) expõe;
//   - src/core/pdf/engine.ts: "constructor(public x)" não é strip-only; só em memória vira atribuição comum;
//   - document.baseURI: o engine monta as URLs locais de cMap e fontes com o documento (no app: https://localhost/).
// Nada disso muda arquivo do app. Sem navegador: `document` só tem baseURI; canvas continua ausente (ver matriz).
import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';

const raiz = new URL('../', import.meta.url);
const upngEs = new URL('node_modules/@pdf-lib/upng/UPNG.js', raiz).href;
// pdf.js: o app usa o build principal (navegador); no node, o legacy (mesmo motor, sem DOM). Mesma troca do caso.ts.
const legacy = new URL('node_modules/pdfjs-dist/legacy/build/pdf.mjs', raiz).href;
const legacyWorker = new URL('node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs', raiz).href;

registerHooks({
  // Tipos de hook do node (ResolveHookSync/LoadHookSync) são estreitos demais para o `next` aqui: usa-se any de propósito.
  resolve: (spec: string, ctx: any, next: any): any => {
    if (spec === '@pdf-lib/upng') return next(upngEs, ctx);
    if (spec === 'pdfjs-dist') return next(legacy, ctx);
    if (spec === 'pdfjs-dist/build/pdf.worker.min.mjs?url') return { url: `data:text/javascript,export default ${JSON.stringify(legacyWorker)}`, shortCircuit: true };
    return next(spec, ctx);
  },
  load: (url: string, ctx: any, next: any): any => {
    const r = next(url, ctx);
    if (url.endsWith('/src/core/pdf/engine.ts') && r.source) {
      const src: string = typeof r.source === 'string' ? r.source : new TextDecoder().decode(r.source);
      return { ...r, source: src.replace(/constructor\(public wrong: boolean\) \{ super\(([^;]*)\); \}/, 'wrong: boolean; constructor(wrong: boolean) { super($1); this.wrong = wrong; }') };
    }
    return r;
  },
});

(globalThis as Record<string, unknown>).document = { baseURI: pathToFileURL(new URL('public/', raiz).pathname).href };
