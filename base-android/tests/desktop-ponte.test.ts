// node tests/desktop-ponte.test.ts : ligação com o Windows (PDF PC). Testa a ponte (src/desktop/ponte.ts) com um window falso,
// e confere se as listas espelhadas no main.js (extensões, famílias e tetos) continuam iguais às originais
// (core/convert/formatos.ts e core/convert/limites.ts). A parte que só roda no Electron (validação de caminho e IPC)
// fica na fumaça: PDFPC_SMOKE=1 PDFPC_TESTE_PASTA=<pasta> node node_modules/electron/cli.js .
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ponteDesktop, ehPdfPcDesktop, ponteOuWeb, PONTE_WEB, SemPonteError, casaComAccept, mimeDe, instalarSeletorDaJanela, prepararProximoSeletor, textoDaRecusa, ligarAvisoDeRecusa, arquivosDaPonte, type ApiPdfPc } from '../src/desktop/ponte.ts';
import { ENTRADAS } from '../src/core/convert/formatos.ts';
import { LIMITES } from '../src/core/convert/limites.ts';

let ok = 0;
const teste = async (nome: string, fn: () => void | Promise<void>) => {
  await fn();
  ok++;
  void nome;
};

const g = globalThis as unknown as { window?: unknown };
const semJanela = () => { delete g.window; };

await teste('sem window: sem ponte, cai no substituto web', async () => {
  semJanela();
  assert.equal(ponteDesktop(), null);
  assert.equal(ehPdfPcDesktop(), false);
  assert.equal(ponteOuWeb(), PONTE_WEB);
  assert.equal(await PONTE_WEB.versao(), 'web');
  assert.deepEqual(await PONTE_WEB.arquivosIniciais(), []);
  await assert.rejects(PONTE_WEB.abrirArquivos(), SemPonteError);
  await assert.rejects(PONTE_WEB.lerArquivo('x'), SemPonteError);
  const cancelar = PONTE_WEB.aoAbrirCom(() => {});
  assert.equal(typeof cancelar, 'function');
});

await teste('window.pdfpc incompleto (falta uma função): não é a ponte', async () => {
  g.window = { pdfpc: { versao: async () => '1', abrirArquivos: async () => ({}) } };
  assert.equal(ponteDesktop(), null);
  semJanela();
});

await teste('window.pdfpc com as cinco funções: é a ponte e chega à tela', async () => {
  const chamadas: string[] = [];
  g.window = {
    pdfpc: {
      versao: async () => { chamadas.push('versao'); return '0.0.1'; },
      abrirArquivos: async () => ({ arquivos: [{ id: 'a', nome: 'x.pdf', tamanho: 3 }], recusados: 0 }),
      arquivosIniciais: async () => [],
      lerArquivo: async (id: string) => { chamadas.push('ler:' + id); return new Uint8Array([1, 2, 3]); },
      aoAbrirCom: (_c: () => void) => () => {},
      mostrarNaPasta: async () => ({ ok: true }),
      abrir: async () => ({ ok: true }),
      aoSalvar: () => () => {},
      escanearPdfs: async () => ({ ok: true, itens: [], total: 0, interrompido: false, limiteAtingido: false }),
      aoProgressoEscaneamento: () => () => {},
      cancelarEscaneamento: () => {},
    },
  };
  assert.equal(ehPdfPcDesktop(), true);
  const p = ponteOuWeb();
  assert.equal(await p.versao(), '0.0.1');
  assert.equal((await p.lerArquivo('a')).length, 3);
  assert.deepEqual(chamadas, ['versao', 'ler:a']);
  semJanela();
});

await teste('accept do input: ".ext", "tipo/*" e tipo exato; vazio aceita tudo', () => {
  assert.equal(casaComAccept('a.pdf', 'application/pdf,.pdf'), true);
  assert.equal(casaComAccept('a.DOCX', '.docx,.txt'), true);
  assert.equal(casaComAccept('a.pdf', 'image/*'), false);
  assert.equal(casaComAccept('foto.png', 'image/*'), true);
  assert.equal(casaComAccept('a.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'), true);
  assert.equal(casaComAccept('a.exe', ''), true);
  assert.equal(casaComAccept('a.exe', undefined), true);
  assert.equal(mimeDe('texto.TXT'), 'text/plain');
  assert.equal(mimeDe('sem-extensao'), 'application/octet-stream');
});

