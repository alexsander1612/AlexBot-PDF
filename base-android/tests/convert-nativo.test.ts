// node tests/convert-nativo.test.ts : ponte TIPADA da conversão com o nativo (C11, Vigia, §5.3).
// Ponte FALSA que imita o nativo (PdfLocator/Convert/OpenWith): gravação em pedaços, PDF pelo saveNew,
// HEIC -> JPEG em pedaços, erros do nativo, e a versão do navegador (download). Sem Android, sem rede.
import assert from 'node:assert/strict';
import type { PonteConversao, InfoGravado } from '../src/core/files/converted.ts';
import type { ArquivoGerado } from '../src/core/convert/contrato.ts';

const {
  criarGravador, decodificarHeicNativo, aparelhoNativo, aparelhoWeb, aparelho,
  erroDoNativo, extensaoDoMime, TAMANHO_PEDACO, LIMITE_JPEG,
  FRASE_SEM_APP, FRASE_DESCARTE_FALHOU, ehSemAplicativo, nomeParaExibir,
} = await import('../src/core/files/converted.ts');
const { ConvertError, FRASES } = await import('../src/core/convert/erros.ts');

let passed = 0;
async function test(name: string, fn: () => Promise<void> | void) {
  try { await fn(); passed++; console.log('ok -', name); }
  catch (e) { console.error('FALHOU -', name); throw e; }
}

const MIME_DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const MIME_TXT = 'text/plain';
const MIME_PDF = 'application/pdf';

/** Bytes de teste com padrão (não zeros, para o base64 e a conferência pegarem trocas). */
function bytesDe(n: number, semente = 7): Uint8Array {
  const b = new Uint8Array(n);
  for (let i = 0; i < n; i++) b[i] = (i * semente + (i >> 8)) & 0xff;
  return b;
}
const b64Enc = (b: Uint8Array): string => {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000) as unknown as number[]);
  return btoa(s);
};
const b64Dec = (t: string): Uint8Array => Uint8Array.from(atob(t), c => c.charCodeAt(0));
const concat = (partes: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(partes.reduce((n, p) => n + p.length, 0));
  let off = 0;
  for (const p of partes) { out.set(p, off); off += p.length; }
  return out;
};
async function falha(fn: () => Promise<unknown>): Promise<ConvertError> {
  try { await fn(); } catch (e) { assert.ok(e instanceof ConvertError, `esperava ConvertError, veio ${String(e)}`); return e; }
  throw new Error('esperava erro e não houve');
}

