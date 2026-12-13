// node tests/escaneio.test.ts : motor do escaneamento de PDFs (escaneio.js, Wesley, 12/12/2026).
// O que faz: cria uma árvore de teste dentro do projeto (ferramentas-de-teste\robo-electron\saidas\fixture-escaneio),
// com PDFs em níveis fundos, nomes com acento e espaço, pastas que devem ser ignoradas, uma junção, uma raiz
// inexistente e 1.500 arquivos (para medir o laço de eventos). Depois confere: acha todos, ignora o que deve, não
// segue junção, não repete, cancela, respeita o limite, cede o laço de eventos e limita o progresso.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { escanearPdfs } from '../../escaneio.js';

let ok = 0;
const teste = async (nome: string, fn: () => void | Promise<void>) => {
  await fn();
  ok++;
  void nome;
};

const RAIZ = fileURLToPath(new URL('../../ferramentas-de-teste/robo-electron/saidas/fixture-escaneio', import.meta.url));
const TOTAL_LOTE = 1500;

// Cria a árvore se ainda não existir. Não apaga nada (regra do projeto): se a pasta já existe, só completa o que falta.
function montarArvore() {
  const pastas = [
    'Ação Final', 'sub/a/b/c/d/e/f/g/h', 'node_modules/pacote', '.git', 'AppData/Roaming', 'Windows', '$Recycle.Bin', 'alvo', 'lote',
  ];
  for (const p of pastas) mkdirSync(join(RAIZ, p), { recursive: true });
  const arquivos = {
    'ok.pdf': 'a', 'Ação Final/relatório.PDF': 'b', 'sub/a/b/c/d/e/f/g/h/profundo.pdf': 'c',
    'node_modules/pacote/nm.pdf': 'x', '.git/g.pdf': 'x', 'AppData/Roaming/ad.pdf': 'x', 'Windows/w.pdf': 'x',
    '$Recycle.Bin/r.pdf': 'x', 'texto.txt': 'x', 'alvo/dentro.pdf': 'd',
  };
  for (const [rel, conteudo] of Object.entries(arquivos)) {
    const alvo = join(RAIZ, rel);
    if (!existsSync(alvo)) writeFileSync(alvo, conteudo);
  }
  for (let i = 1; i <= TOTAL_LOTE; i++) {
    const alvo = join(RAIZ, 'lote', `pdf-${String(i).padStart(4, '0')}.pdf`);
    if (!existsSync(alvo)) writeFileSync(alvo, 'p');
  }
  // Junção para a pasta 'alvo': o escaneio não deve seguir a junção (o arquivo conta uma vez, pelo caminho real).
  const junção = join(RAIZ, 'link-alvo');
  if (!existsSync(junção)) symlinkSync(join(RAIZ, 'alvo'), junção, 'junction');
  // Segunda junção, criada pelo comando nativo "mklink /J" (argumentos em array, sem shell de texto).
  const junçãoMklink = join(RAIZ, 'link-mklink');
  if (!existsSync(junçãoMklink)) {
    const r = spawnSync('cmd.exe', ['/c', 'mklink', '/J', junçãoMklink, join(RAIZ, 'alvo')], { windowsHide: true, encoding: 'utf8' });
    assert.equal(r.status, 0, 'mklink /J deve criar a junção: ' + (r.stderr || r.stdout));
  }
}

// Esperado: ok.pdf, relatório.PDF, profundo.pdf, dentro.pdf e os 1.500 do lote. Nada das pastas ignoradas.
const TOTAL_ESPERADO = 4 + TOTAL_LOTE;

montarArvore();

