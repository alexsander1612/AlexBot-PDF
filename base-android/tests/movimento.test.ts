// tests/movimento.test.ts : lógica pura do movimento (Ritmo, Fase C onda 1; src/ui/movimento). Roda com: node tests/movimento.test.ts
// Cobre: reduzir animações (regra e fonte), tempos (leitura de tokens com reserva), direção e plano da troca de tela,
// pilha de camadas (interrupção e reversão), escalonamento com teto, máquina do toque (cancelamento) e o perseguidor
// de progresso. O que depende de navegador (element.animate, foco, inert) NÃO é testado aqui.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ATRIBUTO_REDUZIR, criarFonteReduzir, deveReduzir, movimentoLiberado, reduzirAnimacoes, assinarReduzir,
  type AmbienteReduzir,
} from '../src/ui/movimento/reduzir.ts';
import {
  MEDIDAS, RESERVA_CURVAS, RESERVA_DURACOES, TOKENS_DE_CURVA, TOKENS_DE_DURACAO, lerCurva, lerDuracao, montarTempos, tempos,
} from '../src/ui/movimento/tempos.ts';
import {
  POSES, avancarPilha, chaveDaTela, concluirSaida, direcaoDaTroca, pilhaInicial, planoDaTroca, posesDaDirecao, type Pilha,
  CHAVE_ABAS, modoDaTelaNoApp,
} from '../src/ui/movimento/troca.ts';
import { atrasoDeItem, atrasosDeEntrada, animarEntrada } from '../src/ui/movimento/entrada.ts';
import {
  TOQUE_EM_REPOUSO, estadoDoToque, inclinacaoDoToque, passoDoToque, pontoNaCaixa, reflexoDoToque,
  type EventoDeToque, type MemoriaDoToque,
} from '../src/ui/movimento/toque.ts';
import { criarPerseguidor, emDegraus, porCento, seguirProgresso } from '../src/ui/movimento/progresso.ts';
import { abrirOnda, assentar, pulsar } from '../src/ui/movimento/conclusao.ts';

let passed = 0, failed = 0;
async function test(name: string, fn: () => unknown) {
  try { await fn(); passed++; console.log('ok  ', name); }
  catch (e) { failed++; console.log('FALHOU', name, '\n   ', (e as Error).message); }
}

/* ============================== reduzir animações ============================== */

await test('reduzir: regra = atributo "1" OU preferência do sistema; outros valores do atributo não ligam', () => {
  assert.equal(deveReduzir(null, false), false);
  assert.equal(deveReduzir('1', false), true);
  assert.equal(deveReduzir(null, true), true);
  assert.equal(deveReduzir('1', true), true);
  for (const v of ['', '0', 'true', 'sempre', ' 1']) assert.equal(deveReduzir(v, false), false, `atributo "${v}"`);
  assert.equal(deveReduzir(undefined, false), false);
});

await test('reduzir: o nome do atributo é o mesmo que a Luna escreve em src/core/settings.ts', () => {
  const fonte = readFileSync(new URL('../src/core/settings.ts', import.meta.url), 'utf8');
  const m = /REDUZIR_ATTR\s*=\s*'([^']+)'/.exec(fonte);
  assert.ok(m, 'settings.ts exporta REDUZIR_ATTR');
  assert.equal(m[1], ATRIBUTO_REDUZIR);
  assert.match(fonte, /setAttribute\(REDUZIR_ATTR,\s*'1'\)/, 'o valor ligado é "1"');
});

function ambienteDeMentira() {
  let atributo: string | null = null;
  let sistema = false;
  const ouvMidia = new Set<() => void>();
  const ouvAtrib = new Set<() => void>();
  const amb: AmbienteReduzir = {
    lerAtributo: () => atributo,
    consulta: {
      get matches() { return sistema; },
      addEventListener: (_t, fn) => { ouvMidia.add(fn); },
      removeEventListener: (_t, fn) => { ouvMidia.delete(fn); },
    },
    observarAtributo(fn) { ouvAtrib.add(fn); return () => { ouvAtrib.delete(fn); }; },
  };
  return {
    amb,
    porAtributo(v: string | null) { atributo = v; for (const f of [...ouvAtrib]) f(); },
    porSistema(v: boolean) { sistema = v; for (const f of [...ouvMidia]) f(); },
    observadores: () => ouvMidia.size + ouvAtrib.size,
  };
}

await test('reduzir: a fonte lê na hora, avisa só quando o valor MUDA e reage ao sistema e ao ajuste do app', () => {
  const a = ambienteDeMentira();
  const fonte = criarFonteReduzir(a.amb);
  assert.equal(fonte.ler(), false);
  a.porAtributo('1');
  assert.equal(fonte.ler(), true, 'lê sem precisar de assinante');
  a.porAtributo(null);

  const vistos: boolean[] = [];
  const cancelar = fonte.assinar(v => vistos.push(v));
  a.porSistema(true);                 // sistema liga
  a.porAtributo('1');                 // app liga também: o valor continua true, não avisa
  a.porSistema(false);                // sistema desliga, app segura: continua true, não avisa
  a.porAtributo(null);                // app desliga: agora sim
  a.porAtributo('0');                 // valor que não liga: continua false
  assert.deepEqual(vistos, [true, false]);
  cancelar();
  a.porSistema(true);
  assert.deepEqual(vistos, [true, false], 'depois de cancelar não avisa mais');
  assert.equal(fonte.ler(), true);
});

await test('reduzir: os observadores só existem enquanto há assinante; cancelar duas vezes é inofensivo; a mesma função pode assinar duas vezes', () => {
  const a = ambienteDeMentira();
  const fonte = criarFonteReduzir(a.amb);
  assert.equal(a.observadores(), 0);
  let n = 0;
  const fn = () => { n++; };
  const c1 = fonte.assinar(fn), c2 = fonte.assinar(fn);
  assert.equal(a.observadores(), 2);
  assert.equal(fonte.assinantes(), 2);
  a.porSistema(true);
  assert.equal(n, 2);
  c1(); c1();
  assert.equal(fonte.assinantes(), 1);
  assert.equal(a.observadores(), 2, 'ainda há um assinante');
  a.porSistema(false);
  assert.equal(n, 3);
  c2();
  assert.equal(a.observadores(), 0);
  // religar: parte do valor atual, sem aviso falso
  a.porSistema(true);
  const vistos: boolean[] = [];
  const c3 = fonte.assinar(v => vistos.push(v));
  a.porAtributo('1');
  assert.deepEqual(vistos, []);
  a.porSistema(false); a.porAtributo(null);
  assert.deepEqual(vistos, [false]);
  c3();
});

