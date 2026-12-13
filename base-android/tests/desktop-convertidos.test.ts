// node tests/desktop-convertidos.test.ts : Abrir, Mostrar na pasta e Salvar uma cópia no PC (Wesley, 11/12/2026).
// Testa a ligação da conversão (src/desktop/convertidosPc.ts) com uma ponte falsa, e confere por leitura do main.js
// que o principal guarda o caminho, confere a extensão e chama o shell só fora do modo de teste.
// A parte real (Explorer, programa padrão, download de verdade) fica na fumaça e no robô CDP do Electron.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { acompanharSalvosPc, esquecerSalvosPc, idDoSalvoPc, ligarConvertidosPc } from '../src/desktop/convertidosPc.ts';
import { ponteConversao, resetarPonteConversao } from '../src/tools/convert/ponte.ts';
import { SAIDAS } from '../src/core/convert/formatos.ts';

let ok = 0;
const teste = async (nome: string, fn: () => void | Promise<void>) => {
  await fn();
  ok++;
  void nome;
};

const main = readFileSync(new URL('../../main.js', import.meta.url), 'utf8');
const preload = readFileSync(new URL('../../preload.js', import.meta.url), 'utf8');
const g = globalThis as unknown as { window?: unknown };
const ID1 = '11111111-1111-4111-8111-111111111111';
const ID2 = '22222222-2222-4222-8222-222222222222';

type Salvo = { id: string; nome: string; estado: string };
function pontefalsa(opcoes: { abrir?: () => Promise<{ ok: boolean }>; mostrar?: () => Promise<{ ok: boolean }> } = {}) {
  const chamadas: string[] = [];
  let escutou: ((s: Salvo) => void) | null = null;
  const ponte = {
    versao: async () => 'teste',
    abrirArquivos: async () => ({ arquivos: [], recusados: 0, recusas: [] }),
    arquivosIniciais: async () => [],
    lerArquivo: async () => new Uint8Array(),
    aoAbrirCom: () => () => {},
    mostrarNaPasta: async (id: string) => { chamadas.push(`mostrar:${id}`); return opcoes.mostrar ? opcoes.mostrar() : { ok: true }; },
    abrir: async (id: string) => { chamadas.push(`abrir:${id}`); return opcoes.abrir ? opcoes.abrir() : { ok: true }; },
    aoSalvar: (chamar: (s: Salvo) => void) => { escutou = chamar; return () => { escutou = null; }; },
    escanearPdfs: async () => ({ ok: true, itens: [], total: 0, interrompido: false, limiteAtingido: false }),
    aoProgressoEscaneamento: () => () => {},
    cancelarEscaneamento: () => {},
  };
  g.window = { pdfpc: ponte };
  return { chamadas, dispara: (s: Salvo) => escutou?.(s), temOuvinte: () => escutou !== null };
}
const semJanela = () => { delete g.window; };
const arquivo = (caminho: string) => ({ caminho, nome: 'x', mime: 'application/pdf' });

await teste('sem ponte do Windows: nada muda na conversão (Android e navegador)', async () => {
  semJanela();
  resetarPonteConversao();
  esquecerSalvosPc();
  ligarConvertidosPc();
  assert.equal(await ponteConversao().abrirConvertido(arquivo('download:a.pdf')), 'falhou');
  assert.equal(await ponteConversao().mostrarNaPasta(arquivo('download:a.pdf')), 'falhou');
  acompanharSalvosPc()();
  assert.equal(idDoSalvoPc('download:a.pdf'), null);
});

await teste('download concluído guarda o id pelo nome sugerido; cancelado não apaga o anterior', () => {
  resetarPonteConversao();
  esquecerSalvosPc();
  const f = pontefalsa();
  const parar = acompanharSalvosPc();
  assert.equal(f.temOuvinte(), true, 'a tela deve escutar os downloads');
  f.dispara({ id: ID1, nome: 'documento.pdf', estado: 'completed' });
  assert.equal(idDoSalvoPc('download:documento.pdf'), ID1);
  f.dispara({ id: '', nome: 'documento.pdf', estado: 'cancelled' });
  assert.equal(idDoSalvoPc('download:documento.pdf'), ID1, 'cancelado não deve apagar o id bom');
  f.dispara({ id: ID2, nome: 'documento.pdf', estado: 'completed' });
  assert.equal(idDoSalvoPc('download:documento.pdf'), ID2, 'com o mesmo nome, vale o mais recente');
  assert.equal(idDoSalvoPc('documento.pdf'), null, 'caminho sem o prefixo download: não é arquivo salvo');
  parar();
  assert.equal(f.temOuvinte(), false, 'parar deve tirar o ouvinte');
  semJanela();
});