/** Ponte falsa: registra o que o nativo recebeu e devolve o que o nativo devolveria. */
function ponteFalsa(opt: {
  falhaAppend?: boolean; falhaSalvar?: boolean; jpeg?: Uint8Array; pedacoLeitura?: number;
  tamanhoJpegInformado?: number; leituraVazia?: boolean; appendGrande?: boolean; falhaDescartar?: boolean;
} = {}) {
  const log: string[] = [];
  const sessoes = new Map<string, { path: string; name: string; folder: string; pedacos: Uint8Array[] }>();
  const gravados: { path: string; bytes: Uint8Array; mime?: string }[] = [];
  const jpegNoCache = opt.jpeg ?? bytesDe(2_500_000, 3);
  let contador = 0;
  let heicPedacos: Uint8Array[] = [];
  let heicCaminho = '';
  const pontes: PonteConversao = {
    async saveConverted(o) {
      log.push(`saveConverted:${o.name}.${o.ext}${o.group ? '@' + o.group : ''}`);
      if (opt.falhaSalvar) throw Object.assign(new Error('Pasta não permitida'), { code: 'PATH_DENIED' });
      const token = `t${++contador}`;
      const folder = `/Documents/PDF/Convertidos${o.group ? '/' + o.group : ''}`;
      const name = `${o.name}.${o.ext}`;
      sessoes.set(token, { path: `${folder}/${name}`, name, folder, pedacos: [] });
      return { token, path: `${folder}/${name}`, name, folder };
    },
    async saveNew(o) {
      log.push(`saveNew:${o.name}`);
      const token = `t${++contador}`;
      const name = `${o.name}.pdf`;
      sessoes.set(token, { path: `/Documents/PDF/${name}`, name, folder: '/Documents/PDF', pedacos: [] });
      return { token, path: `/Documents/PDF/${name}`, name, folder: '/Documents/PDF' };
    },
    async appendWrite(o) {
      if (opt.falhaAppend) throw Object.assign(new Error('Não foi possível salvar: disco cheio'), { code: 'WRITE_FAILED' });
      const s = sessoes.get(o.token);
      if (!s) throw Object.assign(new Error('Gravação não encontrada'), { code: 'NO_SESSION' });
      s.pedacos.push(b64Dec(o.data));
    },
    async commitWrite(o) {
      const s = sessoes.get(o.token);
      if (!s) throw Object.assign(new Error('Gravação não encontrada'), { code: 'NO_SESSION' });
      sessoes.delete(o.token);
      const bytes = concat(s.pedacos);
      gravados.push({ path: s.path, bytes });
      const info: InfoGravado = { path: s.path, name: s.name, folder: s.folder, size: bytes.length, mtime: 1 };
      return info;
    },
    async abortWrite(o) {
      log.push('abortWrite');
      sessoes.delete(o.token);
    },
    async discardConverted(o) {
      log.push(`discard:${o.path}`);
      if (opt.falhaDescartar) throw Object.assign(new Error('x'), { code: 'PATH_DENIED' });
    },
    async decodeImageBegin() {
      heicPedacos = [];
      heicCaminho = '';
      return { token: 'h1' };
    },
    async decodeImageAppend(o) {
      if (opt.appendGrande) throw Object.assign(new Error('Esta foto passa de 50 MB'), { code: 'TOO_BIG' });
      heicPedacos.push(b64Dec(o.data));
    },
    async decodeImageCommit() {
      const entrada = concat(heicPedacos);
      log.push(`decodeCommit:${entrada.length}`);
      heicCaminho = '/data/cache/convert/0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d.jpg';
      return {
        path: heicCaminho, width: 4000, height: 3000,
        size: opt.tamanhoJpegInformado ?? jpegNoCache.length,
      };
    },
    async decodeImageRead(o) {
      if (opt.leituraVazia) return { data: '', eof: true };
      const tam = opt.pedacoLeitura ?? 1_000_000;
      const fatia = jpegNoCache.subarray(o.offset, o.offset + tam);
      return { data: b64Enc(fatia), eof: o.offset + fatia.length >= jpegNoCache.length };
    },
    async decodeImageDiscard(o) {
      log.push(`decodeDiscard:${o.path === heicCaminho ? 'jpg' : o.path}`);
    },
    async openConverted(o) { log.push(`open:${o.path}`); },
    async shareConverted(o) { log.push(`share:${o.title}:${o.mime}`); },
    async keepScreenOn(o) { log.push(`tela:${o.on}`); },
  };
  return { pontes, log, gravados };
}

/** Escreve os pedaços como o escritor faria (pedaços de tamanhos diferentes). */
async function escreverTudo(g: { escrever(p: Uint8Array): Promise<void> }, pedacos: Uint8Array[]) {
  for (const p of pedacos) await g.escrever(p);
}