await test('reduzir: ambiente sem matchMedia (consulta null) e WebView antigo (addListener) funcionam', () => {
  let atributo: string | null = null;
  const semMidia = criarFonteReduzir({ lerAtributo: () => atributo, consulta: null, observarAtributo: () => () => {} });
  assert.equal(semMidia.ler(), false);
  atributo = '1';
  assert.equal(semMidia.ler(), true);

  let sistema = false; let ouvinte: (() => void) | null = null;
  const antigo = criarFonteReduzir({
    lerAtributo: () => null,
    consulta: { get matches() { return sistema; }, addListener: fn => { ouvinte = fn; }, removeListener: () => { ouvinte = null; } },
    observarAtributo: () => () => {},
  });
  const vistos: boolean[] = [];
  const c = antigo.assinar(v => vistos.push(v));
  sistema = true; (ouvinte as (() => void) | null)?.();
  assert.deepEqual(vistos, [true]);
  c();
  assert.equal(ouvinte, null);
});

await test('reduzir: fora do navegador (node) nada quebra e nada anima', () => {
  assert.equal(reduzirAnimacoes(), false);
  assert.equal(movimentoLiberado(), false, 'sem Web Animations API não há movimento');
  const c = assinarReduzir(() => {});
  c();
  assert.deepEqual(pulsar(null), []);
  assert.deepEqual(abrirOnda(undefined, { forte: true }), []);
  assert.deepEqual(assentar(null), []);
  const cancelar = animarEntrada([]);
  cancelar();
});

/* ============================== tempos ============================== */

await test('tempos: lerDuracao aceita ms e s; lixo, negativo e absurdo caem na reserva', () => {
  assert.equal(lerDuracao('120ms', 1), 120);
  assert.equal(lerDuracao(' 300ms ', 1), 300);
  assert.equal(lerDuracao('0.3s', 1), 300);
  assert.equal(lerDuracao('.16s', 1), 160);
  assert.equal(lerDuracao('2S', 1), 2000);
  assert.equal(lerDuracao('0ms', 7), 0);
  for (const ruim of ['', '  ', '120', 'ms', '-90ms', 'calc(1ms)', '1e3ms', '14s', '999999ms', null, undefined]) {
    assert.equal(lerDuracao(ruim, 77), 77, `"${ruim}"`);
  }
});

await test('tempos: lerCurva só devolve o que element.animate aceita; o resto cai na reserva', () => {
  assert.equal(lerCurva('linear', 'ease'), 'linear');
  assert.equal(lerCurva(' Ease-Out ', 'linear'), 'ease-out');
  assert.equal(lerCurva('cubic-bezier(.2,.7,.2,1)', 'linear'), 'cubic-bezier(0.2,0.7,0.2,1)');
  assert.equal(lerCurva('cubic-bezier(.3, 2.2, .5, 1)', 'linear'), 'cubic-bezier(0.3,2.2,0.5,1)', 'y pode passar de 1 (mola)');
  assert.equal(lerCurva('cubic-bezier(.34,-0.56,.64,1)', 'linear'), 'cubic-bezier(0.34,-0.56,0.64,1)');
  for (const ruim of ['', 'mola', 'cubic-bezier(1.2,0,0,1)', 'cubic-bezier(0,0,-.1,1)', 'cubic-bezier(.2,.7,.2)', 'cubic-bezier(a,b,c,d)',
    'cubic-bezier(.2,.7,.2,1);x', 'steps(4)', 'var(--curva)', null, undefined]) {
    assert.equal(lerCurva(ruim, 'ease'), 'ease', `"${ruim}"`);
  }
  for (const c of Object.values(RESERVA_CURVAS)) assert.notEqual(lerCurva(c, 'RUIM'), 'RUIM', `a reserva ${c} é válida`);
});

await test('tempos: montarTempos lê cada token pelo nome publicado e usa a reserva onde falta; fora do navegador vale a reserva', () => {
  const css: Record<string, string> = { '--t-tela': '280ms', '--t-tela-sai': '.15s', '--curva-entra': 'cubic-bezier(0,.5,.1,1)', '--t-pulso': 'quebrado', '--curva-mola': 'steps(2)' };
  const pedidos: string[] = [];
  const r = montarTempos(nome => { pedidos.push(nome); return css[nome] ?? ''; });
  assert.equal(r.t.tela, 280);
  assert.equal(r.t.telaSai, 150);
  assert.equal(r.curva.entra, 'cubic-bezier(0,0.5,0.1,1)');
  assert.equal(r.t.pulso, RESERVA_DURACOES.pulso);
  assert.equal(r.curva.mola, RESERVA_CURVAS.mola);
  assert.equal(r.t.rapido, 120);
  assert.deepEqual(pedidos.sort(), [...Object.values(TOKENS_DE_DURACAO), ...Object.values(TOKENS_DE_CURVA)].sort());
  assert.deepEqual(tempos().t, { ...RESERVA_DURACOES });
  assert.deepEqual(tempos().curva, { ...RESERVA_CURVAS });
  // a escala aprovada: quem sai é mais curto do que quem entra; afundar é mais rápido do que voltar
  assert.ok(RESERVA_DURACOES.telaSai < RESERVA_DURACOES.tela);
  assert.ok(RESERVA_DURACOES.aperta < RESERVA_DURACOES.solta);
  assert.ok(Object.values(RESERVA_DURACOES).every(v => v <= 900), 'nada de interface acima de 900 ms');
});

/* ============================== troca de tela ============================== */

await test('troca: direção derivada do histórico (idx do React Router) e das abas', () => {
  const d = (idxDe: number, idxPara: number, deAba = false, paraAba = false) => direcaoDaTroca({ idxDe, idxPara, deAba, paraAba });
  assert.equal(d(0, 1), 'frente', 'navigate para tela nova');
  assert.equal(d(3, 2), 'volta', 'voltar do Android');
  assert.equal(d(5, 1), 'volta', 'voltar vários passos');
  assert.equal(d(1, 2, true, false), 'frente', 'aba → ferramenta');
  assert.equal(d(2, 1, false, true), 'volta', 'ferramenta → aba pelo voltar');
  assert.equal(d(0, 0, true, true), 'aba', 'abas trocam com replace');
  assert.equal(d(1, 2, true, true), 'aba', 'entre abas é sempre aba, mesmo com push');
  assert.equal(d(2, 1, true, true), 'aba');
  assert.equal(d(0, 0, false, true), 'volta', 'sem histórico, o voltar leva à Início com replace');
  assert.equal(d(2, 2, false, false), 'frente', 'substituição no fluxo (Convertendo → Resultado)');
});

