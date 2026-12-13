/**
 * D29 / D36(b) / D38: saneamento único de TODA saída do app (editar, organizar, dividir, juntar, comprimir,
 * proteger, editar PDF cifrado). Dono: WP4 (Tito).
 *
 * O app nunca executa nada do PDF, mas quem abrir o arquivo salvo em outro leitor poderia. Então, antes de gravar:
 * - remove /AA (ações automáticas) de qualquer dicionário: catálogo, páginas, anotações, links e campos;
 * - remove a árvore de nomes /JavaScript (e qualquer chave /JavaScript) e toda chave /JS;
 * - corta as referências a ações ativas (/S /JavaScript, /SubmitForm, /ImportData, /Launch) em /OpenAction, /A e
 *   nas cadeias /Next (ação legítima, como GoTo ou URI, fica; só o elo ativo sai);
 * - esvazia, no lugar, todo dicionário de ação ativa que sobrar (inclusive solto ou aninhado), para nenhum caminho
 *   esquecido levar a ele.
 * Fica: GoTo/GoToR, URI, Named, links internos, sumário, campos, notas e XFA (removê-lo quebra formulários, D36 b).
 * Os nomes são comparados decodificados (#xx), como os leitores fazem, e o /S é resolvido quando é uma referência
 * indireta (A-03: `/S 9 0 R` → `/Launch` é seguido pelos leitores, então conta como ativo).
 * Também sai GoToE (abre um PDF anexo, que não passa por este saneamento), RichMediaExecute e Rendition.
 * G53: toda saída leva Producer "leitorpdf" (sem "pdf-lib (URL)" nem nada do PC); ver neutralProducer.
 * A-08: objeto que o pdf-lib não consegue ler (PDFInvalidObject) é regravado byte a byte, e o pdf.js pode lê-lo
 * (ex.: `<< /S /JavaScript /JS (...) ] >>`, com um `]` solto). Ele vira null quando os seus bytes têm sinal de
 * ação ativa (ver invalidIsActive); o que não tem sinal fica como veio, para não estragar PDFs legítimos com lixo
 * inofensivo (uma fonte ou imagem com um erro de sintaxe no dicionário, que o pdf.js ainda desenha).
 * A-12: o NUL (0x00) e os outros espaços em branco do PDF terminam o nome, como no pdf.js (`/JS\x00(...)`).
 * CV6: objeto ilegível que deixa string, string hex, dicionário ou lista aberta também vira null (o pdf.js o leria
 * atravessando o objeto seguinte).
 */
import { PDFArray, PDFDict, PDFInvalidObject, PDFName, PDFNull, PDFRef, PDFStream } from '@cantoo/pdf-lib';
import type { PDFDocument, PDFObject } from '@cantoo/pdf-lib';

/** Tipos de ação que rodam código ou mandam/puxam dados quando o PDF é aberto. */
const ACTIVE = new Set(['JavaScript', 'SubmitForm', 'ImportData', 'Launch', 'GoToE', 'RichMediaExecute', 'Rendition']);
/** Chaves removidas onde aparecerem. */
const DROP_KEYS = new Set(['AA', 'JS', 'JavaScript']);
/** Chaves que apontam para uma ação (ou lista de ações, no /Next). */
const ACTION_KEYS = new Set(['A', 'OpenAction', 'Next', 'PA']);

/** Nomes que, dentro de um objeto ilegível, bastam para tratá-lo como ação ativa (A-08). */
const INVALID_MARKERS = new Set([...ACTIVE, ...DROP_KEYS]);
/**
 * A-12: espaço em branco do PDF (ISO 32000, 7.2.2), como o pdf.js e o pdf-lib leem: NUL, tab, LF, FF, CR e espaço.
 * O `\s` do JavaScript não inclui o NUL (0x00), e o pdf.js termina o nome nele: `/JavaScript\x00` é `/JavaScript`.
 */
