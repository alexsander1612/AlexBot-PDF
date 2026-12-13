import { fileURLToPath } from 'node:url';
// Robô de teste temporário: abre o Electron do PDF PC com depuração local e controla a página por CDP.
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';

// Raiz do projeto PDF PC, calculada a partir desta pasta (ferramentas-de-teste\robo-electron), sem caminho fixo da máquina.
export const RAIZ_DO_PROJETO = fileURLToPath(new URL('../../', import.meta.url)).replace(/[\\/]$/, '');

export async function abrir(projeto = RAIZ_DO_PROJETO, porta = 9333, extras = []) {
  // A porta só abre com PDFPC_DEV=1 (guarda de depuração, 12/12/2026). Define a variável aqui, no ambiente deste
  // processo, para não depender do ambiente de quem chama. Argumentos em array, sem shell (o caminho tem espaço).
  const proc = spawn(process.execPath, [`${projeto}\\node_modules\\electron\\cli.js`, '.', `--remote-debugging-port=${porta}`, ...extras], { cwd: projeto, stdio: 'ignore', env: { ...process.env, PDFPC_DEV: '1' } });
  let alvo = null;
  for (let i = 0; i < 60 && !alvo; i++) {
    await new Promise(r => setTimeout(r, 500));
    try { const lista = await (await fetch(`http://127.0.0.1:${porta}/json`)).json(); alvo = lista.find(x => x.type === 'page'); } catch {}
  }
  if (!alvo) { proc.kill(); throw new Error('janela não apareceu'); }
  const ws = new WebSocket(alvo.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let n = 0; const espera = new Map(); const eventos = [];
  ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id && espera.has(d.id)) { espera.get(d.id)(d); espera.delete(d.id); } else if (d.method) eventos.push(d); };
  const cmd = (method, params = {}) => new Promise(res => { const id = ++n; espera.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
  const js = async (expr) => { const r = await cmd('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }); return r.result?.result?.value ?? r.result?.exceptionDetails?.text; };
  const foto = async (arq) => { const r = await cmd('Page.captureScreenshot', { format: 'png' }); writeFileSync(arq, Buffer.from(r.result.data, 'base64')); };
  const fechar = () => { try { ws.close(); } catch {} proc.kill(); };
  return { cmd, js, foto, fechar, eventos };
}
