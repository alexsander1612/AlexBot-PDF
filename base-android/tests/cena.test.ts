// node tests/cena.test.ts : lógica pura da cena 3D e coerência dos CSS da cena e do relevo (Prisma, Fase C onda 1).
// Cobre: inclinação das órbitas e a inversa que põe o satélite de frente, pose parada, limites e repouso da
// paralaxe, andamento → porcentagem, marcas, brilho e velocidade, pulso por etapa, texto do leitor de tela,
// e a coerência entre geometria.ts e os CSS (alturas, tokens usados, nós 3D sem achatamento).
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CODIGO_DA_FERRAMENTA, codigoDaFerramenta, separarFerramentas } from '../src/tools/ferramentas-da-tela.ts';
import {
  BRILHO_MINIMO, N_MARCAS, ORBITAS, PARALAXE, RAIO_NUCLEO, VARIANTES,
  alvoParalaxe, angulosParalaxe, aplicarRotacoes, brilhoDoProgresso, girar, inverterRotacoes, limitar,
  marcasAcesas, normalizarProgresso, passoParalaxe, porcento, posicaoSatelite, ritmoDasOrbitas, rotacoesCss,
  sateliteEncoberto, textoDoValor, tipoDePulso, tracosDasMarcas,
} from '../src/ui/cena/geometria.ts';
import type { Vetor } from '../src/ui/cena/geometria.ts';