await teste('seletor: clique em input de arquivo vai à ponte; fila e cancelamento; outros inputs seguem o original', async () => {
  const chamadasOriginal: string[] = [];
  const proto = { click: () => { chamadasOriginal.push('original'); } };
  const abertos: string[] = [];
  const ponte = {
    versao: async () => '0.0.1',
    abrirArquivos: async () => { abertos.push('janela'); return { arquivos: [{ id: 'a1', nome: 'carta.docx', tamanho: 3 }], recusados: 0 }; },
    arquivosIniciais: async () => [],
    lerArquivo: async (id: string) => { abertos.push('ler:' + id); return new Uint8Array([1, 2, 3]); },
    aoAbrirCom: () => () => {},
  } as ApiPdfPc;
  const criarLista = (arquivos: File[]) => ({ length: arquivos.length, item: (i: number) => arquivos[i], 0: arquivos[0], items: arquivos } as unknown as FileList);
  assert.equal(instalarSeletorDaJanela(ponte, proto, criarLista), true);
  assert.equal(instalarSeletorDaJanela(ponte, proto, criarLista), false, 'instalar duas vezes não pode');

  const eventos: string[] = [];
  const entrada = (tipo: string, accept?: string) => ({
    type: tipo, accept, files: null as FileList | null,
    dispatchEvent(e: Event) { eventos.push(`${this.type}:${e.type}`); return true; },
  });

  // 1) input que não é de arquivo: segue o clique original
  proto.click.call(entrada('text'));
  assert.deepEqual(chamadasOriginal, ['original']);

  // 2) input de arquivo: abre a janela do Windows, recebe o docx e avisa a tela
  const doc = entrada('file', '.docx,.txt');
  proto.click.call(doc);
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(abertos, ['janela', 'ler:a1']);
  assert.equal(doc.files?.length, 1);
  assert.deepEqual(eventos.slice(-2), ['file:input', 'file:change']);

  // 3) fila (Abrir com): o próximo clique recebe a fila, sem a janela
  abertos.length = 0;
  prepararProximoSeletor([new File(['%PDF'], 'fila.pdf', { type: 'application/pdf' })]);
  const pdf = entrada('file', 'application/pdf,.pdf');
  proto.click.call(pdf);
  assert.deepEqual(abertos, [], 'a fila não pode abrir a janela');
  assert.equal(pdf.files?.length, 1);

  // 4) a escolha não casa com o accept: cancela (sem change)
  eventos.length = 0;
  const imagem = entrada('file', 'image/*');
  prepararProximoSeletor([new File(['%PDF'], 'so-pdf.pdf', { type: 'application/pdf' })]);
  proto.click.call(imagem);
  assert.deepEqual(eventos, ['file:cancel']);
});

await teste('recusa: texto claro por motivo e limite em MB; aviso vai ao gancho da tela; recusado não é lido', async () => {
  assert.equal(textoDaRecusa('X.exe', 'formato'), 'Arquivo X.exe não aceito: formato não suportado');
  assert.equal(textoDaRecusa('grande.txt', 'tamanho', 20), 'Arquivo grande.txt não aceito: grande demais (limite 20 MB)');
  assert.equal(textoDaRecusa('a.pdf', 'accept'), 'Arquivo a.pdf não aceito: este campo não recebe esse tipo de arquivo');
  assert.equal(textoDaRecusa('a.pdf', 'motivo-novo'), 'Arquivo a.pdf não pôde ser aberto.');
  const avisos: string[] = [];
  ligarAvisoDeRecusa((t) => avisos.push(t));
  let lidos = 0;
  const ponte = {
    versao: async () => '0', abrirArquivos: async () => ({ arquivos: [], recusados: 0 }), arquivosIniciais: async () => [],
    lerArquivo: async () => { lidos++; return new Uint8Array([1]); }, aoAbrirCom: () => () => {},
  } as ApiPdfPc;
  const arquivos = await arquivosDaPonte(ponte, [
    { id: '', nome: 'X.exe', tamanho: 0, recusa: { motivo: 'formato' } },
    { id: '', nome: 'grande.txt', tamanho: 0, recusa: { motivo: 'tamanho', limiteMb: 20 } },
  ]);
  assert.equal(arquivos.length, 0);
  assert.equal(lidos, 0, 'arquivo recusado não pode ser lido');
  assert.deepEqual(avisos, ['Arquivo X.exe não aceito: formato não suportado', 'Arquivo grande.txt não aceito: grande demais (limite 20 MB)']);
});

