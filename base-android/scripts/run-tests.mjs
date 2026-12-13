// Roda TODAS as suítes de tests/*.test.ts, uma por processo, e falha só no fim (lista as que falharam).
import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
// PDFPC_PULAR (lista separada por vírgula): suítes que dependem de arquivos que não estão neste repositório
// (corpus malicioso em tests/malicioso e o protótipo em replica/). O CI usa isto e imprime a lista pulada.
const pular = (process.env.PDFPC_PULAR || '').split(',').map(s => s.trim()).filter(Boolean);
if (pular.length) console.log('Suítes puladas por PDFPC_PULAR: ' + pular.join(', '));
const arqs = readdirSync('tests').filter(f => f.endsWith('.test.ts') && !pular.includes(f)).sort();
const falhas = [];
for (const f of arqs) {
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [`tests/${f}`], { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', env: process.env, timeout: 600_000 });
  const ultima = (r.stdout || '').trim().split('\n').filter(Boolean).pop() || '';
  const ok = r.status === 0;
  console.log(`${ok ? '✅' : '❌'} ${f} (${((Date.now() - t0) / 1000).toFixed(1)} s) ${ultima.slice(0, 120)}`);
  if (!ok) { falhas.push(f); console.log((r.stderr || '').split('\n').filter(l => !/Warning|ExperimentalWarning/.test(l)).slice(-8).join('\n')); }
}
console.log(`\n${arqs.length - falhas.length}/${arqs.length} suítes passaram.` + (falhas.length ? ` Falharam: ${falhas.join(', ')}` : ''));
process.exit(falhas.length ? 1 : 0);
