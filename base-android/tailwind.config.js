import t from './src/styles/tokens.gen.json' with { type: 'json' };
// Tudo aqui sai de tokens.gen.json (gerado por `npm run tokens` a partir de replica/design/tokens.json). Tema único, escuro (D118).
const colors = Object.fromEntries(t.colors.map(c => [c, `rgb(var(--c-${c}) / <alpha-value>)`]));
// Os tamanhos hud-* (Chakra Petch) trazem também o espaçamento entre letras. Maiúsculas: classe `uppercase`, nunca digitadas.
const fontSize = Object.fromEntries(Object.entries(t.type).map(([k, v]) => [k, [`${v.size}px`,
  { lineHeight: `${v.line}px`, fontWeight: String(v.weight), ...(v.tracking ? { letterSpacing: v.tracking } : {}) }]]));
const familia = k => t.font[k].split(',').map(s => s.trim());
const bp = t.layout.breakpoints;
const cssVar = (prefixo, nomes) => Object.fromEntries(nomes.map(n => [n, `var(--${prefixo}-${n})`]));
// Durações de interface (as de órbita e giro da cena ficam só como variável CSS --t-*).
const DURACOES = ['rapido', 'base', 'tela', 'tela-sai', 'item', 'aperta', 'solta', 'acorda', 'pulso', 'onda'];
const CENAS = ['cena-alta', 'cena-media', 'cena-logo', 'cena-baixa'];
/** @type {import('tailwindcss').Config} */
export default {
  // 'class' + class="dark" fixa no <html> (index.html): uma variante dark: futura nunca segue o sistema por engano.
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    screens: { sm: `${bp.sm}px`, md: `${bp.md}px`, lg: `${bp.lg}px` },
    colors: { transparent: 'transparent', current: 'currentColor', ...colors },
    fontSize,
    // doc = nome do documento: mesma família do corpo (a Literata saiu da interface na Fase C); a classe fica para não quebrar as telas.
    fontFamily: { sans: familia('sans'), hud: familia('hud'), doc: familia('doc'), mono: familia('mono'), signature: familia('signature') },
    borderRadius: { none: '0', paper: 'var(--r-paper)', sm: 'var(--r-sm)', placa: 'var(--r-placa)', md: 'var(--r-md)', lg: 'var(--r-lg)', xl: 'var(--r-xl)', full: '9999px' },
    boxShadow: { none: 'none', ...cssVar('sh', t.shadow), page: 'var(--sh-paper)' /* apelido de paper (G85, D53): uma só sombra de papel */ },
    extend: {
      spacing: {
        appbar: `${t.layout.appbar}px`, bottomnav: `${t.layout.bottomnav}px`, toolbar: `${t.layout.toolbar}px`, tap: `${t.layout['tap-min']}px`,
        relevo: 'var(--relevo)', afunda: 'var(--afunda)',
        ...Object.fromEntries(CENAS.map(c => [c, `${t.layout[c]}px`])),
      },
      // bg-g-face, bg-g-face-ouro, bg-g-topo, bg-g-medalha, bg-g-fundo-app
      backgroundImage: Object.fromEntries(t.gradient.map(g => [`g-${g}`, `var(--g-${g})`])),
      transitionDuration: { fast: 'var(--t-rapido)' /* nome antigo */, ...Object.fromEntries(DURACOES.map(d => [d, `var(--t-${d})`])) },
      transitionTimingFunction: { padrao: 'var(--curva)', entra: 'var(--curva-entra)', sai: 'var(--curva-sai)', mola: 'var(--curva-mola)', tecla: 'var(--curva-tecla)' },
    },
  },
  plugins: [],
};
