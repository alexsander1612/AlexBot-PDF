// Fumaça do PDF PC no Electron, com o lançamento padrão (Wesley, 12/12/2026).
// O que faz: roda o app do projeto com PDFPC_SMOKE=1 e PDFPC_TESTE_PASTA, uma vez por rodada, cada uma com perfil de
// dados novo, e mostra o código, o resumo e as falhas. Não mata processo.
// Como faz: spawnSync com o executável e os argumentos num array, sem shell, com cwd no projeto. O perfil é um
// argumento separado ("--user-data-dir=<caminho>"), então o espaço de "PDF PC" não quebra nada. Redireciona a saída
// para arquivos em saidas\ (da pasta do robô). Uso: node fumaca-electron.cjs [quantidade de rodadas, padrão 2]
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const raiz = path.resolve(__dirname, '..', '..');
const exe = path.join(raiz, 'node_modules', 'electron', 'dist', 'electron.exe');
const saidas = path.join(__dirname, 'saidas');
const pastaTeste = path.join(saidas, 'pasta-testes');
const rodadas = Number(process.argv[2] ?? 2);

fs.mkdirSync(pastaTeste, { recursive: true });
for (let i = 1; i <= rodadas; i++) {
  const marca = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const dados = path.join(saidas, 'dados', `fumaca-${marca}-${i}`);
  const saida = path.join(saidas, `fumaca-${marca}-${i}.txt`);
  fs.mkdirSync(dados, { recursive: true });
  const r = spawnSync(exe, ['.', `--user-data-dir=${dados}`], {
    cwd: raiz,
    env: { ...process.env, PDFPC_SMOKE: '1', PDFPC_TESTE_PASTA: pastaTeste },
    encoding: 'utf8',
    windowsHide: true,
  });
  fs.writeFileSync(saida, r.stdout ?? '');
  fs.writeFileSync(`${saida}.erro`, r.stderr ?? '');
  const linhas = (r.stdout ?? '').split(/\r?\n/);
  const resumo = linhas.find((l) => l.includes('resumo:')) ?? '(sem resumo)';
  console.log(`rodada ${i} exit=${r.status} ${resumo.trim()}`);
  for (const f of linhas.filter((l) => l.includes('FALHOU:'))) console.log(`  ${f.trim()}`);
}
