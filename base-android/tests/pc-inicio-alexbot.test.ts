// node tests/pc-inicio-alexbot.test.ts : AlexBot GRANDE na tela Início do PC (Íris, 12/12/2026).
// Cobre: as medidas (TypeScript x CSS: 240 px, 768 px, proporção 640 x 1012); o canvas do tamanho grande e o padrão do
// Android (92 px) sem mudar; o registro da coluna da Início (slot.ts); que o AlexBot é um só (o canto fixo some na Início
// do PC e volta fora dela); que o grande não traz animação nova (reduzir animações continua valendo); e o Android igual.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LARGURA_LAYOUT_PC, LARGURA_PERSONAGEM, LARGURA_PERSONAGEM_GRANDE, tamanhoDoCanvas } from '../src/ui/apresentador/regras.ts';
import { PONTOS } from '../src/ui/apresentador/motor.ts';
import { ouvirSlotInicio, registrarSlotInicio, slotInicio } from '../src/ui/apresentador/slot.ts';

let n = 0;
function teste(nome: string, fn: () => void): void { fn(); n++; console.log(`ok ${n} ${nome}`); }
const lerSrc = (rel: string) => readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8');

/* ---------- medidas ---------- */
teste('o tamanho grande é 240 px e o layout de PC começa em 768 px', () => {
  assert.equal(LARGURA_PERSONAGEM_GRANDE, 240);
  assert.equal(LARGURA_LAYOUT_PC, 768);
  assert.equal(LARGURA_PERSONAGEM, 92, 'o personagem pequeno (Android) continua em 92 px');
});

teste('a proporção da imagem é 640 x 1012 (a mesma usada na conta da ponta do balão)', () => {
  assert.equal(PONTOS.largura, 640);
  assert.equal(PONTOS.altura, 1012);
  assert.match(lerSrc('styles/pc.css'), /calc\(var\(--alexbot-largura\) \* 1012 \/ 640\)/);
});

teste('tamanhoDoCanvas: o padrão (Android) não muda; o grande usa a largura pedida e a altura pela proporção', () => {
  assert.deepEqual(tamanhoDoCanvas(1), { largura: 92, altura: 145 }, 'como antes: 92 x 145 com DPR 1');
  assert.deepEqual(tamanhoDoCanvas(2), { largura: 184, altura: 291 }, 'como antes: DPR 2 (184 x 1012 / 640 = 290,95, arredonda para 291)');
  assert.deepEqual(tamanhoDoCanvas(1, LARGURA_PERSONAGEM_GRANDE), { largura: 240, altura: 380 });
  assert.deepEqual(tamanhoDoCanvas(2, LARGURA_PERSONAGEM_GRANDE), { largura: 480, altura: 759 });
  assert.deepEqual(tamanhoDoCanvas(3, LARGURA_PERSONAGEM_GRANDE), { largura: 480, altura: 759 }, 'DPR limitado a 2');
});

teste('o CSS do tamanho grande usa o mesmo teto de 240 px e o mesmo limite de 768 px', () => {
  const css = lerSrc('styles/pc.css');
  assert.match(css, /--alexbot-largura-inicio: clamp\(160px, 18vw, 240px\)/);
  assert.match(css, new RegExp(`@media \\(min-width: ${LARGURA_LAYOUT_PC}px\\) \\{\\s*html\\[data-plataforma="pc"\\] \\.pc-inicio-grade`));
});

/* ---------- coluna da Início (registro) ---------- */
teste('o slot avisa os ouvintes quando a coluna muda, e só quando muda', () => {
  const coluna = { nome: 'coluna' } as unknown as HTMLElement;
  let avisos = 0;
  const parar = ouvirSlotInicio(() => { avisos++; });
  assert.equal(slotInicio(), null);
  registrarSlotInicio(coluna);
  assert.equal(slotInicio(), coluna);
  assert.equal(avisos, 1);
  registrarSlotInicio(coluna);
  assert.equal(avisos, 1, 'mesmo elemento: não avisa de novo');
  registrarSlotInicio(null);
  assert.equal(slotInicio(), null);
  assert.equal(avisos, 2);
  parar();
  registrarSlotInicio(coluna);
  assert.equal(avisos, 2, 'depois de parar de ouvir, não avisa mais');
  registrarSlotInicio(null);
});

