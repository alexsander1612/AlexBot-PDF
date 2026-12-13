// tests/apresentador.test.ts : AlexBot (Apresentador). Motor de animação (puro), regras das dicas (rota, uma vez por
// tela, leitor sem balão automático, estados), preferências (padrões, validação) e os textos de Ajustes.
// Roda com: node tests/apresentador.test.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import * as M from '../src/ui/apresentador/motor.ts';
import * as R from '../src/ui/apresentador/regras.ts';
import * as P from '../src/ui/apresentador/prefs.ts';

let passed = 0, failed = 0;
async function test(name: string, fn: () => unknown) {
  try { await fn(); passed++; console.log('ok  ', name); }
  catch (e) { failed++; console.log('FALHOU', name, '\n   ', (e as Error).message); }
}
const lerFonte = (rel: string) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

/* ---------- motor ---------- */
await test('poseEm é determinística: mesmo tempo e estado, mesma pose', () => {
  for (const e of ['ocioso', 'falando', 'feliz', 'pensando'] as const) {
    assert.deepEqual(M.poseEm(12.345, e), M.poseEm(12.345, e));
  }
});

await test('poseEm: valores finitos e dentro dos limites em uma varredura de tempo', () => {
  for (let t = 0; t < 40; t += 0.37) {
    for (const e of ['ocioso', 'falando', 'feliz', 'pensando'] as const) {
      const p = M.poseEm(t, e);
      for (const v of [p.respirar, p.balanco, p.inclinar, p.aceno, p.piscar, p.boca, p.sorriso, p.olhar.x, p.olhar.y]) assert.ok(Number.isFinite(v));
      assert.ok(p.respirar >= -1 && p.respirar <= 1);
      assert.ok(p.aceno >= -0.03 && p.aceno <= 0.03, `aceno fora de -0,03..0,03: ${p.aceno}`);
      assert.ok(p.piscar >= 0 && p.piscar <= 1);
      assert.ok(p.boca >= 0 && p.boca <= 1);
    }
  }
});

await test('faixasDa: contíguas, sem fresta (cada faixa começa onde a de cima termina)', () => {
  const f = M.faixasDa(M.poseEm(3.3, 'falando'));
  assert.equal(f.length, M.FAIXAS);
  for (let i = 0; i + 1 < f.length; i++) {
    assert.equal(f[i].sy1, f[i + 1].sy0, `fonte com fresta na faixa ${i}`);
    assert.ok(Math.abs(f[i].dy1 - f[i + 1].dy0) < 1e-9, `destino com fresta na faixa ${i}`);
  }
});

await test('faixasDa: pés ancorados (a faixa de baixo termina no chão e não sai do lugar com o balanço)', () => {
  const pose = { ...M.POSE_PARADA, balanco: 3.2 };
  const f = M.faixasDa(pose);
  const ultima = f[f.length - 1];
  assert.equal(ultima.dy1, M.PONTOS.altura);
  assert.ok(Math.abs(ultima.dx) < 0.05, `pés se mexeram: ${ultima.dx}`);
});

await test('mapear: com a pose parada, cada ponto fica onde está (sem deslocamento)', () => {
  const f = M.faixasDa(M.POSE_PARADA);
  for (const [x, y] of [[245, 171], [319, 264], [100, 700], [500, 980]] as const) {
    const p = M.mapear(f, x, y);
    assert.ok(Math.abs(p.x - x) < 1e-6 && Math.abs(p.y - y) < 1e-6, `(${x},${y}) foi para (${p.x},${p.y})`);
  }
});

await test('piscadaEm: 0..1 e fechada só perto do instante da piscada', () => {
  for (let t = 0; t < 30; t += 0.05) {
    const v = M.piscadaEm(t);
    assert.ok(v >= 0 && v <= 1);
  }
  assert.equal(M.piscadaEm(0.05), 0, 'antes da piscada os olhos ficam abertos');
  assert.ok(M.piscadaEm(0.35 + 0.09) > 0.9, 'no meio da piscada os olhos fecham');
});

await test('bocaFalando: sempre entre 0 e 1', () => {
  for (let t = 0; t < 60; t += 0.013) {
    const b = M.bocaFalando(t);
    assert.ok(b >= 0 && b <= 1, `fora de 0..1 em t=${t}: ${b}`);
  }
});

await test('POSE_PARADA: corpo neutro, olhos abertos, boca fechada', () => {
  assert.equal(M.POSE_PARADA.respirar, 0);
  assert.equal(M.POSE_PARADA.balanco, 0);
  assert.equal(M.POSE_PARADA.inclinar, 0);
  assert.equal(M.POSE_PARADA.piscar, 0);
  assert.equal(M.POSE_PARADA.boca, 0);
});