await teste('acha todos os PDFs e só eles', async () => {
  const achados: { caminho: string; bytes: number; modificadoMs: number; pasta: string }[] = [];
  const r = await escanearPdfs({ raizes: [RAIZ], aoAchar: (a: typeof achados[number]) => { achados.push(a); } });
  assert.equal(r.pdfsAchados, TOTAL_ESPERADO);
  assert.equal(achados.length, TOTAL_ESPERADO);
  assert.equal(r.interrompido, false);
  assert.equal(r.limiteAtingido, false);
  const nomes = achados.map((a) => basename(a.caminho).toLowerCase());
  for (const esperado of ['ok.pdf', 'relatório.pdf', 'profundo.pdf', 'dentro.pdf']) assert.ok(nomes.includes(esperado), `falta ${esperado}`);
  // Campos: caminho absoluto, tamanho e data numéricos, pasta só com o nome (não o caminho).
  for (const a of achados.slice(0, 20)) {
    assert.ok(a.caminho.startsWith(RAIZ), 'caminho dentro da raiz');
    assert.equal(typeof a.bytes, 'number');
    assert.equal(typeof a.modificadoMs, 'number');
    assert.ok(!a.pasta.includes('\\') && !a.pasta.includes('/'), 'pasta é só o nome');
  }
});

await teste('ignora as pastas da lista, arquivos que não são PDF e a junção', async () => {
  const achados: string[] = [];
  await escanearPdfs({ raizes: [RAIZ], aoAchar: (a: { caminho: string }) => { achados.push(a.caminho.toLowerCase()); } });
  for (const proibido of ['node_modules', '\\.git\\', 'appdata', '\\windows\\', '$recycle.bin', 'texto.txt', 'link-alvo']) {
    assert.ok(!achados.some((c) => c.includes(proibido)), `não pode achar nada com ${proibido}`);
  }
});

await teste('raiz repetida não duplica e raiz inexistente não para a varredura', async () => {
  const r = await escanearPdfs({ raizes: [RAIZ, RAIZ, join(RAIZ, 'nao-existe-mesmo')] });
  assert.equal(r.pdfsAchados, TOTAL_ESPERADO);
});

await teste('cancelamento interrompe e não termina a varredura', async () => {
  let emitidos = 0;
  const r = await escanearPdfs({
    raizes: [RAIZ],
    cancelado: () => emitidos >= 5,
    aoAchar: () => { emitidos++; },
  });
  assert.equal(r.interrompido, true);
  assert.ok(r.pdfsAchados < TOTAL_ESPERADO, 'parou antes do fim');
  assert.ok(r.pdfsAchados >= 5 && r.pdfsAchados <= 6, 'parou logo após o cancelamento');
});

await teste('limite de itens para a varredura', async () => {
  const r = await escanearPdfs({ raizes: [RAIZ], limite: 10 });
  assert.equal(r.limiteAtingido, true);
  assert.equal(r.pdfsAchados, 10);
});

await teste('cede o laço de eventos e limita o progresso a 5 avisos por segundo', async () => {
  let batimentos = 0;
  const relogio = setInterval(() => { batimentos++; }, 1);
  const inicio = Date.now();
  let avisos = 0;
  try {
    await escanearPdfs({ raizes: [RAIZ], aoProgresso: () => { avisos++; } });
  } finally {
    clearInterval(relogio);
  }
  const decorrido = Date.now() - inicio;
  assert.ok(batimentos > 0, 'o laço de eventos rodou durante a varredura (não travou)');
  assert.ok(avisos <= Math.ceil(decorrido / 200) + 1, `progresso demais: ${avisos} avisos em ${decorrido} ms`);
});

// Unidades fixas: o executor é simulado (nada roda o PowerShell aqui). Confere o parse, o fallback e o aviso.
const { lerUnidadesFixas, ARGUMENTOS_UNIDADES } = await import('../../escaneio.js');

await teste('unidades fixas: lê C:, D: e E:, e ignora lixo e formatos fora do padrão', async () => {
  const r = await lerUnidadesFixas(async () => 'C:\r\nD:\r\n  E:  \r\nfoo\r\nc:\r\nZ:bad\r\n\\\\servidor\\x\r\n');
  assert.deepEqual(r.unidades, ['C:', 'D:', 'E:']);
  assert.equal(r.aviso, '');
});

await teste('unidades fixas: falha do executor cai para C: com aviso (nunca lança)', async () => {
  const r = await lerUnidadesFixas(async () => { throw new Error('falhou-de-proposito'); });
  assert.deepEqual(r.unidades, ['C:']);
  assert.match(r.aviso, /unidades/);
});

