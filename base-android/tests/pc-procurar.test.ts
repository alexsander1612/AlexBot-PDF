// node tests/pc-procurar.test.ts : tela Procurar PDFs (PC), Íris 12/12/2026.
// Confere a lógica pura da tela (busca sem acento, ordenação, agrupamento, lista virtual, formatação), o simulador da
// ponte com as mesmas regras do principal (uma varredura por vez, cancelamento, limite), e que a rota e o botão existem
// só no PC. Não abre janela: a conferência visual no Electron é feita pela captura.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { ItemEscaneado } from '../src/desktop/ponte.ts';
import {
  filtrarItens, ordenarItens, montarLinhas, posicoesDasLinhas, janelaVisivel, truncarLocal, formatarBytes,
  normalizarTexto, ALTURA_CABECALHO, ALTURA_ITEM, FOLGA_LINHAS, TEXTO_BALAO,
} from '../src/pages/procurar/logica.ts';
import { criarSimulador } from '../src/pages/procurar/simulador.ts';

let n = 0;
async function teste(nome: string, fn: () => void | Promise<void>): Promise<void> { await fn(); n++; console.log(`ok ${n} ${nome}`); }
const lerSrc = (rel: string) => readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8');

const itens: ItemEscaneado[] = [
  { id: 'a', nome: 'Relatório final.pdf', pasta: 'Documentos', bytes: 2048, modificadoMs: 3000 },
  { id: 'b', nome: 'contrato 10.pdf', pasta: 'Downloads', bytes: 5 * 1024 * 1024, modificadoMs: 1000 },
  { id: 'c', nome: 'contrato 2.pdf', pasta: 'Documentos', bytes: 900, modificadoMs: 2000 },
];

await teste('busca ignora acento e maiúscula ("relatorio" acha "Relatório")', () => {
  assert.equal(normalizarTexto('Relatório'), 'relatorio');
  assert.deepEqual(filtrarItens(itens, 'relatorio').map((i) => i.id), ['a']);
  assert.equal(filtrarItens(itens, '   ').length, 3, 'busca vazia devolve tudo');
});

await teste('ordenar por nome usa a ordem do português (contrato 2 antes de contrato 10)', () => {
  const nomes = ordenarItens(itens, 'nome').map((i) => i.nome);
  assert.deepEqual(nomes, ['contrato 2.pdf', 'contrato 10.pdf', 'Relatório final.pdf']);
});

await teste('ordenar por data (mais recente primeiro) e por tamanho (maior primeiro)', () => {
  assert.deepEqual(ordenarItens(itens, 'data').map((i) => i.id), ['a', 'c', 'b']);
  assert.deepEqual(ordenarItens(itens, 'tamanho').map((i) => i.id), ['b', 'a', 'c']);
});

await teste('ordenar não muda a lista original', () => {
  const antes = itens.map((i) => i.id).join();
  ordenarItens(itens, 'pasta');
  assert.equal(itens.map((i) => i.id).join(), antes);
});

await teste('agrupar por pasta põe um cabeçalho com a quantidade antes de cada grupo', () => {
  const ord = ordenarItens(itens, 'pasta');
  const linhas = montarLinhas(ord, true);
  const cabs = linhas.filter((l) => l.tipo === 'cab');
  assert.deepEqual(cabs.map((c) => [c.tipo === 'cab' ? c.pasta : '', c.tipo === 'cab' ? c.qtd : 0]), [['Documentos', 2], ['Downloads', 1]]);
  assert.equal(linhas.length, 5, '2 cabeçalhos + 3 arquivos');
});

await teste('sem agrupar, uma linha por arquivo', () => {
  assert.equal(montarLinhas(itens, false).length, 3);
});

await teste('lista virtual: 50.000 linhas e só uma janela pequena é montada', () => {
  const grande: ItemEscaneado[] = Array.from({ length: 50000 }, (_, i) => ({ id: `x${i}`, nome: `a${i}.pdf`, pasta: 'P', bytes: i, modificadoMs: i }));
  const linhas = montarLinhas(grande, false);
  const topos = posicoesDasLinhas(linhas);
  assert.equal(topos[linhas.length], 50000 * ALTURA_ITEM, 'altura total = soma das linhas');
  const j = janelaVisivel(topos, 0, 480);
  assert.equal(j.inicio, 0);
  assert.ok(j.fim - j.inicio < 40, `janela pequena (${j.fim - j.inicio} linhas)`);
  const meio = janelaVisivel(topos, 25000 * ALTURA_ITEM, 480);
  assert.ok(meio.inicio <= 25000 && meio.fim > 25000 + 5, 'a janela cobre a rolagem no meio');
  assert.equal(janelaVisivel(topos, 50000 * ALTURA_ITEM + 9999, 480).fim, 50000, 'rolagem além do fim não passa do total');
});

await teste('janela com cabeçalhos mistura alturas diferentes sem erro', () => {
  const topos = posicoesDasLinhas(montarLinhas(ordenarItens(itens, 'pasta'), true));
  assert.equal(topos[0], 0);
  assert.equal(topos[1], ALTURA_CABECALHO);
  const j = janelaVisivel(topos, 0, 10000);
  assert.equal(j.fim, topos.length - 1, 'tudo cabe: monta todas');
  assert.ok(j.inicio === 0 && FOLGA_LINHAS > 0);
});

await teste('nome e tamanho em texto: encurta com reticências e formata bytes em pt-BR', () => {
  assert.equal(truncarLocal('curto'), 'curto');
  const longo = 'a'.repeat(60);
  const cortado = truncarLocal(longo, 20);
  assert.ok(cortado.length <= 20, 'cabe no limite');
  assert.ok(cortado.includes('…'));
  assert.equal(formatarBytes(900), '900 B');
  assert.equal(formatarBytes(5 * 1024 * 1024), '5 MB');
  assert.equal(formatarBytes(1536), '1,5 KB');
});