/* ---------- o AlexBot é um só ---------- */
teste('o ApresentadorGlobal põe o AlexBot na coluna da Início só no PC, na rota Início e em janela larga', () => {
  const g = lerSrc('app/ApresentadorGlobal.tsx');
  assert.match(g, /const naPagina = noPC && rota === 'inicio' && larga;/);
  assert.match(g, /window\.matchMedia\(`\(min-width: \$\{LARGURA_LAYOUT_PC\}px\)`\)/);
  assert.match(g, /createPortal\(/);
  assert.match(g, /grande=\{naPagina\}/);
});

teste('na Início do PC o canto fixo não é desenhado (um só AlexBot, um só balão)', () => {
  const g = lerSrc('app/ApresentadorGlobal.tsx');
  const ramoPagina = g.indexOf('if (naPagina) {');
  const canto = g.indexOf('className={`pointer-events-none fixed right-2 z-30');
  assert.ok(ramoPagina > 0 && canto > ramoPagina, 'o ramo da Início volta antes do canto fixo');
  assert.match(g.slice(ramoPagina, canto), /return null;/, 'sem coluna ainda, não desenha nada');
});

teste('o balão, a voz, o X e o evento da barra são os mesmos (um conteúdo só, usado nos dois lugares)', () => {
  const g = lerSrc('app/ApresentadorGlobal.tsx');
  assert.equal((g.match(/<Balao /g) ?? []).length, 1, 'um só Balao no arquivo');
  assert.equal((g.match(/const conteudo = \(/g) ?? []).length, 1);
  assert.match(g, /EVENTO_EXPLICAR_ALEXBOT/);
  assert.match(g, /aria-label="Fechar o AlexBot"/);
});

teste('a Início monta a coluna só no PC; no Android a estrutura continua a mesma (uma div com o conteúdo)', () => {
  const h = lerSrc('pages/HomePage.tsx');
  assert.match(h, /if \(!modoPC\(\)\) return <div>\{conteudo\}<\/div>;/);
  assert.match(h, /<div className="pc-inicio-grade">/);
  assert.match(h, /<div ref=\{aoMontarSlotInicio\} className="pc-inicio-alexbot" \/>/);
  assert.match(h, /registrarSlotInicio\(elemento\)/);
});

teste('o Android não ganha classe nova no canto: a string da classe fixa continua igual', () => {
  const g = lerSrc('app/ApresentadorGlobal.tsx');
  assert.match(g, /pointer-events-none fixed right-2 z-30 flex flex-col items-end gap-2 bottom-\[calc\(theme\(spacing\.bottomnav\)\+env\(safe-area-inset-bottom\)\+8px\)\] md:bottom-\[calc\(env\(safe-area-inset-bottom\)\+8px\)\]\$\{noPC \? ' pc-apres-canto' : ''\}/);
});

/* ---------- movimento e acessibilidade ---------- */
teste('o personagem grande continua respeitando "Reduzir animações" (pose parada, sem animação nova)', () => {
  const a = lerSrc('ui/apresentador/Apresentador.tsx');
  assert.match(a, /useReduzirAnimacoes\(\)/);
  assert.match(a, /if \(reduz\) \{[\s\S]*?POSE_PARADA/);
  const bloco = lerSrc('styles/pc.css').split('AlexBot GRANDE na Início')[1].split('/* ---------- ')[0];
  assert.ok(bloco.length > 100, 'o bloco do AlexBot grande existe');
  assert.doesNotMatch(bloco, /animation|@keyframes|transition/, 'o bloco não cria animação nova');
});

teste('o personagem continua com o nome acessível e o balão com a região viva (uma só)', () => {
  assert.match(lerSrc('ui/apresentador/Apresentador.tsx'), /aria-label="AlexBot, o apresentador do aplicativo, em desenho animado"/);
  assert.equal((lerSrc('ui/apresentador/Balao.tsx').match(/aria-live="polite"/g) ?? []).length, 1);
});

console.log(`${n} testes ok`);
