/* ALEXBOT do protótipo (apresentador). Porta de base-android/src/ui/apresentador/{motor.ts, Apresentador.tsx, Balao.tsx, regras.ts}.
   - Personagem fixo no canto inferior direito, em todas as telas. O X esconde tudo; a entrada "AlexBot" da barra
     lateral (acima de Configurações) traz de volta. A escolha fica só na memória desta sessão (nada vai para o disco).
   - Balão de resposta com opções clicáveis, que explicam a página atual. Sem voz (ponto de entrada pronto: window.AlexBot.dica).
   - Desenho: a imagem do app (img/alexbot.webp) é fatiada em faixas e os olhos e a boca são redesenhados no canvas (igual ao motor).
   - Pausa fora da vista e com a aba oculta; com "reduzir movimento", fica na pose parada. Sem loop quando parado. */
(function () {
  'use strict';

  /* ---------- motor (porta de motor.ts) ---------- */
  var PONTOS = { largura: 640, altura: 1012, olhoE: { x: 245, y: 171 }, olhoD: { x: 394, y: 171 }, olhoRx: 35, olhoRy: 24, boca: { x: 319, y: 264 }, bocaRx: 31, pescoco: 395 };
  var TWO_PI = Math.PI * 2;
  var FAIXAS = 56;
  var CORES = { pele: 'rgb(236,170,134)', traco: 'rgb(70,38,28)', boca: 'rgb(74,28,24)', lingua: 'rgb(186,84,86)' };
  var POSE_PARADA = { respirar: 0, balanco: 0, inclinar: 0, aceno: 0, piscar: 0, olhar: { x: 0, y: 0 }, boca: 0, sorriso: 0.12 };
  var INTERVALO_QUADRO_MS = 33, DIGITACAO_MS = 28, RECOLHER_MS = 9000;

  function suave(x) { return x * x * (3 - 2 * x); }
  function piscadaEm(t) {
    var ciclo = 3.6, k = Math.floor(t / ciclo), f = t - k * ciclo, dupla = k % 4 === 3;
    function fase(inicio) { var d = (f - inicio) / 0.18; return d < 0 || d > 1 ? 0 : Math.sin(d * Math.PI); }
    return Math.max(fase(0.35), dupla ? fase(0.62) : 0);
  }
  function bocaFalando(t) {
    var v = Math.abs(Math.sin(t * 9.1)) * 0.6 + Math.abs(Math.sin(t * 5.3 + 1.2)) * 0.4;
    var pausa = Math.sin(t * 1.3) > 0.88 ? 0.15 : 1;
    return Math.min(1, Math.max(0, v * pausa));
  }
  function poseEm(t, estado) {
    var respirar = Math.sin((t / 3.4) * TWO_PI);
    var balanco = Math.sin((t / 6.5) * TWO_PI) * 3.2;
    var inclinar = Math.sin((t / 5.1) * TWO_PI + 0.7) * 2.6;
    var aceno = Math.sin((t / 4.3) * TWO_PI) * 0.006;
    var olhar = { x: Math.sin((t / 7.7) * TWO_PI) * 3, y: Math.sin((t / 9.1) * TWO_PI + 1) * 1.5 };
    var boca = 0, sorriso = 0.12, piscar = piscadaEm(t);
    if (estado === 'falando') { boca = bocaFalando(t); aceno += Math.sin(t * 6.2) * 0.012; inclinar += Math.sin(t * 2.1) * 2.4; }
    return { respirar: respirar, balanco: balanco, inclinar: inclinar, aceno: aceno, piscar: piscar, olhar: olhar, boca: boca, sorriso: sorriso };
  }
  function faixasDa(pose) {
    var altura = PONTOS.altura, pescoco = PONTOS.pescoco, n = FAIXAS, h = altura / n, lista = [], base = altura;
    for (var i = n - 1; i >= 0; i--) {
      var sy0 = i * h, sy1 = (i + 1) * h, yc = (sy0 + sy1) / 2;
      var peito = yc > 440 && yc < 760 ? suave(Math.min(1, (yc - 440) / 120)) * suave(Math.min(1, (760 - yc) / 120)) : 0;
      var cabeca = yc < pescoco ? 1 : 0;
      var escala = 1 + pose.respirar * 0.006 * (0.4 + peito) + cabeca * pose.aceno;
      var dy1 = base, dy0 = base - h * escala;
      var alto = (altura - yc) / altura;
      var dx = pose.balanco * Math.pow(alto, 1.6);
      if (yc < pescoco) dx += pose.inclinar * ((pescoco - yc) / pescoco);
      lista.push({ sy0: sy0, sy1: sy1, dy0: dy0, dy1: dy1, dx: dx });
      base = dy0;
    }
    return lista.reverse();
  }
  function mapear(faixas, x, y) {
    var f = faixas[faixas.length - 1];
    for (var i = 0; i < faixas.length; i++) { if (y >= faixas[i].sy0 && y < faixas[i].sy1) { f = faixas[i]; break; } }
    var t = (y - f.sy0) / (f.sy1 - f.sy0);
    return { x: x + f.dx, y: f.dy0 + (f.dy1 - f.dy0) * t };
  }
  /** Desenha um quadro. escala = pixels do canvas por pixel da imagem. */
  function desenhar(ctx, img, pose, escala) {
    var largura = PONTOS.largura, altura = PONTOS.altura, k = (img.naturalWidth || largura) / largura;
    ctx.setTransform(escala, 0, 0, escala, 0, 0);
    ctx.clearRect(0, 0, largura + 20, altura + 20);
    var faixas = faixasDa(pose), f, i;
    for (i = 0; i < faixas.length; i++) {
      f = faixas[i];
      ctx.drawImage(img, 0, f.sy0 * k, (img.naturalWidth || largura), (f.sy1 - f.sy0) * k, f.dx, f.dy0 - 0.3, largura, f.dy1 - f.dy0 + 0.6);
    }
    var olhos = [PONTOS.olhoE, PONTOS.olhoD], rx = PONTOS.olhoRx, ry = PONTOS.olhoRy;
    for (i = 0; i < olhos.length; i++) {
      var o = olhos[i], p = mapear(faixas, o.x, o.y);
      if (pose.olhar.x !== 0 || pose.olhar.y !== 0) {
        ctx.save(); ctx.beginPath(); ctx.ellipse(p.x, p.y, rx * 0.8, ry * 0.8, 0, 0, Math.PI * 2); ctx.clip();
        ctx.drawImage(img, (o.x - rx) * k, (o.y - ry) * k, rx * 2 * k, ry * 2 * k, p.x - rx + pose.olhar.x, p.y - ry + pose.olhar.y, rx * 2, ry * 2);
        ctx.restore();
      }
      if (pose.piscar > 0.02) {
        var a = Math.min(1, pose.piscar), alt = ry * 2.05 * a;
        ctx.save(); ctx.beginPath(); ctx.ellipse(p.x, p.y, rx * 1.02, ry * 1.1, 0, 0, Math.PI * 2); ctx.clip();
        ctx.fillStyle = CORES.pele;
        ctx.beginPath(); ctx.moveTo(p.x - rx * 1.2, p.y - ry * 1.3);
        ctx.quadraticCurveTo(p.x, p.y - ry * 1.3 + alt * 2 + 4, p.x + rx * 1.2, p.y - ry * 1.3); ctx.closePath(); ctx.fill();
        ctx.restore();
        ctx.strokeStyle = CORES.traco; ctx.lineWidth = 3.2; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(p.x - rx * 0.92, p.y - ry * 1.3 + alt * 0.55);
        ctx.quadraticCurveTo(p.x, p.y - ry * 1.3 + alt * 1.35, p.x + rx * 0.92, p.y - ry * 1.3 + alt * 0.55); ctx.stroke();
      }
    }
    var pb = mapear(faixas, PONTOS.boca.x, PONTOS.boca.y), abre = Math.max(0, Math.min(1, pose.boca));
    if (abre > 0.04) {
      var larg = PONTOS.bocaRx * (0.62 + 0.38 * abre + pose.sorriso * 0.15), altb = 2.5 + abre * 21;
      ctx.save(); ctx.fillStyle = CORES.boca; ctx.beginPath(); ctx.ellipse(pb.x, pb.y + altb * 0.35, larg, altb, 0, 0, Math.PI * 2); ctx.fill();
      ctx.clip(); ctx.fillStyle = CORES.lingua; ctx.beginPath(); ctx.ellipse(pb.x, pb.y + altb * 0.95, larg * 0.62, altb * 0.55, 0, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  /* ---------- reduzir movimento (sistema ou interruptor do app) ---------- */
  var midiaReduz = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  function reduzido() {
    return document.documentElement.getAttribute('data-reduzir-animacoes') === '1';
  }

  /* ---------- conteúdo: a árvore de explicações de cada página ---------- */
  // Cada nó: fala (1 a 2 frases), opcoes e pai (para o "Voltar"). Opção: no (vai ao nó), hash (abre a tela),
  // aviso (mostra uma frase), ancora (rola até um trecho da mesma tela).
  var NOS = {
    'inicio': { fala: 'Esta é a tela Início. Aqui ficam seus PDFs recentes e o botão Converter. O que você quer fazer?',
      opcoes: [{ rotulo: 'Abrir PDF', no: 'inicio/abrir' }, { rotulo: 'Converter', no: 'inicio/converter' }] },
    'inicio/abrir': { pai: 'inicio', fala: 'Escolha um PDF do seu computador para abrir. Ele fica neste PC. O programa não envia arquivos para a internet.',
      opcoes: [{ rotulo: 'Abrir um PDF', aviso: 'Esta é uma versão de teste: a janela para escolher o arquivo ainda não aparece. Nenhum PDF é lido.' }] },
    'inicio/converter': { pai: 'inicio', fala: 'Converter transforma outros arquivos em PDF. Por exemplo, várias fotos viram um PDF só.',
      opcoes: [{ rotulo: 'Abrir Imagens para PDF', hash: '#/ferramenta/imagens' }, { rotulo: 'Ver todas as ferramentas', hash: '#/ferramentas' }] },

    'arquivos': { fala: 'Aqui ficam os PDFs deste PC. Clique no nome de um arquivo para abri-lo, ou clique com o botão direito para ver as opções.',
      opcoes: [{ rotulo: 'Menu do arquivo', no: 'arquivos/menu' }, { rotulo: 'Favoritos', no: 'arquivos/fav' }] },
    'arquivos/menu': { pai: 'arquivos', fala: 'No menu do arquivo ficam as ações dele, como abrir e favoritar.',
      opcoes: [{ rotulo: 'Abrir o arquivo', hash: '#/ver' }] },
    'arquivos/fav': { pai: 'arquivos', fala: 'A estrela marca um arquivo como favorito. Os favoritos aparecem na tela Favoritos.',
      opcoes: [{ rotulo: 'Ver favoritos', hash: '#/favoritos' }] },

    'favoritos': { fala: 'Aqui aparecem só os arquivos marcados com estrela.',
      opcoes: [{ rotulo: 'Como favoritar', no: 'favoritos/como' }, { rotulo: 'Ver todos os arquivos', hash: '#/documentos' }] },
    'favoritos/como': { pai: 'favoritos', fala: 'Clique na estrela ao lado do arquivo. Clique de novo para tirar dos favoritos.', opcoes: [] },

    'leitor': { fala: 'Você está lendo um PDF. Use as teclas PgUp e PgDn para mudar de página.',
      opcoes: [{ rotulo: 'Zoom', no: 'leitor/zoom' }, { rotulo: 'Miniaturas', no: 'leitor/min' }, { rotulo: 'Painel', no: 'leitor/painel' }, { rotulo: 'Voltar aos documentos', hash: '#/documentos' }] },
    'leitor/zoom': { pai: 'leitor', fala: 'Use os botões + e − da barra para aumentar ou diminuir o tamanho da página.', opcoes: [] },
    'leitor/min': { pai: 'leitor', fala: 'À esquerda ficam as miniaturas das páginas. Clique em uma para ir até ela.', opcoes: [] },
    'leitor/painel': { pai: 'leitor', fala: 'O painel da direita mostra as propriedades do arquivo e as anotações. Use o botão do painel para mostrar ou esconder.', opcoes: [] },

    'ferramentas': { fala: 'Estas são as ferramentas do app. Escolha um grupo para ver o que cada uma faz.',
      opcoes: [
        { rotulo: 'Organização de página', no: 'ferr/org' },
        { rotulo: 'Juntar PDFs', no: 'ferr/juntar' },
        { rotulo: 'Tamanho e segurança', no: 'ferr/tam' },
        { rotulo: 'Converter', no: 'ferr/conv' }
      ] },
    'ferr/org': { pai: 'ferramentas', fala: 'Organização de página mexe nas páginas de um PDF. Escolha uma ferramenta.',
      opcoes: [{ rotulo: 'Organizar páginas', no: 'ferr/org/organizar' }, { rotulo: 'Dividir PDF', no: 'ferr/org/dividir' }] },
    'ferr/org/organizar': { pai: 'ferr/org', fala: 'Gira, apaga, move e extrai páginas do PDF.', opcoes: [{ rotulo: 'Abrir Organizar páginas', hash: '#/ferramenta/organizar' }] },
    'ferr/org/dividir': { pai: 'ferr/org', fala: 'Separa um arquivo em partes.', opcoes: [{ rotulo: 'Abrir Dividir PDF', hash: '#/ferramenta/dividir' }] },
    'ferr/juntar': { pai: 'ferramentas', fala: 'Une vários arquivos em um só.', opcoes: [{ rotulo: 'Abrir Juntar PDFs', hash: '#/ferramenta/juntar' }] },
    'ferr/tam': { pai: 'ferramentas', fala: 'Tamanho e segurança deixam o PDF menor ou protegem com senha.',
      opcoes: [{ rotulo: 'Comprimir PDF', no: 'ferr/tam/comp' }, { rotulo: 'Proteger com senha', no: 'ferr/tam/prot' }] },
    'ferr/tam/comp': { pai: 'ferr/tam', fala: 'Deixa o arquivo menor.', opcoes: [{ rotulo: 'Abrir Comprimir PDF', hash: '#/ferramenta/comprimir' }] },
    'ferr/tam/prot': { pai: 'ferr/tam', fala: 'Protege o PDF com senha. Usa criptografia AES-256, um padrão forte de segurança: só quem tem a senha consegue abrir o arquivo.', opcoes: [{ rotulo: 'Abrir Proteger com senha', hash: '#/ferramenta/proteger' }] },
    'ferr/conv': { pai: 'ferramentas', fala: 'Converter monta um PDF com imagens do seu PC.', opcoes: [{ rotulo: 'Abrir Imagens para PDF', hash: '#/ferramenta/imagens' }] },

    'config': { fala: 'Aqui você ajusta a aparência e a leitura. Essas configurações ficam só neste PC.',
      opcoes: [{ rotulo: 'Tamanho do texto', no: 'config/texto' }, { rotulo: 'Reduzir movimento', no: 'config/mov' }, { rotulo: 'Atalhos de teclado', no: 'config/atal' }] },
    'config/texto': { pai: 'config', fala: 'Escolha 100%, 125% ou 150%. O texto cresce e a tela se ajusta.', opcoes: [] },
    'config/mov': { pai: 'config', fala: 'Reduz os movimentos das telas. Desligado, o app segue a opção de animações do sistema.', opcoes: [] },
    'config/atal': { pai: 'config', fala: 'A seção Atalhos de teclado mostra as teclas do programa. Por exemplo, Ctrl+O abre um PDF.',
      opcoes: [{ rotulo: 'Ver a tabela', ancora: 'c-atal' }] },

    // Boas-vindas: a fala é a do app (boasvindas.ts, FALA_BOASVINDAS), sem mudança.
    'boasvindas': { fala: 'Oi! Eu sou o AlexBot. Antes de começar, vou explicar em poucos minutos como manter seus documentos seguros.',
      opcoes: [
        { rotulo: 'Cuidados com documentos', ancora: 'bv-cuidados' },
        { rotulo: 'Por que é mais seguro', ancora: 'bv-garantias' },
        { rotulo: 'Entendi, começar', hash: '#/inicio' }
      ] }
  };
  // Ferramentas (nomes e descrições do registry.ts do app) para a tela de uma ferramenta.
  var FERR = {
    organizar: ['Organizar páginas', 'Gira, apaga, move e extrai páginas do PDF.'],
    dividir: ['Dividir PDF', 'Separa um arquivo em partes.'],
    juntar: ['Juntar PDFs', 'Une vários arquivos em um só.'],
    comprimir: ['Comprimir PDF', 'Deixa o arquivo menor.'],
    proteger: ['Proteger com senha', 'Protege o PDF com senha. Usa criptografia AES-256, um padrão forte de segurança: só quem tem a senha consegue abrir o arquivo.'],
    imagens: ['Imagens para PDF', 'Monta um PDF com imagens do seu PC.']
  };

  /** Tela do app a partir do endereço. null = tela sem explicação. */
  function telaDaRota() {
    var h = (location.hash || '#/inicio').replace(/^#\/?/, '').split('/');
    var n = h[0] || 'inicio';
    if (n === 'inicio') return { tela: 'inicio' };
    if (n === 'documentos') return { tela: 'arquivos' };
    if (n === 'favoritos') return { tela: 'favoritos' };
    if (n === 'ver') return { tela: 'leitor' };
    if (n === 'ferramentas') return { tela: 'ferramentas' };
    if (n === 'ferramenta') return { tela: 'ferramenta', ferr: h[1] || 'organizar' };
    if (n === 'config') return { tela: 'config' };
    if (n === 'boas-vindas') return { tela: 'boasvindas' };
    return null;
  }
  /** Nó raiz da tela atual (texto e opções da página). */
  function noRaiz(rota) {
    if (!rota) return null;
    if (rota.tela === 'ferramenta') {
      var f = FERR[rota.ferr] || FERR.organizar;
      return { id: 'ferramenta', fala: f[1] + ' Escolha outra ferramenta ou volte para a lista.', opcoes: [{ rotulo: 'Voltar às ferramentas', hash: '#/ferramentas' }] };
    }
    return { id: rota.tela, fala: NOS[rota.tela].fala, opcoes: NOS[rota.tela].opcoes };
  }
  function noPorId(id) {
    if (id === 'ferramenta') return noRaiz(telaDaRota());
    var n = NOS[id];
    return n ? { id: id, pai: n.pai, fala: n.fala, opcoes: n.opcoes } : null;
  }

  /* ---------- estado ---------- */
  var rotaAtual = null;
  var escondido = false;      // escolha da sessão: o X esconde o AlexBot (não grava nada)
  var vistas = {};            // telas em que o balão já abriu sozinho (sessão)
  var personagem = null;      // o único AlexBot desta página (canto inferior direito)

  /* ---------- montagem ---------- */
  function criar() {
    var el = document.createElement('div');
    el.className = 'apresentador apresentador--canto';
    el.innerHTML =
      '<div class="balao" hidden>' +
        '<button type="button" class="balao-fechar" aria-label="Fechar a explicação do AlexBot"><svg class="ic" aria-hidden="true"><use href="#i-fechar"/></svg></button>' +
        '<span class="balao-rot" aria-hidden="true">AlexBot</span>' +
        '<div class="sr" aria-live="polite"></div>' +
        '<p class="balao-texto" aria-hidden="true"></p>' +
        '<div class="opcoes"></div>' +
        '<span class="balao-seta" aria-hidden="true"></span>' +
      '</div>' +
      '<div class="personagem-caixa">' +
        '<button type="button" class="personagem" aria-label="Ver a dica do AlexBot" aria-expanded="false"><canvas role="img" aria-label="AlexBot, o apresentador do aplicativo, em desenho animado"></canvas></button>' +
        '<button type="button" class="apres-x" aria-label="Esconder o AlexBot"><svg class="ic peq" aria-hidden="true"><use href="#i-fechar"/></svg></button>' +
      '</div>' +
      '<p class="sem-imagem-aviso">O AlexBot ainda não tem imagem nesta versão de teste.</p>';
    document.body.appendChild(el);
    var p = {
      el: el, balao: el.querySelector('.balao'), vivo: el.querySelector('.sr'), texto: el.querySelector('.balao-texto'),
      opcoes: el.querySelector('.opcoes'), botaoPersonagem: el.querySelector('.personagem'), canvas: el.querySelector('canvas'),
      ctx: null, pronto: false, visivel: true, raf: 0, ultimo: -Infinity, estado: 'ocioso', timerDig: 0, timerRecolher: 0,
      no: null, aberto: false
    };
    p.ctx = p.canvas.getContext('2d');
    p.balao.querySelector('.balao-fechar').addEventListener('click', function () { fechar(p); });
    p.botaoPersonagem.addEventListener('click', function () { tocou(p); if (p.aberto) fechar(p); else abrirRaiz(p); });
    el.querySelector('.apres-x').addEventListener('click', function () { esconderTudo(); });
    return p;
  }

  /* ---------- imagem e desenho ---------- */
  var img = new Image();
  var imagemOk = false;
  img.onload = function () {
    imagemOk = true;
    dimensionar(personagem);
    atualizar(personagem);
  };
  img.onerror = function () { personagem.el.classList.add('sem-imagem'); };
  img.src = 'img/alexbot.webp';

  function dimensionar(p) {
    var d = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
    var larg = Math.round(92 * d);
    p.canvas.width = larg;
    p.canvas.height = Math.round((larg * PONTOS.altura) / PONTOS.largura);
  }
  function desenharPose(p, pose) {
    if (!imagemOk || !p.ctx) return;
    desenhar(p.ctx, img, pose, p.canvas.width / PONTOS.largura);
  }
  function ativo(p) { return imagemOk && p.visivel && !document.hidden && !reduzido() && !escondido; }
  function agendar(p) {
    if (p.raf || !ativo(p)) return;
    p.raf = requestAnimationFrame(function (t) {
      p.raf = 0;
      if (!ativo(p)) return;
      if (t - p.ultimo >= INTERVALO_QUADRO_MS) { p.ultimo = t; desenharPose(p, poseEm(t / 1000, p.estado)); }
      agendar(p);
    });
  }
  function parar(p) { if (p.raf) { cancelAnimationFrame(p.raf); p.raf = 0; } }
  /** Liga, pausa ou põe em pose parada, conforme a vista, a aba, o "reduzir" e o X. */
  function atualizar(p) {
    if (!p) return;
    if (escondido) { parar(p); return; }
    if (reduzido()) { parar(p); if (imagemOk) desenharPose(p, POSE_PARADA); return; }
    if (ativo(p)) agendar(p); else parar(p);
  }

  /* ---------- balão ---------- */
  function digitar(p, texto) {
    clearInterval(p.timerDig); p.timerDig = 0;
    p.vivo.textContent = texto;
    if (reduzido()) { p.texto.textContent = texto; p.estado = 'ocioso'; return; }
    var chars = Array.from(texto), i = 0;
    p.texto.textContent = ''; p.estado = 'falando';
    p.timerDig = setInterval(function () {
      i++;
      p.texto.textContent = chars.slice(0, i).join('');
      if (i >= chars.length) { clearInterval(p.timerDig); p.timerDig = 0; p.estado = 'ocioso'; }
    }, DIGITACAO_MS);
  }
  function tocou(p) {
    clearTimeout(p.timerRecolher);
    p.timerRecolher = setTimeout(function () { fechar(p); }, RECOLHER_MS);
  }
  function renderOpcoes(p, no) {
    p.opcoes.innerHTML = '';
    var lista = (no.opcoes || []).slice();
    if (no.pai) lista.push({ rotulo: 'Voltar', no: no.pai });
    lista.forEach(function (op) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'botao';
      b.textContent = op.rotulo;
      b.addEventListener('click', function () { escolher(p, op); });
      p.opcoes.appendChild(b);
    });
  }
  function mostrarNo(p, no) {
    p.no = no;
    digitar(p, no.fala);
    renderOpcoes(p, no);
  }
  function abrirRaiz(p) {
    var raiz = noRaiz(telaDaRota());
    if (!raiz) return;
    p.aberto = true;
    p.balao.hidden = false;
    p.botaoPersonagem.setAttribute('aria-expanded', 'true');
    mostrarNo(p, raiz);
    tocou(p);
  }
  function fechar(p) {
    p.aberto = false;
    p.balao.hidden = true;
    p.botaoPersonagem.setAttribute('aria-expanded', 'false');
    clearInterval(p.timerDig); p.timerDig = 0;
    clearTimeout(p.timerRecolher);
    p.estado = 'ocioso';
  }
  function escolher(p, op) {
    tocou(p);
    if (op.no) { var n = noPorId(op.no); if (n) mostrarNo(p, n); return; }
    if (op.hash) { location.hash = op.hash; return; }
    if (op.ancora) { var el = document.getElementById(op.ancora); if (el && el.scrollIntoView) el.scrollIntoView({ block: 'center' }); return; }
    if (op.aviso) {
      var atual = p.no || noRaiz(telaDaRota());
      mostrarNo(p, { id: 'aviso', pai: atual && atual.id, fala: op.aviso, opcoes: [] });
    }
  }

  /* ---------- trocas de tela e de estado ---------- */
  function aoMudarRota() {
    rotaAtual = telaDaRota();
    if (!rotaAtual) { fechar(personagem); return; }
    var chave = rotaAtual.tela + (rotaAtual.ferr ? ':' + rotaAtual.ferr : '');
    var primeira = !vistas[chave];
    vistas[chave] = true;
    fechar(personagem);
    // Só abre sozinho na primeira vez de cada tela (nunca no leitor). Depois, abre pelo toque.
    if (primeira && rotaAtual.tela !== 'leitor' && !escondido) abrirRaiz(personagem);
  }
  function esconderTudo() {
    escondido = true;
    fechar(personagem);
    document.body.classList.add('apres-oculto');
    atualizar(personagem);
  }
  function mostrarDeNovo() {
    escondido = false;
    document.body.classList.remove('apres-oculto');
    atualizar(personagem);
    abrirRaiz(personagem);
  }

  /* ---------- inicialização ---------- */
  personagem = criar();
  dimensionar(personagem);
  aoMudarRota();
  window.addEventListener('hashchange', aoMudarRota);
  document.addEventListener('visibilitychange', function () { atualizar(personagem); });
  document.addEventListener('pdfpc-reduz', function () { atualizar(personagem); });
  if (midiaReduz && midiaReduz.addEventListener) midiaReduz.addEventListener('change', function () { atualizar(personagem); });
  if (typeof IntersectionObserver === 'function') {
    var olho = new IntersectionObserver(function (entradas) {
      personagem.visivel = entradas[entradas.length - 1].isIntersecting;
      atualizar(personagem);
    });
    olho.observe(personagem.canvas);
  }
  // entrada na barra lateral: traz o AlexBot de volta (ou abre a explicação da página)
  var entrada = document.getElementById('entrada-apres');
  if (entrada) entrada.addEventListener('click', function () {
    if (escondido) { mostrarDeNovo(); return; }
    if (personagem.aberto) fechar(personagem); else abrirRaiz(personagem);
  });

  /* Ponto de entrada para o widget da área de trabalho (depois): fala um texto e mostra opções. Sem voz nesta versão. */
  window.AlexBot = {
    dica: function (texto, opcoes) {
      escondido = false;
      document.body.classList.remove('apres-oculto');
      personagem.aberto = true;
      personagem.balao.hidden = false;
      personagem.botaoPersonagem.setAttribute('aria-expanded', 'true');
      mostrarNo(personagem, { id: 'dica', pai: null, fala: texto, opcoes: opcoes || [] });
      tocou(personagem);
    },
    fechar: function () { fechar(personagem); }
  };
})();