await test('troca: plano = profundidade só com movimento; reduzir vira esmaecer curto sem manter a saída; sem API ou em segundo plano, troca seca', () => {
  assert.deepEqual(planoDaTroca('frente', false, true), { entrada: 'profundidade', manterSaida: true, saidaPorCima: false });
  assert.deepEqual(planoDaTroca('volta', false, true), { entrada: 'profundidade', manterSaida: true, saidaPorCima: true });
  assert.deepEqual(planoDaTroca('aba', false, true), { entrada: 'profundidade', manterSaida: true, saidaPorCima: false });
  for (const m of ['frente', 'volta', 'aba', 'simples'] as const) {
    assert.deepEqual(planoDaTroca(m, true, true), { entrada: 'esmaecer', manterSaida: false, saidaPorCima: false }, `reduzir + ${m}`);
    assert.deepEqual(planoDaTroca(m, false, false), { entrada: 'nada', manterSaida: false, saidaPorCima: false }, `sem animar + ${m}`);
  }
  assert.deepEqual(planoDaTroca('simples', false, true), { entrada: 'esmaecer', manterSaida: false, saidaPorCima: false });
  assert.deepEqual(planoDaTroca('nenhuma', false, true), { entrada: 'nada', manterSaida: false, saidaPorCima: false });
  assert.deepEqual(planoDaTroca('nenhuma', true, true), { entrada: 'nada', manterSaida: false, saidaPorCima: false });
});

await test('troca: poses iguais às do protótipo; voltar é o inverso exato de avançar; aba não tem lado', () => {
  assert.equal(POSES.frente, 'perspective(900px) translate3d(0px,0,0px) rotateY(0deg)');
  assert.equal(POSES.direita, 'perspective(900px) translate3d(34px,0,-90px) rotateY(7deg)');
  assert.equal(POSES.esquerda, 'perspective(900px) translate3d(-23.8px,0,-117px) rotateY(-4.9deg)');
  assert.equal(POSES.fundo, 'perspective(900px) translate3d(0px,0,-54px) rotateY(0deg)');
  const f = posesDaDirecao('frente'), v = posesDaDirecao('volta'), a = posesDaDirecao('aba');
  assert.equal(f.vem, POSES.direita); assert.equal(f.vai, POSES.esquerda);
  assert.equal(v.vem, f.vai); assert.equal(v.vai, f.vem);
  assert.equal(a.vem, POSES.fundo); assert.equal(a.vai, POSES.fundo);
  // todas as poses têm a mesma lista de funções: o navegador interpola função a função, sem cair em matriz
  const forma = (p: string) => p.replace(/-?[\d.]+/g, 'n');
  for (const p of Object.values(POSES)) assert.equal(forma(p), forma(POSES.frente));
});

const PROF = planoDaTroca('frente', false, true);
const VOLTA = planoDaTroca('volta', false, true);
const REDUZ = planoDaTroca('frente', true, true);

await test('troca: pilha — a tela nova vale na hora e a antiga fica saindo com o conteúdo congelado', () => {
  const p0 = pilhaInicial<string>('/inicio');
  assert.deepEqual(p0.atual, { id: 1, chave: '/inicio' });
  assert.equal(p0.saindo, null); assert.equal(p0.serie, 0);
  assert.equal(avancarPilha(p0, '/inicio', 'x', PROF, 'frente'), p0, 'mesma chave: mesma pilha, nenhuma troca');

  const p1 = avancarPilha(p0, '/config', 'tela-inicio', PROF, 'frente');
  assert.deepEqual(p1.atual, { id: 2, chave: '/config' });
  assert.deepEqual(p1.saindo, { id: 1, chave: '/inicio', conteudo: 'tela-inicio' });
  assert.equal(p1.serie, 1); assert.equal(p1.direcao, 'frente'); assert.equal(p1.plano, PROF);
  assert.equal(p0.saindo, null, 'não muda a pilha recebida');

  const p2 = concluirSaida(p1, 1);
  assert.equal(p2.saindo, null);
  assert.deepEqual(p2.atual, p1.atual);
  assert.equal(concluirSaida(p2, 1), p2, 'concluir de novo não muda nada');
});

await test('troca: interrupção — troca nova no meio descarta a saída antiga (nunca três telas) e o aviso de fim atrasado é ignorado', () => {
  let p: Pilha<string> = pilhaInicial<string>('A');
  p = avancarPilha(p, 'B', 'a', PROF, 'frente');        // A saindo, B entrando
  p = avancarPilha(p, 'C', 'b', PROF, 'frente');        // no meio: B passa a sair, A some
  assert.deepEqual(p.atual, { id: 3, chave: 'C' });
  assert.deepEqual(p.saindo, { id: 2, chave: 'B', conteudo: 'b' });
  assert.equal(p.serie, 2);
  assert.equal(concluirSaida(p, 1), p, 'o fim da troca 1 chegou atrasado: a saída da troca 2 continua');
  assert.equal(concluirSaida(p, 2).saindo, null);
});

await test('troca: reversão — voltar para a tela que ainda estava saindo reaproveita a MESMA camada (mesmo id, sem remontar)', () => {
  let p: Pilha<string> = pilhaInicial<string>('A');
  p = avancarPilha(p, 'B', 'a', PROF, 'frente');        // A (id 1) saindo, B (id 2) entrando
  const q = avancarPilha(p, 'A', 'b', VOLTA, 'volta');  // mudou de ideia no meio
  assert.deepEqual(q.atual, { id: 1, chave: 'A' }, 'A volta a valer com o id que tinha');
  assert.deepEqual(q.saindo, { id: 2, chave: 'B', conteudo: 'b' });
  assert.equal(q.proximoId, p.proximoId, 'nenhum id novo foi gasto');
  assert.equal(q.plano.saidaPorCima, true);
  // e de novo para B, ainda no meio
  const r = avancarPilha(q, 'B', 'a2', PROF, 'frente');
  assert.deepEqual(r.atual, { id: 2, chave: 'B' });
  assert.deepEqual(r.saindo, { id: 1, chave: 'A', conteudo: 'a2' });
  assert.equal(r.serie, 3);
  // depois que a saída acabou, voltar monta uma camada nova
  const s = avancarPilha(concluirSaida(r, 3), 'A', 'b2', VOLTA, 'volta');
  assert.deepEqual(s.atual, { id: 3, chave: 'A' });
});