await teste('o balão diz com clareza o que é lido (nome, tamanho, data), em quais unidades, e que não abre nem envia (redação do Sérgio, 12/12/2026)', () => {
  assert.equal(TEXTO_BALAO, 'Vou procurar os arquivos .pdf nas suas pastas e em todas as unidades fixas do PC, deixando de fora as pastas do Windows e de programas. Eu só leio o nome, o tamanho e a data. Não abro nem envio nada.');
  assert.match(TEXTO_BALAO, /unidades fixas/);
  assert.match(TEXTO_BALAO, /só leio o nome, o tamanho e a data/);
  assert.match(TEXTO_BALAO, /Não abro nem envio nada/);
});

await teste('frases de privacidade do PC travadas (redações do Sérgio) e as antigas não voltam', () => {
  const bv = lerSrc('ui/apresentador/boasvindas.ts');
  const rg = lerSrc('ui/apresentador/regras.ts');
  assert.ok(bv.includes('Os seus arquivos ficam neste PC. O código do programa não os envia para a internet.'));
  assert.ok(bv.includes('e o código do programa não os envia para a internet.'));
  assert.ok(rg.includes('Tudo acontece no seu PC; a conversão não precisa de internet.'));
  assert.ok(rg.includes('Essas configurações ficam só neste PC.'));
  assert.ok(rg.includes('Sem anúncios, sem envio de dados e com os seus arquivos só no seu PC.'));
  for (const antiga of ['Nada disso sai do seu PC.', 'Tudo acontece no seu PC, sem internet.', 'Sem anúncios, sem internet e com os seus arquivos só no seu PC.', 'O programa não envia seus arquivos para a internet.']) {
    assert.ok(!bv.includes(antiga) && !rg.includes(antiga), `frase antiga saiu: ${antiga}`);
  }
});

await teste('simulador: uma varredura devolve os itens com id, nome e pasta (só nome, sem caminho)', async () => {
  const s = criarSimulador({ total: 7, pastas: ['Documentos', 'Downloads'] });
  const r = await s.escanearPdfs();
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.total, 7);
  assert.equal(r.itens[0].pasta, 'Documentos');
  assert.ok(!r.itens.some((i) => i.pasta.includes('\\') || i.pasta.includes('/')), 'pasta é só o nome');
  assert.equal(r.interrompido, false);
  assert.equal(r.limiteAtingido, false);
});

await teste('simulador: segunda chamada durante a varredura é recusada ("em-andamento")', async () => {
  const s = criarSimulador({ total: 2000, atrasoMs: 2 });
  const primeira = s.escanearPdfs();
  const segunda = await s.escanearPdfs();
  assert.deepEqual(segunda, { ok: false, motivo: 'em-andamento' });
  await primeira;
});

await teste('simulador: cancelar devolve o que já achou, com interrompido true', async () => {
  const s = criarSimulador({ total: 50000, atrasoMs: 1 });
  const p = s.escanearPdfs();
  setTimeout(() => s.cancelarEscaneamento(), 5);
  const r = await p;
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.interrompido, true);
  assert.ok(r.itens.length > 0 && r.itens.length < 50000, `achou ${r.itens.length} antes de parar`);
});

await teste('simulador: passa do limite e marca limiteAtingido (50.000)', async () => {
  const s = criarSimulador({ total: 50005 });
  const r = await s.escanearPdfs();
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.total, 50000);
  assert.equal(r.limiteAtingido, true);
});

await teste('progresso chega à tela e cancelar a inscrição para de avisar', async () => {
  const s = criarSimulador({ total: 1000, atrasoMs: 0 });
  let avisos = 0;
  const parar = s.aoProgressoEscaneamento(() => { avisos++; });
  await s.escanearPdfs();
  assert.ok(avisos > 0, 'avisou pelo menos uma vez');
  parar();
  const antes = avisos;
  await s.escanearPdfs();
  assert.equal(avisos, antes, 'depois de parar, não avisa mais');
});

await teste('a tela e a barra só existem no PC: rota /procurar, botão entre Ferramentas e AlexBot, sem Android', () => {
  const main = lerSrc('main.tsx');
  assert.match(main, /lazy\(\(\) => import\('\.\/pages\/procurar\/ProcurarPage'\)\)/);
  assert.match(main, /<Route path="\/procurar" element=\{<ProcurarPage \/>\} \/>/);
  const barra = lerSrc('app/PcBarra.tsx');
  assert.match(barra, /rota: '\/procurar', rotulo: 'Procurar PDFs', Icone: ScanSearch/);
  const pos = (s: string) => barra.indexOf(s);
  assert.ok(pos("rotulo: 'Ferramentas'") < pos("rotulo: 'Procurar PDFs'") && pos("rotulo: 'Procurar PDFs'") < pos("title=\"AlexBot\""), 'ordem: Ferramentas, Procurar PDFs, AlexBot');
  assert.match(lerSrc('pages/procurar/ProcurarPage.tsx'), /if \(!modoPC\(\)\) return <Navigate to="\/arquivos" replace \/>/);
});

await teste('o CSS da tela tem a guarda de movimento reduzido e só vale no PC', () => {
  const css = lerSrc('styles/pc.css');
  assert.match(css, /html\[data-reduzir-animacoes="1"\] \.pc-procura \*/);
  assert.match(css, /html\[data-plataforma="pc"\] \.pc-procura \{/);
  assert.equal((css.match(/!important/g) ?? []).length, 0, 'sem !important em pc.css');
});

console.log(`\n${n} testes ok (pc-procurar)`);
