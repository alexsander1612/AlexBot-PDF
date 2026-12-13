// node tests/pc-visual.test.ts : modo PC (Electron) e visual de desktop (Íris, 11/12/2026).
// Cobre: detecção do Electron pelo user agent (e não confundir com o Android); a regra de movimento no PC (a preferência
// do Windows não para nada, só o interruptor do app); as guardas de CSS (PC x celular); a barra lateral e o AlexBot no PC;
// e que o celular continua com a barra de baixo e a mesma ordem de texto nas Boas-vindas.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ehElectron, PLATAFORMA_PC, ATRIBUTO_PLATAFORMA, textoDePlataforma } from '../src/ui/plataforma.ts';
import { criarFonteReduzir, deveReduzir, type AmbienteReduzir, type ConsultaDeMidia } from '../src/ui/movimento/reduzir.ts';
import { LARGURA_PERSONAGEM, tamanhoDoCanvas } from '../src/ui/apresentador/regras.ts';
import { PONTOS } from '../src/ui/apresentador/motor.ts';

let n = 0;
function teste(nome: string, fn: () => void): void { fn(); n++; console.log(`ok ${n} ${nome}`); }
const lerSrc = (rel: string) => readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8');

const UA_PC = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) PDFPC/0.9.3 Chrome/130.0.0.0 Electron/33.2.0 Safari/537.36';
const UA_ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.0.0 Mobile Safari/537.36';
const UA_NAVEGADOR = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

/* ---------- detecção do modo PC ---------- */
teste('o Electron é reconhecido pelo user agent', () => {
  assert.equal(ehElectron(UA_PC), true);
  assert.equal(PLATAFORMA_PC, 'pc');
  assert.equal(ATRIBUTO_PLATAFORMA, 'data-plataforma');
});

teste('Android e navegador comum não são o modo PC', () => {
  assert.equal(ehElectron(UA_ANDROID), false, 'WebView do Android não tem Electron/');
  assert.equal(ehElectron(UA_NAVEGADOR), false);
  assert.equal(ehElectron(''), false);
  assert.equal(ehElectron(null), false);
  assert.equal(ehElectron(undefined), false);
});

/* ---------- movimento no PC ---------- */
// Ambiente falso: o atributo do app e a consulta da preferência do sistema (que no PC NÃO entra: consulta = null).
function ambiente(atributo: string | null, consulta: ConsultaDeMidia | null): AmbienteReduzir {
  return { lerAtributo: () => atributo, consulta, observarAtributo: () => () => {} };
}
const sistemaReduz: ConsultaDeMidia = { matches: true };

teste('no PC, a preferência do Windows não para as animações (consulta nula)', () => {
  const fonte = criarFonteReduzir(ambiente(null, null));
  assert.equal(fonte.ler(), false, 'sem o interruptor do app, anima');
});

teste('no PC, o interruptor do app ainda para tudo', () => {
  const fonte = criarFonteReduzir(ambiente('1', null));
  assert.equal(fonte.ler(), true);
});

teste('no Android a regra não muda: a preferência do sistema ainda para', () => {
  const fonte = criarFonteReduzir(ambiente(null, sistemaReduz));
  assert.equal(fonte.ler(), true);
  assert.equal(deveReduzir(null, true), true);
  assert.equal(deveReduzir(null, false), false);
  assert.equal(deveReduzir('1', false), true);
});

/* ---------- guardas de CSS: o PC não é freado pela preferência do Windows; o celular continua igual ---------- */
teste('as regras de movimento que olhavam só o sistema agora têm a guarda do PC', () => {
  for (const rel of ['styles/index.css', 'ui/cena/cena.css', 'ui/cena/relevo.css']) {
    const css = lerSrc(rel);
    assert.match(css, /@media \(prefers-reduced-motion: reduce\)/, `${rel} mantém a regra do celular`);
    assert.match(css, /html:not\(\[data-plataforma="pc"\]\)/, `${rel} não vale no PC`);
  }
});

teste('o PC tem as animações do Tailwind (motion-safe) repetidas sem depender do Windows', () => {
  const pc = lerSrc('styles/pc.css');
  assert.match(pc, /html\[data-plataforma="pc"\] \.motion-safe\\:animate-pulse/);
  assert.match(pc, /html\[data-plataforma="pc"\] \.motion-safe\\:animate-\\\[indet_1\\\.2s_ease-in-out_infinite\\\]/);
  assert.match(lerSrc('ui/primitives.css'), /@keyframes indet/, 'o keyframe indet existe');
});