await test('troca: com reduzir animações (ou modo simples) a tela antiga não fica desenhada', () => {
  let p: Pilha<string> = pilhaInicial<string>('A');
  p = avancarPilha(p, 'B', 'a', REDUZ, 'frente');
  assert.equal(p.saindo, null);
  assert.deepEqual(p.atual, { id: 2, chave: 'B' });
  assert.equal(p.serie, 1, 'a troca conta mesmo assim (dispara o esmaecer e o foco)');
  // reduzir ligado NO MEIO de uma troca com profundidade: a saída em curso é encerrada
  let q: Pilha<string> = avancarPilha(pilhaInicial<string>('A'), 'B', 'a', PROF, 'frente');
  q = avancarPilha(q, 'C', 'b', REDUZ, 'frente');
  assert.equal(q.saindo, null);
  // reversão sem manter saída: a camada reaproveitada continua sendo a mesma
  let r: Pilha<string> = avancarPilha(pilhaInicial<string>('A'), 'B', 'a', PROF, 'frente');
  r = avancarPilha(r, 'A', 'b', REDUZ, 'volta');
  assert.deepEqual(r.atual, { id: 1, chave: 'A' });
  assert.equal(r.saindo, null);
});

await test('troca: chaveDaTela junta as abas numa chave só (o invólucro de fora não anima a troca entre abas)', () => {
  const ABAS = ['/inicio', '/arquivos', '/favoritos', '/ferramentas'];
  assert.equal(chaveDaTela('/inicio', ABAS), '/abas');
  assert.equal(chaveDaTela('/favoritos', ABAS), '/abas');
  assert.equal(chaveDaTela('/ferramentas/juntar', ABAS), '/ferramentas/juntar', 'ferramenta não é aba');
  assert.equal(chaveDaTela('/ver/12', ABAS), '/ver/12');
  assert.equal(chaveDaTela('/config', ABAS, 'shell'), '/config');
  assert.equal(chaveDaTela('/arquivos', ABAS, 'shell'), 'shell');
});

/* ============================== entrada escalonada ============================== */

await test('entrada: 26 ms por linha, um terço por coluna, e TETO de 220 ms', () => {
  assert.equal(atrasoDeItem(0), 0);
  assert.equal(atrasoDeItem(1), 26);
  assert.equal(atrasoDeItem(3), 78);
  assert.ok(Math.abs(atrasoDeItem(2, 1) - (52 + 26 / 3)) < 1e-9);
  assert.equal(atrasoDeItem(8), 208);
  assert.equal(atrasoDeItem(9), 220, 'linha 9 daria 234: fica no teto');
  assert.equal(atrasoDeItem(500), 220);
  assert.equal(atrasoDeItem(-3), 0);
  assert.equal(atrasoDeItem(4, 0, { passoMs: 50, tetoMs: 120 }), 120);
  assert.equal(MEDIDAS.itemPassoMs, 26); assert.equal(MEDIDAS.itemTetoMs, 220); assert.equal(MEDIDAS.itemMaximo, 8);
});

const caixa = (top: number, height = 60) => ({ top, bottom: top + height, height });

await test('entrada: só o que está à vista, na ordem, com linhas e colunas; fora da vista e sem altura não animam', () => {
  const janela = { top: 0, bottom: 700 };
  const caixas = [
    caixa(-200),            // rolou para cima: fora
    caixa(10),              // linha 0
    caixa(80), caixa(82),   // linha 1, colunas 0 e 1 (grade de duas colunas, 2 px de diferença)
    caixa(150, 0),          // sem altura (oculto)
    caixa(160),             // linha 2
    caixa(700),             // encosta na base: fora
    caixa(900),             // abaixo da dobra: fora
  ];
  const r = atrasosDeEntrada(caixas, janela);
  assert.equal(r[0], null);
  assert.equal(r[1], 0);
  assert.equal(r[2], 26);
  assert.ok(Math.abs((r[3] as number) - (26 + 26 / 3)) < 1e-9);
  assert.equal(r[4], null);
  assert.equal(r[5], 52);
  assert.equal(r[6], null);
  assert.equal(r[7], null);
  assert.equal(r.length, caixas.length);
});

await test('entrada: lista grande — no máximo 8 itens animam e ninguém espera mais do que o teto', () => {
  const lista = Array.from({ length: 300 }, (_, i) => caixa(i * 20, 18));   // 300 linhas, 35 à vista
  const r = atrasosDeEntrada(lista, { top: 0, bottom: 700 });
  const animados = r.filter((v): v is number => v !== null);
  assert.equal(animados.length, 8);
  assert.deepEqual(animados, [0, 26, 52, 78, 104, 130, 156, 182]);
  assert.ok(r.slice(8).every(v => v === null));
  // com máximo maior, o teto segura a soma
  const r2 = atrasosDeEntrada(lista, { top: 0, bottom: 700 }, { maximo: 30 }).filter((v): v is number => v !== null);
  assert.equal(r2.length, 30);
  assert.equal(Math.max(...r2), 220);
  assert.ok(r2.every((v, i) => i === 0 || v >= r2[i - 1]), 'nunca diminui');
  assert.deepEqual(atrasosDeEntrada([], { top: 0, bottom: 700 }), []);
  assert.deepEqual(atrasosDeEntrada([caixa(10)], { top: 0, bottom: 700 }, { maximo: 0 }), [null]);
});

/* ============================== toque ============================== */

const correr = (evs: EventoDeToque[], m: MemoriaDoToque = TOQUE_EM_REPOUSO) => evs.reduce((s, e) => passoDoToque(s, e), m);
const baixarDedo: EventoDeToque = { tipo: 'baixar', x: 100, y: 100, dedo: true };
const baixarMouse: EventoDeToque = { tipo: 'baixar', x: 100, y: 100, dedo: false };

