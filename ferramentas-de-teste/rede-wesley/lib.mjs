// Biblioteca do teste de rede do Wesley (PDF PC, 12/12/2026). Abre o electron do projeto com os argumentos num array
// (sem shell, então o caminho com espaço de "PDF PC" não quebra), conecta pelo CDP quando a porta responde e fecha
// primeiro pelo próprio app (Browser.close). Se o processo ainda estiver vivo, encerra o filho que este teste abriu,
// pelo handle dele (encerrarPorPid); nunca mata por nome nem por PID solto. Fonte da regra: seção de 12/12/2026
// ("Atenção na escrita": encerrar pelo PID e conferir no fim).
// Quem chama: guarda-depuracao.mjs e cenarios.mjs, nesta mesma pasta (verificar-netlog.mjs não usa esta lib).
import { spawn, execFileSync } from 'node:child_process'; // execFileSync: só para a conferência por script (electronsVivosDoPerfil)
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { mkdirSync } from 'node:fs';

// Raiz do projeto PDF PC, calculada a partir desta pasta (ferramentas-de-teste\rede-wesley), sem caminho fixo.
export const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
// Executável do Electron 45.7.0 do projeto (o mesmo que o npm start usa).
export const EXE = join(RAIZ, 'node_modules', 'electron', 'dist', 'electron.exe');
// Saída deste teste: net logs, perfis e resultados (nada é apagado).
export const SAIDAS = join(dirname(fileURLToPath(import.meta.url)), 'saidas');

const esperar = (ms) => new Promise((resolver) => setTimeout(resolver, ms));

/** Confere se a porta de depuração responde em 127.0.0.1. Devolve true se a porta está livre (ninguém responde). */
export async function portaLivre(porta) {
  try {
    await fetch(`http://127.0.0.1:${porta}/json/version`, { signal: AbortSignal.timeout(1500) });
    return false; // respondeu: alguém escuta na porta
  } catch {
    return true;  // não respondeu: porta livre
  }
}

/**
 * Abre o app do projeto. args: switches extras; env: variáveis extras. Remove antes qualquer PDFPC_* herdado do
 * ambiente, para que só o que o teste pediu valha. Se netlog for dado, liga o net log com captura completa.
 * Devolve { pid, proc, saiu (promessa com o código de saída), saida (texto do console) }.
 */
