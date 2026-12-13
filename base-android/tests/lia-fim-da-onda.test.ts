// tests/lia-fim-da-onda.test.ts : travamento "Gravando 100%" (Lia, 11/12/2026).
// A conversão terminava, mas a tela ficava em 100% sem abrir o resultado: a troca dependia só do número animado
// (quadros de animação). Estes testes usam relógio falso: o número nunca chega a 100% e mesmo assim a tela libera.
// Roda com: node tests/lia-fim-da-onda.test.ts
import assert from 'node:assert/strict';
import { criarFimDaOnda } from '../src/tools/convert/fimDaOnda.ts';

let passed = 0, failed = 0;
function test(name: string, fn: () => void) {
  try { fn(); passed++; console.log(`  ok  ${name}`); }
  catch (e) { failed++; console.log(`  FALHOU ${name}\n    ${(e as Error).message}`); }
}

/** Relógio falso: agendar guarda o disparo; `avancar(ms)` dispara o que venceu, na ordem. */
function relogio() {
  let agora = 0, seq = 0;
  const fila = new Map<number, { quando: number; fn: () => void }>();
  return {
    agendar(fn: () => void, ms: number): unknown { const id = ++seq; fila.set(id, { quando: agora + ms, fn }); return id; },
    cancelar(id: unknown) { fila.delete(id as number); },
    avancar(ms: number) {
      const fim = agora + ms;
      for (;;) {
        const proximo = [...fila.entries()].sort((a, b) => a[1].quando - b[1].quando)[0];
        if (!proximo || proximo[1].quando > fim) break;
        fila.delete(proximo[0]); agora = proximo[1].quando; proximo[1].fn();
      }
      agora = fim;
    },
    pendentes: () => fila.size,
  };
}

const base = { pausaMs: 700, segurancaMs: 2000, reduz: false };

test('número chega a 100%: libera depois da pausa da onda, uma vez', () => {
  const r = relogio(); let abriu = 0;
  const f = criarFimDaOnda({ ...base, aoFechar: () => abriu++, agendar: r.agendar, cancelar: r.cancelar });
  f.mostrado(0.5); r.avancar(100); f.mostrado(1);
  r.avancar(699); assert.equal(abriu, 0, 'antes da pausa não abre');
  r.avancar(2); assert.equal(abriu, 1);
  f.mostrado(1); r.avancar(5000); assert.equal(abriu, 1, 'não abre duas vezes');
});

test('número parado em 0% (quadros param): libera mesmo assim em segurancaMs', () => {
  const r = relogio(); let abriu = 0;
  const f = criarFimDaOnda({ ...base, aoFechar: () => abriu++, agendar: r.agendar, cancelar: r.cancelar });
  f.mostrado(0); r.avancar(1999); assert.equal(abriu, 0);
  r.avancar(2); assert.equal(abriu, 1, 'a tela de resultado não pode depender dos quadros');
});

test('número travado em 99%: a segurança também libera', () => {
  const r = relogio(); let abriu = 0;
  const f = criarFimDaOnda({ ...base, aoFechar: () => abriu++, agendar: r.agendar, cancelar: r.cancelar });
  f.mostrado(0.99); r.avancar(10_000);
  assert.equal(abriu, 1);
});

test('reduzir animações: libera na hora, sem temporizador', () => {
  const r = relogio(); let abriu = 0;
  criarFimDaOnda({ ...base, reduz: true, aoFechar: () => abriu++, agendar: r.agendar, cancelar: r.cancelar });
  assert.equal(abriu, 1); assert.equal(r.pendentes(), 0);
});

test('desmontar antes de liberar cancela tudo: nada abre depois', () => {
  const r = relogio(); let abriu = 0;
  const f = criarFimDaOnda({ ...base, aoFechar: () => abriu++, agendar: r.agendar, cancelar: r.cancelar });
  f.mostrado(1); f.parar();
  r.avancar(10_000);
  assert.equal(abriu, 0); assert.equal(r.pendentes(), 0);
});

test('o 100% chega antes da segurança: a segurança é cancelada (sem disparo duplicado)', () => {
  const r = relogio(); let abriu = 0;
  const f = criarFimDaOnda({ ...base, aoFechar: () => abriu++, agendar: r.agendar, cancelar: r.cancelar });
  f.mostrado(1); r.avancar(800);
  assert.equal(abriu, 1); assert.equal(r.pendentes(), 0, 'nenhum temporizador sobra');
});

console.log(`\n${passed} passaram, ${failed} falharam`);
if (failed) process.exitCode = 1;
