/**
 * Fase C (correção 3, Bento): tetos e frases do "Juntar em um PDF". Sem imports pesados: a janela (job.ts) usa estes
 * números antes de gerar as partes; o worker (juntar.ts, com @cantoo/pdf-lib) usa os mesmos.
 */
import { LIMITES } from '../limites.ts';

/** Soma dos PDFs de entrada (as partes ficam em memória). Mesmo teto de um PDF de entrada. */
export const TETO_JUNTAR_BYTES = LIMITES.pdf.bytes;
/** Páginas do PDF final. Mesmo teto de páginas de texto. */
export const TETO_JUNTAR_PAGINAS = LIMITES.paginas.texto;

export const FRASES_JUNTAR = {
  bytes: `Os arquivos juntados passam de ${Math.round(TETO_JUNTAR_BYTES / (1024 * 1024))} MB e não podem ser unidos neste PC. Junte menos arquivos.`,
  paginas: `O PDF juntado teria mais de ${TETO_JUNTAR_PAGINAS.toLocaleString('pt-BR').replace(/\./g, ' ')} páginas. Junte menos arquivos.`,
  invalido: 'Um dos arquivos convertidos não pôde ser unido. Converta de novo e tente outra vez.',
} as const;

/** Nome do PDF final quando se juntam vários arquivos. */
export const NOME_JUNTADO = 'Arquivos juntados.pdf';
