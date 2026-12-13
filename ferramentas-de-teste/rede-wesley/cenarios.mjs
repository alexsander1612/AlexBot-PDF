// Cenários do teste de rede do Wesley (PDF PC, 12/12/2026). Uso:
//   node cenarios.mjs partida <rotulo>   abre o app como na vida real (PDFPC_SMOKE=1 sem pasta de teste: fecha
//                                         sozinho em 12 s, sem CDP), com net log. Mede a rede da partida.
//   node cenarios.mjs corretor <rotulo>  abre o modo de desenvolvimento (PDFPC_DEV=1) com CDP na porta 9333, cria um
//                                         campo de texto de sonda, digita um erro de ortografia, dispara o clique
//                                         direito sobre a palavra e fecha pelo app (Browser.close). Mede o corretor.
// Saída: saidas\netlog\rede-wesley-<rotulo>.json (net log), saidas\resultado-<rotulo>.txt (console do app e o relato).
// Quem fecha o app: o próprio app (Browser.close) ou o tempo do modo de fumaça. Nada é morto por este script.
import { join } from 'node:path';
import { writeFileSync, mkdirSync } from 'node:fs';
import { abrirApp, alvoDaPagina, conectarCdp, esperarSaida, fecharPeloApp, portaLivre, SAIDAS } from './lib.mjs';

const [cenario, rotulo = 'sem-rotulo'] = process.argv.slice(2);
const PORTA = 9333;                       // porta de teste do projeto (regra da equipe: Electron só nela, um por vez)
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
mkdirSync(join(SAIDAS, 'netlog'), { recursive: true });
const netlog = join(SAIDAS, 'netlog', `rede-wesley-${rotulo}.json`);
const acoes = join(SAIDAS, `acoes-${rotulo}.jsonl`);      // registro do que o app de teste anotou (só em modo de teste)
const relato = [];
const dizer = (linha) => { console.log(linha); relato.push(linha); };

// Campo de sonda: uma caixa de texto com corretor ligado, criada no próprio app em modo de desenvolvimento.
// Não muda o código do projeto: é só um elemento no DOM da página de teste.
const CRIAR_SONDA = `(() => {
  const t = document.createElement('textarea');
  t.id = 'sonda-wesley';
  t.setAttribute('aria-label', 'sonda do corretor');
  t.style.cssText = 'position:fixed;left:20px;top:20px;width:320px;height:60px;z-index:99999;font-size:16px';
  document.body.appendChild(t);
  t.focus();
  return JSON.stringify({ spellcheck: t.spellcheck, focado: document.activeElement === t });
})()`;

if (cenario === 'partida') {
  // Partida: nenhum CDP, o app se fecha sozinho pelo modo de fumaça (PDFPC_SMOKE=1 sem PDFPC_TESTE_PASTA).
  const livre = await portaLivre(PORTA);
  dizer(`[wesley] porta ${PORTA} livre antes: ${livre}`);
  const app = abrirApp({ env: { PDFPC_SMOKE: '1' }, dados: join(SAIDAS, `perfil-partida-${rotulo}`), netlog, args: [] });
  dizer(`[wesley] PID do Electron de partida: ${app.pid}`);
  const codigo = await esperarSaida(app, 40000);
  dizer(`[wesley] partida: código de saída ${codigo} (null = não saiu em 40 s)`);
  writeFileSync(join(SAIDAS, `resultado-${rotulo}.txt`), relato.join('\n') + '\n\n--- console do app ---\n' + app.saida.texto);
} else if (cenario === 'corretor') {
  // Corretor: modo de desenvolvimento, porta de depuração 9555 e registro de eventos do corretor no arquivo de ações.
  const livre = await portaLivre(PORTA);
  dizer(`[wesley] porta ${PORTA} livre antes: ${livre}`);
  if (!livre) { dizer('[wesley] a porta já está em uso: não abro o app'); process.exit(1); }
  const app = abrirApp({
    env: { PDFPC_DEV: '1', PDFPC_TESTE_ACOES: acoes },
    dados: join(SAIDAS, `perfil-corretor-${rotulo}`),
    netlog,
    args: [`--remote-debugging-port=${PORTA}`],
  });
  dizer(`[wesley] PID do Electron do corretor: ${app.pid}`);
  const pagina = await alvoDaPagina(PORTA, 30000);
  if (!pagina) { dizer('[wesley] a página do app não apareceu em 30 s'); await fecharPeloApp(PORTA); await finalizar(app); process.exit(1); }
  const c = conectarCdp(pagina.webSocketDebuggerUrl);
  await c.aberto;
  await esperar(3000);                                             // deixa a página terminar de carregar
  const criada = await c.enviar('Runtime.evaluate', { expression: CRIAR_SONDA, returnByValue: true });
  dizer(`[wesley] sonda criada: ${criada.result.value}`);
  // Digita tecla a tecla (keyDown com o caractere, como o teclado faz). O corretor reage à digitação; o insertText
  // em bloco pode não disparar a verificação. Começa por uma palavra que não existe, para a marcação ser clara.
  for (const ch of 'xqzwvk errrado mundo') {
    await c.enviar('Input.dispatchKeyEvent', { type: 'keyDown', text: ch, key: ch, unmodifiedText: ch });
    await c.enviar('Input.dispatchKeyEvent', { type: 'keyUp', key: ch });
  }
  await esperar(15000);                                            // tempo para o corretor carregar e marcar (a verificação é assíncrona)
  const valor = await c.enviar('Runtime.evaluate', { expression: `document.getElementById('sonda-wesley').value`, returnByValue: true });
  dizer(`[wesley] texto no campo: ${JSON.stringify(valor.result.value)}`);
  // Clique direito em três pontos sobre a primeira palavra (a caixa começa em 20 px; o texto cai perto de 24 px).
  // Cada clique que o app recebe é anotado pelo registro de teste (menu-contexto), com a palavra marcada, se houver.
  for (const [x, y] of [[30, 32], [38, 34], [46, 30]]) {
    for (const tipo of ['mousePressed', 'mouseReleased']) {
      await c.enviar('Input.dispatchMouseEvent', { type: tipo, x, y, button: 'right', clickCount: 1 });
    }
    await esperar(1500);
  }
  await esperar(1500);
  c.fechar();
  await fecharPeloApp(PORTA);
  await finalizar(app);
} else {
  console.error('uso: node cenarios.mjs partida|corretor <rotulo>');
  process.exit(2);
}

async function finalizar(app) {
  const codigo = await esperarSaida(app, 15000);
  dizer(`[wesley] corretor: código de saída ${codigo} (null = ainda rodando após pedido de fechar)`);
  writeFileSync(join(SAIDAS, `resultado-${rotulo}.txt`), relato.join('\n') + '\n\n--- console do app ---\n' + app.saida.texto);
}
