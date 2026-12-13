/**
 * Fase C (C01, Bento): guarda de ZIP. Lê o DIRETÓRIO CENTRAL (sem expandir nada) e recusa o que é perigoso.
 * Puro, sem biblioteca: roda no worker e no node.
 *
 * Mesma ideia de src/core/edit/handlers/bomb.ts (D24): nada é expandido sem ter sido medido antes, e o tamanho
 * DECLARADO não é confiável (quem expande confere os bytes reais: ver ler.ts).
 *
 * Recusas (frase em pt-BR, código estável):
 *  EXPANDE_DEMAIS  entradas demais; soma declarada acima do teto; razão de compressão acima de 200:1;
 *                  entradas que se sobrepõem no arquivo (a "bomba de sobreposição", várias entradas no mesmo dado)
 *  INVALIDO        sem diretório central; campos fora do arquivo; nome com `..`, absoluto, com letra de unidade,
 *                  com caractere de controle ou vazio; nomes repetidos (sem diferenciar maiúsculas); cabeçalho local
 *                  que não confere com o diretório; arquivo em vários volumes
 *  PROTEGIDO       entrada cifrada (OOXML com senha em ZIP, ZIP com senha)
 *  NAO_SUPORTADO   método de compressão que não é "guardar" (0) nem Deflate (8)
 */
import { ConvertError } from '../erros.ts';
import { FRASES_LIMITE, LIMITES } from '../limites.ts';

export interface EntradaZip {
  /** Nome normalizado: separador `/`, nunca absoluto, sem `..`. */
  nome: string;
  comprimido: number;
  /** Tamanho expandido DECLARADO. */
  tamanho: number;
  metodo: 0 | 8;
  crc: number;
  /** Onde começam os dados comprimidos no arquivo. */
  dados: number;
  pasta: boolean;
}
export interface LimitesZip { expandido: number; entradas: number; razao: number; razaoPiso: number; nome: number }

const invalido = (): never => { throw new ConvertError('INVALIDO', FRASES_LIMITE.estrutura); };
const bomba = (): never => { throw new ConvertError('EXPANDE_DEMAIS', FRASES_LIMITE.expande); };

const u16 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
const u32 = (b: Uint8Array, o: number) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
/** 64 bits como número; acima de 2^53 não cabe num arquivo que aceitamos: inválido. */
function u64(b: Uint8Array, o: number): number {
  const alto = u32(b, o + 4);
  if (alto > 0x1fffff) invalido();
  return alto * 0x1_0000_0000 + u32(b, o);
}

