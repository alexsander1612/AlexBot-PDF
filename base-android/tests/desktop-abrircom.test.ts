// node tests/desktop-abrircom.test.ts : confere o aviso de erro do "Abrir com" (src/desktop/abrirComPc.ts, Wesley, 12/12/2026).
// O que faz: empacota o módulo com o esbuild em memória (sem gravar arquivo) e o importa por data URL, porque os imports
// sem extensão do app não resolvem no Node. Depois força a falha de arquivosIniciais e confere: (1) o aviso de console
// sai com o motivo, (2) nada vaza como rejeição não tratada, (3) a navegação não acontece no caminho de erro.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

let ok = 0;
const teste = async (nome: string, fn: () => void | Promise<void>) => {
  await fn();
  ok++;
  void nome;
};

// Ponte falsa completa (ehPdfPcDesktop exige os oito métodos). Só arquivosIniciais muda em cada caso.
function pontefalsa(arquivosIniciais: () => Promise<unknown>) {
  return {
    versao: async () => '0.0.1',
    abrirArquivos: async () => ({ ok: true, arquivos: [] }),
    arquivosIniciais,
    lerArquivo: async () => new ArrayBuffer(0),
    aoAbrirCom: () => () => {},
    mostrarNaPasta: async () => ({ ok: true }),
    abrir: async () => ({ ok: true }),
    aoSalvar: () => () => {},
    escanearPdfs: async () => ({ ok: true, itens: [], total: 0, interrompido: false, limiteAtingido: false }),
    aoProgressoEscaneamento: () => () => {},
    cancelarEscaneamento: () => {},
  };
}

// Empacota abrirComPc.ts (e o que ele importa) em um módulo ESM que roda em Node. Não grava arquivo em disco.
async function carregarAbrirComPc() {
  const entrada = fileURLToPath(new URL('../src/desktop/abrirComPc.ts', import.meta.url));
  // Troca dois módulos por stubs: as rotas (que puxam a UI e o motor de PDF) e o módulo de arquivos. O caminho de erro
  // testado aqui não usa nenhum dos dois; o stub de pickFiles só existe para o import dinâmico não quebrar o empacotamento.
  const stubs = {
    name: 'stubs-do-teste',
    setup(b: { onResolve: Function; onLoad: Function }) {
      b.onResolve({ filter: /(rotas|core\/files)$/ }, (args: { path: string }) => ({ path: args.path, namespace: 'stub' }));
      b.onLoad({ filter: /.*/, namespace: 'stub' }, (args: { path: string }) => ({
        contents: args.path.endsWith('rotas') ? "export const ROTA_PARA_PDF = '/ferramentas/para-pdf';" : 'export const pickFiles = async () => [];',
        loader: 'js',
      }));
    },
  };
  const res = await build({ entryPoints: [entrada], bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'silent', plugins: [stubs] });
  const codigo = res.outputFiles[0].text;
  return (await import('data:text/javascript;base64,' + Buffer.from(codigo).toString('base64'))) as typeof import('../src/desktop/abrirComPc.ts');
}

const naoTratadas: unknown[] = [];
process.on('unhandledRejection', (motivo) => naoTratadas.push(motivo));

const { iniciarAbrirComPc } = await carregarAbrirComPc();

await teste('erro em arquivosIniciais vira aviso de console, sem rejeição não tratada e sem navegar', async () => {
  const avisos: unknown[][] = [];
  const original = console.warn;
  console.warn = (...args: unknown[]) => { avisos.push(args); };
  const navegou: string[] = [];
  const ponte = pontefalsa(async () => { throw new Error('falhou-de-proposito'); });
  // Liga a ponte falsa como window.pdfpc, que é o que ehPdfPcDesktop consulta.
  (globalThis as unknown as { window: unknown }).window = { pdfpc: ponte };
  try {
    const parar = iniciarAbrirComPc((rota) => navegou.push(rota), ponte);
    await new Promise((r) => setTimeout(r, 50));
    parar();
  } finally {
    console.warn = original;
  }
  assert.equal(avisos.length, 1, 'deve haver exatamente um aviso');
  assert.match(String(avisos[0][0]), /Abrir/);
  assert.equal(avisos[0][1], 'falhou-de-proposito', 'o aviso leva o motivo do erro');
  assert.deepEqual(navegou, [], 'no caminho de erro não navega');
  assert.equal(naoTratadas.length, 0, 'nenhuma rejeição pode ficar sem tratamento');
});

await teste('fila vazia não avisa nem navega', async () => {
  const avisos: unknown[][] = [];
  const original = console.warn;
  console.warn = (...args: unknown[]) => { avisos.push(args); };
  const navegou: string[] = [];
  const ponte = pontefalsa(async () => []);
  (globalThis as unknown as { window: unknown }).window = { pdfpc: ponte };
  try {
    const parar = iniciarAbrirComPc((rota) => navegou.push(rota), ponte);
    await new Promise((r) => setTimeout(r, 50));
    parar();
  } finally {
    console.warn = original;
  }
  assert.equal(avisos.length, 0);
  assert.deepEqual(navegou, []);
});

console.log(`${ok} testes passaram (desktop-abrircom).`);