await test('toque: aperta no baixar (resposta imediata), volta ao repouso no soltar; o reflexo do dedo some junto', () => {
  assert.equal(estadoDoToque(TOQUE_EM_REPOUSO), 'repouso');
  assert.equal(reflexoDoToque(TOQUE_EM_REPOUSO), false);
  const a = passoDoToque(TOQUE_EM_REPOUSO, baixarDedo);
  assert.equal(estadoDoToque(a), 'apertada');
  assert.equal(reflexoDoToque(a), true);
  const b = passoDoToque(a, { tipo: 'soltar' });
  assert.equal(estadoDoToque(b), 'repouso');
  assert.equal(reflexoDoToque(b), false);
  assert.deepEqual(b, { ...TOQUE_EM_REPOUSO, x0: 100, y0: 100 });
  assert.equal(Object.isFrozen(TOQUE_EM_REPOUSO), true, 'o repouso compartilhado não pode ser alterado');
});

await test('toque: dedo que anda mais do que 16 px CANCELA o aperto de vez (voltar ao ponto não reaperta)', () => {
  let m = passoDoToque(TOQUE_EM_REPOUSO, baixarDedo);
  m = passoDoToque(m, { tipo: 'mover', x: 108, y: 108, dentro: true });       // 16 px somados: ainda vale
  assert.equal(estadoDoToque(m), 'apertada');
  m = passoDoToque(m, { tipo: 'mover', x: 109, y: 108, dentro: true });       // 17 px: cancelou
  assert.equal(estadoDoToque(m), 'solta');
  assert.equal(reflexoDoToque(m), true, 'o reflexo continua sob o dedo');
  m = passoDoToque(m, { tipo: 'mover', x: 100, y: 100, dentro: true });
  assert.equal(estadoDoToque(m), 'solta', 'cancelado é para sempre neste toque');
  m = passoDoToque(m, { tipo: 'soltar' });
  assert.equal(estadoDoToque(m), 'repouso');
  // o toque seguinte começa limpo
  m = passoDoToque(m, baixarDedo);
  assert.equal(estadoDoToque(m), 'apertada');
  assert.equal(MEDIDAS.folgaToquePx, 16);
  // folga configurável
  const n = correr([baixarDedo, { tipo: 'mover', x: 105, y: 100, dentro: true }]);
  assert.equal(estadoDoToque(n), 'apertada');
  assert.equal(estadoDoToque(passoDoToque(passoDoToque(TOQUE_EM_REPOUSO, baixarDedo), { tipo: 'mover', x: 105, y: 100, dentro: true }, 4)), 'solta');
});

await test('toque: dedo que sai da tecla solta a face; pointercancel (rolagem) zera tudo', () => {
  let m = correr([baixarDedo, { tipo: 'mover', x: 104, y: 100, dentro: false }]);   // saiu da caixa sem andar 16 px
  assert.equal(estadoDoToque(m), 'solta');
  assert.equal(reflexoDoToque(m), false);
  m = passoDoToque(m, { tipo: 'cancelar' });
  assert.equal(m, TOQUE_EM_REPOUSO);
  assert.equal(passoDoToque(TOQUE_EM_REPOUSO, { tipo: 'cancelar' }), TOQUE_EM_REPOUSO);
  const rolando = correr([baixarDedo, { tipo: 'cancelar' }]);
  assert.equal(estadoDoToque(rolando), 'repouso');
  assert.equal(reflexoDoToque(rolando), false);
  // eventos depois do cancelamento não ressuscitam o aperto
  const depois = correr([{ tipo: 'mover', x: 100, y: 100, dentro: true }, { tipo: 'soltar' }], { ...rolando, dedo: true });
  assert.equal(estadoDoToque(depois), 'repouso');
});

await test('toque: mouse — passar por cima acende o reflexo; sair apertando solta, voltar reaperta; andar muito NÃO cancela', () => {
  let m = passoDoToque(TOQUE_EM_REPOUSO, { tipo: 'mover', x: 50, y: 50, dentro: true });
  assert.equal(estadoDoToque(m), 'repouso');
  assert.equal(reflexoDoToque(m), true);
  m = passoDoToque(m, baixarMouse);
  m = passoDoToque(m, { tipo: 'mover', x: 300, y: 100, dentro: true });       // 200 px com o mouse: continua apertada
  assert.equal(estadoDoToque(m), 'apertada');
  m = passoDoToque(m, { tipo: 'sair' });
  assert.equal(estadoDoToque(m), 'solta');
  assert.equal(reflexoDoToque(m), false);
  m = passoDoToque(m, { tipo: 'mover', x: 120, y: 100, dentro: true });
  assert.equal(estadoDoToque(m), 'apertada');
  m = passoDoToque(m, { tipo: 'soltar' });
  assert.equal(estadoDoToque(m), 'repouso');
  assert.equal(reflexoDoToque(m), true, 'o mouse continua sobre a tecla');
  m = passoDoToque(m, { tipo: 'sair' });
  assert.equal(reflexoDoToque(m), false);
});

await test('toque: quando nada muda a memória é a MESMA (não redesenha à toa)', () => {
  const a = passoDoToque(TOQUE_EM_REPOUSO, baixarDedo);
  assert.equal(passoDoToque(a, { tipo: 'mover', x: 101, y: 101, dentro: true }), a);
  assert.equal(passoDoToque(TOQUE_EM_REPOUSO, { tipo: 'soltar' }), TOQUE_EM_REPOUSO);
  assert.equal(passoDoToque(TOQUE_EM_REPOUSO, { tipo: 'sair' }), TOQUE_EM_REPOUSO);
  assert.equal(passoDoToque(TOQUE_EM_REPOUSO, { tipo: 'mover', x: 1, y: 1, dentro: false }), TOQUE_EM_REPOUSO);
});

