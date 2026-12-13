// tests/convert-telas.test.ts : regras puras e estado das telas do conversor (Fase C, C14, Luna).
// Roda com: node tests/convert-telas.test.ts  (strip-only: sem transpilação, só tipos apagados)
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const R = await import('../src/tools/convert/regras.ts');
const A = await import('../src/tools/convert/avisos.ts');
const S = await import('../src/tools/convert/store.ts');
const P = await import('../src/tools/convert/ponte.ts');
const E = await import('../src/core/convert/erros.ts');
const F = await import('../src/core/convert/formatos.ts');
const L = await import('../src/core/convert/limites.ts');
const Ro = await import('../src/tools/convert/rotas.ts');

let passed = 0, failed = 0;
async function test(name: string, fn: () => unknown) {
  try { await fn(); passed++; console.log('ok  ', name); }
  catch (e) { failed++; console.log('FALHOU', name, '\n   ', (e as Error).message); }
}
const MB = 1024 * 1024;
const bytes = (...v: number[]) => new Uint8Array(v);
const PNG = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0);
const ZIP = bytes(0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
const PDF = new TextEncoder().encode('%PDF-1.7\n');
// Espera determinística: o store só usa promessas (microtarefas), então drenar a fila de microtarefas basta.
// Não usa setTimeout: um timer deixaria o resultado depender da ordem do event loop (causa da intermitência, ver relatório).
const esperar = async () => { for (let i = 0; i < 50; i++) await Promise.resolve(); };

/* ---------- intervalo de páginas ---------- */
await test('intervalo vazio = todas as páginas (undefined)', () => {
  assert.deepEqual(R.paginasDoIntervalo('  ', 10), { ok: true, paginas: undefined });
});
await test('"1-3, 5, 8-" em 10 páginas vira índices base 0 em ordem', () => {
  assert.deepEqual(R.paginasDoIntervalo('1-3, 5, 8-', 10), { ok: true, paginas: [0, 1, 2, 4, 7, 8, 9] });
});
await test('repetidos somem e a ordem é crescente', () => {
  assert.deepEqual(R.paginasDoIntervalo('2,2,1', 5), { ok: true, paginas: [0, 1] });
});
await test('hífen de texto (en dash) e "-2" (de 1 a 2) são aceitos', () => {
  assert.deepEqual(R.paginasDoIntervalo('1–3', 5), { ok: true, paginas: [0, 1, 2] });
  assert.deepEqual(R.paginasDoIntervalo('-2', 5), { ok: true, paginas: [0, 1] });
});
await test('intervalo invertido, zero, página inexistente e texto inválido dão mensagem pt-BR', () => {
  const inv = R.paginasDoIntervalo('3-1', 5);
  assert.equal(inv.ok, false); assert.match(inv.ok ? '' : inv.erro, /Intervalo invertido em "3-1": use 1-3\./);
  const zero = R.paginasDoIntervalo('0', 5);
  assert.equal(zero.ok, false); assert.equal(zero.ok ? '' : zero.erro, 'As páginas começam em 1.');
  const fora = R.paginasDoIntervalo('7', 5);
  assert.equal(fora.ok, false); assert.equal(fora.ok ? '' : fora.erro, 'A página 7 não existe: o PDF tem 5 páginas.');
  const txt = R.paginasDoIntervalo('abc', 5);
  assert.equal(txt.ok, false); assert.match(txt.ok ? '' : txt.erro, /não é um intervalo válido/);
});
await test('uma página só usa o singular na mensagem de página inexistente', () => {
  const r = R.paginasDoIntervalo('2', 1);
  assert.equal(r.ok ? '' : r.erro, 'A página 2 não existe: o PDF tem 1 página.');
});

/* ---------- grupos e seletor ---------- */
await test('saídas de uma entrada escondem o formato igual ao de entrada (JPG não lista JPG)', () => {
  const jpg = R.saidasDe('jpg');
  assert.equal(jpg.includes('jpg'), false, 'sem JPG');
  assert.ok(jpg.includes('png') && jpg.includes('pdf'), 'os outros continuam');
  assert.equal(R.saidasDoPdf().includes('pdf'), false, 'PDF nunca vira PDF');
  assert.deepEqual(R.saidasDoPdf(), F.formatosDeSaida('pdf').filter(f => f !== 'pdf'));
});
await test('cancelamento: PDF só conta com saída PDF e arquivo realmente gravado (contagem do núcleo)', () => {
  assert.equal(R.pdfsPodemFicar('pdf', 1), true, 'um arquivo já gravado');
  assert.equal(R.pdfsPodemFicar('pdf', 0), false, 'nada gravado: nada ficou');
  assert.equal(R.pdfsPodemFicar('docx', 2), false, 'Word: o núcleo apaga o que não é PDF');
  assert.equal(R.pdfsPodemFicar(undefined, 1), false);
});
await test('moverItem: troca com o vizinho; fora dos limites devolve a mesma ordem; não muda a original', () => {
  const lista = ['a', 'b', 'c'];
  assert.deepEqual(R.moverItem(lista, 1, -1), ['b', 'a', 'c'], 'para cima');
  assert.deepEqual(R.moverItem(lista, 1, 1), ['a', 'c', 'b'], 'para baixo');
  assert.deepEqual(R.moverItem(lista, 0, -1), ['a', 'b', 'c'], 'primeiro não sobe');
  assert.deepEqual(R.moverItem(lista, 2, 1), ['a', 'b', 'c'], 'último não desce');
  assert.deepEqual(R.moverItem(lista, 9, 1), ['a', 'b', 'c'], 'índice inexistente');
  assert.deepEqual(lista, ['a', 'b', 'c'], 'a lista de entrada não muda');
  assert.notEqual(R.moverItem(lista, 0, 1), lista, 'devolve sempre uma cópia');
});
await test('frases de abrir: sem aplicativo tem frase própria; "Use Compartilhar" só com um arquivo', () => {
  assert.equal(A.TEXTOS.semAplicativo, 'Nenhum aplicativo instalado abre este tipo de arquivo.');
  assert.equal(A.TEXTOS.semAplicativoCompartilhar, 'Nenhum aplicativo instalado abre este tipo de arquivo. Use Compartilhar.');
  assert.ok(!A.TEXTOS.umPorVez.includes('Compartilhar'), 'tela de vários arquivos não tem botão Compartilhar');
  assert.ok(!A.TEXTOS.semAplicativo.includes('Compartilhar'), 'vários arquivos: sem o "Use Compartilhar"');
});
await test('resultadoDeAbrir: NO_APP (cru ou como ConvertError) é sem aplicativo; o resto é falha', () => {
  assert.equal(P.resultadoDeAbrir({ code: 'NO_APP' }), 'sem-aplicativo');
  assert.equal(P.resultadoDeAbrir(Object.assign(new Error('x'), { codigo: 'NO_APP' })), 'sem-aplicativo');
  assert.equal(P.resultadoDeAbrir({ code: 'FAILED' }), 'falhou');
  assert.equal(P.resultadoDeAbrir(new Error('boom')), 'falhou');
  assert.equal(P.resultadoDeAbrir(null), 'falhou');
});
await test('Sobre: a página tem autor, versão do package.json e a tela de licenças existente', () => {
  const txt = readFileSync(new URL('../src/pages/SobrePagina.tsx', import.meta.url), 'utf8');
  assert.ok(txt.includes('Criado por Alexsander Macedo'));
  assert.ok(txt.includes("from '../../package.json'"), 'versão vem do package.json');
  assert.ok(txt.includes("'/config?secao=licencas'"), 'licenças: tela que já existe');
  assert.ok(!/dangerouslySetInnerHTML|innerHTML/.test(txt));
});
await test('Início: "por Alexsander Macedo" está na tela', () => {
  const txt = readFileSync(new URL('../src/pages/HomePage.tsx', import.meta.url), 'utf8');
  assert.ok(txt.includes('por Alexsander Macedo'));
});
await test('foco do grupo "Como gerar": anel só pelo teclado (has-focus-visible) com a cor do token', () => {
  const txt = readFileSync(new URL('../src/tools/convert/ParaPdfPagina.tsx', import.meta.url), 'utf8');
  assert.ok(txt.includes('has-[:focus-visible]:outline-[3px]'));
  assert.ok(txt.includes('has-[:focus-visible]:outline-foco'));
});
await test('compartilhar só com um arquivo; pasta em comum dos caminhos gravados', () => {
  assert.equal(R.podeCompartilhar(1), true);
  assert.equal(R.podeCompartilhar(0), false);
  assert.equal(R.podeCompartilhar(2), false);
  assert.equal(R.pastaComum(['/a/b/x.pdf', '/a/b/c/y.pdf']), '/a/b');
  assert.equal(R.pastaComum(['/a/b/x.pdf']), '/a/b');
  assert.equal(R.pastaComum(['/x.pdf', '/y.pdf']), '/');
  assert.equal(R.pastaComum([]), '');
});
await test('frase do cancelado: sem PDF pronto diz "Nada foi gravado."; com PDF, diz o que ficou', () => {
  assert.equal(A.fraseDoCancelado(false), 'Conversão cancelada. Nada foi gravado.');
  assert.equal(A.fraseDoCancelado(true), A.TEXTOS.canceladoComPdf);
  assert.match(A.TEXTOS.canceladoComPdf, /PDFs que já estavam prontos ficaram salvos/);
  assert.ok(!A.TEXTOS.canceladoComPdf.includes('Nada foi gravado'));
});

await test('grupos de saída cobrem todo formato de saída (menos o PDF), uma vez só', () => {
  const todos = Object.keys(F.SAIDAS).filter(f => f !== 'pdf').sort();
  const nos = R.agruparSaidas(R.saidasDoPdf()).flatMap(g => g.formatos).sort();
  assert.deepEqual(R.GRUPOS_DE_SAIDA.flatMap(g => g.formatos).sort(), todos, 'GRUPOS_DE_SAIDA deve listar todos os formatos');
  assert.deepEqual(nos, [...new Set(nos)].sort(), 'nenhum formato repetido');
  for (const f of nos) assert.ok(todos.includes(f), `${f} não é saída de PDF`);
});
await test('formato de saída que não está em grupo nenhum vai para "Outros" (não some)', () => {
  const g = R.agruparSaidas(['docx', 'epub', 'zzz' as never]);
  assert.deepEqual(g.map(x => x.titulo), ['Documento', 'Web e leitura', 'Outros']);
  assert.deepEqual(g[2].formatos, ['zzz']);
});
await test('grupos de entrada cobrem toda entrada aceita (menos PDF), uma vez só', () => {
  const todos = Object.keys(F.ENTRADAS).filter(f => f !== 'pdf').sort();
  assert.deepEqual(R.GRUPOS_DE_ENTRADA.flatMap(g => g.formatos).sort(), todos);
});
await test('seletor: extensões e tipos de todas as entradas, sem PDF e sem captura da câmera', () => {
  const s = R.aceitaDoSeletor();
  assert.ok(s.includes('.docx') && s.includes('.heic') && s.includes('.tif') && s.includes('.md'));
  assert.ok(s.includes('image/heic'));
  assert.ok(!/(^|,)\.pdf(,|$)/.test(s) && !s.includes('application/pdf'), 'PDF não entra no seletor');
  assert.ok(!s.includes('capture'));
});
await test('só DOCX, ODT e RTF têm tela de opções', () => {
  assert.deepEqual([...R.FORMATOS_WORD].sort(), ['docx', 'odt', 'rtf']);
  assert.equal(R.temTelaDeOpcoes('txt'), false);
  assert.equal(R.temTelaDeOpcoes('docx'), true);
});
await test('modos do Word: "Texto editável" é o padrão; os dois nomes são os de D119', () => {
  assert.equal(R.MODO_PADRAO, 'editavel');
  assert.deepEqual(R.MODOS_WORD.map(m => m.nome), ['Texto editável', 'Aparência idêntica']);
});

/* ---------- tetos e triagem ---------- */
await test('teto por família (limites.ts): PDF 300 MB, ZIP 100 MB, binário antigo 50 MB, texto 20 MB, SVG 5 MB', () => {
  assert.equal(R.tetoDoArquivo('pdf'), 300 * MB);
  assert.equal(R.tetoDoArquivo('docx'), 100 * MB);
  assert.equal(R.tetoDoArquivo('doc'), 50 * MB);
  assert.equal(R.tetoDoArquivo('txt'), 20 * MB);
  assert.equal(R.tetoDoArquivo('svg'), 5 * MB);
  assert.equal(R.tetoDoArquivo('jpg'), L.LIMITES.imagem.bytes);
});
await test('triagem: PNG pequeno aceito; PDF e formato desconhecido recusados pelo formato', () => {
  const ok = R.triarArquivo(1000, PNG, 'foto.png');
  assert.deepEqual(ok, { ok: true, formato: 'png' });
  assert.deepEqual(R.triarArquivo(10, PDF, 'a.pdf'), { ok: false, motivo: 'formato' });
  assert.deepEqual(R.triarArquivo(10, bytes(1, 2, 3, 4), 'x.exe'), { ok: false, motivo: 'formato' });
});
await test('triagem: DOCX pela assinatura ZIP + extensão; acima do teto recusado por tamanho', () => {
  assert.deepEqual(R.triarArquivo(MB, ZIP, 'carta.docx'), { ok: true, formato: 'docx' });
  assert.deepEqual(R.triarArquivo(200 * MB, PNG, 'enorme.png'), { ok: false, motivo: 'tamanho' });
});

/* ---------- OCR e PDF escaneado ---------- */
await test('OCR: até 20 páginas livre; 21 a 100 pede confirmação; acima de 100 bloqueia; desligado sempre livre', () => {
  assert.equal(R.situacaoOcr(20, true), 'livre');
  assert.equal(R.situacaoOcr(21, true), 'confirmar');
  assert.equal(R.situacaoOcr(100, true), 'confirmar');
  assert.equal(R.situacaoOcr(101, true), 'bloqueado');
  assert.equal(R.situacaoOcr(500, false), 'livre');
  assert.equal(R.OCR_CONFIRMA_ACIMA, 20);
  assert.equal(R.OCR_MAXIMO, 100);
});
await test('tempo do OCR em pt-BR: a frase exata da confirmação (21 páginas = 252 s = cerca de 5 minutos)', () => {
  assert.equal(A.tempoDoOcr(1), 'menos de 1 minuto');
  assert.equal(A.tempoDoOcr(21), 'cerca de 5 minutos');
  assert.equal(A.TEXTOS.ocrEstimativa(21), 'Reconhecer o texto de 21 páginas pode levar cerca de 5 minutos.');
  assert.equal(A.TEXTOS.ocrEstimativa(100), `Reconhecer o texto de 100 páginas pode levar ${A.tempoDoOcr(100)}.`);
});
await test('OCR só roda onde a saída tem texto: JPG, PNG, WEBP e TIFF (página inteira) não pedem OCR', () => {
  for (const f of ['jpg', 'png', 'webp', 'tiff'] as const) assert.equal(R.ocrRodaEm(f), false, f);
  for (const f of ['txt', 'html', 'xlsx', 'pptx', 'odp'] as const) assert.equal(R.ocrRodaEm(f), true, f);
  assert.equal(R.ocrRodaEm('docx', 'editavel'), true);
  assert.equal(R.ocrRodaEm('docx', 'identico'), true, 'Word idêntico é sem-texto: roda OCR');
});
await test('PDF escaneado: nenhuma página amostrada com texto; sem amostra = não escaneado', () => {
  assert.equal(R.pareceEscaneado([0, 0, 0]), true);
  assert.equal(R.pareceEscaneado([0, 5, 0]), false);
  assert.equal(R.pareceEscaneado([]), false);
  assert.deepEqual(R.paginasDeAmostra(2), [0, 1]);
  assert.deepEqual(R.paginasDeAmostra(0), []);
  assert.deepEqual(R.paginasDeAmostra(10), [0, 1, 2]);
});

/* ---------- pedidos ---------- */
await test('pedido de PDF para DOCX: modo do Word, OCR automático, senha só se houver', () => {
  const p = R.pedidoDePdf({ entrada: { nome: 'a.pdf', bytes: PDF }, para: 'docx', ocr: true });
  assert.equal(p.para, 'docx');
  assert.equal(p.saida?.modoWord, 'editavel');
  assert.equal(p.entrada?.ocr, 'auto');
  assert.equal(p.entrada?.paginas, undefined, 'sem intervalo, sem a chave paginas');
  assert.equal(p.entrada?.senha, undefined);
  const c = R.pedidoDePdf({ entrada: { nome: 'a.pdf', bytes: PDF, senha: 'x' }, para: 'odt', paginas: [0, 2], ocr: false, modoWord: 'identico' });
  assert.equal(c.saida?.modoWord, 'identico');
  assert.equal(c.entrada?.ocr, 'nunca');
  assert.deepEqual(c.entrada?.paginas, [0, 2]);
  assert.equal(c.entrada?.senha, 'x');
});
await test('pedido de PDF para planilha: nenhum modo do Word', () => {
  const p = R.pedidoDePdf({ entrada: { nome: 'a.pdf', bytes: PDF }, para: 'csv', ocr: true });
  assert.equal(p.saida?.modoWord, undefined);
});
await test('pedido de arquivos: "juntar" só com dois ou mais e saída PDF', () => {
  const arq = [{ nome: 'a.docx', bytes: ZIP }, { nome: 'b.png', bytes: PNG }, { nome: 'c.txt', bytes: PDF }];
  assert.equal(R.pedidoDeArquivos({ arquivos: arq, para: 'pdf', juntar: true }).juntar, true);
  assert.equal('juntar' in R.pedidoDeArquivos({ arquivos: arq.slice(0, 1), para: 'pdf', juntar: true }), false);
  assert.equal('juntar' in R.pedidoDeArquivos({ arquivos: arq, para: 'pdf', juntar: false }), false);
  assert.equal('juntar' in R.pedidoDeArquivos({ arquivos: arq, para: 'docx', juntar: true }), false);
  assert.equal(R.pedidoDeArquivos({ arquivos: arq, para: 'pdf', juntar: false }).entradas.length, 3);
});
await test('rótulos do rodapé "Outro formato em PDF"', () => {
  assert.equal(R.rotuloConverter(0, false), 'Escolha os arquivos');
  assert.equal(R.rotuloConverter(1, true), 'Converter 1 arquivo em PDF');
  assert.equal(R.rotuloConverter(3, false), 'Converter 3 arquivos em PDF');
  assert.equal(R.rotuloConverter(3, true), 'Juntar 3 arquivos em um PDF');
});

/* ---------- números, progresso e resultado ---------- */
await test('tamanho em pt-BR: kB inteiros e MB com vírgula', () => {
  assert.equal(R.tamanhoLegivel(240 * 1024), '240 kB');
  assert.equal(R.tamanhoLegivel(Math.round(1.8 * MB)), '1,8 MB');
  assert.equal(R.tamanhoLegivel(0), '0 kB');
});
await test('porcentagem de 0 a 100; valor inválido vale 0', () => {
  assert.equal(R.porcento(0.456), 46);
  assert.equal(R.porcento(2), 100);
  assert.equal(R.porcento(-1), 0);
  assert.equal(R.porcento(Number.NaN), 0);
});
await test('etapas: anteriores feitas, atual em andamento, seguintes pendentes; fim = todas feitas', () => {
  assert.deepEqual(R.estadoDasEtapas(1).map(e => e.estado), ['feita', 'agora', 'pendente', 'pendente']);
  assert.deepEqual(R.estadoDasEtapas(0).map(e => e.nome), ['Lendo', 'Analisando', 'Montando', 'Gravando']);
  assert.ok(R.estadoDasEtapas(3, true).every(e => e.estado === 'feita'));
});
await test('legenda do progresso: páginas, OCR e arquivos', () => {
  const base = { arquivo: 1, arquivos: 1, etapa: 2 as const, feito: 3, total: 12, unidade: 'pagina' as const, fracao: 0.2, ocr: false };
  assert.equal(R.legendaDoProgresso(base), '3 de 12 páginas');
  assert.equal(R.legendaDoProgresso({ ...base, ocr: true }), 'Reconhecendo o texto: 3 de 12 páginas');
  assert.equal(R.legendaDoProgresso({ ...base, total: 1, feito: 1 }), '1 de 1 página');
  assert.equal(R.legendaDoProgresso({ ...base, arquivo: 2, arquivos: 3 }), '3 de 12 páginas · arquivo 2 de 3');
  assert.equal(R.legendaDoProgresso({ ...base, unidade: 'arquivo', total: 0, feito: 0, arquivo: 2, arquivos: 3 }), 'arquivo 2 de 3');
  assert.equal(R.anuncioDaEtapa(1), 'Etapa 2 de 4: Analisando');
});
await test('resumo do resultado: páginas, vários arquivos e arquivo sem páginas', () => {
  assert.equal(R.resumoDoResultado(12, 1, 'Word'), '12 páginas convertidas em Word');
  assert.equal(R.resumoDoResultado(1, 1, 'Word'), '1 página convertida em Word');
  assert.equal(R.resumoDoResultado(0, 3, 'PDF'), '3 arquivos convertidos em PDF');
  assert.equal(R.resumoDoResultado(0, 1, 'PDF'), 'Arquivo convertido em PDF');
});

/* ---------- avisos e erros: todos os códigos têm frase ---------- */
const modelo = readFileSync(new URL('../src/core/convert/modelo.ts', import.meta.url), 'utf8');
const uniaoAviso = /export type CodigoAviso =([\s\S]*?);/.exec(modelo)?.[1] ?? '';
const codigosDoContrato = [...uniaoAviso.matchAll(/'([A-Z_]+)'/g)].map(m => m[1]).sort();

await test('CODIGOS_AVISO é a união de CodigoAviso do contrato (modelo.ts), sem sobra nem falta', () => {
  assert.ok(codigosDoContrato.length >= 9, `leitura da união: ${codigosDoContrato.length}`);
  assert.deepEqual([...A.CODIGOS_AVISO].sort(), codigosDoContrato);
  assert.deepEqual(Object.keys(A.TEXTO_AVISO).sort(), codigosDoContrato, 'toda CodigoAviso tem frase');
});
await test('cada aviso tem frase no singular e no plural, sem "undefined" nem "{n}"', () => {
  for (const c of A.CODIGOS_AVISO) {
    const um = A.fraseDoAviso({ codigo: c, quantidade: 1 });
    const tres = A.fraseDoAviso({ codigo: c, quantidade: 3 });
    for (const f of [um, tres]) {
      assert.ok(f.length > 10 && f.endsWith('.'), `${c}: "${f}"`);
      assert.ok(!/undefined|\{n\}/.test(f), `${c}: "${f}"`);
    }
    if (c !== 'RESTRICAO_DO_AUTOR') assert.match(tres, /\b3\b/, `${c} plural mostra o número`);
  }
  assert.equal(A.fraseDoAviso({ codigo: 'DPI_REDUZIDO', quantidade: 0 }), A.fraseDoAviso({ codigo: 'DPI_REDUZIDO', quantidade: 1 }));
});
await test('códigos de erro: a tabela de dicas tem exatamente os códigos de FRASES (erros.ts)', () => {
  assert.deepEqual([...A.CODIGOS_ERRO].sort(), Object.keys(E.FRASES).sort());
  for (const c of A.CODIGOS_ERRO) {
    const d = A.DICA_DO_ERRO[c];
    assert.ok(typeof d === 'string' && d.endsWith('.'), `${c}: dica`);
  }
});
await test('frase do erro vem do ConvertError; erro estranho vira INTERNO sem o texto original', () => {
  assert.equal(A.fraseDoErro(new E.ConvertError('PROTEGIDO')), E.FRASES.PROTEGIDO);
  assert.equal(A.fraseDoErro(new E.ConvertError('GRAVACAO', 'Frase exata.')), 'Frase exata.');
  const estranho = A.fraseDoErro(new Error('/Documentos/contrato-secreto.pdf quebrou'));
  assert.equal(estranho, E.FRASES.INTERNO);
  assert.ok(!estranho.includes('secreto'));
});
await test('textos fixos das telas: todos preenchidos (funções produzem texto)', () => {
  for (const [k, v] of Object.entries(A.TEXTOS)) {
    const s = typeof v === 'function' ? (v as (n: number) => string)(2) : v;
    assert.ok(typeof s === 'string' && s.trim().length > 0, k);
    assert.ok(!/undefined|\{n\}/.test(s), `${k}: ${s}`);
  }
  assert.match(A.TEXTOS.cancelado, /^Conversão cancelada\. Nada foi gravado\.$/);
  assert.equal(A.TITULO_ERRO, 'A conversão não terminou');
  assert.equal(A.MOTIVO_RECUSA.tamanho, 'Arquivo grande demais para este aparelho');
});

/* ---------- estado do trabalho (store), com converter falso ---------- */
type Pe = { progresso(p: unknown): void; sinal: AbortSignal; confirmarOcr?(n: number): Promise<boolean> };
function falso() {
  const chamadas: unknown[] = [];
  const telas: boolean[] = [];
  let resolver: ((v: unknown) => void) | null = null;
  let rejeitar: ((e: unknown) => void) | null = null;
  let progressoAt: ((p: unknown) => void) | null = null;
  let aoAt: Pe | null = null;
  let pedidoAt: unknown = null;
  const converter = (pedido: unknown, ao: Pe) => {
    chamadas.push(pedido); pedidoAt = pedido;
    progressoAt = ao.progresso; aoAt = ao;
    return new Promise((res, rej) => {
      resolver = res; rejeitar = rej;
      ao.sinal.addEventListener('abort', () => rej(new E.ConvertError('CANCELADO')));
    });
  };
  return {
    converter, chamadas, telas, pedidoAt: () => pedidoAt,
    telaAcesa: (l: boolean) => { telas.push(l); },
    resolve: (v: unknown) => resolver?.(v), reject: (e: unknown) => rejeitar?.(e),
    progresso: (p: unknown) => progressoAt?.(p),
    confirmar: (n: number) => aoAt?.confirmarOcr?.(n),
    aoConcluirAt: (arq: unknown) => (aoAt as unknown as { aoConcluir?: (x: unknown) => void } | null)?.aoConcluir?.(arq),
    temConfirmacao: () => typeof aoAt?.confirmarOcr === 'function',
  };
}
const META = { origem: 'Contrato.pdf', destino: 'Word (DOCX)', para: 'docx' as const, arquivos: 1, ocr: false, rota: '/ferramentas/converter' };
const PEDIDO = { entradas: [{ nome: 'a.pdf', bytes: PDF }], para: 'docx' as const };
const RESULTADO = { arquivos: [{ caminho: '/x/Contrato.docx', nome: 'Contrato.docx', tamanho: 240 * 1024, mime: 'x' }], avisos: [], paginas: 2, duracaoMs: 5 };

await test('store: sucesso passa por andamento, recebe progresso, termina em resultado e libera a tela', async () => {
  const f = falso();
  const st = S.criarTrabalho({ converter: f.converter as never, telaAcesa: f.telaAcesa });
  st.getState().iniciar(PEDIDO, META);
  assert.equal(st.getState().fase, 'andamento');
  f.progresso({ etapa: 1, fracao: 0.4, feito: 1, total: 2, unidade: 'pagina', arquivo: 1, arquivos: 1, ocr: false });
  assert.equal(st.getState().progresso?.fracao, 0.4);
  f.resolve(RESULTADO);
  await esperar();
  assert.equal(st.getState().fase, 'resultado');
  assert.equal(st.getState().resultado?.paginas, 2);
  assert.equal(st.getState().pedido, null, 'pedido sai da memória ao terminar');
  assert.deepEqual(f.telas, [true, false]);
});
await test('store: iniciar de novo durante o andamento não chama o converter outra vez', async () => {
  const f = falso();
  const st = S.criarTrabalho({ converter: f.converter as never, telaAcesa: f.telaAcesa });
  st.getState().iniciar(PEDIDO, META);
  st.getState().iniciar(PEDIDO, META);
  assert.equal(f.chamadas.length, 1);
  f.resolve(RESULTADO);
  await esperar();
});
await test('store: cancelar avisa "cancelando" e termina em cancelado (sem resultado)', async () => {
  const f = falso();
  const st = S.criarTrabalho({ converter: f.converter as never, telaAcesa: f.telaAcesa });
  st.getState().iniciar(PEDIDO, META);
  st.getState().cancelar();
  assert.equal(st.getState().cancelando, true);
  await esperar();
  assert.equal(st.getState().fase, 'cancelado');
  assert.equal(st.getState().resultado, null);
  assert.deepEqual(f.telas, [true, false]);
});
await test('store: erro do núcleo vira erro com o código; "tentar de novo" reenvia o mesmo pedido', async () => {
  const f = falso();
  const st = S.criarTrabalho({ converter: f.converter as never, telaAcesa: f.telaAcesa });
  st.getState().iniciar(PEDIDO, META);
  f.reject(new E.ConvertError('GRAVACAO'));
  await esperar();
  assert.equal(st.getState().fase, 'erro');
  assert.equal(st.getState().erro?.codigo, 'GRAVACAO');
  assert.equal(st.getState().erro?.message, E.FRASES.GRAVACAO);
  st.getState().tentarDeNovo();
  assert.equal(f.chamadas.length, 2);
  assert.equal(f.chamadas[1], PEDIDO, 'mesmo pedido');
  f.resolve(RESULTADO);
  await esperar();
  assert.equal(st.getState().fase, 'resultado');
});
await test('store: com refazer, "tentar de novo" monta um pedido novo (bytes lidos de novo), não reenvia o transferido', async () => {
  const f = falso();
  const st = S.criarTrabalho({ converter: f.converter as never, telaAcesa: f.telaAcesa });
  let montagens = 0;
  const refazer = async () => { montagens++; return { ...PEDIDO, entradas: [{ nome: 'x.pdf', bytes: new Uint8Array(2) }] } as never; };
  st.getState().iniciar(PEDIDO, { ...META, refazer } as never);
  f.reject(new E.ConvertError('GRAVACAO'));
  await esperar();
  st.getState().tentarDeNovo();
  await esperar();
  assert.equal(montagens, 1, 'refazer chamado uma vez');
  assert.equal(f.chamadas.length, 2);
  assert.notEqual(f.chamadas[1], PEDIDO, 'pedido novo, não o que o núcleo já transferiu');
  f.resolve(RESULTADO);
  await esperar();
  assert.equal(st.getState().fase, 'resultado');
  assert.equal(st.getState().meta?.refazer, undefined, 'ao terminar, o refazer sai da memória');
});
await test('store: erro que não é do núcleo vira INTERNO, sem o texto original', async () => {
  const f = falso();
  const st = S.criarTrabalho({ converter: f.converter as never, telaAcesa: f.telaAcesa });
  st.getState().iniciar(PEDIDO, META);
  f.reject(new Error('trecho confidencial do documento'));
  await esperar();
  assert.equal(st.getState().erro?.codigo, 'INTERNO');
  assert.ok(!st.getState().erro?.message.includes('confidencial'));
});
await test('store: limpar não mexe no andamento; no erro, volta ao parado', async () => {
  const f = falso();
  const st = S.criarTrabalho({ converter: f.converter as never, telaAcesa: f.telaAcesa });
  st.getState().iniciar(PEDIDO, META);
  st.getState().limpar();
  assert.equal(st.getState().fase, 'andamento');
  f.reject(new E.ConvertError('INVALIDO'));
  await esperar();
  st.getState().limpar();
  assert.equal(st.getState().fase, 'parado');
  assert.equal(st.getState().meta, null);
  assert.equal(st.getState().erro, null);
});

await test('store: a pergunta do OCR é repassada ao núcleo: "sim" só se a tela já perguntou (sem pergunta, recusa)', async () => {
  const f = falso();
  const st = S.criarTrabalho({ converter: f.converter as never, telaAcesa: f.telaAcesa });
  st.getState().iniciar(PEDIDO, { ...META, ocrConfirmado: true });
  assert.equal(f.temConfirmacao(), true);
  assert.equal(await f.confirmar(30), true);
  f.reject(new E.ConvertError('CANCELADO'));
  await esperar();
  st.getState().iniciar(PEDIDO, META);
  assert.equal(await f.confirmar(30), false, 'sem a resposta prévia o OCR não roda');
  f.reject(new E.ConvertError('CANCELADO'));
  await esperar();
});
await test('store: cancelar depois de um PDF gravado (aoConcluir) marca pdfsFicaram; antes de qualquer gravação, não', async () => {
  const f = falso();
  const st = S.criarTrabalho({ converter: f.converter as never, telaAcesa: f.telaAcesa });
  st.getState().iniciar({ entradas: [{ nome: 'a.pdf', bytes: PDF }, { nome: 'b.pdf', bytes: PDF }], para: 'pdf' }, { ...META, para: 'pdf', arquivos: 2 });
  f.progresso({ etapa: 0, fracao: 0.5, feito: 0, total: 1, unidade: 'pagina', arquivo: 2, arquivos: 2, ocr: false });
  f.aoConcluirAt?.({ caminho: '/d/a.pdf', nome: 'a.pdf', tamanho: 1, mime: 'application/pdf' });
  st.getState().cancelar();
  await esperar();
  assert.equal(st.getState().fase, 'cancelado');
  assert.equal(st.getState().pdfsFicaram, true);
  st.getState().limpar();
  assert.equal(st.getState().pdfsFicaram, false, 'limpar zera');

  const g = falso();
  const st2 = S.criarTrabalho({ converter: g.converter as never, telaAcesa: g.telaAcesa });
  st2.getState().iniciar({ entradas: [{ nome: 'a.pdf', bytes: PDF }, { nome: 'b.pdf', bytes: PDF }], para: 'pdf' }, { ...META, para: 'pdf', arquivos: 2 });
  g.progresso({ etapa: 3, fracao: 0.9, feito: 0, total: 1, unidade: 'pagina', arquivo: 2, arquivos: 2, ocr: false });
  st2.getState().cancelar();
  await esperar();
  assert.equal(st2.getState().pdfsFicaram, false, 'em Gravando sem arquivo gravado: nada ficou');
});
await test('store: GRAVACAO durante o cancelamento vira erro, não cancelado', async () => {
  // Núcleo que ignora o abort e só falha a gravação depois (como o commit de um arquivo grande).
  let falhar: ((e: unknown) => void) | null = null;
  const st = S.criarTrabalho({
    converter: (() => new Promise((_res, rej) => { falhar = rej; })) as never,
    telaAcesa: () => undefined,
  });
  st.getState().iniciar(PEDIDO, META);
  st.getState().cancelar();
  falhar?.(new E.ConvertError('GRAVACAO'));
  await esperar();
  assert.equal(st.getState().fase, 'erro');
  assert.equal(st.getState().erro?.codigo, 'GRAVACAO');
});

await test('store: GRAVACAO durante o cancelamento marca erroAoCancelar; GRAVACAO fora dele não', async () => {
  let falhar: ((e: unknown) => void) | null = null;
  const st = S.criarTrabalho({
    converter: (() => new Promise((_res, rej) => { falhar = rej; })) as never,
    telaAcesa: () => undefined,
  });
  st.getState().iniciar(PEDIDO, META);
  st.getState().cancelar();
  falhar?.(new E.ConvertError('GRAVACAO', E.FRASES.GRAVACAO));
  await esperar();
  assert.equal(st.getState().erroAoCancelar, true);
  st.getState().limpar();
  assert.equal(st.getState().erroAoCancelar, false, 'limpar zera');

  const g = falso();
  const st2 = S.criarTrabalho({ converter: g.converter as never, telaAcesa: g.telaAcesa });
  st2.getState().iniciar(PEDIDO, META);
  g.reject(new E.ConvertError('GRAVACAO'));
  await esperar();
  assert.equal(st2.getState().fase, 'erro');
  assert.equal(st2.getState().erroAoCancelar, false, 'sem cancelamento: a dica é a de gravação');
});
await test('store: cancelar com CANCELADO vai para cancelado, nunca para erro', async () => {
  const f = falso();
  const st = S.criarTrabalho({ converter: f.converter as never, telaAcesa: f.telaAcesa });
  st.getState().iniciar(PEDIDO, META);
  st.getState().cancelar();
  await esperar();
  assert.equal(st.getState().fase, 'cancelado');
  assert.equal(st.getState().erroAoCancelar, false);
});
await test('dica da tela de erro: cancelamento com GRAVACAO pede para apagar (sem "libere espaço"); juntar tem dica de tetos', () => {
  const honesta = A.dicaDoErroNaTela('GRAVACAO', { juntar: false, aoCancelar: true });
  assert.equal(honesta, A.DICA_GRAVACAO_AO_CANCELAR);
  assert.match(honesta, /Apague/);
  assert.ok(!/Libere espaço/.test(honesta));
  assert.equal(A.dicaDoErroNaTela('GRAVACAO', { juntar: false, aoCancelar: false }), A.DICA_DO_ERRO.GRAVACAO);
  assert.equal(A.dicaDoErroNaTela('PAGINAS_DEMAIS', { juntar: true, aoCancelar: false }), A.DICA_JUNTAR);
  assert.equal(A.dicaDoErroNaTela('PAGINAS_DEMAIS', { juntar: false, aoCancelar: false }), A.DICA_DO_ERRO.PAGINAS_DEMAIS);
  assert.equal(A.dicaDoErroNaTela('CANCELADO', { juntar: false, aoCancelar: false }), 'Nada foi gravado.');
});
await test('juntar: o aviso dos tetos sai do núcleo (300 MB e 2 000 páginas); soma acima do teto é recusada antes', () => {
  assert.match(A.AVISO_TETOS_JUNTAR, /300 MB/);
  assert.match(A.AVISO_TETOS_JUNTAR, /2 000 páginas/);
  assert.equal(R.excedeTetoJuntar(L.LIMITES.pdf.bytes), false, 'no teto ainda cabe');
  assert.equal(R.excedeTetoJuntar(L.LIMITES.pdf.bytes + 1), true);
  assert.match(A.FRASE_JUNTAR_ESTOURA, /300 MB/);
});
await test('juntar: resultado mostra a conta dos arquivos e o arquivo único', () => {
  assert.equal(R.resumoDoJuntado(3), '3 arquivos juntados em um PDF');
  assert.equal(R.resumoDoJuntado(1), '1 arquivo juntado em um PDF');
});
await test('telas: juntar usa o aviso dos tetos e o botão some na soma acima do teto; resultado usa resumoDoJuntado', () => {
  const pagina = readFileSync(new URL('../src/tools/convert/ParaPdfPagina.tsx', import.meta.url), 'utf8');
  assert.ok(pagina.includes('AVISO_TETOS_JUNTAR') && pagina.includes('excedeTetoJuntar') && pagina.includes('estourouJuntar'));
  const resultado = readFileSync(new URL('../src/tools/convert/Resultado.tsx', import.meta.url), 'utf8');
  assert.ok(resultado.includes('dicaDoErroNaTela') && resultado.includes('resumoDoJuntado'));
  assert.ok(!resultado.includes('DICA_DO_ERRO[erro.codigo]'), 'a dica passa pela função (cancelamento tem a sua)');
});

/* ---------- ponte falsa ---------- */
await test('ponte: padrão sem nativo responde "falhou" (nada de rede nem de atalho)', async () => {
  P.resetarPonteConversao();
  const r = await P.ponteConversao().abrirConvertido({ caminho: '/x', nome: 'x', mime: 'x' });
  assert.equal(r, 'falhou');
  assert.equal(await P.ponteConversao().compartilharConvertidos([]), 'falhou');
});
await test('ponte: a janela troca as funções; as que não foram trocadas continuam', async () => {
  P.resetarPonteConversao();
  const chamadas: string[] = [];
  P.configurarPonteConversao({ abrirConvertido: async () => { chamadas.push('abrir'); return 'sem-aplicativo'; }, telaAcesa: l => { chamadas.push(`tela:${l}`); } });
  assert.equal(await P.ponteConversao().abrirConvertido({ caminho: '/x', nome: 'x', mime: 'x' }), 'sem-aplicativo');
  P.ponteConversao().telaAcesa(true);
  assert.deepEqual(chamadas, ['abrir', 'tela:true']);
  assert.equal(await P.ponteConversao().compartilharConvertidos([]), 'falhou');
  P.resetarPonteConversao();
});

/* ---------- rotas e cumprimento das regras de tela ---------- */
await test('rotas: /ferramentas/converter (com :id opcional, pelo ToolRoute) e /ferramentas/para-pdf', () => {
  assert.deepEqual(Ro.ferramentasDeConversao.map(r => r.route), ['/ferramentas/converter', '/ferramentas/para-pdf']);
  assert.equal(new Set(Ro.ferramentasDeConversao.map(r => r.id)).size, 2, 'ids únicos (chave da lista)');
  for (const r of Ro.ferramentasDeConversao) {
    assert.ok(typeof r.label === 'string' && r.label.length > 0);
    assert.ok(r.Page, 'tem página lazy');
    assert.ok(!r.route.includes(':'), 'a rota base não leva :id');
  }
});
await test('telas: sem HTML bruto, sem cor em hexadecimal solta e sem captura da câmera', () => {
  const pasta = new URL('../src/tools/convert/', import.meta.url);
  const arquivos = readdirSync(pasta).filter(f => /\.tsx?$/.test(f));
  assert.ok(arquivos.length >= 8, `arquivos: ${arquivos.join(', ')}`);
  for (const f of arquivos) {
    const txt = readFileSync(new URL(f, pasta), 'utf8');
    assert.ok(!/dangerouslySetInnerHTML|innerHTML/.test(txt), `${f}: HTML bruto`);
    assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(txt.replace(/\/\/.*$/gm, '')), `${f}: cor em hexadecimal`);
    assert.ok(!/\bcapture\b/.test(txt), `${f}: atributo capture`);
  }
});

console.log(`\n${passed} ok, ${failed} falhas`);
process.exit(failed ? 1 : 0);