let n = 0;
function teste(nome: string, fn: () => void): void { fn(); n++; console.log(`ok ${n} ${nome}`); }
const perto = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≠ ${b}`);
const pertoV = (a: Vetor, b: Vetor, eps = 1e-9) => a.forEach((v, i) => perto(v, b[i]!, eps));

/* ---------- órbitas ---------- */
teste('rotações seguem as matrizes do CSS (y para baixo, z para quem olha)', () => {
  pertoV(girar([1, 0, 0], { eixo: 'Z', graus: 90 }), [0, 1, 0]);     // horário na tela: direita vai para baixo
  pertoV(girar([0, 1, 0], { eixo: 'X', graus: 90 }), [0, 0, 1]);     // o de baixo vem para a frente
  pertoV(girar([0, 0, 1], { eixo: 'Y', graus: 90 }), [1, 0, 0]);     // o da frente vai para a direita
  // "A B" num ponto = A(B(p))
  pertoV(aplicarRotacoes([1, 0, 0], [{ eixo: 'X', graus: 90 }, { eixo: 'Z', graus: 90 }]), [0, 0, 1]);
});

teste('texto do transform e da inversa', () => {
  assert.equal(rotacoesCss(ORBITAS[0]!.inclinacao), 'rotateX(74deg) rotateY(-10deg)');
  assert.equal(rotacoesCss(inverterRotacoes(ORBITAS[0]!.inclinacao)), 'rotateY(10deg) rotateX(-74deg)');
  assert.equal(rotacoesCss(inverterRotacoes(ORBITAS[1]!.inclinacao)), 'rotateX(-77deg) rotateZ(38deg)');
  assert.equal(rotacoesCss(inverterRotacoes(ORBITAS[2]!.inclinacao)), 'rotateX(-68deg) rotateZ(-52deg)');
  assert.equal(rotacoesCss([{ eixo: 'Z', graus: 0 }]), 'rotateZ(0deg)');
  assert.equal(rotacoesCss(inverterRotacoes([{ eixo: 'Z', graus: 0 }])), 'rotateZ(0deg)');   // nada de "-0deg"
});

teste('a inversa desfaz a inclinação: a bolinha do satélite fica de frente em qualquer ponto da volta', () => {
  const eixos: Vetor[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (const o of ORBITAS) {
    const inv = inverterRotacoes(o.inclinacao);
    for (const ang of [0, 35, 123, 200, 300, 359]) {
      // cadeia do CSS: inclinação · giro(ang) · [satélite: giro(-ang)] · inversa
      const cadeia = [...o.inclinacao, { eixo: 'Z' as const, graus: ang }, { eixo: 'Z' as const, graus: -ang }, ...inv];
      for (const e of eixos) pertoV(aplicarRotacoes(e, cadeia), e, 1e-9);
    }
    // com o "acordar" somado (θ no invólucro, -θ no contra-invólucro) continua de frente
    const teta = 80 * o.sentido;
    const comAcordar = [...o.inclinacao, { eixo: 'Z' as const, graus: -teta }, { eixo: 'Z' as const, graus: 47 }, { eixo: 'Z' as const, graus: -47 }, { eixo: 'Z' as const, graus: teta }, ...inv];
    for (const e of eixos) pertoV(aplicarRotacoes(e, comAcordar), e, 1e-9);
  }
});

teste('satélite anda sobre o trilho e passa na frente e atrás do núcleo', () => {
  for (const o of ORBITAS) {
    let frente = 0, atras = 0;
    for (let a = 0; a < 360; a += 5) {
      const p = posicaoSatelite(o, a);
      perto(Math.hypot(p[0], p[1], p[2]), o.diametro / 2, 1e-9);
      if (p[2] > 0) frente++; else if (p[2] < 0) atras++;
    }
    assert.ok(frente > 20 && atras > 20, `órbita ${o.id}: frente ${frente}, atrás ${atras}`);
    assert.ok(o.diametro / 2 > RAIO_NUCLEO, 'o trilho passa por fora do núcleo');
  }
});

teste('pose parada (reduzir animações): nenhum satélite escondido atrás do núcleo, e os três em lugares distintos', () => {
  const pos = ORBITAS.map(o => posicaoSatelite(o));
  pos.forEach((p, i) => assert.equal(sateliteEncoberto(p), false, `satélite ${i + 1} encoberto na pose parada: ${p.map(v => v.toFixed(1))}`));
  for (let i = 0; i < pos.length; i++) for (let j = i + 1; j < pos.length; j++) {
    const d = Math.hypot(pos[i]![0] - pos[j]![0], pos[i]![1] - pos[j]![1]);
    assert.ok(d > 40, `satélites ${i + 1} e ${j + 1} quase sobrepostos na tela (${d.toFixed(1)} px)`);
  }
  assert.equal(sateliteEncoberto([10, 10, -50]), true);
  assert.equal(sateliteEncoberto([10, 10, 50]), false);
  assert.equal(sateliteEncoberto([100, 0, -50]), false);
});

/* ---------- paralaxe ---------- */
teste('alvo da paralaxe: -1 a +1, nunca passa do limite, caixa vazia não divide por zero', () => {
  const caixa = { left: 20, top: 100, width: 360, height: 286 };
  assert.deepEqual(alvoParalaxe(200, 243, caixa), { x: 0, y: 0 });
  assert.deepEqual(alvoParalaxe(20, 100, caixa), { x: -1, y: -1 });
  assert.deepEqual(alvoParalaxe(380, 386, caixa), { x: 1, y: 1 });
  assert.deepEqual(alvoParalaxe(-5000, 99999, caixa), { x: -1, y: 1 });
  assert.deepEqual(alvoParalaxe(NaN, 200, caixa).x, -1);          // entrada inválida cai num limite, nunca em NaN
  assert.deepEqual(alvoParalaxe(50, 50, { left: 0, top: 0, width: 0, height: 0 }), { x: 0, y: 0 });
});

teste('ângulos da paralaxe: teto de 13 graus, sentido certo e sem "-0"', () => {
  assert.deepEqual(angulosParalaxe({ x: 1, y: 1 }), { px: -PARALAXE.graus, py: PARALAXE.graus });
  assert.deepEqual(angulosParalaxe({ x: -1, y: -1 }), { px: PARALAXE.graus, py: -PARALAXE.graus });
  assert.deepEqual(angulosParalaxe({ x: 9, y: -9 }), { px: PARALAXE.graus, py: PARALAXE.graus });   // pose fora do limite é contida
  const zero = angulosParalaxe({ x: 0, y: 0 });
  assert.ok(Object.is(zero.px, 0) && Object.is(zero.py, 0));
  assert.equal(PARALAXE.graus, 13);
});

teste('perseguição da paralaxe: aproxima sem passar, independe da taxa de quadros, e para', () => {
  const alvo = { x: 1, y: -0.5 };
  // um quadro de 16 ms anda a fração "suave" do caminho
  const um = passoParalaxe({ x: 0, y: 0 }, alvo, 16);
  perto(um.x, PARALAXE.suave, 1e-12); perto(um.y, -0.5 * PARALAXE.suave, 1e-12); assert.equal(um.parado, false);
  // dois quadros de 16 ms = um de 32 ms
  const a = passoParalaxe(um, alvo, 16), b = passoParalaxe({ x: 0, y: 0 }, alvo, 32);
  perto(a.x, b.x, 1e-12); perto(a.y, b.y, 1e-12);
  // engasgo longo não dá salto maior que o do teto; tempo negativo ou zero não anda
  const longo = passoParalaxe({ x: 0, y: 0 }, alvo, 5000), teto = passoParalaxe({ x: 0, y: 0 }, alvo, PARALAXE.tetoQuadroMs);
  perto(longo.x, teto.x, 1e-12); assert.ok(longo.x < 1);
  assert.deepEqual(passoParalaxe({ x: 0.3, y: 0.3 }, alvo, -10), { x: 0.3, y: 0.3, parado: false });
  // converge e para: o laço de quadros termina (nada de laço permanente)
  let pos = { x: 0, y: 0 }, quadros = 0, parado = false;
  while (!parado && quadros < 500) { const r = passoParalaxe(pos, alvo, 16); pos = { x: r.x, y: r.y }; parado = r.parado; quadros++; assert.ok(pos.x <= 1 && pos.y >= -0.5); }
  assert.ok(parado && quadros < 120, `não parou em ${quadros} quadros`);
  assert.deepEqual(pos, alvo);
  // já no alvo: para no primeiro passo
  assert.equal(passoParalaxe(alvo, alvo, 16).parado, true);
});

/* ---------- andamento ---------- */
teste('andamento: valores inválidos, porcentagem para baixo, 100% só com 1', () => {
  for (const ruim of [NaN, Infinity, -Infinity, -0.2]) assert.equal(normalizarProgresso(ruim), 0);
  assert.equal(normalizarProgresso(7), 1);
  assert.equal(limitar(NaN, 2, 5), 2);
  assert.equal(porcento(0), 0); assert.equal(porcento(0.999), 99); assert.equal(porcento(0.99999), 99);
  assert.equal(porcento(0.9949), 99); assert.equal(porcento(1), 100); assert.equal(porcento(0.29), 29);   // 0.29*100 = 28.999… não vira 28
  assert.equal(porcento(0.57), 57); assert.equal(porcento(2), 100);
});

teste('marcas: 60, do topo no sentido horário, e quantas acendem', () => {
  const t = tracosDasMarcas();
  assert.equal(t.length, N_MARCAS); assert.equal(N_MARCAS, 60);
  assert.deepEqual(t[0], { x1: 0, y1: -134, x2: 0, y2: -144 });          // topo
  assert.deepEqual(t[15], { x1: 134, y1: 0, x2: 144, y2: 0 });           // direita
  assert.deepEqual(t[30], { x1: 0, y1: 134, x2: 0, y2: 144 });           // embaixo
  assert.deepEqual(t[45], { x1: -134, y1: 0, x2: -144, y2: 0 });         // esquerda
  for (const m of t) { perto(Math.hypot(m.x1, m.y1), 134, 0.01); perto(Math.hypot(m.x2, m.y2), 144, 0.01); assert.ok(Math.abs(m.x2) <= 146 && Math.abs(m.y2) <= 146, 'cabe no viewBox'); }
  assert.equal(marcasAcesas(0), 0); assert.equal(marcasAcesas(0.5), 30); assert.equal(marcasAcesas(1), 60);
  assert.equal(marcasAcesas(0.99), 59); assert.equal(marcasAcesas(NaN), 0); assert.equal(marcasAcesas(3), 60);
  let antes = 0;
  for (let p = 0; p <= 1.0001; p += 0.01) { const m = marcasAcesas(p); assert.ok(m >= antes && m <= 60, 'nunca volta atrás'); antes = m; }
});

teste('brilho do núcleo e velocidade das órbitas seguem o andamento', () => {
  assert.equal(brilhoDoProgresso(0), BRILHO_MINIMO); assert.equal(brilhoDoProgresso(1), 1); assert.equal(brilhoDoProgresso(0.5), 0.56);
  assert.equal(brilhoDoProgresso(NaN), BRILHO_MINIMO);
  assert.equal(ritmoDasOrbitas(0), 1); assert.equal(ritmoDasOrbitas(0.5), 1.8); assert.equal(ritmoDasOrbitas(0.99), 2.6);
  assert.equal(ritmoDasOrbitas(1), 1);                                   // concluiu: volta ao passo normal
  assert.equal(ritmoDasOrbitas(0.5, 1.6, 0), 1);                         // degrau inválido não divide por zero
  const taxas = new Set<number>(); let ant = 1;
  for (let i = 0; i < 100; i++) { const r = ritmoDasOrbitas(i / 100); assert.ok(r >= ant && r <= 2.6); ant = r; taxas.add(r); }
  assert.ok(taxas.size <= 17, `poucas reescritas de velocidade (${taxas.size})`);
});

teste('pulso: etapa que avança, conclusão ganha da etapa, voltar atrás não comemora', () => {
  assert.equal(tipoDePulso({ etapa: 0, concluido: false }, { etapa: 0, concluido: false }), 'nenhum');
  assert.equal(tipoDePulso({ etapa: 0, concluido: false }, { etapa: 1, concluido: false }), 'etapa');
  assert.equal(tipoDePulso({ etapa: 2, concluido: false }, { etapa: 3, concluido: true }), 'conclusao');
  assert.equal(tipoDePulso({ etapa: 3, concluido: false }, { etapa: 3, concluido: true }), 'conclusao');
  assert.equal(tipoDePulso({ etapa: 3, concluido: true }, { etapa: 3, concluido: true }), 'nenhum');
  assert.equal(tipoDePulso({ etapa: 3, concluido: true }, { etapa: 4, concluido: true }), 'nenhum');
  assert.equal(tipoDePulso({ etapa: 2, concluido: false }, { etapa: 1, concluido: false }), 'nenhum');
  assert.equal(tipoDePulso({ etapa: 3, concluido: true }, { etapa: 0, concluido: false }), 'nenhum');   // nova conversão
});

teste('texto do leitor de tela', () => {
  assert.equal(textoDoValor(42, 'página 5 de 12'), '42 por cento, página 5 de 12');
  assert.equal(textoDoValor(42), '42 por cento'); assert.equal(textoDoValor(42, '   '), '42 por cento');
  assert.equal(textoDoValor(250), '100 por cento'); assert.equal(textoDoValor(NaN), '0 por cento');
});

/* ---------- coerência com os CSS (leitura de texto; não substitui ver a tela) ---------- */
const cenaCss = readFileSync(new URL('../src/ui/cena/cena.css', import.meta.url), 'utf8');
const relevoCss = readFileSync(new URL('../src/ui/cena/relevo.css', import.meta.url), 'utf8');
const semComentarios = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');
/** Declarações de todas as regras cujo seletor contém `classe` como classe inteira. */
function declaracoesDe(css: string, classe: string): string {
  const limpo = semComentarios(css), saida: string[] = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  for (let m = re.exec(limpo); m; m = re.exec(limpo)) {
    if (new RegExp(`\\.${classe}(?![\\w-])`).test(m[1]!)) saida.push(`/* ${m[1]!.trim()} */ ${m[2]!}`);
  }
  return saida.join('\n');
}

teste('alturas e escalas do CSS são as de geometria.ts', () => {
  const base = declaracoesDe(cenaCss, 'cena3d');
  assert.match(base, new RegExp(`height:\\s*${VARIANTES.alta.altura}px`));
  assert.match(declaracoesDe(cenaCss, 'cena3d--media'), new RegExp(`height:\\s*${VARIANTES.media.altura}px;\\s*--k:\\s*\\.66`));
  assert.match(declaracoesDe(cenaCss, 'cena3d--logo'), new RegExp(`height:\\s*${VARIANTES.logo.altura}px;\\s*--k:\\s*\\.74`));
  assert.equal(VARIANTES.progresso.altura, VARIANTES.alta.altura);
});

teste('nós 3D não levam propriedade que achata a cena', () => {
  const NOS_3D = ['cena3d__palco', 'cena3d__orbita', 'cena3d__acorda', 'cena3d__giro', 'cena3d__sat', 'cena3d__contra', 'cena3d__globo', 'cena3d__eixo', 'cena3d__nucleo'];
  const PROIBIDAS = /(^|[;\s{])(opacity|filter|backdrop-filter|overflow|mask|mask-image|-webkit-mask-image|clip-path|mix-blend-mode|contain)\s*:/;
  for (const no of NOS_3D) {
    const limpo = semComentarios(cenaCss);
    const re = /([^{}]+)\{([^{}]*)\}/g;
    let achou = false;
    for (let m = re.exec(limpo); m; m = re.exec(limpo)) {
      // só as regras cujo ALVO (último seletor composto de cada item) é o nó, não um descendente dele
      const alvos = m[1]!.split(',').map(s => s.trim().split(/\s+/).pop() ?? '');
      if (!alvos.some(a => new RegExp(`\\.${no}(?![\\w-])`).test(a))) continue;
      achou = true;
      assert.ok(!PROIBIDAS.test(m[2]!), `${no}: propriedade que achata em "${m[1]!.trim()} { ${m[2]!.trim()} }"`);
    }
    assert.ok(achou, `${no} sem regra no CSS`);
    assert.match(declaracoesDe(cenaCss, no), /transform-style:\s*preserve-3d/, `${no} precisa de preserve-3d`);
  }
  // em lugar nenhum da cena nem do relevo: filtro e desfoque de fundo (caros em WebView)
  for (const css of [cenaCss, relevoCss]) assert.ok(!/(^|[;\s{])(filter|backdrop-filter)\s*:/.test(semComentarios(css)));
});

teste('só transform e opacity animam; pausa, pose parada e modo leve existem', () => {
  for (const css of [cenaCss, relevoCss]) {
    const limpo = semComentarios(css);
    for (const m of limpo.matchAll(/@keyframes\s+[\w-]+\s*\{((?:[^{}]*\{[^{}]*\})*)\s*\}/g)) {
      for (const d of m[1]!.matchAll(/\{([^{}]*)\}/g)) for (const decl of d[1]!.split(';').map(s => s.trim()).filter(Boolean)) {
        assert.match(decl, /^(transform|opacity)\s*:/, `keyframe anima outra coisa: ${decl}`);
      }
    }
    for (const m of limpo.matchAll(/transition:\s*([^;}]+)/g)) assert.match(m[1]!.trim(), /^(none|transform\b|opacity\b)/, `transição de outra coisa: ${m[1]}`);
    assert.ok(!/will-change/.test(limpo));
  }
  assert.equal([...semComentarios(cenaCss).matchAll(/@keyframes\s+cena3d-/g)].length, 11);
  assert.match(cenaCss, /\.cena3d--pausada[^{]*\{[^}]*animation-play-state:\s*paused/);
  assert.match(cenaCss, /\.cena3d--parada \.cena3d__palco \*[^{]*\{[^}]*animation:\s*none/);
  assert.match(cenaCss, /\.cena3d--parada \.cena3d__eixo\s*\{\s*transform:\s*rotateY\(24deg\)/);
  assert.match(cenaCss, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(cenaCss, /\.cena3d--leve \.cena3d__chao\s*\{\s*display:\s*none/);
  assert.match(relevoCss, /html\[data-reduzir-animacoes="1"\] \.rv-face/);
  assert.match(relevoCss, /@media \(prefers-reduced-motion: reduce\)/);
  // contrato com o useToque do Ritmo (data-toque, data-reflexo) e o :active do teclado
  assert.match(relevoCss, /\.rv-tecla\[data-toque="apertada"\] \.rv-face/);
  assert.match(relevoCss, /\.rv-tecla\[data-toque="solta"\] \.rv-face[^{]*\{\s*--rv-curso:\s*0px/);
  assert.match(relevoCss, /\.rv-tecla\[data-reflexo\] \.rv-face::after/);
  assert.match(relevoCss, /\.rv-tecla:active \.rv-face/);
  assert.match(relevoCss, /\.rv-face\s*\{[^}]*min-height:\s*52px/);      // 52 + 5 de espessura: alvo acima de 48 px
  assert.match(relevoCss, /\.rv-tecla:focus-visible\s*\{[^}]*outline:\s*3px solid rgb\(var\(--c-foco\)\)/);
  assert.match(cenaCss, /\.cena3d__gatilho:focus-visible\s*\{[^}]*outline:\s*3px solid rgb\(var\(--c-foco\)\)/);
  assert.match(cenaCss, /\.cena3d__gatilho\s*\{[^}]*width:\s*150px;\s*height:\s*150px/);
});

teste('cor solta só nos blocos de constantes declarados; tempos só por token', () => {
  // cena: hex só nas linhas das constantes --cz-* e na máscara (#000 = opaco, não é cor de tela)
  for (const linha of semComentarios(cenaCss).split('\n')) {
    if (/#[0-9a-fA-F]{3,8}\b/.test(linha)) assert.ok(/--cz-/.test(linha) || /mask-image/.test(linha), `cor solta em cena.css: ${linha.trim()}`);
  }
  for (const linha of semComentarios(relevoCss).split('\n')) {
    if (/#[0-9a-fA-F]{3,8}\b/.test(linha)) assert.ok(/--pl-/.test(linha), `cor solta em relevo.css: ${linha.trim()}`);
  }
  // nenhuma duração escrita à mão (ms ou s) em animation/transition: só var(--t-*)
  for (const css of [cenaCss, relevoCss]) {
    for (const m of semComentarios(css).matchAll(/(?:animation|transition)(?:-duration|-delay)?:\s*([^;}]+)/g)) {
      assert.ok(!/(^|[\s(,])\d*\.?\d+m?s\b/.test(m[1]!), `duração solta: ${m[0]}`);
    }
  }
});

/* ---------- tokens que as peças esperam (relatório; vira falha com TOKENS_ESTRITO=1) ---------- */
{
  const usados = new Set<string>();
  for (const css of [cenaCss, relevoCss]) for (const m of semComentarios(css).matchAll(/var\((--(?:(?:c|r|sh|g|t)-[\w-]+|curva[\w-]*|relevo|afunda))\s*[,)]/g)) usados.add(m[1]!);
  const arq = new URL('../src/styles/tokens.css', import.meta.url);
  const tokens = existsSync(arq) ? readFileSync(arq, 'utf8') : '';
  const faltam = [...usados].filter(t => !new RegExp(`${t}\\s*:`).test(tokens)).sort();
  console.log(`tokens usados pela cena e pelo relevo: ${usados.size}; ainda ausentes de src/styles/tokens.css: ${faltam.length}`);
  if (faltam.length) console.log(`  AUSENTES: ${faltam.join(' ')}`);
  if (process.env.TOKENS_ESTRITO === '1') assert.equal(faltam.length, 0, 'há tokens usados que não existem em tokens.css');
}

/* ---------- paridade com o protótipo aprovado (replica/design/paridade-animacoes.md) ----------
   Varreduras de código: uma cena em cada tela, alta só no Início, nada no leitor, teclas de destaque no limite.
   São verificações estáticas (texto dos fontes). A fluidez e o aspecto no aparelho são NÃO TESTADOS aqui. */
const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const lerSrc = (rel: string): string => readFileSync(SRC + rel, 'utf8');
// as cenas de tela: fora de src/ui/cena (que define as peças) e fora do mostruário (Demonstracao.tsx, não é rota)
const FONTES = (readdirSync(SRC, { recursive: true }) as string[])
  .map(f => f.split('\\').join('/'))
  .filter(f => /\.(tsx?|css)$/.test(f) && !f.startsWith('ui/cena/'));
const ABRE_CENA = /<Cena(?:Inicio|Convertendo|Resultado|Sobre|3D)?[\s/>]/g;

teste('alta só no Início: a variante padrão (sem `variante`) também conta como alta', () => {
  for (const f of FONTES) {
    const t = lerSrc(f);
    // `<Cena ...>` sem variante cai na alta (padrão do componente); CenaInicio é alta por definição
    const altas = [...t.matchAll(/<Cena\b[^>]*>/g)].filter(m => !/variante=/.test(m[0])).length
      + (t.match(/variante="alta"/g) ?? []).length + (t.match(/<CenaInicio[\s>]/g) ?? []).length;
    if (altas > 0) assert.equal(f, 'pages/HomePage.tsx', `cena alta fora do Início: ${f}`);
  }
  assert.ok(/<CenaInicio[\s>]/.test(lerSrc('pages/HomePage.tsx')), 'o Início precisa da cena alta');
});

teste('nenhuma cena no leitor, no visualizador, nas peças comuns nem em primitives.tsx', () => {
  for (const f of FONTES) {
    if (!/^(viewer\/|ui\/primitives\.tsx$|ui\/relevo\.tsx$|tools\/ui\/)/.test(f)) continue;
    assert.ok(!new RegExp(ABRE_CENA.source).test(lerSrc(f)), `cena fora das telas permitidas: ${f}`);
  }
});

teste('no máximo uma cena por arquivo de tela (ramos exclusivos listados à mão)', () => {
  // Resultado.tsx tem uma cena no ramo de erro e outra no de sucesso: nunca as duas ao mesmo tempo
  const ramos: Record<string, number> = { 'tools/convert/Resultado.tsx': 2 };
  for (const f of FONTES) {
    const conta = [...lerSrc(f).matchAll(ABRE_CENA)].length;
    assert.ok(conta <= (ramos[f] ?? 1), `${f} tem ${conta} cenas (limite ${ramos[f] ?? 1})`);
  }
});

teste('Ferramentas: sem cena (o protótipo não tem), duas teclas de destaque com inclinação, e a grade', () => {
  const t = lerSrc('tools/ToolsPage.tsx');
  assert.ok(!new RegExp(ABRE_CENA.source).test(t), 'Ferramentas não tem cena no protótipo');
  // uma marcação no mapa das conversões (que são duas teclas na tela); o limite da seção 5 é 3 na tela
  const inclinadas = (t.match(/\sinclina[\s/>]/g) ?? []).length;
  assert.equal(inclinadas, 1, 'a marcação inclina fica no mapa das duas conversões (limite da seção 5: 3 na tela)');
  assert.ok(/classeFace="min-h-\[76px\]/.test(t), 'face de 76 px nas ferramentas da grade');
});

teste('separarFerramentas: conversões (converter, para-pdf) à parte; a grade fica com as outras, na ordem', () => {
  const lista = [
    { id: 'organize' }, { id: 'converter' }, { id: 'merge' }, { id: 'para-pdf' }, { id: 'split' },
    { id: 'images' }, { id: 'compress' }, { id: 'protect' },
  ];
  const r = separarFerramentas(lista);
  assert.deepEqual(r.conversao.map(t => t.id), ['converter', 'para-pdf']);
  assert.deepEqual(r.outras.map(t => t.id), ['organize', 'merge', 'split', 'images', 'compress', 'protect']);
  assert.equal(r.conversao.length + r.outras.length, lista.length, 'nenhuma ferramenta fica de fora');
  assert.equal(codigoDaFerramenta('organize'), '01');
  assert.equal(codigoDaFerramenta('protect'), '06');
  assert.equal(codigoDaFerramenta('converter'), '', 'as conversões não têm código');
  // os ids usados aqui são os do registro e das rotas de conversão (nada some quando o registro muda)
  const reg = lerSrc('tools/registry.ts') + lerSrc('tools/convert/rotas.ts');
  for (const id of [...Object.keys(CODIGO_DA_FERRAMENTA), 'converter', 'para-pdf']) assert.ok(reg.includes(`id: '${id}'`), `id ${id} sumiu do registro`);
});

teste('Início: o gatilho leva ao conversor, a cena pausa com folha ou prévia aberta, e os rótulos são os do protótipo', () => {
  const t = lerSrc('pages/HomePage.tsx');
  assert.ok(/aoConverter=\{\(\) => nav\(ROTA_CONVERTER\)\}/.test(t));
  assert.ok(/pausada=\{!!menuFor \|\| !!preview\}/.test(t));
  assert.ok(t.includes('rotuloEsquerda="Sem internet"') && t.includes('rotuloDireita="Pronto"'));
  assert.ok(/onClick=\{\(\) => nav\(ROTA_PARA_PDF\)\}/.test(t));
});

teste('Sobre: cena logo, nome em volume, três painéis e a linha de licenças (sem cena alta)', () => {
  const t = lerSrc('pages/SobrePagina.tsx');
  assert.ok(/<CenaSobre(\s+nome=\{[^}]*\})?\s*\/>/.test(t), 'Sobre usa a cena logo (com o nome da plataforma: PDF no Android, PDF PC no PC)');
  assert.ok(!/variante="alta"/.test(t));
  assert.equal((t.match(/<Painel\b/g) ?? []).length, 3, 'três painéis de fatos');
  assert.ok(t.includes('rv-volume'), 'nome com volume');
  assert.ok(t.includes("nav('/config?secao=licencas')"), 'a linha de licenças continua levando às licenças');
});

teste('textos novos vêm do protótipo aprovado (nada inventado) e estão literais nas telas', () => {
  const proto = readFileSync(new URL('../replica/design/prototipo-3d/index.html', import.meta.url), 'utf8');
  const novos = [
    'Sem internet', 'Pronto', 'PDF em outro formato', 'Outro formato em PDF', 'Converter: escolher o formato de saída',
    'Criado por', 'Versão ', 'Sem anúncios', 'Gratuito, sem propaganda e sem rastreamento.',
    'Seus arquivos ficam no aparelho', 'Nada é enviado para fora do celular.',
    'Funciona inteiro offline; o aplicativo nem pede acesso à rede.', 'Organizar e proteger',
  ];
  for (const s of novos) assert.ok(proto.includes(s), `texto fora do protótipo: "${s}"`);
  const telas = lerSrc('pages/HomePage.tsx') + lerSrc('pages/SobrePagina.tsx') + lerSrc('tools/ToolsPage.tsx');
  for (const s of ['Sem internet', 'Pronto', 'PDF em outro formato', 'Outro formato em PDF', 'Converter: escolher o formato de saída',
    'Criado por', 'Sem anúncios', 'Gratuito, sem propaganda e sem rastreamento.', 'Seus arquivos ficam no PC',
    'Nada é enviado para fora do celular.', 'Funciona inteiro offline; o aplicativo nem pede acesso à rede.', 'Organizar e proteger']) {
    assert.ok(telas.includes(s), `texto do protótipo ausente das telas: "${s}"`);
  }
});

console.log(`cena.test.ts: ${n} testes ok`);