let tabelaCrc: Uint32Array | null = null;
/** CRC-32 (o do ZIP). `anterior` permite calcular em pedaços. */
export function crc32(dados: Uint8Array, anterior = 0): number {
  if (!tabelaCrc) {
    tabelaCrc = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; tabelaCrc[n] = c >>> 0; }
  }
  let c = (anterior ^ 0xffffffff) >>> 0;
  const t = tabelaCrc;
  for (let i = 0; i < dados.length; i++) c = t[(c ^ dados[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Normaliza e valida o nome de uma entrada. Lança INVALIDO para qualquer nome que pudesse sair da pasta
 * (`../`, absoluto, letra de unidade) ou confundir quem lê (controle, vazio, segmento `.`).
 * Vale para leitura E escrita.
 */
export function nomeSeguro(bruto: string, tetoNome: number = LIMITES.zip.nome): string {
  const nome = bruto.replace(/\\/g, '/');
  if (nome.length === 0 || nome.length > tetoNome) invalido();
  if (/[\u0000-\u001f\u007f]/.test(nome)) invalido();
  if (nome.startsWith('/') || /^[A-Za-z]:/.test(nome)) invalido();
  const partes = nome.split('/');
  const ultimo = partes.length - 1;
  for (let i = 0; i < partes.length; i++) {
    const p = partes[i];
    if (p === '..' || p === '.') invalido();
    if (p === '' && i !== ultimo) invalido();          // `a//b`; o `/` final (pasta) pode
  }
  return nome;
}

const utf8Estrito = new TextDecoder('utf-8', { fatal: true });
function decodificarNome(b: Uint8Array): string {
  try { return utf8Estrito.decode(b); }
  catch { let s = ''; for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return s; }
}

const ASS_FIM = 0x06054b50, ASS_CENTRAL = 0x02014b50, ASS_LOCAL = 0x04034b50, ASS_FIM64 = 0x06064b50, ASS_LOC64 = 0x07064b50;

/**
 * Lê o diretório central e aplica TODAS as conferências. Não expande nada.
 * Devolve as entradas na ordem do diretório (pastas incluídas, com `pasta: true`).
 */
export function lerDiretorio(b: Uint8Array, lim: LimitesZip = LIMITES.zip): EntradaZip[] {
  if (b.length < 22) invalido();
  // registro de fim: de trás para a frente (o comentário tem até 65 535 bytes)
  let fim = -1;
  for (let i = b.length - 22, parar = Math.max(0, b.length - 22 - 0xffff); i >= parar; i--) {
    if (b[i] === 0x50 && u32(b, i) === ASS_FIM && i + 22 + u16(b, i + 20) <= b.length) { fim = i; break; }
  }
  if (fim < 0) invalido();
  if (u16(b, fim + 4) !== 0 && u16(b, fim + 4) !== 0xffff) invalido();        // vários volumes
  let total = u16(b, fim + 10), tamanhoDir = u32(b, fim + 12), inicioDir = u32(b, fim + 16);
  if (total === 0xffff || tamanhoDir === 0xffffffff || inicioDir === 0xffffffff) {
    const loc = fim - 20;
    if (loc < 0 || u32(b, loc) !== ASS_LOC64) invalido();
    const f64 = u64(b, loc + 8);
    if (f64 + 56 > b.length || u32(b, f64) !== ASS_FIM64) invalido();
    total = u64(b, f64 + 32); tamanhoDir = u64(b, f64 + 40); inicioDir = u64(b, f64 + 48);
  }
  if (total > lim.entradas) bomba();
  if (inicioDir + tamanhoDir > fim) invalido();

  const entradas: EntradaZip[] = [];
  const vistos = new Set<string>();
  let soma = 0;
  let p = inicioDir;
  const fimDir = inicioDir + tamanhoDir;
  for (let n = 0; n < total; n++) {
    if (p + 46 > fimDir || u32(b, p) !== ASS_CENTRAL) invalido();
    const bandeiras = u16(b, p + 8), metodo = u16(b, p + 10), crc = u32(b, p + 16);
    let comprimido = u32(b, p + 20), tamanho = u32(b, p + 24);
    const nNome = u16(b, p + 28), nExtra = u16(b, p + 30), nComent = u16(b, p + 32);
    let local = u32(b, p + 42);
    const fimEntrada = p + 46 + nNome + nExtra + nComent;
    if (fimEntrada > fimDir) invalido();
    // campo extra ZIP64 (id 1): traz, nesta ordem, só os valores que estão em 0xFFFFFFFF
    if (tamanho === 0xffffffff || comprimido === 0xffffffff || local === 0xffffffff) {
      let q = p + 46 + nNome; const fimExtra = q + nExtra; let achou = false;
      while (q + 4 <= fimExtra) {
        const id = u16(b, q), n2 = u16(b, q + 2); let r = q + 4;
        if (r + n2 > fimExtra) invalido();
        if (id === 1) {
          if (tamanho === 0xffffffff) { if (r + 8 > q + 4 + n2) invalido(); tamanho = u64(b, r); r += 8; }
          if (comprimido === 0xffffffff) { if (r + 8 > q + 4 + n2) invalido(); comprimido = u64(b, r); r += 8; }
          if (local === 0xffffffff) { if (r + 8 > q + 4 + n2) invalido(); local = u64(b, r); }
          achou = true; break;
        }
        q += 4 + n2;
      }
      if (!achou) invalido();
    }
    if (bandeiras & 0x0041 || metodo === 99) throw new ConvertError('PROTEGIDO');
    if (nNome > lim.nome) invalido();
    const nome = nomeSeguro(decodificarNome(b.subarray(p + 46, p + 46 + nNome)), lim.nome);
    const chave = nome.toLowerCase();
    if (vistos.has(chave)) invalido();
    vistos.add(chave);
    const pasta = nome.endsWith('/');
    if (metodo !== 0 && metodo !== 8) throw new ConvertError('NAO_SUPORTADO', 'Este arquivo usa um tipo de compressão que este app não abre.');
    if (metodo === 0 && comprimido !== tamanho) invalido();
    if (pasta && tamanho !== 0) invalido();
    // cabeçalho local: tem de existir, caber no arquivo e trazer o mesmo nome
    if (local + 30 > inicioDir || u32(b, local) !== ASS_LOCAL) invalido();
    const nNomeLocal = u16(b, local + 26), nExtraLocal = u16(b, local + 28);
    const dados = local + 30 + nNomeLocal + nExtraLocal;
    if (nNomeLocal !== nNome || dados + comprimido > inicioDir) invalido();
    for (let i = 0; i < nNome; i++) if (b[local + 30 + i] !== b[p + 46 + i]) invalido();
    // tetos declarados
    if (tamanho > lim.expandido) bomba();
    soma += tamanho;
    if (soma > lim.expandido) bomba();
    if (tamanho > lim.razaoPiso && tamanho > comprimido * lim.razao) bomba();
    entradas.push({ nome, comprimido, tamanho, metodo: metodo as 0 | 8, crc, dados, pasta });
    p = fimEntrada;
  }
  // sobreposição: cada entrada tem de ocupar um trecho só dela (cabeçalho local + dados)
  const trechos = entradas.map(e => [e.dados, e.dados + e.comprimido] as const).sort((x, y) => x[0] - y[0]);
  for (let i = 1; i < trechos.length; i++) if (trechos[i][0] < trechos[i - 1][1] + 30) bomba();
  return entradas;
}
