// Íris: roteiro de captura e medição do AlexBot GRANDE na Início (PC). ESTÁ PRONTO, MAS NÃO FOI EXECUTADO.
// Motivo: o robô abre base-android\dist (o app compilado). Esse dist é anterior a estas mudanças; capturar agora mostraria
// o código antigo. Só rodar depois do build feito pelo Ale ou pelo coordenador (npm run build em base-android).
//
// O QUE FAZ: abre o PDF PC pelo robô (porta 9333), vai para a Início (#/inicio, HashRouter), e para cada largura
// (960, 1090, 1920) emula a janela, espera o AlexBot aparecer, mede o personagem, a ponta do balão, a boca e se algum
// botão da coluna principal cruza a área do AlexBot. Grava uma foto e um JSON com as medidas nesta mesma pasta.
// COMO FAZ: usa o robô de ferramentas-de-teste\robo-electron (cdp.mjs). A largura é emulada por
// Emulation.setDeviceMetricsOverride (muda a área de layout da página, não redimensiona a janela do Windows).
// Ao fim, fecha o robô (que mata o Electron que abriu) e confere que a porta 9333 não responde mais.
//
// Uso (PowerShell, na raiz do projeto, quando o dist estiver atualizado):
//   node "instalador\capturas\inicio-alexbot\capturar-inicio-alexbot.mjs"
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { abrir, RAIZ_DO_PROJETO } from '../../../ferramentas-de-teste/robo-electron/cdp.mjs';

const PASTA = fileURLToPath(new URL('.', import.meta.url));
const PORTA = 9333;                   // a porta 9444 é de outro agente; esta é a do robô
const LARGURAS = [960, 1090, 1920];   // as três larguras pedidas (Ale, 12/12/2026)
const ALTURA = 900;
const PROPORCAO_BOCA = 264 / 1012;    // PONTOS.boca.y / PONTOS.altura (motor.ts)

// Medidas feitas DENTRO da página (um só Runtime.evaluate, para não ter atraso entre as leituras).
const MEDIR = `(() => {
  const r = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height, dir: b.right, base: b.bottom }; };
  const canvas = document.querySelector('.pc-inicio-alexbot canvas');
  const balao = document.querySelector('.pc-apres-canto > div:first-child');
  const ponta = balao ? balao.querySelector('span[aria-hidden].absolute') : null;
  const coluna = document.querySelector('.pc-inicio-alexbot');
  const principal = document.querySelector('.pc-inicio-grade > .min-w-0');
  const grade = document.querySelector('.pc-inicio-grade');
  const alvos = principal ? [...principal.querySelectorAll('button, a, [role="button"]')] : [];
  const caixaCol = r(coluna);
  // Um alvo cruza a coluna se as caixas se tocam (intersecção de área > 0).
  const cruzam = caixaCol ? alvos.filter((a) => { const b = a.getBoundingClientRect(); return b.width > 0 && b.right > caixaCol.x && b.left < caixaCol.dir && b.bottom > caixaCol.y && b.top < caixaCol.base; }).length : -1;
  return {
    larguraJanela: window.innerWidth,
    canvas: r(canvas), canvasLargura: canvas ? canvas.width : null, canvasAltura: canvas ? canvas.height : null,
    ponta: r(ponta), balao: r(balao), coluna: caixaCol, principal: r(principal),
    colunasDaGrade: grade ? getComputedStyle(grade).gridTemplateColumns : null,
    alvosNaPrincipal: alvos.length, alvosQueCruzamAColuna: cruzam,
    modoPC: document.documentElement.getAttribute('data-plataforma'),
    reduzir: document.documentElement.getAttribute('data-reduzir-animacoes'),
  };
})()`;

const esperar = (ms) => new Promise((res) => setTimeout(res, ms));

async function main() {
  const robo = await abrir(RAIZ_DO_PROJETO, PORTA);
  const resultados = [];
  try {
    // Vai para a Início (HashRouter) e espera o AlexBot aparecer (até ~15 s), sem avançar às cegas.
    await robo.js(`location.hash = '#/inicio'`);
    let pronto = false;
    for (let i = 0; i < 30 && !pronto; i++) {
      await esperar(500);
      pronto = (await robo.js(`!!document.querySelector('.pc-inicio-alexbot canvas')`)) === true;
    }
    if (!pronto) throw new Error('o AlexBot não apareceu na Início em 15 s (conferir o dist e o modo PC)');

    for (const largura of LARGURAS) {
      await robo.cmd('Emulation.setDeviceMetricsOverride', { width: largura, height: ALTURA, deviceScaleFactor: 1, mobile: false });
      await esperar(800);   // deixa o layout assentar e o balão terminar de aparecer
      const m = await robo.js(MEDIR);
      // Conta da ponta: a ponta do balão deve cair na altura da boca do personagem.
      const bocaY = m.canvas ? m.canvas.y + m.canvas.h * PROPORCAO_BOCA : null;
      const pontaY = m.ponta ? m.ponta.y + m.ponta.h / 2 : null;
      const resumo = { ...m, bocaY, pontaY, diferencaPontaBocaPx: bocaY !== null && pontaY !== null ? +(pontaY - bocaY).toFixed(2) : null };
      resultados.push(resumo);
      await robo.foto(PASTA + `inicio-${largura}.png`);
    }
  } finally {
    robo.fechar();
  }
  writeFileSync(PASTA + 'medidas-inicio-alexbot.json', JSON.stringify(resultados, null, 2) + '\n');
  // Confere que o robô fechou: a porta não pode mais responder.
  let ainda = false;
  try { await fetch(`http://127.0.0.1:${PORTA}/json`); ainda = true; } catch { ainda = false; }
  console.log(JSON.stringify({ porta: PORTA, aindaAberta: ainda, larguras: LARGURAS.length }));
}

main().catch((e) => { console.error('falhou: ' + e.message); process.exitCode = 1; });