await test('desenhar roda com um contexto falso em todos os estados e na pose parada', () => {
  const ctx: Record<string, unknown> = { fillStyle: '', strokeStyle: '', lineWidth: 1, lineCap: 'butt' };
  const proxy = new Proxy(ctx, { get: (t, k) => (k in t ? t[k as string] : () => undefined), set: (t, k, v) => { t[k as string] = v; return true; } });
  const img = {};
  for (const e of ['ocioso', 'falando', 'feliz', 'pensando'] as const) M.desenhar(proxy as unknown as M.Ctx2D, img, M.poseEm(1.5, e), 1, undefined, 640);
  M.desenhar(proxy as unknown as M.Ctx2D, img, M.POSE_PARADA, 1);
});

/* ---------- regras: rota -> tela ---------- */
await test('telaDaRota: cada rota do app cai na tela certa', () => {
  const casos: [string, R.Tela | null][] = [
    ['/inicio', 'inicio'], ['/arquivos', 'arquivos'], ['/favoritos', 'favoritos'], ['/ferramentas', 'ferramentas'],
    ['/ferramentas/converter', 'converter'], ['/ferramentas/para-pdf', 'para-pdf'], ['/ferramentas/juntar', 'ferramenta'],
    ['/ferramentas/dividir/12', 'ferramenta'], ['/config', 'config'], ['/sobre', 'sobre'], ['/ver/abc', 'leitor'],
    ['/design', null], ['/desconhecida', null], ['/inicio/', 'inicio'],
  ];
  for (const [rota, esperado] of casos) assert.equal(R.telaDaRota(rota), esperado, rota);
});

await test('telaDaDica: dentro das ferramentas, convertendo e resultado valem por cima da rota', () => {
  assert.equal(R.telaDaDica('converter', 'andamento'), 'convertendo');
  assert.equal(R.telaDaDica('para-pdf', 'resultado'), 'resultado');
  assert.equal(R.telaDaDica('ferramenta', 'erro'), 'ferramenta');
  assert.equal(R.telaDaDica('inicio', 'andamento'), 'inicio', 'fora das ferramentas a conversão não troca a dica');
  assert.equal(R.telaDaDica(null, 'andamento'), null);
});

await test('FALAS: uma dica não vazia por tela; a do Sobre traz o nome do criador', () => {
  for (const t of R.TELAS_APRESENTADOR) assert.ok(R.FALAS[t].trim().length > 0, t);
  assert.ok(R.FALAS.sobre.includes('Criado por Alexsander Macedo'));
});

/* ---------- regras: uma vez por tela e o leitor ---------- */
await test('balaoAutomatico: uma vez por tela (depois de vista, não abre sozinho de novo)', () => {
  assert.equal(R.balaoAutomatico('inicio', [], false), true);
  assert.equal(R.balaoAutomatico('inicio', ['inicio'], false), false);
  assert.equal(R.balaoAutomatico('arquivos', ['inicio'], false), true, 'outra tela ainda não foi vista');
});

await test('balaoAutomatico: o toque no personagem abre o balão mesmo que a tela já tenha sido vista', () => {
  assert.equal(R.balaoAutomatico('inicio', ['inicio'], true), true);
  assert.equal(R.balaoAutomatico('leitor', [], true), true);
});

await test('leitor: nunca abre sozinho; só com toque', () => {
  assert.equal(R.balaoAutomatico('leitor', [], false), false);
  assert.equal(R.balaoAutomatico('leitor', ['leitor'], false), false);
  assert.equal(R.balaoAutomatico('leitor', [], true), true);
});

await test('marcarApresentada: entra na lista uma vez, sem repetir e sem duplicar', () => {
  const a = P.marcarApresentada(['inicio'], 'arquivos');
  assert.deepEqual(a, ['inicio', 'arquivos']);
  assert.deepEqual(P.marcarApresentada(a, 'arquivos'), ['inicio', 'arquivos']);
});

/* ---------- estados do personagem ---------- */
await test('estadoDoPersonagem: pensando na conversão, feliz ao concluir nas ferramentas, falando ao digitar', () => {
  assert.equal(R.estadoDoPersonagem('andamento', 'converter', false), 'pensando');
  assert.equal(R.estadoDoPersonagem('resultado', 'converter', false), 'feliz');
  assert.equal(R.estadoDoPersonagem('resultado', 'inicio', false), 'ocioso', 'o feliz é das ferramentas');
  assert.equal(R.estadoDoPersonagem('parado', 'inicio', true), 'falando');
  assert.equal(R.estadoDoPersonagem('parado', 'inicio', false), 'ocioso');
});

