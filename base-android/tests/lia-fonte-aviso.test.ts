// node tests/lia-fonte-aviso.test.ts : texto livre com caracteres fora do WinAnsi.
// Se a fonte embutida falha ao carregar, o texto cai na Helvetica com troca de caracteres e a gravação
// devolve o aviso FONTE_TROCADA (a tela mostra o aviso). Sem falha, ou com texto WinAnsi, não há aviso.
import { PDFDocument, PDFName, PDFArray } from '@cantoo/pdf-lib';
import assert from 'node:assert/strict';
import { applyEditsDetalhadoImpl } from '../src/core/edit/apply.ts';
import { AVISO_FONTE_TROCADA } from '../src/core/edit/avisos.ts';
import type { EditOp } from '../src/core/edit/ops.ts';

/** PDF de uma página em branco, para gravar a anotação de texto livre. */
async function paginaEmBranco(): Promise<Uint8Array> {
  const d = await PDFDocument.create();
  d.addPage([595, 842]);
  return d.save();
}

/** Operação de texto livre com o texto dado (uma caixa só). */
const operacao = (text: string): EditOp => ({
  id: 'ft-aviso', kind: 'freeText', pageIndex: 0, rect: [60, 200, 360, 260], text, size: 12, color: [0, 0, 0],
} as EditOp);

/** Carregador de fonte que sempre falha (simula a fonte embutida ausente). Conta as chamadas. */
function carregadorQueFalha() {
  let chamadas = 0;
  const fontFor = async () => { chamadas++; throw new Error('fonte de teste indisponível'); };
  return { fontFor, chamadas: () => chamadas };
}

/** Número de anotações da primeira página do PDF gravado. */
async function quantasAnotacoes(bytes: Uint8Array): Promise<number> {
  const d = await PDFDocument.load(bytes);
  const annots = d.getPage(0).node.lookup(PDFName.of('Annots'));
  return annots instanceof PDFArray ? annots.size() : 0;
}

const base = await paginaEmBranco();

// (a) texto fora do WinAnsi + fonte que falha: grava, avisa e mantém a anotação
{
  const falha = carregadorQueFalha();
  const r = await applyEditsDetalhadoImpl(base, [operacao('Valor ≥ 3 → ok')], {}, { fontFor: falha.fontFor });
  assert.deepEqual(r.avisos, [AVISO_FONTE_TROCADA]);
  assert.equal(falha.chamadas(), 1);
  assert.equal(await quantasAnotacoes(r.bytes), 1);
}

// (b) texto fora do WinAnsi com a fonte real: sem aviso
{
  const r = await applyEditsDetalhadoImpl(base, [operacao('Valor ≥ 3 → ok')], {});
  assert.deepEqual(r.avisos, []);
  assert.equal(await quantasAnotacoes(r.bytes), 1);
}

// (c) texto WinAnsi com fonte que falha: a fonte nem é pedida, então sem aviso
{
  const falha = carregadorQueFalha();
  const r = await applyEditsDetalhadoImpl(base, [operacao('Texto simples com acentos çãé')], {}, { fontFor: falha.fontFor });
  assert.deepEqual(r.avisos, []);
  assert.equal(falha.chamadas(), 0);
  assert.equal(await quantasAnotacoes(r.bytes), 1);
}

console.log('lia-fonte-aviso: 3 casos OK');
