// tests/tempo.ts : limite de tempo que não dá falso alarme com a máquina carregada (Teo, Onda 2b, D70).
//
// Problema: "20 mil streams em < 6 s" media o RELÓGIO (performance.now). Com outros agentes rodando ao mesmo tempo
// (até 4, D70) o processo espera a vez na CPU: o mesmo código levou 5,3 s de relógio para ~1,8 s de CPU, e o
// muitos-streams do corpus passou dos 6 s sem regressão nenhuma. Afrouxar o teto esconderia uma regressão real.
//
// Solução (medição relativa, sem afrouxar):
//   - o teto vale para o TEMPO DE CPU do próprio processo (process.cpuUsage: user + system). Esperar a vez na CPU
//     não conta; trabalho a mais (laço quadrático, descomprimir de novo) conta inteiro. Mesmo número de antes.
//   - e o relógio ganha só uma rede de segurança de FOLGA_RELOGIO× o teto, para pegar o que NÃO gasta CPU
//     (espera de timer, promessa que demora a resolver). Ex.: 6 s de CPU e 18 s de relógio.
//   - TEMPO_RELOGIO=1 volta ao teto só pelo relógio (portão de release com a máquina parada, como antes).
// Uso:
//   const m = await medir(() => trabalho());
//   assert.ok(dentroDoLimite(m, 6000), `... ${explica(m, 6000)}`);
export const FOLGA_RELOGIO = 3;

export interface Medida { relogioMs: number; cpuMs: number }

/** Mede relógio e CPU do processo durante `fn`. */
export async function medir<T>(fn: () => Promise<T> | T): Promise<Medida & { valor: T }> {
  const c0 = process.cpuUsage(), t0 = performance.now();
  const valor = await fn();
  const c = process.cpuUsage(c0);
  return { valor, relogioMs: performance.now() - t0, cpuMs: (c.user + c.system) / 1000 };
}

/** Passa se a CPU ficou abaixo do teto e o relógio abaixo de FOLGA_RELOGIO× o teto (ou só o relógio, com TEMPO_RELOGIO=1). */
export function dentroDoLimite(m: Medida, tetoMs: number, env: string | undefined = process.env.TEMPO_RELOGIO): boolean {
  if (!(tetoMs > 0)) throw new Error('teto inválido');
  if (env === '1') return m.relogioMs < tetoMs;
  return m.cpuMs < tetoMs && m.relogioMs < tetoMs * FOLGA_RELOGIO;
}

/** Texto para a mensagem: "CPU 1812 ms, relógio 5288 ms (teto: 6000 ms de CPU, 18000 ms de relógio)". */
export function explica(m: Medida, tetoMs: number): string {
  return `CPU ${Math.round(m.cpuMs)} ms, relógio ${Math.round(m.relogioMs)} ms (teto: ${tetoMs} ms de CPU, ${tetoMs * FOLGA_RELOGIO} ms de relógio)`;
}