await test('toque: ponto na caixa e inclinação limitada a 5 graus', () => {
  const cx = { left: 20, top: 100, width: 200, height: 60 };
  assert.deepEqual(pontoNaCaixa(120, 130, cx), { x: 100, y: 30, dentro: true });
  assert.equal(pontoNaCaixa(20, 100, cx).dentro, true, 'a borda conta');
  assert.equal(pontoNaCaixa(220, 160, cx).dentro, true);
  assert.equal(pontoNaCaixa(19, 130, cx).dentro, false);
  assert.equal(pontoNaCaixa(120, 161, cx).dentro, false);
  const zero = inclinacaoDoToque(100, 30, 200, 60);
  assert.ok(Math.abs(zero.rx) < 1e-12 && Math.abs(zero.ry) < 1e-12, 'no centro não inclina');
  assert.deepEqual(inclinacaoDoToque(200, 0, 200, 60), { ry: 5, rx: 5 });
  assert.deepEqual(inclinacaoDoToque(0, 60, 200, 60), { ry: -5, rx: -5 });
  assert.deepEqual(inclinacaoDoToque(900, -900, 200, 60), { ry: 5, rx: 5 }, 'fora da caixa não passa do máximo');
  assert.deepEqual(inclinacaoDoToque(10, 10, 0, 60), { rx: 0, ry: 0 }, 'caixa sem tamanho');
});

/* ============================== progresso mostrado ============================== */

await test('progresso: persegue o real e NUNCA passa dele, com qualquer passo de tempo', () => {
  for (const dt of [1, 8, 16, 50, 140, 1000, 60_000, 1e12]) {
    let m = 0;
    for (const real of [0.1, 0.1, 0.25, 0.25, 0.6, 0.61, 0.99, 1]) {
      for (let i = 0; i < 5; i++) {
        const novo = seguirProgresso(m, real, dt);
        assert.ok(novo <= real, `dt ${dt}: ${novo} passou de ${real}`);
        assert.ok(novo >= m, `dt ${dt}: andou para trás com o real parado ou subindo`);
        m = novo;
      }
    }
  }
});

await test('progresso: alcança o real em tempo curto (140 ms de folga) e encosta em vez de chegar para sempre', () => {
  // um passo de 140 ms cobre 1 - 1/e (63%) da distância
  assert.ok(Math.abs(seguirProgresso(0, 1, 140) - (1 - Math.exp(-1))) < 1e-12);
  let m = 0, passos = 0;
  while (m < 0.5 && passos < 1000) { m = seguirProgresso(m, 0.5, 16); passos++; }
  assert.equal(m, 0.5, 'chega exatamente no real');
  assert.ok(passos * 16 <= 800, `levou ${passos * 16} ms`);
  assert.equal(seguirProgresso(0.497, 0.5, 16), 0.5, 'faltando menos que a folga, encosta');
  assert.equal(MEDIDAS.seguirMs, 140);
});

await test('progresso: só mostra 100% quando o real chegou a 100%', () => {
  let m = 0;
  for (let i = 0; i < 500; i++) m = seguirProgresso(m, 0.996, 16);
  assert.equal(m, 0.996);
  assert.ok(m < 1);
  assert.equal(porCento(m), 99, '99,6% aparece como 99, não 100');
  assert.equal(porCento(0.9999), 99);
  assert.equal(porCento(1), 100);
  assert.equal(porCento(0), 0);
  assert.equal(porCento(0.29), 29, 'sem erro de ponto flutuante (0,29 × 100 = 28,999…)');
  assert.equal(porCento(0.57), 57);
  assert.equal(porCento(NaN), 0);
  assert.equal(porCento(7), 100);
  assert.equal(emDegraus(0.9996, 1000), 0.999);
  assert.equal(emDegraus(1, 1000), 1);
  assert.equal(emDegraus(0.5004, 1000), 0.5);
  assert.equal(emDegraus(0.37, 0), 0.37);
  for (let i = 0; i <= 1000; i++) assert.ok(emDegraus(i / 1000, 1000) <= i / 1000 + 1e-12, 'degrau nunca arredonda para cima');
});

await test('progresso: real que recua é acompanhado na hora; reduzir animações mostra o real; entradas ruins não quebram', () => {
  assert.equal(seguirProgresso(0.8, 0.2, 16), 0.2);
  assert.equal(seguirProgresso(0.8, 0, 16), 0);
  assert.equal(seguirProgresso(0.1, 0.9, 16, { reduz: true }), 0.9);
  assert.equal(seguirProgresso(0.1, 0.9, 0), 0.1, 'sem tempo decorrido não anda');
  assert.equal(seguirProgresso(0.1, 0.9, -50), 0.1);
  assert.equal(seguirProgresso(0.1, 0.9, NaN), 0.1);
  assert.equal(seguirProgresso(0.1, NaN, 16), 0);
  assert.equal(seguirProgresso(NaN, 0.5, 1e9), 0.5);
  assert.equal(seguirProgresso(0.1, 5, 1e9), 1, 'real acima de 1 é tratado como 1');
  assert.equal(seguirProgresso(-3, -1, 16), 0);
  assert.equal(seguirProgresso(0.1, 0.9, 16, { seguirMs: 0 }), 0.9);
});

/** Relógio e agendador de mentira: `quadro(ms)` avança o tempo e roda o que estava agendado. */
function quadros() {
  let t = 1000, seq = 0;
  const fila = new Map<number, () => void>();
  return {
    agora: () => t,
    agendar: (fn: () => void) => { fila.set(++seq, fn); return seq; },
    desagendar: (id: number) => { fila.delete(id); },
    pendentes: () => fila.size,
    quadro(ms = 16) { t += ms; const agora = [...fila.values()]; fila.clear(); for (const f of agora) f(); },
  };
}

await test('perseguidor: pinta só quando muda, nunca acima do real, e PARA o laço quando alcança', () => {
  const q = quadros();
  const pintados: number[] = [];
  let real = 0;
  const seg = criarPerseguidor({ aoPintar: v => { pintados.push(v); assert.ok(v <= real + 1e-12, `${v} > ${real}`); }, reduz: () => false, ...q });
  assert.equal(seg.valor(), 0); assert.equal(seg.ativo(), false); assert.equal(q.pendentes(), 0);

  real = 0.4; seg.alvo(real);
  assert.equal(seg.ativo(), true);
  assert.equal(q.pendentes(), 1);
  assert.deepEqual(pintados, [], 'nada é escrito fora do quadro');
  seg.alvo(real); seg.alvo(real);
  assert.equal(q.pendentes(), 1, 'entradas seguidas não empilham quadros');

  let n = 0;
  while (seg.ativo() && n++ < 500) q.quadro();
  assert.equal(seg.valor(), 0.4);
  assert.equal(q.pendentes(), 0, 'parado não gasta quadro');
  assert.ok(n * 16 <= 800);
  assert.ok(pintados.every((v, i) => i === 0 || v > pintados[i - 1]), 'sobe sempre');
  const total = pintados.length;
  q.quadro(); q.quadro();
  assert.equal(pintados.length, total, 'sem alvo novo não repinta');

  // saltos do conversor no meio da perseguição: guarda só o último alvo
  real = 0.9; seg.alvo(0.5); seg.alvo(0.7); seg.alvo(0.9);
  q.quadro(); q.quadro();
  assert.ok(seg.valor() > 0.4 && seg.valor() < 0.9);
  // volta do segundo plano (um quadro muito longo): encosta no real, não passa
  q.quadro(60_000);
  assert.equal(seg.valor(), 0.9);
  // conclusão
  real = 1; seg.alvo(1);
  let antesDoFim = true;
  n = 0;
  while (seg.ativo() && n++ < 500) { q.quadro(); if (seg.valor() === 1) antesDoFim = false; }
  assert.equal(seg.valor(), 1);
  assert.equal(antesDoFim, false);
  assert.equal(pintados[pintados.length - 1], 1);
});

