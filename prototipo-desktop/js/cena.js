/* ORBE do protótipo (cena 3D em CSS). Porta de base-android/src/ui/cena/Cena3D.tsx e geometria.ts (variante "alta").
   Números da geometria copiados de geometria.ts. Sem canvas, sem biblioteca.
   JS só para: montar os elementos, escrever as variáveis de pose, paralaxe por ponteiro (laço só enquanto se move)
   e pausar fora da vista ou com a aba oculta. Nada de loop de quadro parado. */
(function () {
  'use strict';

  /* ---------- geometria (de geometria.ts) ---------- */
  var ORBITAS = [
    { id: 1, diametro: 246, inclinacao: [['X', 74], ['Y', -10]], anguloParado: 35, sentido: 1 },
    { id: 2, diametro: 266, inclinacao: [['Z', -38], ['X', 77]], anguloParado: 200, sentido: -1 },
    { id: 3, diametro: 202, inclinacao: [['Z', 52], ['X', 68]], anguloParado: 300, sentido: 1 }
  ];
  var PARALAXE = { graus: 13, suave: 0.14, repouso: 0.002, tetoQuadroMs: 64 };

  function rotacoesCss(rs) {
    return rs.map(function (r) { return 'rotate' + r[0] + '(' + (r[1] === 0 ? 0 : r[1]) + 'deg)'; }).join(' ');
  }
  function inverterRotacoes(rs) {
    return rs.slice().reverse().map(function (r) { return [r[0], r[1] === 0 ? 0 : -r[1]]; });
  }
  function limitar(v, min, max) { return Math.min(max, Math.max(min, v)); }

  /** Reduzir movimento: o do sistema OU o interruptor do app (atributo no <html>). Igual ao CSS da cena. */
  var midiaReduz = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  function reduzido() {
    return document.documentElement.getAttribute('data-reduzir-animacoes') === '1';
  }

  var cenas = [];

  /** Monta a cena dentro de `caixa` (a caixa é o que a contém; a cena se centra nela). */
  function montar(caixa, rotulo) {
    var raiz = document.createElement('div');
    raiz.className = 'cena3d';
    raiz.setAttribute('aria-hidden', 'true');
    raiz.innerHTML =
      '<div class="cena3d__palco">' +
      '<svg class="cena3d__c cena3d__instr cena3d__instr--fundo" viewBox="0 0 306 306" focusable="false">' +
      '<circle class="cena3d__fio" cx="153" cy="153" r="151"/><circle class="cena3d__tracos" cx="153" cy="153" r="143"/>' +
      '<circle class="cena3d__arco" cx="153" cy="153" r="133" stroke-dasharray="150 90 46 130 200 220"/>' +
      '<circle class="cena3d__arco cena3d__arco--fino" cx="153" cy="153" r="126" stroke-dasharray="60 40 220 472"/>' +
      '<path class="cena3d__marca" d="M153 0v12M153 294v12M0 153h12M294 153h12"/></svg>' +
      '<svg class="cena3d__c cena3d__instr cena3d__instr--meio" viewBox="0 0 214 214" focusable="false">' +
      '<circle class="cena3d__agua" cx="107" cy="107" r="105"/><circle class="cena3d__fio" cx="107" cy="107" r="96"/>' +
      '<circle class="cena3d__arco cena3d__arco--fino" cx="107" cy="107" r="96" stroke-dasharray="70 232 40 262"/></svg>' +
      '<div class="cena3d__c cena3d__chao"></div>' +
      '<div class="cena3d__c cena3d__halo"></div>' +
      '<div class="cena3d__c cena3d__globo"><div class="cena3d__eixo">' +
      '<i class="cena3d__m"></i><i class="cena3d__m"></i><i class="cena3d__m"></i><i class="cena3d__m"></i>' +
      '<i class="cena3d__p cena3d__p--1"></i><i class="cena3d__p cena3d__p--2"></i><i class="cena3d__p cena3d__p--3"></i>' +
      '</div></div>' +
      '<div class="cena3d__c cena3d__nucleo"><div class="cena3d__corpo"><span class="cena3d__brasa"></span><span class="cena3d__brilho"></span></div></div>' +
      '</div>';

    var palco = raiz.querySelector('.cena3d__palco');
    /* órbitas: o palco é o primeiro filho; as órbitas entram antes do globo, na ordem do componente */
    var globo = raiz.querySelector('.cena3d__globo');
    ORBITAS.forEach(function (o) {
      var orb = document.createElement('div');
      orb.className = 'cena3d__c cena3d__orbita cena3d__o' + o.id;
      orb.style.setProperty('--d', o.diametro + 'px');
      orb.style.setProperty('--tilt', rotacoesCss(o.inclinacao));
      orb.style.setProperty('--inv', rotacoesCss(inverterRotacoes(o.inclinacao)));
      orb.style.setProperty('--a0', o.anguloParado + 'deg');
      orb.style.setProperty('--s', String(o.sentido));
      orb.innerHTML = '<div class="cena3d__trilho"></div><div class="cena3d__acorda"><div class="cena3d__giro"><div class="cena3d__sat"><div class="cena3d__contra"><i></i></div></div></div></div>';
      palco.insertBefore(orb, globo);
    });
    /* diâmetros fixos das peças do palco (variáveis --d, como no CSS) */
    raiz.querySelector('.cena3d__instr--fundo').style.setProperty('--d', '306px');
    raiz.querySelector('.cena3d__instr--meio').style.setProperty('--d', '214px');
    raiz.querySelector('.cena3d__chao').style.setProperty('--d', '350px');
    raiz.querySelector('.cena3d__halo').style.setProperty('--d', '250px');
    raiz.querySelector('.cena3d__globo').style.setProperty('--d', '158px');
    raiz.querySelector('.cena3d__nucleo').style.setProperty('--d', '138px');
    raiz.querySelector('.cena3d__p--1').style.setProperty('--dp', '158px');
    raiz.querySelector('.cena3d__p--2').style.setProperty('--dp', '118px');
    raiz.querySelector('.cena3d__p--3').style.setProperty('--dp', '118px');
    raiz.style.setProperty('--p', '1');

    /* a caixa de fora tem a altura; a cena ocupa a caixa e o palco se centra nela */
    caixa.appendChild(raiz);
    var st = { el: raiz, alvo: { x: 0, y: 0 }, pos: { x: 0, y: 0 }, quadro: 0, antes: 0, visivel: true };
    cenas.push(st);
    ligarParalaxe(st, caixa);
    aplicarEstado(st);
    return st;
  }

  /* ---------- paralaxe (igual ao componente: laço só enquanto a pose se move) ---------- */
  function escrever(st) {
    var p = st.pos;
    st.el.style.setProperty('--px', (-p.y * PARALAXE.graus || 0).toFixed(2) + 'deg');
    st.el.style.setProperty('--py', (p.x * PARALAXE.graus || 0).toFixed(2) + 'deg');
    st.el.style.setProperty('--nx', p.x.toFixed(3));
    st.el.style.setProperty('--ny', p.y.toFixed(3));
  }
  function pedirQuadro(st) {
    if (st.quadro) return;
    st.antes = performance.now();
    st.quadro = requestAnimationFrame(function laco(t) {
      var dt = limitar(t - st.antes, 0, PARALAXE.tetoQuadroMs) / 16;
      st.antes = t;
      var f = 1 - Math.pow(1 - PARALAXE.suave, dt);
      var x = st.pos.x + (st.alvo.x - st.pos.x) * f, y = st.pos.y + (st.alvo.y - st.pos.y) * f;
      var parado = Math.abs(st.alvo.x - x) + Math.abs(st.alvo.y - y) <= PARALAXE.repouso;
      st.pos = parado ? { x: st.alvo.x, y: st.alvo.y } : { x: x, y: y };
      escrever(st);
      st.quadro = parado ? 0 : requestAnimationFrame(laco);
    });
  }
  function zerar(st) {
    if (st.quadro) { cancelAnimationFrame(st.quadro); st.quadro = 0; }
    st.alvo = { x: 0, y: 0 }; st.pos = { x: 0, y: 0 };
    escrever(st);
  }
  function ligarParalaxe(st, caixa) {
    caixa.addEventListener('pointermove', function (ev) {
      if (reduzido() || !st.visivel) return;
      var r = caixa.getBoundingClientRect();
      if (!(r.width > 0 && r.height > 0)) return;
      st.alvo = {
        x: limitar(((ev.clientX - r.left) / r.width) * 2 - 1, -1, 1),
        y: limitar(((ev.clientY - r.top) / r.height) * 2 - 1, -1, 1)
      };
      pedirQuadro(st);
    });
    caixa.addEventListener('pointerleave', function () { st.alvo = { x: 0, y: 0 }; pedirQuadro(st); });
  }

  /* ---------- estado: pausa (fora da vista / aba oculta) e reduzir ---------- */
  function aplicarEstado(st) {
    var pausada = !st.visivel || document.hidden;
    st.el.classList.toggle('cena3d--pausada', pausada);
    var parada = reduzido();
    st.el.classList.toggle('cena3d--parada', parada);
    if (parada || pausada) zerar(st);
  }
  function aplicarTodas() { cenas.forEach(aplicarEstado); }

  if (typeof IntersectionObserver === 'function') {
    var olho = new IntersectionObserver(function (entradas) {
      entradas.forEach(function (e) {
        var st = cenas.filter(function (c) { return c.el === e.target; })[0];
        if (st) { st.visivel = e.isIntersecting; aplicarEstado(st); }
      });
    });
    window.__cenaOlho = olho;
  }
  document.addEventListener('visibilitychange', aplicarTodas);
  if (midiaReduz && midiaReduz.addEventListener) midiaReduz.addEventListener('change', aplicarTodas);
  /* o interruptor de Configurações muda o atributo no <html>; app.js dispara o evento "pdfpc-reduz" nesse caso */
  document.addEventListener('pdfpc-reduz', aplicarTodas);

  /* API para o AlexBot e para as telas: montar a cena numa caixa e observar a vista dela. */
  window.PDFPC_Orbe = {
    montar: function (caixa) {
      var st = montar(caixa);
      if (window.__cenaOlho) window.__cenaOlho.observe(st.el);
      return st.el;
    }
  };

  /* monta o orbe do Início (a caixa #orbe-inicio existe no HTML) */
  var caixaInicio = document.getElementById('orbe-inicio');
  if (caixaInicio) window.PDFPC_Orbe.montar(caixaInicio);
})();