teste('o orbe da marca para com o interruptor do app, não com o Windows', () => {
  const pc = lerSrc('styles/pc.css');
  assert.match(pc, /html\[data-reduzir-animacoes="1"\] \.pc-medalha::before \{ animation: none; \}/);
});

/* ---------- barra lateral e moldura ---------- */
teste('a barra lateral é montada uma vez, global, e só desenha no PC', () => {
  const main = lerSrc('main.tsx');
  assert.match(main, /aplicarModoPC\(\)/, 'marca o modo antes da primeira tela');
  assert.match(main, /<PcBarra \/>/);
  const barra = lerSrc('app/PcBarra.tsx');
  assert.match(barra, /if \(!modoPC\(\)\) return null;/, 'no celular não monta nada');
  assert.match(barra, /aria-label="Navegação principal"/);
  assert.match(barra, /<Settings className="pc-ic"/, 'engrenagem de Configurações');
});

teste('o AlexBot fica acima de Configurações e reabre pelo mesmo interruptor do app', () => {
  const barra = lerSrc('app/PcBarra.tsx');
  const iAlex = barra.indexOf('AlexBot"');
  const iConfig = barra.indexOf('title="Configurações"');
  assert.ok(iAlex > 0 && iConfig > iAlex, 'AlexBot vem antes de Configurações');
  assert.match(barra, /useSetting\('apresentadorMostrar'\)/);
  assert.match(lerSrc('app/ApresentadorGlobal.tsx'), /addEventListener\(EVENTO_EXPLICAR_ALEXBOT/);
});

teste('no celular a barra de baixo continua; no PC ela some (classe barra-inferior)', () => {
  assert.match(lerSrc('ui/chrome.tsx'), /className="barra-inferior fixed/);
  assert.match(lerSrc('styles/pc.css'), /html\[data-plataforma="pc"\] \.barra-inferior \{ display: none; \}/);
});

teste('a Shell mantém o celular e só tira a folga do PC', () => {
  const shell = lerSrc('pages/Shell.tsx');
  assert.match(shell, /moldura-shell min-h-full pb-bottomnav md:pb-0 md:pl-20/, 'celular e tablet como antes');
  assert.match(shell, /moldura-conteudo mx-auto max-w-\[960px\]/);
  assert.match(lerSrc('styles/pc.css'), /html\[data-plataforma="pc"\] \.moldura-shell \{ padding-left: 0; \}/);
});

/* ---------- AlexBot no PC: o X fica acima da cabeça ---------- */
teste('no PC o X sai do balão e vai para cima da cabeça; no celular fica como antes', () => {
  const apres = lerSrc('app/ApresentadorGlobal.tsx');
  assert.match(apres, /fecharNoBalao=\{!noPC\}/);
  assert.match(apres, /className="pc-apres-x"/);
  assert.match(lerSrc('ui/apresentador/Balao.tsx'), /fecharNoBalao && \(/, 'balão sem X quando o X está fora');
  const css = lerSrc('styles/pc.css');
  assert.match(css, /--pc-alvo-toque: 48px;/, 'o alvo de toque é 48 px, numa variável');
  assert.match(css, /\.pc-apres-x \{[^}]*width: var\(--pc-alvo-toque\);[^}]*height: var\(--pc-alvo-toque\);/, 'o X usa essa variável');
});

// O QUE FAZ: impede que as medidas do balão do CSS (pc.css) e as do personagem no TypeScript se desencontrem.
// COMO FAZ: lê as variáveis do pc.css e compara com tamanhoDoCanvas e PONTOS (fonte única no TypeScript).
teste('as medidas do balão no CSS batem com as do personagem no TypeScript (não derivam)', () => {
  const css = lerSrc('styles/pc.css');
  const altura = /--alexbot-altura: (\d+)px;/.exec(css);
  assert.ok(altura, 'variável --alexbot-altura existe no pc.css');
  assert.equal(Number(altura[1]), tamanhoDoCanvas(1).altura, 'altura do personagem no CSS = altura do canvas no TS');
  const boca = /--alexbot-boca: calc\((\d+) \/ (\d+)\);/.exec(css);
  assert.ok(boca, 'variável --alexbot-boca existe no pc.css');
  assert.equal(Number(boca[1]), PONTOS.boca.y, 'y da boca no CSS = PONTOS.boca.y');
  assert.equal(Number(boca[2]), PONTOS.altura, 'altura da imagem no CSS = PONTOS.altura');
  assert.equal(LARGURA_PERSONAGEM, 92, 'largura do personagem continua 92 px (o recuo do balão depende dela)');
});

/* ---------- Início e Boas-vindas ---------- */
teste('o orbe do Início fica num bloco que o PC centraliza', () => {
  assert.match(lerSrc('pages/HomePage.tsx'), /<div className="inicio-orbe">/);
  assert.match(lerSrc('styles/pc.css'), /\.inicio-orbe \{ max-width: 560px; margin-inline: auto; \}/);
});

teste('nas Boas-vindas a ordem do texto é a mesma do celular (o PC só muda a grade)', () => {
  const bv = lerSrc('pages/BoasVindasPagina.tsx');
  const ordem = ['bv-fala', 'bv-cuidados', 'bv-garantias', 'bv-seus', 'bv-acoes'].map(c => bv.indexOf(c));
  for (const i of ordem) assert.ok(i > 0, 'cada bloco existe');
  assert.deepEqual([...ordem].sort((a, b) => a - b), ordem, 'na mesma ordem do celular');
  assert.match(bv, /<Bloco className="bv-cuidados mt-6"/);
});

/* ---------- textos: o celular segue com o próprio texto; o PC recebe o seu ---------- */
teste('textos de plataforma: o celular mantém a frase e o PC tem a sua', () => {
  const sobre = lerSrc('pages/SobrePagina.tsx');
  assert.match(sobre, /Nada é enviado para fora do celular\./);
  assert.match(sobre, /Nada é enviado para fora do PC\./);
  assert.match(lerSrc('pages/FilesPage.tsx'), /Neste PC, escolha os PDFs que você quer abrir\./);
});

/* ---------- textos visíveis por plataforma (varredura da Íris, 11/12/2026) ---------- */
teste('textoDePlataforma: no PC (Electron) vale o texto de PC; fora dele, o de sempre (Android)', () => {
  const nav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const trocar = (ua: string) => Object.defineProperty(globalThis, 'navigator', { value: { userAgent: ua }, configurable: true });
  try {
    trocar(UA_PC);
    assert.equal(textoDePlataforma('celular', 'PC'), 'PC');
    trocar(UA_ANDROID);
    assert.equal(textoDePlataforma('celular', 'PC'), 'celular', 'Android não muda');
    trocar(UA_NAVEGADOR);
    assert.equal(textoDePlataforma('celular', 'PC'), 'celular', 'navegador comum também fica com o texto de sempre');
  } finally {
    if (nav) Object.defineProperty(globalThis, 'navigator', nav);
    else delete (globalThis as { navigator?: unknown }).navigator;
  }
});

teste('os textos de PC que trocaram o celular estão no código (e o de Android continua)', () => {
  const todos = ['tools/registry.ts', 'tools/images/index.tsx', 'tools/convert/avisos.ts', 'tools/convert/Resultado.tsx',
    'tools/merge/index.tsx', 'tools/organize/index.tsx', 'tools/compress/index.tsx', 'viewer/modes/comment/Toolbar.tsx',
    'viewer/modes/fillsign/FillSignBar.tsx', 'viewer/modes/read/ViewMenu.tsx', 'viewer/tts/TtsBar.tsx', 'viewer/tts/TtsNotice.tsx',
    'viewer/tts/VoiceSheet.tsx', 'viewer/saveLogic.ts', 'pages/docs/ui.tsx', 'settings/SettingsPage.tsx', 'ui/apresentador/boasvindas.ts'];
  const src = todos.map(lerSrc).join('\n');
  for (const s of ['Montar um PDF com fotos da galeria', 'Montar um PDF com imagens do seu PC', 'Mantenha o PC ligado até terminar',
    'Clique nos PDFs para marcar', 'Veja as vozes instaladas neste PC', 'Clique para mudar', 'Este PC não tem leitura em voz disponível.',
    'Seus arquivos e textos não são enviados para a internet. O código do programa não tem rotina de envio de dados de uso.', 'Sem cópia na nuvem']) { // redação do Sérgio (auditoria final) em Configurações
    assert.ok(src.includes(s), `texto de PC ausente: "${s}"`);
  }
  assert.match(lerSrc('ui/apresentador/boasvindas.ts'), /Tudo acontece no seu aparelho/, 'o texto do celular continua');
  assert.ok(!lerSrc('ui/apresentador/boasvindas.ts').includes('(OCR) são feitos aqui dentro. Seus arquivos são tratados'), 'o PC não promete OCR');
});

console.log(`pc-visual.test.ts: ${n} testes ok`);
