/* PDF PC, protótipo de desktop (Íris). Só mostra o visual.
   Nenhum arquivo é lido, nada é salvo e nada sai do PC. Sem rede: nenhuma requisição é feita por aqui.
   Script clássico (sem módulo), para abrir tanto pelo Vite quanto por duplo clique. */
(function () {
  'use strict';

  var TOTAL_PAGINAS = 12;
  var ZOOM_MIN = 0.5, ZOOM_MAX = 2.5, ZOOM_PASSO = 0.25;
  var FERRAMENTAS = {
    organizar: ['Organizar páginas', 'Gira, apaga, move e extrai páginas do PDF'],
    dividir: ['Dividir PDF', 'Por intervalo de páginas'],
    juntar: ['Juntar PDFs', 'Une vários arquivos em um só'],
    comprimir: ['Comprimir PDF', 'Deixa o arquivo menor'],
    proteger: ['Proteger com senha', 'Criptografa o PDF com AES-256'],
    imagens: ['Imagens para PDF', 'Monta um PDF com imagens do seu PC']
  };
  var ROTAS = { inicio: 'Início', documentos: 'Documentos', favoritos: 'Favoritos', ver: 'Visualizador', ferramentas: 'Ferramentas', ferramenta: 'Ferramenta', config: 'Configurações', boasvindas: 'Boas-vindas' };
  var ATALHOS_ROTA = { '1': 'inicio', '2': 'documentos', '3': 'favoritos', '4': 'ferramentas' };

  var estado = { pagina: 3, zoom: 1, sobre: null, tela: 'inicio' };
  var $ = function (sel, raiz) { return (raiz || document).querySelector(sel); };
  var $$ = function (sel, raiz) { return Array.prototype.slice.call((raiz || document).querySelectorAll(sel)); };

  /* ---------- Aviso (texto para leitores de tela) ---------- */
  var avisoTimer = null;
  function aviso(texto) {
    var el = $('#aviso');
    el.textContent = texto;
    el.hidden = false;
    clearTimeout(avisoTimer);
    avisoTimer = setTimeout(function () { el.hidden = true; }, 3200);
  }

  /* ---------- Rotas (hash) ---------- */
  function telaDaRota() {
    var h = (location.hash || '#/inicio').replace(/^#\/?/, '');
    var partes = h.split('/');
    var nome = partes[0] || 'inicio';
    if (nome === 'ferramenta') return { tela: 'ferramenta', ferr: partes[1] || 'organizar' };
    if (nome === 'ferramentas') return { tela: 'ferramentas' };
    if (nome === 'boas-vindas') return { tela: 'boasvindas' };
    if (ROTAS[nome]) return { tela: nome };
    return { tela: 'inicio' };
  }

  function mostrarTela() {
    var r = telaDaRota();
    estado.tela = r.tela;
    $$('.tela').forEach(function (s) { s.hidden = s.getAttribute('data-tela') !== (r.tela === 'ferramenta' ? 'ferramenta' : r.tela); });
    $$('.item').forEach(function (a) {
      var on = a.getAttribute('data-rota') === r.tela || (r.tela === 'ferramenta' && a.getAttribute('data-rota') === 'ferramentas');
      if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    if (r.tela === 'ferramenta') preencherFerramenta(r.ferr);
    var nomeTela = ROTAS[r.tela] || 'PDF PC';
    document.title = nomeTela + ' · PDF PC';
    fecharMenu();
  }

  function preencherFerramenta(id) {
    var f = FERRAMENTAS[id] || FERRAMENTAS.organizar;
    $('#t-tool').textContent = f[0];
    $('#tool-nome-mig').textContent = f[0];
    $('#tool-desc').textContent = f[1] + '. Exemplo visual: nenhum arquivo é alterado.';
    var res = $('[data-tela="ferramenta"] .resultado');
    res.textContent = 'Pronto quando você começar.';
    definirBarra($('[data-tela="ferramenta"] .barra-progresso'), 0);
  }

  /* ---------- Barras de progresso (largura por data-valor, via CSSOM) ---------- */
  function definirBarra(barra, valor) {
    barra.setAttribute('aria-valuenow', String(valor));
    barra.firstElementChild.style.width = valor + '%';
  }
  function iniciarBarras() {
    $$('.barra-progresso > span[data-valor]').forEach(function (s) {
      var v = Number(s.getAttribute('data-valor'));
      definirBarra(s.parentElement, v);
    });
  }

  /* ---------- Documentos: favoritos, busca, abrir, menu de contexto ---------- */
  function alternarEstrela(botao) {
    var on = botao.getAttribute('aria-pressed') !== 'true';
    botao.setAttribute('aria-pressed', on ? 'true' : 'false');
    return on;
  }
  function filtrarDocs(termo) {
    var t = termo.trim().toLowerCase();
    $$('#linhas-docs tr').forEach(function (tr) {
      tr.hidden = t !== '' && tr.getAttribute('data-doc').toLowerCase().indexOf(t) === -1;
    });
  }

  var menu = $('.menu-ctx');
  var linhaMenu = null;
  function abrirMenu(x, y, linha) {
    linhaMenu = linha;
    menu.hidden = false;
    var w = menu.offsetWidth, h = menu.offsetHeight;
    menu.style.left = Math.max(8, Math.min(x, window.innerWidth - w - 8)) + 'px';
    menu.style.top = Math.max(8, Math.min(y, window.innerHeight - h - 8)) + 'px';
    var primeiro = $('button:not([disabled])', menu);
    if (primeiro) primeiro.focus();
  }
  function fecharMenu() {
    if (!menu || menu.hidden) return;
    menu.hidden = true;
    if (linhaMenu) linhaMenu.focus();
    linhaMenu = null;
  }

  /* ---------- Visualizador ---------- */
  function montarMiniaturas() {
    var lista = $('#lista-min');
    var html = '';
    for (var n = 1; n <= TOTAL_PAGINAS; n++) {
      html += '<li><button type="button" data-pag="' + n + '" aria-label="Página ' + n + '">' +
        '<span class="mini-folha" aria-hidden="true"><i></i><i class="c"></i><i></i><i></i><i class="c"></i><i></i></span>' +
        '<span>' + n + '</span></button></li>';
    }
    lista.innerHTML = html;
  }
  function irPagina(n) {
    n = Math.max(1, Math.min(TOTAL_PAGINAS, n));
    estado.pagina = n;
    $('#pag-atual').value = String(n);
    $('#pag-status').textContent = String(n);
    $('#pagina').setAttribute('aria-label', 'Página ' + n + ' de ' + TOTAL_PAGINAS + ', texto de exemplo');
    $$('#lista-min button').forEach(function (b) {
      if (Number(b.getAttribute('data-pag')) === n) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    var ativo = $('#lista-min button[aria-current="page"]');
    if (ativo && ativo.scrollIntoView) ativo.scrollIntoView({ block: 'nearest' });
  }
  function definirZoom(z) {
    estado.zoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, Math.round(z * 100) / 100));
    document.documentElement.style.setProperty('--zoom', String(estado.zoom));
    $('#valor-zoom').textContent = Math.round(estado.zoom * 100) + '%';
  }
  function alternarPainel() {
    var painel = $('#painel-dir');
    var mostrar = painel.hidden;
    painel.hidden = !mostrar;
    $('#corpo-ver').classList.toggle('sem-painel', !mostrar);
    $('[data-painel-alternar]').setAttribute('aria-expanded', mostrar ? 'true' : 'false');
  }
  function trocarAba(aba) {
    $$('.aba').forEach(function (a) {
      var on = a === aba;
      a.setAttribute('aria-selected', on ? 'true' : 'false');
      a.tabIndex = on ? 0 : -1;
    });
  }
  function proximaAba() {
    var abas = $$('.aba');
    var i = abas.indexOf(document.querySelector('.aba[aria-selected="true"]'));
    var prox = abas[(i + 1) % abas.length];
    trocarAba(prox);
    prox.focus();
  }

  /* Divisor das miniaturas: arrastar com o mouse ou setas com o teclado. */
  var divisor = $('#divisor');
  var corpo = $('#corpo-ver');
  function ajustarLargura(px) {
    px = Math.max(160, Math.min(420, Math.round(px)));
    corpo.style.setProperty('--w-min', px + 'px');
    divisor.setAttribute('aria-valuenow', String(px));
  }
  divisor.addEventListener('pointerdown', function (e) {
    divisor.setPointerCapture(e.pointerId);
    var x0 = e.clientX, w0 = divisor.previousElementSibling.getBoundingClientRect().width;
    function mover(ev) { ajustarLargura(w0 + (ev.clientX - x0)); }
    function soltar() { divisor.removeEventListener('pointermove', mover); divisor.removeEventListener('pointerup', soltar); }
    divisor.addEventListener('pointermove', mover);
    divisor.addEventListener('pointerup', soltar);
  });

  /* ---------- Ações gerais (Ctrl+O, abrir, voz, etc.) ---------- */
  function acaoAbrir() {
    aviso('Protótipo: a caixa de abrir arquivos não é mostrada. Nenhum PDF é lido.');
  }

  /* ---------- Arrastar e soltar (só visual) ---------- */
  var overlay = $('#soltar-global');
  var contaArrasto = 0;
  function temArquivos(e) {
    return e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') !== -1;
  }
  document.addEventListener('dragenter', function (e) {
    if (!temArquivos(e)) return;
    e.preventDefault();
    contaArrasto++;
    overlay.hidden = false;
  });
  document.addEventListener('dragover', function (e) {
    if (!temArquivos(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'none';
  });
  document.addEventListener('dragleave', function () {
    contaArrasto = Math.max(0, contaArrasto - 1);
    if (contaArrasto === 0) overlay.hidden = true;
  });
  document.addEventListener('drop', function (e) {
    e.preventDefault();
    contaArrasto = 0;
    overlay.hidden = true;
    aviso('Protótipo: o arquivo não foi lido. Nada foi aberto.');
  });

  /* ---------- Cliques ---------- */
  document.addEventListener('click', function (e) {
    var t = e.target;
    var btn = t.closest('button, a, input');

    if (t.closest('.menu-ctx') && btn && btn.hasAttribute('data-ctx')) {
      var acao = btn.getAttribute('data-ctx');
      var linha = linhaMenu;
      fecharMenu();
      if (acao === 'abrir') location.hash = '#/ver';
      if (acao === 'favoritar' && linha) alternarEstrela(linha.querySelector('.estrela'));
      if (acao === 'remover') aviso('Protótipo: a lista de exemplo não muda.');
      return;
    }
    if (!t.closest('.menu-ctx')) fecharMenu();

    if (!btn) return;
    if (btn.hasAttribute('data-acao')) {
      var a = btn.getAttribute('data-acao');
      if (a === 'abrir') acaoAbrir();
      if (a === 'buscar') aviso('Protótipo: a busca no documento não está ligada.');
      if (a === 'voz') aviso('Protótipo: a leitura em voz alta não está ligada.');
      if (a === 'comecar') {
        var barra = $('[data-tela="ferramenta"] .barra-progresso');
        definirBarra(barra, 100);
        $('[data-tela="ferramenta"] .resultado').textContent = 'Simulação concluída. Nenhum arquivo foi processado.';
      }
      return;
    }
    if (btn.hasAttribute('data-zoom')) {
      var dz = Number(btn.getAttribute('data-zoom'));
      if (dz === 0) definirZoom(1); else definirZoom(estado.zoom + dz * ZOOM_PASSO);
      return;
    }
    if (btn.hasAttribute('data-pagina')) { irPagina(estado.pagina + Number(btn.getAttribute('data-pagina'))); return; }
    if (btn.hasAttribute('data-pag')) { irPagina(Number(btn.getAttribute('data-pag'))); return; }
    if (btn.hasAttribute('data-painel-alternar')) { alternarPainel(); return; }
    if (btn.classList.contains('estrela')) { alternarEstrela(btn); return; }
    if (t.closest('.fechar')) {
      aviso('Protótipo: as abas ficam abertas. Ctrl+W não fecha de verdade aqui.'); return;
    }
    if (btn.classList.contains('aba')) { trocarAba(btn); return; }
    if (btn.classList.contains('aba-nova')) { acaoAbrir(); return; }
    if (btn.classList.contains('chip') && btn.parentElement) {
      $$('.chip', btn.parentElement).forEach(function (c) { c.setAttribute('aria-pressed', c === btn ? 'true' : 'false'); });
      return;
    }
  });

  /* Clique no nome de um documento na lista: abre o visualizador (só a tela). */
  document.addEventListener('dblclick', function (e) {
    var tr = e.target.closest('#linhas-docs tr');
    if (tr) location.hash = '#/ver';
  });

  /* ---------- Teclado ---------- */
  document.addEventListener('keydown', function (e) {
    var ctrl = e.ctrlKey || e.metaKey;
    var dentroDeCampo = /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement && document.activeElement.tagName || '');

    if (e.key === 'Escape') {
      if (!menu.hidden) { fecharMenu(); e.preventDefault(); return; }
      if (!overlay.hidden) { overlay.hidden = true; contaArrasto = 0; return; }
      return;
    }

    if (e.altKey && ATALHOS_ROTA[e.key]) { location.hash = '#/' + ATALHOS_ROTA[e.key]; e.preventDefault(); return; }

    if (ctrl && (e.key === 'o' || e.key === 'O')) { e.preventDefault(); acaoAbrir(); return; }
    if (ctrl && (e.key === 'w' || e.key === 'W')) { e.preventDefault(); aviso('Protótipo: as abas ficam abertas. Ctrl+W não fecha de verdade aqui.'); return; }
    if (ctrl && e.key === 'Tab') { e.preventDefault(); proximaAba(); return; }
    if (ctrl && e.key === ',') { e.preventDefault(); location.hash = '#/config'; return; }
    if (ctrl && (e.key === 'f' || e.key === 'F')) {
      e.preventDefault();
      if (estado.tela === 'documentos') { $('#busca').focus(); }
      else if (estado.tela === 'ver') { aviso('Protótipo: a busca no documento não está ligada.'); }
      else { location.hash = '#/documentos'; setTimeout(function () { $('#busca').focus(); }, 0); }
      return;
    }
    if (ctrl && e.shiftKey && (e.key === 'P' || e.key === 'p')) { e.preventDefault(); alternarPainel(); return; }

    if (ctrl && (e.key === '=' || e.key === '+')) { if (estado.tela === 'ver') { e.preventDefault(); definirZoom(estado.zoom + ZOOM_PASSO); } return; }
    if (ctrl && e.key === '-') { if (estado.tela === 'ver') { e.preventDefault(); definirZoom(estado.zoom - ZOOM_PASSO); } return; }
    if (ctrl && e.key === '0') { if (estado.tela === 'ver') { e.preventDefault(); definirZoom(1); } return; }

    if (estado.tela === 'ver' && !dentroDeCampo) {
      if (e.key === 'PageDown') { e.preventDefault(); irPagina(estado.pagina + 1); return; }
      if (e.key === 'PageUp') { e.preventDefault(); irPagina(estado.pagina - 1); return; }
    }

    /* Menu de contexto pelo teclado: tecla de menu ou Shift+F10 sobre uma linha. */
    var tr = document.activeElement && document.activeElement.closest && document.activeElement.closest('#linhas-docs tr');
    if (tr && (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10'))) {
      e.preventDefault();
      var r = tr.getBoundingClientRect();
      abrirMenu(r.left + 40, r.bottom, tr);
      return;
    }
    if (tr && e.key === 'Enter' && !dentroDeCampo) { e.preventDefault(); location.hash = '#/ver'; return; }

    /* Setas no menu de contexto. */
    if (!menu.hidden && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      var itens = $$('button:not([disabled])', menu);
      var i = itens.indexOf(document.activeElement);
      var prox = e.key === 'ArrowDown' ? (i + 1) % itens.length : (i - 1 + itens.length) % itens.length;
      itens[prox].focus(); e.preventDefault(); return;
    }

    /* Setas no divisor das miniaturas. */
    if (document.activeElement === divisor && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      ajustarLargura(Number(divisor.getAttribute('aria-valuenow')) + (e.key === 'ArrowRight' ? 16 : -16));
    }
  });

  /* Busca da lista de documentos. */
  document.addEventListener('input', function (e) {
    if (e.target.matches('[data-busca]')) filtrarDocs(e.target.value);
  });

  /* Mudança de página pelo campo numérico. */
  document.addEventListener('change', function (e) {
    var t = e.target;
    if (t.id === 'pag-atual') irPagina(Number(t.value) || 1);
    if (t.id === 'ordenar') aviso('Protótipo: a lista não é reordenada de verdade.');
    if (t.matches('[data-escala]')) document.documentElement.style.zoom = t.value;
    if (t.matches('[data-reduz]')) {
      document.documentElement.setAttribute('data-reduzir-animacoes', t.checked ? '1' : '0');
      document.dispatchEvent(new Event('pdfpc-reduz'));   // o orbe e o AlexBot reagem
    }
  });

  /* Menu de contexto na lista (botão direito). */
  document.addEventListener('contextmenu', function (e) {
    var tr = e.target.closest('#linhas-docs tr');
    if (!tr) return;
    e.preventDefault();
    abrirMenu(e.clientX, e.clientY, tr);
  });

  /* ---------- Início ---------- */
  window.addEventListener('hashchange', mostrarTela);
  function iniciar() {
    montarMiniaturas();
    iniciarBarras();
    irPagina(estado.pagina);
    definirZoom(1);
    ajustarLargura(240);
    var reduz = false; /* protótipo: só o interruptor reduz; o sistema não */
    $('#reduz').checked = reduz;
    document.documentElement.setAttribute('data-reduzir-animacoes', reduz ? '1' : '0');
    trocarAba($('.aba'));
    mostrarTela();
  }
  /* O script é "defer": o DOM já está pronto quando ele roda. */
  iniciar();
})();