await test('perseguidor: cancelamento — parar() tira o quadro agendado e nada mais é pintado; alvo() religa de onde parou', () => {
  const q = quadros();
  const pintados: number[] = [];
  const seg = criarPerseguidor({ aoPintar: v => pintados.push(v), reduz: () => false, ...q });
  seg.alvo(0.8);
  q.quadro(); q.quadro();
  const ate = seg.valor(), total = pintados.length;
  assert.ok(ate > 0 && ate < 0.8);
  seg.parar();
  assert.equal(seg.ativo(), false);
  assert.equal(q.pendentes(), 0);
  q.quadro(); q.quadro(1000);
  assert.equal(pintados.length, total);
  assert.equal(seg.valor(), ate);
  seg.parar();                                   // parar duas vezes é inofensivo
  seg.alvo(0.8);
  q.quadro();
  assert.ok(seg.valor() > ate && seg.valor() <= 0.8, 'continua do ponto em que estava, sem recomeçar do zero');
});

await test('perseguidor: recuo é na hora e sem laço; reduzir animações (lido a cada passo) mostra o real direto', () => {
  const q = quadros();
  let reduz = false;
  const pintados: number[] = [];
  const seg = criarPerseguidor({ aoPintar: v => pintados.push(v), reduz: () => reduz, inicio: 0.6, ...q });
  assert.equal(seg.valor(), 0.6);
  seg.alvo(0.1);                                 // a conversão recomeçou
  assert.deepEqual(pintados, [0.1]);
  assert.equal(q.pendentes(), 0);
  seg.alvo(0.5);
  q.quadro();
  assert.ok(seg.valor() < 0.5);
  reduz = true;                                  // o usuário ligou "reduzir animações" no meio
  q.quadro();
  assert.equal(seg.valor(), 0.5);
  assert.equal(seg.ativo(), false);
  seg.alvo(0.75);
  assert.equal(seg.valor(), 0.75, 'no modo reduzido não há perseguição');
  assert.equal(q.pendentes(), 0);
  seg.alvo(NaN);
  assert.equal(seg.valor(), 0);
});


/* ============================== ligação no app (onda 2) ============================== */

const lerApp = (rel: string) => readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8');

await test('app: entre abas e para abas, e para o leitor /ver/, a troca é esmaecer; no resto, o sentido do histórico', () => {
  assert.equal(modoDaTelaNoApp(CHAVE_ABAS, '/ver/3', 'frente'), 'simples', 'abas para o leitor');
  assert.equal(modoDaTelaNoApp('/ver/3', CHAVE_ABAS, 'volta'), 'simples', 'do leitor voltando às abas');
  assert.equal(modoDaTelaNoApp(CHAVE_ABAS, '/config', 'frente'), 'simples', 'abas para Ajustes (a barra não se move)');
  assert.equal(modoDaTelaNoApp('/ferramentas/x', '/ver/1', 'frente'), 'simples', 'leitor é sempre esmaecer');
  assert.equal(modoDaTelaNoApp('/config', '/sobre', 'frente'), 'frente');
  assert.equal(modoDaTelaNoApp('/sobre', '/config', 'volta'), 'volta');
  assert.equal(modoDaTelaNoApp('/ferramentas/a', '/ferramentas/b', 'frente'), 'frente');
});

await test('app: o Shell troca as abas com TrocaDeTela e useOutlet, sem <Outlet /> solto e com a barra fora da camada', () => {
  const shell = lerApp('pages/Shell.tsx');
  assert.match(shell, /useOutlet\(\)/);
  assert.match(shell, /import \{ TrocaDeTela \} from '\.\.\/ui\/movimento'/);
  assert.match(shell, /<TrocaDeTela chave=\{tab\} ehAba=\{\(\) => true\}>\{conteudo\}<\/TrocaDeTela>/);
  assert.doesNotMatch(shell, /<Outlet\s*\/>/, 'nenhum <Outlet /> pronto para a aba');
  const posCamada = shell.indexOf('</TrocaDeTela>'), posBarra = shell.indexOf('<BottomNav');
  assert.ok(posCamada > 0 && posBarra > posCamada, 'a BottomNav fica fora da camada animada');
});

await test('app: Telas envolve as rotas com TrocaDeTela, com as quatro abas e o modo do app', () => {
  const telas = lerApp('app/Telas.tsx');
  assert.match(telas, /<TrocaDeTela[\s\S]*modo=\{modoDaTelaNoApp\}/);
  assert.match(telas, /chaveDaTela\(local\.pathname, ROTAS_DE_ABA, CHAVE_ABAS\)/);
  assert.match(telas, /export const ROTAS_DE_ABA = \['\/inicio', '\/arquivos', '\/favoritos', '\/ferramentas'\]/);
  assert.match(telas, /\{children\(local\)\}/, 'as rotas recebem a localização (saída mostra a rota antiga)');
});

