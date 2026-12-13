// varredura.mjs: procura sinais de gambiarra no código do PDF PC SEM gastar tokens (roda por script, sem agente).
//
// O que faz: lê só o código NOSSO (main.js, preload.js, escaneio.js, base-android\src, tests, scripts de teste,
// instalador\*.iss, conferencia-conversoes\*.mts) e aplica regras de texto (regex) que apontam erros que já
// aconteceram neste projeto ou que cheiram a remendo. Escreve um relatório curto em Markdown.
// Como usar:
//   node ferramentas-de-teste\varredura-de-gambiarras\varredura.mjs            -> mostra só o que é NOVO desde a linha de base
//   node ferramentas-de-teste\varredura-de-gambiarras\varredura.mjs --tudo     -> mostra tudo
//   node ferramentas-de-teste\varredura-de-gambiarras\varredura.mjs --aceitar  -> grava o estado atual como linha de base
//                                                                                (use só depois de o dono do arquivo justificar o que ficou)
// Quem lê o resultado: o coordenador. Cada achado vai ao agente DONO do arquivo (ver DONOS abaixo).
// Segurança: só LÊ arquivos do projeto; só escreve em saidas\ e em linha-base.json desta pasta. Nunca apaga nada.

import { readdirSync, readFileSync, writeFileSync, statSync, mkdirSync, existsSync } from 'node:fs';
import { join, relative, dirname, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const AQUI = dirname(fileURLToPath(import.meta.url));
const RAIZ = join(AQUI, '..', '..'); // raiz do projeto (PDF PC)
const BASE_JSON = join(AQUI, 'linha-base.json');
const SAIDAS = join(AQUI, 'saidas');
const args = new Set(process.argv.slice(2));

// ---- Onde procurar (só código nosso; node_modules, dist, origem-android e o pacote do instalador ficam de fora) ----
const PASTAS = ['base-android\\src', 'base-android\\tests', 'base-android\\scripts', 'ferramentas-de-teste', 'instalador\\ferramentas-de-imagem', 'conferencia-conversoes'];
const ARQUIVOS_RAIZ = ['main.js', 'preload.js', 'escaneio.js', 'index.html', 'instalador\\pdfpc.iss'];
const EXTENSOES = new Set(['.ts', '.tsx', '.js', '.mjs', '.cjs', '.mts', '.css', '.ps1', '.sh', '.iss']);
const IGNORAR = ['node_modules', 'dist', 'saidas', 'varredura-de-gambiarras', '.git'];

// ---- Dono de cada área (quem corrige) ----
const DONOS = [
  ['base-android\\src\\core\\convert', 'Lia'], ['base-android\\src\\core\\pdf', 'Lia'], ['base-android\\src\\pages\\docs', 'Lia'],
  ['base-android\\src\\desktop', 'Wesley'], ['main.js', 'Wesley'], ['preload.js', 'Wesley'], ['escaneio.js', 'Wesley'],
  ['base-android\\src\\styles', 'Íris'], ['base-android\\src\\app', 'Íris'], ['base-android\\src\\pages\\procurar', 'Íris'], ['instalador', 'Íris'],
  ['conferencia-conversoes', 'Tânia'], ['ferramentas-de-teste', 'Tânia'],
];
const donoDe = (rel) => (DONOS.find(([p]) => rel.startsWith(p)) ?? [null, 'coordenador'])[1];

// ---- Regras: id, descrição, regex por linha, e em quais tipos de arquivo valem ----
// "porque" = a lição por trás (vai para agentes\LICOES-DE-ERROS.md quando algo novo aparece).
const REGRAS = [
  { id: 'caminho-sem-aspas', gravidade: 'alta', porque: 'Caminho com espaço (PDF PC) cortado no espaço abre o programa errado (diálogo do Electron, 12/12/2026).',
    re: /(Start-Process[^\n]*-ArgumentList\s+\$|&\s*\$\w+\s+\$\w+|shell:\s*true|(^|[^.\w/])exec(Sync)?\(\s*`|(^|[^.\w/])exec(Sync)?\(\s*[^'"`)\s][^)]*\+)/,
    so: ['.ps1', '.mjs', '.cjs', '.js', '.mts', '.ts', '.sh'], precisa: /child_process|Start-Process/ },
  { id: 'apagar-sem-lixo', gravidade: 'alta', porque: 'Regra da casa: nunca apagar; sobra vai para Lixo com aviso (rm -rf / Remove-Item -Recurse / rmSync).',
    re: /(\brm\s+-rf\b|Remove-Item[^\n]*-Recurse|\brmSync\(|\brmdir\b|fs\.rm\()/, so: ['.ps1', '.mjs', '.cjs', '.js', '.mts', '.ts', '.sh'] },
  { id: 'tmp-ou-fora-do-projeto', gravidade: 'alta', porque: 'Nada fora da pasta do projeto: /tmp, scratchpad e caminhos da máquina quebram em outro PC.',
    re: /(['"`]\/tmp\/|scratchpad|C:[\\/]+Users[\\/]+(?!USUARIO\b|WDAGUtilityAccount\b)[^\\/\s]+|AppData[\\/]+Local[\\/]+Temp)/, so: ['.ts', '.tsx', '.js', '.mjs', '.cjs', '.mts', '.ps1', '.sh', '.iss'] },
  { id: 'console-de-depuracao', gravidade: 'media', porque: 'console.log esquecido polui o app e pode vazar dado.',
    re: /\bconsole\.(log|debug)\(/, so: ['.ts', '.tsx'], semTestes: true },
  { id: 'pendencia-escrita', gravidade: 'media', porque: 'TODO/FIXME/HACK/gambiarra no código = remendo sem dono.',
    re: /(\b(TODO|FIXME|XXX|HACK)\b|\b(gambiarra|workaround)\b)/, so: ['.ts', '.tsx', '.js', '.mjs', '.cjs', '.mts', '.css', '.ps1', '.iss'] },
  { id: 'catch-vazio', gravidade: 'media', porque: 'catch que engole erro em silêncio esconde defeito (travamentos que ninguém viu).',
    re: /catch\s*(\([^)]*\))?\s*\{\s*\}/, so: ['.ts', '.tsx', '.js', '.mjs', '.cjs', '.mts'] },
  { id: 'desligar-verificacao', gravidade: 'media', porque: 'eslint-disable, @ts-ignore e @ts-nocheck desligam a rede de segurança sem explicar.',
    re: /(eslint-disable|@ts-ignore|@ts-nocheck)/, so: ['.ts', '.tsx', '.js', '.mjs', '.mts'] },
  { id: 'tipo-forcado', gravidade: 'baixa', porque: 'as unknown as / any escondem erro de tipo; só com motivo escrito na linha.',
    re: /(\bas unknown as\b|:\s*any\b|<any>)/, so: ['.ts', '.tsx', '.mts'], semTestes: true },
  { id: 'codigo-comentado', gravidade: 'baixa', porque: 'Código antigo comentado é lixo; o histórico está nos relatórios.',
    re: /^\s*\/\/\s*(const|let|var|if|for|while|return|import|export|await|function)\b.*[;{})]\s*$/, so: ['.ts', '.tsx', '.js', '.mjs', '.mts'] },
  { id: 'important-no-css', gravidade: 'baixa', porque: '!important costuma esconder seletor frágil.',
    re: /!important/, so: ['.css'] },
  { id: 'espera-fixa', gravidade: 'baixa', porque: 'Pausa fixa grande (setTimeout/Start-Sleep) costuma ser remendo de corrida; use evento ou espera por condição.',
    re: /(setTimeout\([^)]*,\s*[3-9]\d{3,}\)|Start-Sleep\s+-?(Seconds\s+)?([3-9]\d|\d{3,}))/, so: ['.ts', '.tsx', '.mjs', '.mts', '.ps1'], semTestes: true },
];

// ---- Varredura ----
function* arquivos(dir) {
  for (const nome of readdirSync(dir)) {
    if (IGNORAR.includes(nome)) continue;
    const cam = join(dir, nome);
    const st = statSync(cam);
    if (st.isDirectory()) yield* arquivos(cam);
    else if (EXTENSOES.has(extname(nome))) yield cam;
  }
}
const lista = [];
for (const p of PASTAS) { const d = join(RAIZ, p); if (existsSync(d)) lista.push(...arquivos(d)); }
for (const f of ARQUIVOS_RAIZ) { const c = join(RAIZ, f); if (existsSync(c)) lista.push(c); }

const achados = [];
let semCabecalho = 0;
for (const cam of lista) {
  const rel = relative(RAIZ, cam);
  const ext = extname(cam);
  const ehTeste = rel.includes(`${sep}tests${sep}`) || /\.test\.(ts|tsx|mts)$/.test(cam);
  const conteudo = readFileSync(cam, 'utf8');
  const linhas = conteudo.split(/\r?\n/);
  // Regra extra: arquivo nosso de código sem comentário de cabeçalho nas 8 primeiras linhas
  if (['.ts', '.tsx', '.mjs', '.mts', '.js', '.cjs'].includes(ext) && linhas.length > 40
      && !linhas.slice(0, 8).some(l => /^\s*(\/\/|\/\*|\*)/.test(l))) {
    achados.push({ regra: 'sem-cabecalho', gravidade: 'baixa', arquivo: rel, linha: 1, texto: '(arquivo sem comentário de cabeçalho: para que serve, quem chama)' });
    semCabecalho++;
  }
  linhas.forEach((txt, i) => {
    for (const r of REGRAS) {
      if (!r.so.includes(ext)) continue;
      if (r.semTestes && ehTeste) continue;
      if (r.precisa && !r.precisa.test(conteudo)) continue; // regra só vale em arquivos que usam o recurso (ex.: child_process)
      if (/varredura-ok:/.test(txt) || /varredura-ok:/.test(linhas[i - 1] ?? '')) continue; // justificado pelo dono: "// varredura-ok: motivo"
      if (r.re.test(txt)) achados.push({ regra: r.id, gravidade: r.gravidade, arquivo: rel, linha: i + 1, texto: txt.trim().slice(0, 140) });
    }
  });
}

// ---- Linha de base: ids estáveis (regra|arquivo|texto) para mostrar só o que é novo ----
const chave = (a) => `${a.regra}|${a.arquivo}|${a.texto}`;
if (args.has('--aceitar')) {
  writeFileSync(BASE_JSON, JSON.stringify([...new Set(achados.map(chave))].sort(), null, 1), 'utf8');
  console.log(`linha de base gravada: ${achados.length} achados aceitos (${BASE_JSON})`);
  process.exit(0);
}
const base = new Set(existsSync(BASE_JSON) ? JSON.parse(readFileSync(BASE_JSON, 'utf8')) : []);
const mostrar = args.has('--tudo') ? achados : achados.filter(a => !base.has(chave(a)));

// ---- Relatório curto (Markdown) ----
const porRegra = {};
for (const a of mostrar) (porRegra[a.regra] ??= []).push(a);
const hoje = new Date().toISOString().slice(0, 10);
const out = [`# Varredura de gambiarras · ${hoje}`, '',
  `Arquivos lidos: ${lista.length}. Achados ${args.has('--tudo') ? '(todos)' : '(novos desde a linha de base)'}: ${mostrar.length}. Sem cabeçalho: ${semCabecalho}.`, ''];
for (const r of [...REGRAS, { id: 'sem-cabecalho', gravidade: 'baixa', porque: 'Arquivo sem cabeçalho explicando para que serve.' }]) {
  const l = porRegra[r.id]; if (!l?.length) continue;
  out.push(`## ${r.id} (${r.gravidade}): ${l.length}`, `Lição: ${r.porque}`, '');
  const porDono = {};
  for (const a of l) (porDono[donoDe(a.arquivo)] ??= []).push(a);
  for (const [dono, itens] of Object.entries(porDono)) {
    out.push(`- **${dono}**: ${itens.length}`);
    for (const a of itens.slice(0, 8)) out.push(`  - ${a.arquivo}:${a.linha}  \`${a.texto.replace(/`/g, "'")}\``);
    if (itens.length > 8) out.push(`  - … e mais ${itens.length - 8}`);
  }
  out.push('');
}
mkdirSync(SAIDAS, { recursive: true });
const destino = join(SAIDAS, `varredura-${hoje}${args.has('--tudo') ? '-completa' : ''}.md`);
writeFileSync(destino, out.join('\n'), 'utf8');
const resumo = Object.entries(porRegra).map(([k, v]) => `${k}=${v.length}`).join(', ') || 'nada novo';
console.log(`${mostrar.length} achados (${resumo}). Relatório: ${relative(RAIZ, destino)}`);
