/**
 * Fase C (C10, Íris): codificador de PNG próprio (8 bits, RGB ou RGBA, sem entrelaçamento, filtro 0), com fflate
 * para o zlib. Puro: roda no node e no worker (sem canvas). Usado pelo TIFF lido (RGB) e pelo escritor de TIFF
 * para testar o caminho sem navegador.
 */
import { zlibSync } from 'fflate';
import { crc32 } from '../zip/guarda.ts';

const ASSINATURA = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function bloco(tipo: string, dados: Uint8Array): Uint8Array {
  const saida = new Uint8Array(12 + dados.length);
  const v = new DataView(saida.buffer);
  v.setUint32(0, dados.length);
  for (let i = 0; i < 4; i++) saida[4 + i] = tipo.charCodeAt(i);
  saida.set(dados, 8);
  v.setUint32(8 + dados.length, crc32(saida.subarray(4, 8 + dados.length)) >>> 0);
  return saida;
}

/** `dados`: pixels em linhas, `canais` bytes por pixel (3 = RGB, 4 = RGBA). */
export function codificarPng(largura: number, altura: number, canais: 3 | 4, dados: Uint8Array): Uint8Array {
  if (!Number.isInteger(largura) || !Number.isInteger(altura) || largura < 1 || altura < 1) throw new RangeError('dimensões');
  const linha = largura * canais;
  if (dados.length < linha * altura) throw new RangeError('pixels insuficientes');
  const bruto = new Uint8Array((linha + 1) * altura);
  for (let y = 0; y < altura; y++) {
    bruto[y * (linha + 1)] = 0;                               // filtro 0 (nenhum)
    bruto.set(dados.subarray(y * linha, (y + 1) * linha), y * (linha + 1) + 1);
  }
  const cabecalho = new Uint8Array(13);
  const v = new DataView(cabecalho.buffer);
  v.setUint32(0, largura); v.setUint32(4, altura);
  cabecalho[8] = 8; cabecalho[9] = canais === 3 ? 2 : 6; cabecalho[10] = 0; cabecalho[11] = 0; cabecalho[12] = 0;
  const idat = zlibSync(bruto, { level: 6 });
  const partes = [ASSINATURA, bloco('IHDR', cabecalho), bloco('IDAT', idat), bloco('IEND', new Uint8Array(0))];
  let total = 0;
  for (const p of partes) total += p.length;
  const saida = new Uint8Array(total);
  let o = 0;
  for (const p of partes) { saida.set(p, o); o += p.length; }
  return saida;
}