await test('app: linhas de Arquivos e Ajustes entram escalonadas, com teto de 12 e sem animar ao voltar (POP)', () => {
  for (const [rel, seletor] of [['pages/FilesPage.tsx', "seletor: 'li'"], ['settings/SettingsPage.tsx', "seletor: 'section > div > *'"]] as const) {
    const f = lerApp(rel);
    assert.match(f, /useEntradaEscalonada<HTMLDivElement>\(\{/, rel);
    assert.ok(f.includes(seletor), `${rel}: ${seletor}`);
    assert.match(f, /maximo: 12/, `${rel}: teto de 12 itens`);
    assert.match(f, /useNavigationType\(\) === 'POP'/, `${rel}: não anima ao voltar`);
  }
});

await test('app: a Tecla já responde ao toque pelo useToque e o CSS do relevo lê data-toque', () => {
  assert.match(lerApp('ui/relevo.tsx'), /useToque<HTMLElement>\(/);
  assert.match(lerApp('ui/cena/relevo.css'), /\[data-toque="apertada"\] \.rv-face/);
});

await test('app: "reduzir animações" tem o atributo no CSS (o que o JS consulta é o mesmo atributo)', () => {
  assert.match(lerApp('styles/index.css'), /html\[data-reduzir-animacoes="1"\] \*/);
});

/* ============================== Convertendo e Resultado (onda 3, Ritmo) ============================== */

await test('convertendo: o número e a barra vêm do progresso mostrado (persegue o real), nunca do real direto', () => {
  const a = lerApp('tools/convert/Andamento.tsx');
  assert.match(a, /useProgressoMostrado\(real, \{ degraus: 100 \}\)/, 'progresso.ts com degraus de 1%');
  assert.match(a, /<CenaConvertendo progresso=\{mostrado\}/, 'a cena recebe o mostrado');
  assert.doesNotMatch(a, /progresso=\{progresso\??\.fracao/, 'a cena não recebe o real direto');
  assert.match(a, /const real = saindo \? 1 : \(progresso\?\.fracao \?\? 0\)/, 'ao sair, o real é 100%');
});

await test('convertendo: cada etapa concluída pulsa o sinal (pulsar), e o pulso é cancelado ao sair', () => {
  const a = lerApp('tools/convert/Andamento.tsx');
  assert.match(a, /import \{[^}]*\bpulsar\b[^}]*\} from '\.\.\/\.\.\/ui\/movimento'/);
  assert.match(a, /for \(let i = antes; i < feitas; i\+\+\) vivas\.current\.push\(\.\.\.pulsar\(sinais\.current\[i\]\)\)/);
  assert.match(a, /useEffect\(\(\) => \(\) => cancelarAnimacoes\(vivas\.current\), \[\]\)/);
});

await test('convertendo: nos 100% a tela espera a onda (700 ms) e não espera com "reduzir animações"', () => {
  assert.equal(MEDIDAS.conclusaoPausaMs, 700);
  const a = lerApp('tools/convert/Andamento.tsx');
  // Lia 12/12: a decisão da onda (100% com pausa, segurança sem quadros, reduzir animações) mora em fimDaOnda.ts
  assert.match(a, /criarFimDaOnda\(/);
  assert.match(a, /pausaMs: MEDIDAS\.conclusaoPausaMs/);
  assert.match(a, /segurancaMs: MEDIDAS\.conclusaoSegurancaMs/);
  assert.match(a, /reduz: reduzirAnimacoes\(\)/);
  const f = lerApp('tools/convert/fimDaOnda.ts');
  assert.match(f, /if \(o\.reduz\) liberar\(\)/, 'com reduzir animações libera na hora');
  assert.match(a, /fase === 'resultado' && !ondaFechada/, 'o resultado só abre depois da onda');
  assert.match(a, /disabled=\{cancelando \|\| saindo\}/, 'não cancela depois de concluir');
});

await test('convertendo: a onda dos 100% é da Cena (anéis .onda), disparada pelo progresso mostrado e pela troca de etapa', () => {
  const cena = lerApp('ui/cena/Cena3D.tsx');
  assert.match(cena, /tipoDePulso\(anterior\.current, agora\)/);
  assert.match(cena, /className=\{clsx\('cena3d__c cena3d__onda'/);
  assert.match(lerApp('ui/cena/cena.css'), /\.cena3d__onda \{ animation: cena3d-onda var\(--t-pulso\) var\(--curva\) 1; \}/);
});

await test('resultado: linhas entram escalonadas (até 12) e não animam ao voltar (POP); o selo assenta pelo CSS da cena', () => {
  const r = lerApp('tools/convert/Resultado.tsx');
  assert.match(r, /useEntradaEscalonada<HTMLDivElement>\(\{ ativa: !voltando, seletor: '\[data-entra\]', maximo: 12, quando: resultado \}\)/);
  assert.match(r, /useNavigationType\(\) === 'POP'/);
  assert.match(r, /<div ref=\{entrada\} className="space-y-4 p-4">/);
  assert.ok((r.match(/data-entra/g) ?? []).length >= 5, 'título, linhas, aviso, botões');
  assert.match(lerApp('ui/cena/cena.css'), /\.cena3d__selo \{ display: block; animation: cena3d-selo/);
});

await test('resultado: o Abrir é Tecla (toque pelo useToque) e nada é animado com propriedades de layout', () => {
  const r = lerApp('tools/convert/Resultado.tsx');
  assert.match(r, /<Tecla variante="ouro" centro onClick=\{\(\) => arquivos\[0\] && void abrirArquivo/);
  const a = lerApp('tools/convert/Andamento.tsx');
  for (const [nome, t] of [['Andamento', a], ['Resultado', r]] as const) {
    assert.doesNotMatch(t, /\.animate\(/, `${nome} usa os módulos do Ritmo, não element.animate direto`);
  }
  const comKeyframes = lerApp('ui/movimento/conclusao.ts') + lerApp('ui/movimento/entrada.ts');
  // só os quadros das animações (listas `[{ ... }]`): interfaces e comentários não contam
  assert.doesNotMatch(comKeyframes.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ''), /\[\s*\{[^\]]*\b(width|height|margin|top|left)\s*:/, 'só transform e opacity');
});

await test('desempenho: a cena pausa fora da vista e em segundo plano; progresso só redesenha quando muda o degrau', () => {
  assert.match(lerApp('ui/cena/Cena3D.tsx'), /new IntersectionObserver\(/);
  assert.match(lerApp('ui/cena/Cena3D.tsx'), /emPausa = pausada \|\| oculta \|\| fora/);
  assert.match(lerApp('ui/movimento/progresso.ts'), /if \(atual >= alvo\) return alvo;/);
  assert.match(lerApp('ui/movimento/progresso.ts'), /if \(novo === mostrado\) return;/);
});

console.log(`\n${passed} ok, ${failed} falha(s)`);
process.exit(failed ? 1 : 0);