await teste('unidades fixas: estouro de tempo (rejeição do execFile) cai para C: com aviso', async () => {
  const r = await lerUnidadesFixas(async () => { const e = new Error('tempo'); Object.assign(e, { killed: true, signal: 'SIGTERM' }); throw e; });
  assert.deepEqual(r.unidades, ['C:']);
  assert.ok(r.aviso.length > 0);
});

await teste('unidades fixas: saída sem nenhuma unidade válida cai para C: com aviso', async () => {
  const r = await lerUnidadesFixas(async () => 'nada aqui\r\n');
  assert.deepEqual(r.unidades, ['C:']);
  assert.ok(r.aviso.length > 0);
});

await teste('unidades fixas: o comando é fixo, sem texto de usuário, e só lista DriveType=3', () => {
  assert.ok(Array.isArray(ARGUMENTOS_UNIDADES));
  assert.ok(ARGUMENTOS_UNIDADES.includes('-Command'));
  const comando = ARGUMENTOS_UNIDADES[ARGUMENTOS_UNIDADES.length - 1];
  assert.match(comando, /DriveType=3/);
  assert.ok(!/\$\{|\+/.test(comando), 'sem montagem de texto');
});

// Auditoria (Sérgio, 12/12/2026): A1, PowerShell pelo caminho absoluto do sistema; A6, junções e limite de profundidade.
const { caminhoPowerShell } = await import('../../escaneio.js');

await teste('A1: o PowerShell sai do caminho absoluto do sistema (SystemRoot), e falha se ele não existir', () => {
  assert.equal(
    caminhoPowerShell({ SystemRoot: 'C:\\Windows' }, () => true),
    'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
  );
  assert.throws(() => caminhoPowerShell({ SystemRoot: 'C:\\Windows' }, () => false), /powershell-ausente/);
});

await teste('A1: execFile recebe caminho absoluto, array de argumentos e windowsHide (executor simulado)', async () => {
  const { executorPadrao } = await import('../../escaneio.js');
  let recebido: { arq: string; args: unknown; opcoes: { windowsHide?: boolean; timeout?: number } } | null = null;
  const falso = (arq: string, args: unknown, opcoes: { windowsHide?: boolean; timeout?: number }, cb: (e: null, s: string) => void) => {
    recebido = { arq, args, opcoes };
    cb(null, 'C:\r\n');
  };
  const saida = await executorPadrao(falso as never);
  assert.equal(saida, 'C:\r\n');
  assert.ok(recebido, 'o executor foi chamado');
  const r = recebido as { arq: string; args: unknown; opcoes: { windowsHide?: boolean; timeout?: number } };
  assert.ok(path.isAbsolute(r.arq), 'primeiro argumento é caminho absoluto: ' + r.arq);
  assert.ok(r.arq.toLowerCase().endsWith('powershell.exe'));
  assert.ok(Array.isArray(r.args));
  assert.equal(r.opcoes.windowsHide, true);
  assert.equal(typeof r.opcoes.timeout, 'number');
});

await teste('A6: a varredura não entra em junção, nem a criada por mklink /J', async () => {
  const achados: string[] = [];
  await escanearPdfs({ raizes: [RAIZ], aoAchar: (a: { caminho: string }) => { achados.push(a.caminho.toLowerCase()); } });
  assert.ok(!achados.some((c) => c.includes('link-mklink')), 'junção mklink não pode ser seguida');
  assert.equal(achados.length, TOTAL_ESPERADO, 'o alvo da junção conta uma vez só');
});

await teste('A6: limite de profundidade corta a descida (o PDF fundo não entra)', async () => {
  const achados: string[] = [];
  await escanearPdfs({ raizes: [RAIZ], profundidadeMaxima: 3, aoAchar: (a: { caminho: string }) => { achados.push(a.caminho.toLowerCase()); } });
  assert.ok(!achados.some((c) => c.endsWith('profundo.pdf')), 'profundo.pdf está além do limite');
  assert.ok(achados.some((c) => c.endsWith('ok.pdf')), 'ok.pdf (raiz) continua sendo achado');
});

console.log(`${ok} testes passaram (escaneio).`);