async function main() {
  await test('extensão de saída vem da tabela de saídas (inclui pdf, nada fora dela)', () => {
    assert.equal(extensaoDoMime(MIME_DOCX), 'docx');
    assert.equal(extensaoDoMime(MIME_PDF), 'pdf');
    assert.equal(extensaoDoMime('image/heic'), null);
    assert.equal(extensaoDoMime('application/x-msdownload'), null);
  });

  await test('erros do nativo viram ConvertError com código certo e a frase do nativo', () => {
    const m = (code: string, message = 'Frase do nativo') => erroDoNativo(Object.assign(new Error(message), { code }));
    assert.equal(m('UNSUPPORTED').codigo, 'NAO_SUPORTADO');
    assert.equal(m('TOO_BIG').codigo, 'GRANDE_DEMAIS');
    assert.equal(m('NOT_HEIC').codigo, 'INVALIDO');
    assert.equal(m('NO_SESSION').codigo, 'INTERNO');
    assert.equal(m('PATH_DENIED').codigo, 'GRAVACAO');
    assert.equal(m('QUALQUER').message, 'Frase do nativo');
    const ja = new ConvertError('CANCELADO');
    assert.equal(erroDoNativo(ja), ja);
  });

  await test('NO_APP vira NAO_SUPORTADO com a frase exata e ehSemAplicativo a reconhece (menor 10)', async () => {
    const e = erroDoNativo(Object.assign(new Error('qualquer'), { code: 'NO_APP' }));
    assert.equal(e.codigo, 'NAO_SUPORTADO');
    assert.equal(e.message, FRASE_SEM_APP);
    assert.equal(FRASE_SEM_APP, 'Nenhum app disponível para abrir este arquivo.');
    assert.equal(ehSemAplicativo(e), true);
    // falha de abrir que não é "sem app": não é sem-aplicativo, e não cai em GRAVACAO
    const f = erroDoNativo(Object.assign(new Error('Não foi possível abrir o arquivo.'), { code: 'OPEN_FAILED' }));
    assert.equal(f.codigo, 'INTERNO');
    assert.equal(ehSemAplicativo(f), false);
    assert.equal(ehSemAplicativo(new ConvertError('NAO_SUPORTADO', 'Abrir o arquivo convertido só está disponível no app Android.')), false);
    assert.equal(ehSemAplicativo(new Error(FRASE_SEM_APP)), false);
    assert.equal(ehSemAplicativo(null), false);
  });

  await test('NO_MEMORY vira SEM_MEMORIA com a frase padrão de erros.ts (revisão do Otto, item 4)', () => {
    const e = erroDoNativo(Object.assign(new Error('texto do nativo'), { code: 'NO_MEMORY' }));
    assert.equal(e.codigo, 'SEM_MEMORIA');
    assert.equal(e.message, FRASES.SEM_MEMORIA);
  });

  await test('abrir: o nativo recusa sem app e a janela recebe sem-aplicativo; falha genérica não', async () => {
    const { pontes } = ponteFalsa();
    const semApp = aparelhoNativo({ ...pontes, async openConverted() { throw Object.assign(new Error(FRASE_SEM_APP), { code: 'NO_APP' }); } });
    assert.equal(ehSemAplicativo(await falha(() => semApp.abrir('/Documents/PDF/Convertidos/a.docx'))), true);
    const quebrou = aparelhoNativo({ ...pontes, async openConverted() { throw Object.assign(new Error('x'), { code: 'OPEN_FAILED' }); } });
    assert.equal(ehSemAplicativo(await falha(() => quebrou.abrir('/Documents/PDF/Convertidos/a.docx'))), false);
    // o navegador também recusa abrir, mas com outra frase: não pode virar sem-aplicativo
    assert.equal(ehSemAplicativo(await falha(() => aparelhoWeb().abrir('/x/y.docx'))), false);
  });

  await test('nome para exibir: sem bidi, zero-width, BOM, C1 nem separadores; o caminho não muda (N-3)', () => {
    assert.equal(nomeParaExibir('Rel‮atorio​⁦ final\u0085؜﻿.docx'), 'Relatorio final.docx');
    assert.equal(nomeParaExibir('a b c⁠d‎e‏.pdf'), 'abcde.pdf');
    assert.equal(nomeParaExibir('Ação 1.txt'), 'Ação 1.txt');
    assert.equal(nomeParaExibir('x\u0001y\u007f.md'), 'xy.md');
  });

  await test('gravação em pedaços: blocos de 3 MB (múltiplo de 3) e o último com o resto', async () => {
    assert.equal(TAMANHO_PEDACO % 3, 0);
    const { pontes, gravados } = ponteFalsa();
    const g = criarGravador(pontes);
    const entrada = [bytesDe(2_500_000, 5), bytesDe(2_000_000, 11), bytesDe(3_200_000, 13)];
    const abre = await g.abrir({ nome: 'Relatorio.docx', mime: MIME_DOCX });
    await escreverTudo(abre, entrada);
    const arq: ArquivoGerado = await abre.concluir();
    assert.equal(arq.caminho, '/Documents/PDF/Convertidos/Relatorio.docx');
    assert.equal(arq.nome, 'Relatorio.docx');
    assert.equal(arq.mime, MIME_DOCX);
    assert.equal(arq.tamanho, 7_700_000);
    assert.deepEqual(gravados[0].bytes, concat(entrada));
  });

  await test('grupo vai para a subpasta do trabalho; sem grupo, direto em Convertidos', async () => {
    const { pontes, log } = ponteFalsa();
    const g = criarGravador(pontes);
    const a = await g.abrir({ nome: 'Foto 1', mime: 'image/jpeg', grupo: 'Trabalho' });
    await escreverTudo(a, [bytesDe(100)]);
    await a.concluir();
    const b = await g.abrir({ nome: 'Texto', mime: MIME_TXT });
    await escreverTudo(b, [bytesDe(10)]);
    await b.concluir();
    assert.ok(log.includes('saveConverted:Foto 1.jpg@Trabalho'));
    assert.ok(log.includes('saveConverted:Texto.txt'));
  });

  await test('nome sem extensão ou com extensão repetida: base limpa, extensão da tabela', async () => {
    const { pontes, log } = ponteFalsa();
    const g = criarGravador(pontes);
    const a = await g.abrir({ nome: 'Relatorio v2.1', mime: MIME_TXT });
    await escreverTudo(a, [bytesDe(5)]);
    await a.concluir();
    const b = await g.abrir({ nome: 'Relatorio.TXT', mime: MIME_TXT });
    await escreverTudo(b, [bytesDe(5)]);
    await b.concluir();
    assert.ok(log.includes('saveConverted:Relatorio v2.1.txt'));
    assert.ok(log.includes('saveConverted:Relatorio.txt'));
  });

  await test('PDF de saída segue o caminho de sempre (saveNew) e registra a linha da lista', async () => {
    const { pontes, log } = ponteFalsa();
    let registrado: InfoGravado | null = null;
    const g = criarGravador(pontes, { registrarPdf: info => { registrado = info; } });
    const a = await g.abrir({ nome: 'Doc', mime: MIME_PDF });
    await escreverTudo(a, [bytesDe(1000)]);
    const arq = await a.concluir();
    assert.ok(log.includes('saveNew:Doc'));
    assert.ok(!log.some(l => l.startsWith('saveConverted')));
    assert.equal(arq.mime, MIME_PDF);
    assert.equal((registrado as InfoGravado | null)?.name, 'Doc.pdf');
  });

  await test('falha ao registrar o PDF não desfaz a gravação', async () => {
    const { pontes, gravados } = ponteFalsa();
    const g = criarGravador(pontes, { registrarPdf: () => { throw new Error('lista'); } });
    const a = await g.abrir({ nome: 'Doc', mime: MIME_PDF });
    await escreverTudo(a, [bytesDe(1000)]);
    const arq = await a.concluir();
    assert.equal(arq.tamanho, 1000);
    assert.equal(gravados.length, 1);
  });

  await test('mime fora da lista e formato sem extensão são recusados antes do nativo', async () => {
    const { pontes, log } = ponteFalsa();
    const g = criarGravador(pontes);
    const e = await falha(() => g.abrir({ nome: 'x', mime: 'application/x-msdownload' }));
    assert.equal(e.codigo, 'NAO_SUPORTADO');
    assert.equal(log.length, 0);
  });

  await test('falha de gravação no meio: erro GRAVACAO com a frase do nativo e abortar apaga o temporário', async () => {
    const { pontes, log } = ponteFalsa({ falhaAppend: true });
    const g = criarGravador(pontes);
    const a = await g.abrir({ nome: 'Relatorio', mime: MIME_TXT });
    const e = await falha(() => a.escrever(bytesDe(TAMANHO_PEDACO + 10)));
    assert.equal(e.codigo, 'GRAVACAO');
    assert.equal(e.message, 'Não foi possível salvar: disco cheio');
    await a.abortar();
    assert.ok(log.includes('abortWrite'));
  });

  await test('falha ao abrir o arquivo: GRAVACAO com a frase do nativo', async () => {
    const { pontes } = ponteFalsa({ falhaSalvar: true });
    const g = criarGravador(pontes);
    const e = await falha(() => g.abrir({ nome: 'Relatorio', mime: MIME_TXT }));
    assert.equal(e.codigo, 'GRAVACAO');
    assert.equal(e.message, 'Pasta não permitida');
  });

  await test('abortar, depois de concluir ou de abortar, não chama o nativo de novo; concluir depois de abortar é INTERNO', async () => {
    const { pontes, log } = ponteFalsa();
    const g = criarGravador(pontes);
    const a = await g.abrir({ nome: 'A', mime: MIME_TXT });
    await a.abortar();
    await a.abortar();
    assert.equal(log.filter(l => l === 'abortWrite').length, 1);
    const e = await falha(() => a.concluir());
    assert.equal(e.codigo, 'INTERNO');
  });

  await test('descartar apaga só os convertidos (PDF fica na lista) e, se o nativo falhar, rejeita com GRAVACAO', async () => {
    const lista = [
      { caminho: '/Documents/PDF/Convertidos/a.docx', nome: 'a.docx', tamanho: 1, mime: MIME_DOCX },
      { caminho: '/Documents/PDF/b.pdf', nome: 'b.pdf', tamanho: 1, mime: MIME_PDF },
    ];
    // sucesso: não rejeita e só o convertido é pedido ao nativo
    const ok = ponteFalsa();
    await criarGravador(ok.pontes).descartar?.(lista);
    assert.deepEqual(ok.log.filter(l => l.startsWith('discard')), ['discard:/Documents/PDF/Convertidos/a.docx']);
    // falha do nativo: não some em silêncio; o erro é GRAVACAO com a frase de descarte
    const ruim = ponteFalsa({ falhaDescartar: true });
    const e = await falha(() => criarGravador(ruim.pontes).descartar!(lista));
    assert.equal(e.codigo, 'GRAVACAO');
    assert.equal(e.message, FRASE_DESCARTE_FALHOU);
    assert.deepEqual(ruim.log.filter(l => l.startsWith('discard')), ['discard:/Documents/PDF/Convertidos/a.docx']);
  });

  await test('HEIC: foto vai em pedaços, JPEG volta em pedaços e o temporário é apagado', async () => {
    const jpeg = bytesDe(2_500_000, 9);
    const { pontes, log } = ponteFalsa({ jpeg, pedacoLeitura: 1_000_000 });
    const heic = bytesDe(TAMANHO_PEDACO + 500_000, 3);
    const saida = await decodificarHeicNativo(pontes, heic);
    assert.deepEqual(saida, jpeg);
    assert.ok(log.includes(`decodeCommit:${heic.length}`));
    assert.ok(log.includes('decodeDiscard:jpg'));
  });

  await test('HEIC: JPEG maior que o teto é recusado, mas o temporário ainda é apagado', async () => {
    const { pontes, log } = ponteFalsa({ tamanhoJpegInformado: LIMITE_JPEG + 1 });
    const e = await falha(() => decodificarHeicNativo(pontes, bytesDe(1000)));
    assert.equal(e.codigo, 'GRANDE_DEMAIS');
    assert.ok(log.includes('decodeDiscard:jpg'));
  });

  await test('HEIC: foto acima de 50 MB é recusada pelo nativo com GRANDE_DEMAIS e sem temporário', async () => {
    const { pontes, log } = ponteFalsa({ appendGrande: true });
    const e = await falha(() => decodificarHeicNativo(pontes, bytesDe(1000)));
    assert.equal(e.codigo, 'GRANDE_DEMAIS');
    assert.ok(!log.some(l => l.startsWith('decodeDiscard')));
  });

  await test('HEIC: leitura vazia antes do fim vira INTERNO (não trava nem devolve lixo)', async () => {
    const { pontes } = ponteFalsa({ leituraVazia: true });
    const e = await falha(() => decodificarHeicNativo(pontes, bytesDe(1000)));
    assert.equal(e.codigo, 'INTERNO');
  });

  await test('abrir, compartilhar e tela acesa: o nativo recebe o que a conversão pediu', async () => {
    const { pontes, log } = ponteFalsa();
    const a = aparelhoNativo(pontes);
    await a.abrir('/Documents/PDF/Convertidos/a.docx');
    await a.compartilhar('/Documents/PDF/Convertidos/a.docx', 'a.docx', MIME_DOCX);
    await a.telaAcesa(true);
    await a.telaAcesa(false);
    assert.deepEqual(log, [
      'open:/Documents/PDF/Convertidos/a.docx',
      `share:a.docx:${MIME_DOCX}`,
      'tela:true',
      'tela:false',
    ]);
  });

  await test('navegador: resultado vai por download com o nome e o tipo certos; HEIC e abrir indisponíveis', async () => {
    const baixados: { nome: string; tipo: string; tamanho: number }[] = [];
    const w = aparelhoWeb({ baixar: (blob, nome) => { baixados.push({ nome, tipo: blob.type, tamanho: blob.size }); } });
    const g = w.gravador();
    const a = await g.abrir({ nome: 'Relatorio', mime: MIME_DOCX });
    await escreverTudo(a, [bytesDe(300), bytesDe(200)]);
    const arq = await a.concluir();
    assert.deepEqual(baixados, [{ nome: 'Relatorio.docx', tipo: MIME_DOCX, tamanho: 500 }]);
    assert.equal(arq.caminho, 'download:Relatorio.docx');
    assert.equal((await falha(() => w.decodificarHeic(new Uint8Array(4)))).codigo, 'NAO_SUPORTADO');
    assert.equal((await falha(() => w.abrir('/x/y.docx'))).codigo, 'NAO_SUPORTADO');
    await w.telaAcesa(true);
  });

  await test('sem Android (node), aparelho() é o do navegador e não registra plugin nenhum', async () => {
    const a = aparelho();
    assert.equal((await falha(() => a.decodificarHeic(new Uint8Array(4)))).codigo, 'NAO_SUPORTADO');
  });

  console.log(`\n${passed} testes ok`);
}

main().catch(e => { console.error(e); process.exit(1); });
