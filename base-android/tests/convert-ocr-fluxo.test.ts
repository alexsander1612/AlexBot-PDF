// tests/convert-ocr-fluxo.test.ts : regressão do OCR no fluxo de conversão (Íris, Fase C, correção do PDF escaneado).
// Roda com: node tests/convert-ocr-fluxo.test.ts
// Caso que falhava: PDF cuja página é só uma imagem (sem texto) e cuja imagem não cobre a folha toda (margem branca).
// A tela dizia "parece escaneado", mas a detecção por página exigia 80% da folha: o OCR nunca era pedido e o DOCX
// saía só com a imagem. Aqui o PDF é montado à mão (sem navegador), lido pelo pdf.js de verdade, passa pelo
// executarPedido com o worker real (leitores e escritores do registro) e o MOTOR de OCR é simulado.
// Único trecho simulado da página: a renderização da página inteira (canvas não existe no node), que o OCR usa só
// para pegar a imagem que vai para o motor.
import './convert-node.ts';
import assert from 'node:assert/strict';
import { unzipSync } from 'fflate';

const R = new URL('../src/core/convert/', import.meta.url).pathname;
const { executarPedido } = await import(R + 'job.ts');
const { depsDoWorker, fonteDePaginas } = await import(R + 'registro.ts');
const { criarNucleo } = await import(R + 'nucleo.ts');
const { ClienteConversao } = await import(R + 'cliente.ts');
const { criarEtapaOcr } = await import(R + 'ocr/etapa.ts');
const { precisaDeOcr } = await import(R + 'ocr/detectar.ts');

let passed = 0, failed = 0;
async function test(name: string, fn: () => unknown) {
  try { await fn(); passed++; console.log('ok  ', name); }
  catch (e) { failed++; console.log('FALHOU', name, '\n   ', (e as Error).message); }
}
const enc = new TextEncoder(), dec = new TextDecoder();
const TEXTO_OCR = 'Texto reconhecido pelo OCR';

/* ---------- PDF escaneado sintético: uma página, uma imagem em tons de cinza, nenhum texto ---------- */

function pdfSoComImagem(): Uint8Array {
  const pixels = new Uint8Array(64 * 64);
  for (let i = 0; i < pixels.length; i++) pixels[i] = (i * 7) & 255;
  const conteudo = enc.encode('q 540 0 0 700 27 70 cm /Im0 Do Q\n');
  const objetos: Uint8Array[] = [
    enc.encode('<< /Type /Catalog /Pages 2 0 R >>'),
    enc.encode('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'),
    enc.encode('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>'),
    concatenar(enc.encode('<< /Type /XObject /Subtype /Image /Width 64 /Height 64 /ColorSpace /DeviceGray /BitsPerComponent 8 /Length 4096 >>\nstream\n'), pixels, enc.encode('\nendstream')),
    concatenar(enc.encode(`<< /Length ${conteudo.length} >>\nstream\n`), conteudo, enc.encode('endstream')),
  ];
  const partes: Uint8Array[] = [enc.encode('%PDF-1.4\n')];
  const offsets: number[] = [];
  let tamanho = partes[0].length;
  objetos.forEach((corpo, i) => {
    offsets.push(tamanho);
    const cab = enc.encode(`${i + 1} 0 obj\n`), fim = enc.encode('\nendobj\n');
    partes.push(cab, corpo, fim);
    tamanho += cab.length + corpo.length + fim.length;
  });
  const xref = ['xref', `0 ${objetos.length + 1}`, '0000000000 65535 f '];
  for (const o of offsets) xref.push(String(o).padStart(10, '0') + ' 00000 n ');
  xref.push('trailer', `<< /Size ${objetos.length + 1} /Root 1 0 R >>`, 'startxref', String(tamanho), '%%EOF', '');
  partes.push(enc.encode(xref.join('\n')));
  return concatenar(...partes);
}
function concatenar(...ps: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(ps.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of ps) { out.set(p, o); o += p.length; }
  return out;
}

/* ---------- motor de OCR simulado ---------- */

function motorSimulado() {
  const chamadas: number[] = [];
  return {
    chamadas,
    ativo: false,
    async preparar() {},
    encerrar() {},
    async reconhecer(_imagem: unknown, o: { dpi: number }) {
      chamadas.push(o.dpi);
      const palavras = TEXTO_OCR.split(' ').map((t, i) => ({ texto: t, caixa: { x: 40 + i * 70, y: 60, largura: 60, altura: 16 }, confianca: 95, linha: 0 }));
      const linha = { texto: TEXTO_OCR, caixa: { x: 40, y: 60, largura: 300, altura: 16 }, confianca: 95, alturaLetra: 12, bloco: 0, paragrafo: 0, palavras };
      return { largura: 1240, altura: 1754, dpi: o.dpi, texto: TEXTO_OCR, confianca: 95, linhas: [linha], palavras, baixaConfianca: 0, inclinacao: 0 };
    },
  };
}

/* ---------- worker em memória com o núcleo real ---------- */

function workerEmMemoria() {
  const canal = new MessageChannel();
  const nucleo = criarNucleo({ enviar: (m, t) => canal.port2.postMessage(m, t ?? []) }, depsDoWorker());
  canal.port2.onmessage = (e: MessageEvent) => nucleo.receber(e.data);
  const w = {
    onmessage: null as null | ((e: { data: unknown }) => void), onerror: null,
    postMessage(m: unknown, t?: Transferable[]) { canal.port1.postMessage(m, t ?? []); },
    terminate() { canal.port1.close(); canal.port2.close(); },
  };
  canal.port1.onmessage = (e: MessageEvent) => w.onmessage?.({ data: e.data });
  canal.port1.unref(); canal.port2.unref();
  return w;
}