// Listas espelhadas no main.js: se a base mudar e o main não acompanhar, este teste quebra.
const main = readFileSync(new URL('../../main.js', import.meta.url), 'utf8');

function bloco(nome: string): string {
  const m = main.match(new RegExp(`const ${nome} = \\{([\\s\\S]*?)\\};`));
  assert.ok(m, `bloco ${nome} não achado no main.js`);
  return m![1]!;
}

await teste('extensões e famílias do main.js = formatos.ts (ENTRADAS)', () => {
  const noMain = new Map<string, string>();
  for (const m of bloco('FAMILIA_POR_EXTENSAO').matchAll(/(\w+):\s*'(\w+)'/g)) noMain.set(m[1]!, m[2]!);
  const naBase = new Map<string, string>();
  for (const info of Object.values(ENTRADAS)) for (const e of info.extensoes) naBase.set(e, info.familia);
  assert.deepEqual([...noMain.entries()].sort(), [...naBase.entries()].sort());
});

await teste('tetos do main.js = limites.ts (por família)', () => {
  const noMain = new Map<string, number>();
  for (const m of bloco('TETO_POR_FAMILIA').matchAll(/(\w+):\s*(\d+)\s*\*\s*MB/g)) noMain.set(m[1]!, Number(m[2]) * 1024 * 1024);
  assert.deepEqual(noMain.get('pdf'), LIMITES.pdf.bytes);
  assert.deepEqual(noMain.get('zip'), LIMITES.zip.bytes);
  assert.deepEqual(noMain.get('ole'), LIMITES.binarioAntigo.bytes);
  assert.deepEqual(noMain.get('texto'), LIMITES.texto.bytes);
  assert.deepEqual(noMain.get('imagem'), LIMITES.imagem.bytes);
  assert.deepEqual(noMain.get('svg'), LIMITES.svg.bytes);
});

await teste('preload.js expõe só as onze funções, sem ipcRenderer', () => {
  const preload = readFileSync(new URL('../../preload.js', import.meta.url), 'utf8');
  const corpo = preload.match(/exposeInMainWorld\('pdfpc',\s*\{([\s\S]*?)\n\}\);/);
  assert.ok(corpo, 'exposeInMainWorld(pdfpc) não achado');
  const chaves = [...corpo![1]!.matchAll(/^ {2}(\w+):/gm)].map((m) => m[1]).sort();
  assert.deepEqual(chaves, ['abrir', 'abrirArquivos', 'aoAbrirCom', 'aoProgressoEscaneamento', 'aoSalvar', 'arquivosIniciais', 'cancelarEscaneamento', 'escanearPdfs', 'lerArquivo', 'mostrarNaPasta', 'versao']);
  assert.ok(!/exposeInMainWorld\('(ipcRenderer|require)'/.test(preload));
});

await teste('main.js: filtro sem startsWith de file://, permissões negadas, DevTools só em dev', () => {
  assert.ok(!/startsWith\('file:\/\/'\)/.test(main), 'filtro antigo (startsWith file://) ainda está no main.js');
  assert.ok(/setPermissionRequestHandler\(/.test(main) && /setPermissionCheckHandler\(/.test(main), 'handlers de permissão ausentes');
  assert.ok(/devTools: MODO_DEV/.test(main), 'DevTools não está preso ao modo dev');
  assert.ok(/MODO_TESTE \? process\.env\.PDFPC_TESTE_SALVAR/.test(main), 'PDFPC_TESTE_SALVAR não está preso ao modo de teste');
});

console.log(`${ok} testes passaram (desktop-ponte); falha aparece como erro e código de saída 1.`);