await teste('Abrir e Mostrar na pasta pela ponte, com o id (nunca o caminho)', async () => {
  resetarPonteConversao();
  esquecerSalvosPc();
  const f = pontefalsa();
  acompanharSalvosPc();
  f.dispara({ id: ID1, nome: 'texto.txt', estado: 'completed' });
  ligarConvertidosPc();
  assert.equal(await ponteConversao().abrirConvertido(arquivo('download:texto.txt')), 'aberto');
  assert.equal(await ponteConversao().mostrarNaPasta(arquivo('download:texto.txt')), 'ok');
  assert.deepEqual(f.chamadas, [`abrir:${ID1}`, `mostrar:${ID1}`]);
  semJanela();
});

await teste('arquivo ainda não salvo: aviso próprio, sem chamar o principal', async () => {
  resetarPonteConversao();
  esquecerSalvosPc();
  const f = pontefalsa();
  ligarConvertidosPc();
  assert.equal(await ponteConversao().abrirConvertido(arquivo('download:nao.pdf')), 'nao-salvo');
  assert.equal(await ponteConversao().mostrarNaPasta(arquivo('download:nao.pdf')), 'nao-salvo');
  assert.deepEqual(f.chamadas, []);
  semJanela();
});

await teste('erro do principal vira falhou (sem texto de erro vazar para a tela)', async () => {
  resetarPonteConversao();
  esquecerSalvosPc();
  const f = pontefalsa({ abrir: async () => { throw new Error('caminho-de-teste-nao-pode-vazar'); }, mostrar: async () => ({ ok: false }) });
  acompanharSalvosPc();
  f.dispara({ id: ID1, nome: 'a.pdf', estado: 'completed' });
  ligarConvertidosPc();
  assert.equal(await ponteConversao().abrirConvertido(arquivo('download:a.pdf')), 'falhou');
  assert.equal(await ponteConversao().mostrarNaPasta(arquivo('download:a.pdf')), 'falhou');
  semJanela();
});

await teste('main.js: IPC de mostrar e abrir confere o remetente e usa só o id', () => {
  assert.match(main, /ipcMain\.handle\('pdfpc:mostrar-na-pasta', \(evento, id\) => \{\s*if \(!remetenteConfiavel\(evento\)\) negar\(\);/);
  assert.match(main, /ipcMain\.handle\('pdfpc:abrir-salvo', async \(evento, id\) => \{\s*if \(!remetenteConfiavel\(evento\)\) negar\(\);/);
  assert.match(main, /shell\.showItemInFolder\(caminho\)/);
  assert.match(main, /shell\.openPath\(caminho\)/);
  assert.match(main, /item\.once\('done', \(_e, estado\) =>/);
  assert.match(main, /janela\.webContents\.send\('pdfpc:salvo', \{ id, nome, estado \}\)/, 'a tela recebe só id, nome e estado');
  assert.ok(!/webContents\.send\('pdfpc:salvo', \{[^}]*caminho/.test(main), 'o caminho salvo não pode ir para a tela');
});

await teste('main.js: o stub do shell só existe em modo de teste com PDFPC_TESTE_SHELL', () => {
  assert.match(main, /function ehStubDeShell\(\) \{ return MODO_TESTE && process\.env\.PDFPC_TESTE_SHELL === '1'; \}/);
  assert.match(main, /if \(ehStubDeShell\(\)\) \{ registrarAcaoTeste\('mostrar', caminho\)/);
  assert.match(main, /if \(ehStubDeShell\(\)\) \{ registrarAcaoTeste\('abrir', caminho\)/);
});

await teste('main.js: lista de Abrir espelha SAIDAS (menos html)', () => {
  const bloco = main.match(/const EXTENSOES_SALVAS = new Set\(\[([^\]]*)\]\)/);
  assert.ok(bloco, 'EXTENSOES_SALVAS não achado');
  const noMain = new Set([...bloco![1]!.matchAll(/'([a-z0-9]+)'/g)].map((m) => m[1]));
  const originais = Object.values(SAIDAS).map((s) => s.extensao).filter((e) => e !== 'html');
  assert.deepEqual([...noMain].sort(), [...new Set(originais)].sort());
  assert.ok(!noMain.has('html'), 'html não pode ser aberto pelo app (abriria no navegador)');
});

await teste('main.js e preload.js: nada de mudança em blocos de segurança (ipcRenderer segue fora da tela)', () => {
  assert.ok(!/exposeInMainWorld\('(ipcRenderer|require)'/.test(preload));
  assert.match(preload, /mostrarNaPasta: \(id\) => ipcRenderer\.invoke\('pdfpc:mostrar-na-pasta', id\)/);
  assert.match(preload, /abrir: \(id\) => ipcRenderer\.invoke\('pdfpc:abrir-salvo', id\)/);
});

console.log(`${ok} testes passaram (desktop-convertidos).`);