/** Fonte real do registro, com a renderização de página (modos 'inteira' e 'sem-texto') trocada por uma imagem fixa (sem canvas no node). */
function fonteComFundoFalso(fonte: { abrir: (...a: unknown[]) => Promise<any> }) {
  return {
    async abrir(bytes: Uint8Array, opcoes: unknown, ctx: unknown) {
      const abertas = await fonte.abrir(bytes, opcoes, ctx);
      return {
        ...abertas,
        async extrair(indice: number, pedido: { modo: string; dpi: number }, c: unknown) {
          if (pedido.modo === 'texto') return abertas.extrair(indice, pedido, c);
          return {
            crua: { indice, largura: 595, altura: 842, itens: [], tracos: [], imagens: [{ imagem: 'fundo-falso', x: 27, y: 70, largura: 540, altura: 700 }], fundo: 'fundo-falso' },
            imagens: [{ id: 'fundo-falso', mime: 'image/jpeg', bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), largura: 595, altura: 842 }],
          };
        },
      };
    },
  };
}

/** Converte o PDF escaneado e devolve a saída (nome, bytes) e quantas vezes o motor foi chamado. */
async function converterEscaneado(para: string, ocr: 'auto' | 'sempre' | 'nunca', saida: Record<string, unknown> = {}) {
  const motor = motorSimulado();
  const gravados: { nome: string; bytes: Uint8Array }[] = [];
  const gravador = {
    async abrir(p: { nome: string; mime: string }) {
      const pedacos: Uint8Array[] = [];
      return {
        async escrever(b: Uint8Array) { pedacos.push(b.slice(0)); },
        async concluir() {
          const total = concatenar(...pedacos);
          gravados.push({ nome: p.nome, bytes: total });
          return { caminho: '', nome: p.nome, tamanho: total.length, mime: p.mime };
        },
        async abortar() {},
      };
    },
    async descartar() {},
  };
  const fonte = fonteDePaginas;
  const deps = {
    criarCliente: () => new ClienteConversao({ criarWorker: () => workerEmMemoria() }),
    gravador,
    fontesDePaginas: async (formato: string) => {
      const f = await fonte(formato as never);
      return f ? fonteComFundoFalso(f as never) : null;
    },
    ocr: () => criarEtapaOcr(motor as never),
  };
  const pedido = { entradas: [{ nome: 'escaneado.pdf', bytes: pdfSoComImagem() }], para: para as never, entrada: { ocr }, saida };
  await executarPedido(pedido as never, { progresso() {}, sinal: new AbortController().signal }, deps as never);
  return { motor: motor.chamadas.length, gravados };
}

function textoDoDocx(bytes: Uint8Array): string {
  const xml = dec.decode(unzipSync(bytes)['word/document.xml']);
  return xml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
}

/* ============================== testes ============================== */

await test('detecção: PDF com a imagem cobrindo ~48% da folha e sem texto é escaneado (regra do conteúdo)', () => {
  const pagina = { largura: 842, altura: 595, itens: [], imagens: [{ x: 36, y: 142.42, largura: 769.89, altura: 310.44 }] };
  assert.equal(precisaDeOcr(pagina), true);
});

await test('OCR automático (auto) em PDF escaneado para DOCX: o motor é chamado e o texto reconhecido sai no DOCX', async () => {
  const r = await converterEscaneado('docx', 'auto');
  assert.ok(r.motor >= 1, `o motor de OCR não foi chamado (chamadas: ${r.motor})`);
  assert.equal(r.gravados.length, 1);
  const texto = textoDoDocx(r.gravados[0].bytes);
  assert.ok(texto.includes(TEXTO_OCR), `texto reconhecido ausente no DOCX: "${texto.slice(0, 200)}"`);
});

await test('OCR sempre (sempre) em PDF escaneado para DOCX: o motor é chamado e o texto sai no DOCX', async () => {
  const r = await converterEscaneado('docx', 'sempre');
  assert.ok(r.motor >= 1, `o motor não foi chamado (chamadas: ${r.motor})`);
  assert.ok(textoDoDocx(r.gravados[0].bytes).includes(TEXTO_OCR));
});

await test('OCR automático em PDF escaneado para TXT: o texto reconhecido sai no arquivo', async () => {
  const r = await converterEscaneado('txt', 'auto');
  assert.ok(r.motor >= 1, `o motor não foi chamado (chamadas: ${r.motor})`);
  assert.ok(dec.decode(r.gravados[0].bytes).includes(TEXTO_OCR));
});

await test('OCR automático em PDF escaneado para DOCX "Aparência idêntica": o motor é chamado e o texto sai no DOCX', async () => {
  const r = await converterEscaneado('docx', 'auto', { modoWord: 'identico' });
  assert.ok(r.motor >= 1, `o motor não foi chamado (chamadas: ${r.motor})`);
  assert.ok(textoDoDocx(r.gravados[0].bytes).includes(TEXTO_OCR), 'texto reconhecido ausente no DOCX idêntico');
});

await test('OCR desligado (nunca): o motor não é chamado', async () => {
  const r = await converterEscaneado('docx', 'nunca');
  assert.equal(r.motor, 0, 'o motor foi chamado com o OCR desligado');
});

console.log(`\n${passed} ok, ${failed} falharam`);
process.exitCode = failed ? 1 : 0;