const WS = '\\x00\\t\\n\\f\\r ';
/** Espaço em branco do PDF nas pontas de um nome decodificado (`/JS#00`, `/J#53#20`): tirado só para comparar. */
const PONTAS_RE = new RegExp(`^[${WS}]+|[${WS}]+$`, 'g');
const decodeHex = (s: string) => s.replace(/#([0-9a-fA-F]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
/**
 * Nome decodificado como os leitores fazem. O pdf-lib só decodifica #XX em maiúsculas (`#4a` fica literal), e o
 * pdf.js aceita as duas formas: então o que sobrar de #xx é decodificado aqui (CV3: `/#4aava#53cript`).
 * A-12: espaço em branco do PDF vindo de #xx nas pontas (`/J#53#00`, `/Launch#20`) é tirado só para comparar: o pdf.js
 * não o tira (o nome fica inerte), mas tratar como ativo é o lado seguro.
 */
const decodeName = (n: PDFName) => decodeHex(n.decodeText()).replace(PONTAS_RE, '');
const nameOf = (o: PDFObject | undefined) => (o instanceof PDFName ? decodeName(o) : undefined);

/** 1 = espaço em branco do PDF (00 09 0A 0C 0D 20); 2 = delimitador: ( ) < > [ ] { } / %. Igual ao pdf.js. */
const ESPECIAL = new Uint8Array(256);
for (const c of [0x00, 0x09, 0x0a, 0x0c, 0x0d, 0x20]) ESPECIAL[c] = 1;
for (const c of '()<>[]{}/%') ESPECIAL[c.charCodeAt(0)] = 2;
const MAX_NOME = 256; // os marcadores são curtos; nome maior só é pulado (até o fim dele)

/**
 * A-08 / A-12: estes bytes crus têm sinal de ação ativa? Lê os nomes como o pdf.js: o nome termina em qualquer espaço
 * em branco do PDF (inclusive o NUL) ou delimitador, #xx é decodificado (maiúsculas ou minúsculas) e o resultado é
 * comparado também sem o espaço em branco das pontas. Sinal = um nome de ação ativa ou de chave removida
 * (/JavaScript, /Launch, /JS, /AA...) ou um /S seguido de referência indireta (`/S 9 0 R`, A-03), com qualquer espaço
 * em branco ou comentário entre as partes. Nomes dentro de strings e comentários também contam: na dúvida, é ativo.
 * Varre byte a byte, sem montar string (serve também para o arquivo inteiro, no comprimir).
 */
export function bytesHaveActiveSignal(b: Uint8Array): boolean {
  const n = b.length;
  /** Pula espaço em branco e comentários a partir de i. */
  const pular = (i: number) => {
    for (;;) {
      while (i < n && ESPECIAL[b[i]] === 1) i++;
      if (i < n && b[i] === 0x25) { while (i < n && b[i] !== 0x0a && b[i] !== 0x0d) i++; continue; }
      return i;
    }
  };
  const digitos = (i: number) => { const j = i; while (i < n && b[i] >= 0x30 && b[i] <= 0x39) i++; return i > j ? i : -1; };
  /** Depois do /S: `<num> <num> R`? */
  const ehRef = (i: number) => {
    let j = digitos(pular(i)); if (j < 0) return false;
    const k = pular(j); if (k === j) return false;
    j = digitos(k); if (j < 0) return false;
    const r = pular(j); return r > j && r < n && b[r] === 0x52; // 'R'
  };
  for (let i = 0; i < n; i++) {
    if (b[i] !== 0x2f) continue;
    let j = i + 1;
    while (j < n && !ESPECIAL[b[j]]) j++;
    if (j - i - 1 <= MAX_NOME) {
      let cru = '';
      for (let k = i + 1; k < j; k++) cru += String.fromCharCode(b[k]);
      const nome = decodeHex(cru);
      const limpo = nome.replace(PONTAS_RE, '');
      if (INVALID_MARKERS.has(nome) || INVALID_MARKERS.has(limpo)) return true;
      if (limpo === 'S' && ehRef(j)) return true;
    }
    i = j - 1; // o delimitador em j (inclusive outra `/`) é lido na volta seguinte
  }
  return false;
}

/**
 * CV6 (Corvo, 11-26): os bytes de um objeto ilegível terminam fechados? O pdf-lib regrava o objeto cru seguido de
 * `endobj`; se ele deixa uma string `(`, uma string hex `<`, um dicionário `<<` ou uma lista `[` aberta, o pdf.js lê
 * a partir dele ATRAVESSANDO o `endobj` e os objetos seguintes. Provado: `<< /D 1 ] /X (` + um stream seguinte cujo
 * conteúdo é `) /S /JavaScript /JS (...) >>` vira um /OpenAction com JavaScript no arquivo salvo (o conteúdo de stream
 * não passa pelo saneamento, e o objeto ilegível não tem sinal). Lê como o lexer do pdf.js: comentários fora de
 * strings, escapes e parênteses aninhados nas strings, fechador que não casa é ignorado. Ao achar a palavra `stream`
 * com tudo fechado, o resto é conteúdo de stream (pode ter qualquer byte): conta como fechado.
 */
export function bytesAreClosed(b: Uint8Array): boolean {
  const n = b.length;
  const pilha: number[] = []; // 1 = dicionário, 2 = lista
  let i = 0;
  while (i < n) {
    const c = b[i];
    if (c === 0x25) { while (i < n && b[i] !== 0x0a && b[i] !== 0x0d) i++; continue; } // % comentário
    if (c === 0x28) { // ( string literal
      let nivel = 1; i++;
      while (i < n && nivel > 0) {
        if (b[i] === 0x5c) { i += 2; continue; }
        if (b[i] === 0x28) nivel++;
        else if (b[i] === 0x29) nivel--;
        i++;
      }
      if (nivel > 0) return false;
      continue;
    }
    if (c === 0x3c) { // << ou <hex>
      if (b[i + 1] === 0x3c) { pilha.push(1); i += 2; continue; }
      i++;
      while (i < n && b[i] !== 0x3e) i++;
      if (i >= n) return false;
      i++;
      continue;
    }
    if (c === 0x3e && b[i + 1] === 0x3e) { if (pilha[pilha.length - 1] === 1) pilha.pop(); i += 2; continue; }
    if (c === 0x5b) { pilha.push(2); i++; continue; }
    if (c === 0x5d) { if (pilha[pilha.length - 1] === 2) pilha.pop(); i++; continue; }
    if (c === 0x73 && !pilha.length && (i === 0 || ESPECIAL[b[i - 1]] || b[i - 1] === 0x3e) && i + 6 <= n
      && String.fromCharCode(...b.subarray(i, i + 6)) === 'stream' && (i + 6 === n || ESPECIAL[b[i + 6]] === 1)) return true;
    i++;
  }
  return pilha.length === 0;
}

/**
 * A-08 / A-12 / CV6: um objeto ilegível (PDFInvalidObject) é perigoso? Sim quando os bytes crus têm sinal de ação ativa
 * (bytesHaveActiveSignal) ou quando não terminam fechados (bytesAreClosed): nos dois casos ele vira null.
 */
export function invalidIsActive(o: PDFInvalidObject): boolean {
  const b = new Uint8Array(o.sizeInBytes());
  o.copyBytesInto(b, 0);
  return bytesHaveActiveSignal(b) || !bytesAreClosed(b);
}

/**
 * G53: produtor neutro em toda saída. O Creator (programa que criou o documento) só é trocado quando falta ou é a
 * assinatura do pdf-lib: num documento do usuário ele é dado do autor (ex.: o editor de texto), não do app.
 */
export function neutralProducer(doc: PDFDocument) {
  try {
    doc.setProducer('leitorpdf');
    const creator = doc.getCreator();
    if (!creator || /pdf-lib/i.test(creator)) doc.setCreator('leitorpdf'); // a assinatura da biblioteca também sai
  } catch { /* /Info malformado: não impede a gravação */ }
}

/**
 * Tira JavaScript e ações ativas do documento, no lugar. Devolve quantos pontos foram neutralizados (para testes).
 * Idempotente: pode ser chamada mais de uma vez no mesmo documento.
 */
export function stripActive(doc: PDFDocument): number {
  const ctx = doc.context;
  let count = 0;
  const resolve = (o: PDFObject | undefined): PDFObject | undefined => {
    if (!(o instanceof PDFRef)) return o;
    try { return ctx.lookup(o); } catch { return undefined; }
  };
  /** É um dicionário de ação ativa? O /S é resolvido (A-03); referência quebrada não é ação. */
  const anulados = new Set<string>(); // objetos ilegíveis hostis que viraram null (A-08)
  const isActive = (d: PDFDict): boolean => {
    const s0 = d.get(PDFName.of('S'));
    if (s0 instanceof PDFRef && anulados.has(s0.tag)) return true; // o /S apontava para um objeto ilegível hostil
    const sv = resolve(s0);
    if (sv instanceof PDFInvalidObject) return true; // /S num objeto ilegível: o pdf.js pode ler um nome ativo (A-08)
    const s = nameOf(sv);
    return s !== undefined && ACTIVE.has(s);
  };
  const activeTarget = (o: PDFObject | undefined) => { const r = resolve(o); return r instanceof PDFDict && isActive(r); };

  // Percurso com pilha explícita, sem limite de profundidade (CV2: 300 elos /Next diretos passavam do antigo limite
  // de 256 níveis); o conjunto `seen` impede ciclos. Referências são tratadas na varredura dos objetos indiretos.
  const seen = new Set<PDFObject>();
  const walk = (start: PDFObject | undefined) => {
    const stack: PDFObject[] = start ? [start] : [];
    while (stack.length) {
      const o = stack.pop()!;
      if (seen.has(o)) continue;
      const dict = o instanceof PDFDict ? o : o instanceof PDFStream ? o.dict : undefined;
      if (dict) {
        seen.add(o);
        if (o instanceof PDFDict && isActive(o)) {
          // esvazia a ação ativa no lugar: nenhuma referência esquecida consegue disparar algo
          for (const k of dict.keys()) dict.delete(k);
          count++;
          continue;
        }
        for (const [k, v] of dict.entries()) {
          const key = decodeName(k);
          if (DROP_KEYS.has(key)) { dict.delete(k); count++; continue; }
          if (ACTION_KEYS.has(key)) {
            const r = resolve(v);
            if (r instanceof PDFArray) {
              // /Next pode ser uma lista: mantém só os elos que não são ativos
              for (let i = r.size() - 1; i >= 0; i--) if (activeTarget(r.get(i))) { r.remove(i); count++; }
              if (r.size() === 0) { dict.delete(k); continue; }
            } else if (activeTarget(v)) { dict.delete(k); count++; continue; }
          }
          if (!(v instanceof PDFRef)) stack.push(v);
        }
      } else if (o instanceof PDFArray) {
        seen.add(o);
        for (let i = 0; i < o.size(); i++) { const v = o.get(i); if (!(v instanceof PDFRef)) stack.push(v); }
      }
    }
  };
  // A-08: antes de tudo, objeto ilegível com sinal de ação ativa vira null (o pdf-lib o regravaria byte a byte)
  const hostis: PDFRef[] = [];
  for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
    if (obj instanceof PDFInvalidObject && invalidIsActive(obj)) hostis.push(ref);
    // nome solto de ação ativa (`7 0 obj /JavaScript`): só serve de alvo de um /S indireto; sai também (bytes limpos)
    else if (obj instanceof PDFName && INVALID_MARKERS.has(decodeName(obj))) hostis.push(ref);
  }
  for (const ref of hostis) { ctx.assign(ref, PDFNull); anulados.add(ref.tag); count++; }
  // primeiro a raiz (o catálogo perde /OpenAction, /AA e Names/JavaScript), depois todos os objetos indiretos
  walk(resolve(ctx.trailerInfo.Root));
  for (const [, obj] of ctx.enumerateIndirectObjects()) walk(obj);
  neutralProducer(doc); // toda saída passa por aqui (D29); não conta como ponto ativo
  return count;
}
