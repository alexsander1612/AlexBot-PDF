// Gera src/styles/tokens.css e src/styles/tokens.gen.json a partir de replica/design/tokens.json (fonte única de verdade).
// Fase C (D118/D119): o app tem um tema só, escuro: um arquivo de tokens, um bloco :root.
import { readFileSync, writeFileSync } from 'node:fs';

const t = JSON.parse(readFileSync('replica/design/tokens.json', 'utf8'));

/** Entradas de um grupo, sem as chaves de comentário (_about, _roles…). */
const itens = g => Object.entries(g ?? {}).filter(([k]) => !k.startsWith('_'));
const HEX = /^#[0-9a-f]{6}$/i;
const hexToRgb = (nome, h) => {
  if (typeof h !== 'string' || !HEX.test(h)) throw new Error(`tokens.json: cor "${nome}" precisa ser #rrggbb (veio ${JSON.stringify(h)})`);
  return [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)).join(' ');
};
/** Valor que vai para o CSS: texto simples, sem nada que feche a declaração ou o bloco. */
const valor = (nome, v) => {
  const s = String(v);
  if (/[;{}<>]/.test(s)) throw new Error(`tokens.json: valor inválido em "${nome}"`);
  return s;
};
for (const grupo of ['color', 'radius', 'relief', 'shadow', 'gradient', 'annot', 'motion', 'type', 'font', 'layout']) {
  if (!t[grupo] || typeof t[grupo] !== 'object') throw new Error(`tokens.json: falta o grupo "${grupo}"`);
}

const linhas = [];
const sec = titulo => linhas.push(`  /* ${titulo} */`);
const put = (nome, v) => linhas.push(`  --${nome}: ${valor(nome, v)};`);

sec('cores (trinca RGB: use rgb(var(--c-nome)) ou rgb(var(--c-nome) / .5))');
for (const [k, v] of itens(t.color)) put(`c-${k}`, hexToRgb(k, v));
sec('raios');
for (const [k, v] of itens(t.radius)) put(`r-${k}`, `${v}px`);
sec('relevo: espessura da tecla e do painel, e curso da face ao toque');
for (const [k, v] of itens(t.relief)) put(k, `${v}px`);
sec('sombras (luz da casa: de cima à esquerda)');
for (const [k, v] of itens(t.shadow)) put(`sh-${k}`, v);
sec('degradês');
for (const [k, v] of itens(t.gradient)) put(`g-${k}`, v);
sec('anotações do PDF (conteúdo do documento, não interface)');
for (const [k, v] of itens(t.annot)) put(`annot-${k}`, v);
sec('movimento: durações');
for (const [k, v] of itens(t.motion.t)) put(`t-${k}`, v);
sec('movimento: curvas');
for (const [k, v] of itens(t.motion.curva)) put(k === 'padrao' ? 'curva' : `curva-${k}`, v);
sec('apelidos dos nomes antigos de movimento (o que já existia continua funcionando)');
put('motion-fast', 'var(--t-rapido)');
put('motion-base', 'var(--t-base)');
put('ease', 'var(--curva)');

const css = `/* GERADO por scripts/gen-tokens.mjs a partir de replica/design/tokens.json. Não editar à mão. */\n`
  + `/* Tema único, escuro (D118). */\n:root {\n${linhas.join('\n')}\n  color-scheme: dark;\n}\n`;
writeFileSync('src/styles/tokens.css', css);

const limpo = g => Object.fromEntries(itens(g));
const gen = {
  type: limpo(t.type),
  font: t.font,
  layout: t.layout,
  colors: itens(t.color).map(([k]) => k),
  annot: t.annot,
  radius: itens(t.radius).map(([k]) => k),
  shadow: itens(t.shadow).map(([k]) => k),
  gradient: itens(t.gradient).map(([k]) => k),
  relief: limpo(t.relief),
  motion: { fast: t.motion.fast, base: t.motion.base, ease: t.motion.ease, t: limpo(t.motion.t), curva: limpo(t.motion.curva), cena: limpo(t.motion.cena) },
};
writeFileSync('src/styles/tokens.gen.json', JSON.stringify(gen, null, 2) + '\n');
console.log('tokens.css gerado (tema único, escuro):', gen.colors.length, 'cores,', gen.shadow.length, 'sombras,', gen.gradient.length, 'degradês,',
  Object.keys(gen.motion.t).length, 'durações,', Object.keys(gen.motion.curva).length, 'curvas');