export function abrirApp({ args = [], env = {}, dados, netlog }) {
  mkdirSync(dados, { recursive: true });
  const ambiente = { ...process.env };
  for (const chave of Object.keys(ambiente)) if (chave.startsWith('PDFPC_')) delete ambiente[chave];
  // NODE_OPTIONS herdado do ambiente também sairia; só vale o que o caso pedir (o caso do resíduo põe o seu).
  delete ambiente.NODE_OPTIONS;
  Object.assign(ambiente, env);
  const argv = ['.', `--user-data-dir=${dados}`, ...args];
  if (netlog) argv.push(`--log-net-log=${netlog}`, '--net-log-capture-mode=Everything');
  const proc = spawn(EXE, argv, { cwd: RAIZ, env: ambiente, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const saida = { texto: '' };
  // O console do app (console.log do main.js) cai aqui; é guardado para conferir a mensagem da guarda.
  proc.stdout.on('data', (d) => { saida.texto += d.toString(); });
  proc.stderr.on('data', (d) => { saida.texto += d.toString(); });
  const saiu = new Promise((resolver) => proc.once('exit', (codigo) => resolver(codigo)));
  return { pid: proc.pid, proc, saiu, saida };
}

/** Espera até `ms` pela página do app no CDP. Devolve o alvo (type page, file:) ou null. */
export async function alvoDaPagina(porta, ms = 30000) {
  const fim = Date.now() + ms;
  while (Date.now() < fim) {
    try {
      const lista = await (await fetch(`http://127.0.0.1:${porta}/json`)).json();
      const pagina = lista.find((x) => x.type === 'page' && x.url.startsWith('file:'));
      if (pagina) return pagina;
    } catch { // varredura-ok: porta ainda fechada durante a espera; o erro é o esperado e a próxima volta tenta de novo
      // a porta ainda não abriu: tenta de novo no próximo ciclo
    }
    await esperar(500);
  }
  return null;
}

/** Abre uma conexão WebSocket do CDP com pedidos numerados. Devolve { aberto, enviar(metodo, params), fechar() }. */
export function conectarCdp(urlWs) {
  const ws = new WebSocket(urlWs);
  let seq = 0;
  const pendentes = new Map();
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    const p = pendentes.get(d.id);
    if (!p) return;
    pendentes.delete(d.id);
    if (d.error) p.rejeitar(new Error(d.error.message)); else p.resolver(d.result ?? {});
  };
  const aberto = new Promise((resolver, rejeitar) => { ws.onopen = () => resolver(); ws.onerror = () => rejeitar(new Error('ws-falhou')); });
  return {
    aberto,
    enviar(metodo, params = {}) {
      const id = ++seq;
      ws.send(JSON.stringify({ id, method: metodo, params }));
      return new Promise((resolver, rejeitar) => pendentes.set(id, { resolver, rejeitar }));
    },
    fechar() { ws.close(); },
  };
}

/** Registra no console um erro esperado do teste, sem derrubar o teste. Devolve a linha escrita. */
export function registrarErroEsperado(onde, erro) {
  const linha = `[lib] ${onde}: ${erro?.message ?? erro} (erro esperado; o teste segue)`;
  console.log(linha);
  return linha;
}

/** Pede ao próprio app para fechar (Browser.close), pela porta de depuração. Se o CDP não responder, só registra. */
export async function fecharPeloApp(porta) {
  try {
    const versao = await (await fetch(`http://127.0.0.1:${porta}/json/version`)).json();
    const c = conectarCdp(versao.webSocketDebuggerUrl);
    await c.aberto;
    // Browser.close pode não responder porque o app fecha antes: o erro é esperado e é registrado, não muda o resultado.
    c.enviar('Browser.close').catch((erro) => registrarErroEsperado('Browser.close', erro));
    await esperar(1500);
    c.fechar();
  } catch (erro) {
    // sem CDP: quem chamou confere pelo código de saída se o app saiu
    registrarErroEsperado('fecharPeloApp (sem CDP)', erro);
  }
}

/** Espera o processo sair por até `ms`. Devolve o código de saída ou null se ainda estiver rodando (não é encerrado aqui). */
export async function esperarSaida(app, ms) {
  return Promise.race([app.saiu, esperar(ms).then(() => null)]);
}

/**
 * Encerra o Electron que este teste abriu, pelo handle do próprio filho (app.proc), depois de esperar `ms` pela saída.
 * Nunca mata por nome nem por PID solto: o handle garante que é o filho deste teste.
 * Devolve { codigo, encerradoPeloTeste }: codigo é a saída (null se nem o kill fez sair) e encerradoPeloTeste diz se
 * o teste precisou matar o filho (assim o resultado não passa por saída limpa sem ninguém ter pedido).
 */
export async function encerrarPorPid(app, ms = 5000) {
  const codigo = await esperarSaida(app, ms);
  if (codigo !== null) return { codigo, encerradoPeloTeste: false };
  app.proc.kill(); // encerra só este filho (PID app.pid)
  return { codigo: await esperarSaida(app, 5000), encerradoPeloTeste: true };
}

/**
 * Conferência por script: conta os electron.exe vivos cuja linha de comando traz o marcador do perfil desta rodada
 * (--user-data-dir). Os processos filhos do Electron herdam esse argumento, então pega o renderer e o GPU também.
 * O marcador é gerado pelo próprio teste (só letras, números e hífen). Devolve a lista de PIDs (esperado: vazia).
 */
export function electronsVivosDoPerfil(marcador) {
  const comando = `Get-CimInstance Win32_Process -Filter "Name='electron.exe'" | Where-Object { $_.CommandLine -like '*${marcador}*' } | ForEach-Object { $_.ProcessId }`;
  const saida = execFileSync('pwsh', ['-NoProfile', '-Command', comando], { encoding: 'utf8' });
  return saida.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map(Number);
}
