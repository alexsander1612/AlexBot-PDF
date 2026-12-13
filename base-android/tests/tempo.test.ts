// tests/tempo.test.ts : o helper de limite de tempo (tests/tempo.ts). Roda com: node tests/tempo.test.ts
import assert from 'node:assert/strict';
import { medir, dentroDoLimite, explica, FOLGA_RELOGIO } from './tempo.ts';

let passed = 0, failed = 0;
async function test(name: string, fn: () => unknown) {
  try { await fn(); passed++; console.log('ok  ', name); }
  catch (e) { failed++; console.log('FALHOU', name, '\n   ', (e as Error).message); }
}

await test('esperar (timer) gasta relógio e quase nada de CPU; laço ocupado gasta CPU', async () => {
  const espera = await medir(() => new Promise(r => setTimeout(r, 300)));
  assert.ok(espera.relogioMs >= 290, `relógio ${espera.relogioMs}`);
  assert.ok(espera.cpuMs < 150, `CPU da espera ${espera.cpuMs}`);
  // trabalho FIXO (não "200 ms de relógio": com a máquina carregada o processo nem ganharia 200 ms de CPU)
  const ocupado = await medir(() => { let x = 0; for (let i = 0; i < 40_000_000; i++) x = (x + i * 7) % 1_000_003; return x + 1; });
  assert.ok(ocupado.cpuMs >= 20, `CPU do laço ${ocupado.cpuMs}`);
  assert.ok(ocupado.cpuMs >= ocupado.relogioMs * 0.05, 'CPU acompanha o trabalho');
  assert.ok(ocupado.valor > 0, 'devolve o valor de fn');
});

await test('regra: CPU abaixo do teto E relógio abaixo de 3× o teto; máquina carregada (relógio 2,9×) passa; regressão de CPU falha', () => {
  assert.equal(FOLGA_RELOGIO, 3);
  assert.equal(dentroDoLimite({ cpuMs: 1800, relogioMs: 5288 }, 6000, undefined), true, 'o caso real do A-09 com carga');
  assert.equal(dentroDoLimite({ cpuMs: 1800, relogioMs: 17_999 }, 6000, undefined), true);
  assert.equal(dentroDoLimite({ cpuMs: 1800, relogioMs: 18_000 }, 6000, undefined), false, 'travou esperando: falha');
  assert.equal(dentroDoLimite({ cpuMs: 6000, relogioMs: 6100 }, 6000, undefined), false, 'trabalho a mais: falha com o MESMO teto');
  assert.equal(dentroDoLimite({ cpuMs: 9000, relogioMs: 9000 }, 6000, undefined), false, 'o A-09 antigo (9–15 s) continua falhando');
});

await test('TEMPO_RELOGIO=1 volta ao teto só pelo relógio (portão de release); teto inválido é erro do teste', () => {
  assert.equal(dentroDoLimite({ cpuMs: 100, relogioMs: 6500 }, 6000, '1'), false);
  assert.equal(dentroDoLimite({ cpuMs: 100, relogioMs: 5900 }, 6000, '1'), true);
  assert.throws(() => dentroDoLimite({ cpuMs: 1, relogioMs: 1 }, 0, undefined));
  assert.throws(() => dentroDoLimite({ cpuMs: 1, relogioMs: 1 }, NaN, undefined));
  assert.match(explica({ cpuMs: 1812.4, relogioMs: 5288.2 }, 6000), /CPU 1812 ms, relógio 5288 ms \(teto: 6000 ms de CPU, 18000 ms de relógio\)/);
});

console.log(`\n${passed} ok, ${failed} falha(s)`);
process.exit(failed ? 1 : 0);