await test('textoAte e totalDeCaracteres contam caracteres visíveis (emoji e acento não partem)', () => {
  const t = 'Pronto 😀 é';
  assert.equal(R.totalDeCaracteres(t), Array.from(t).length);
  assert.equal(R.textoAte(t, 0), '');
  assert.equal(R.textoAte(t, 7), 'Pronto ');
  assert.equal(R.textoAte(t, 8), 'Pronto 😀');
  assert.equal(R.textoAte(t, 999), t);
});

await test('tamanhoDoCanvas: 92 px de largura, DPR limitado a 2, proporção 640 x 1012', () => {
  assert.deepEqual(R.tamanhoDoCanvas(1), { largura: 92, altura: 145 });
  assert.equal(R.tamanhoDoCanvas(2).largura, 184);
  assert.equal(R.tamanhoDoCanvas(4).largura, 184, 'DPR acima de 2 não aumenta o canvas');
  assert.equal(R.tamanhoDoCanvas(NaN).largura, 92);
  assert.equal(R.LARGURA_PERSONAGEM, 92);
});

/* ---------- preferências (Ajustes) ---------- */
await test('Ajustes: mostrar ligado por padrão; voz DESLIGADA por padrão', () => {
  assert.equal(P.sanitizeApresentadorMostrar(undefined), true);
  assert.equal(P.sanitizeApresentadorMostrar('não'), true);
  assert.equal(P.sanitizeApresentadorMostrar(false), false);
  assert.equal(P.sanitizeApresentadorVoz(undefined), false);
  assert.equal(P.sanitizeApresentadorVoz('sim'), false, 'só true liga a voz');
  assert.equal(P.sanitizeApresentadorVoz(true), true);
});

await test('apresentadorVistas: só telas conhecidas, sem repetir, com teto', () => {
  assert.deepEqual(P.sanitizeApresentadorVistas(['inicio', 'inicio', 'lixo', 3, 'sobre']), ['inicio', 'sobre']);
  assert.deepEqual(P.sanitizeApresentadorVistas('inicio'), []);
  const muitas = Array.from({ length: 100 }, () => 'inicio');
  assert.ok(P.sanitizeApresentadorVistas(muitas).length <= P.APRESENTADAS_MAX);
});

await test('settings.ts: padrões do AlexBot (mostrar ligado, voz desligada, nenhuma tela vista)', () => {
  const fonte = lerFonte('src/core/settings.ts');
  assert.match(fonte, /apresentadorMostrar: true,/);
  assert.match(fonte, /apresentadorVoz: false,/);
  assert.match(fonte, /apresentadorVistas: \[\],/);
});

await test('Ajustes: seção AlexBot com interruptor, voz e amostra (textos em pt-BR)', () => {
  const fonte = lerFonte('src/settings/SettingsPage.tsx');
  for (const txt of ['title="AlexBot"', 'Mostrar o AlexBot', 'Voz do AlexBot', 'Ouvir uma amostra']) assert.ok(fonte.includes(txt), txt);
});

/* ---------- camada global: não bloqueia a tela ---------- */
await test('camada global: o contêiner não captura toques (pointer-events só no balão e no personagem)', () => {
  const fonte = lerFonte('src/app/ApresentadorGlobal.tsx');
  assert.match(fonte, /pointer-events-none fixed/);
  assert.ok(lerFonte('src/ui/apresentador/Balao.tsx').includes('pointer-events-auto'), 'o balão precisa receber toque');
  // Fechar some com tudo; quem traz o AlexBot de volta é o botão da barra inferior (sem botão solto na tela).
  assert.ok(!fonte.includes('Chamar AlexBot'));
  assert.ok(lerFonte('src/ui/chrome.tsx').includes('AlexBot: mostrar o apresentador'));
  assert.ok(lerFonte('src/ui/apresentador/Balao.tsx').includes('rem'), 'a largura do balão acompanha o tamanho do texto');
  const apres = lerFonte('src/ui/apresentador/Apresentador.tsx');
  assert.ok(apres.includes('pointer-events-auto'), 'o botão do personagem precisa receber toque');
});

await test('personagem: imagem do próprio app (sem rede), role img e aria-label', () => {
  const fonte = lerFonte('src/ui/apresentador/Apresentador.tsx');
  assert.ok(fonte.includes("role=\"img\""));
  assert.ok(fonte.includes('alexbot.webp'));
  assert.ok(!/https?:\/\//.test(fonte), 'nenhum endereço de rede no componente');
});

console.log(`\n${passed} passaram, ${failed} falharam.`);
if (failed) process.exit(1);
