/**
 * Fase C (C01, Bento): casca do worker do conversor. Só liga o `self` ao núcleo (nucleo.ts, testado no node).
 * Um worker novo por aplicativo; cada trabalho usa os leitores e escritores do registro (registro.ts).
 */
import { criarNucleo } from './nucleo.ts';
import type { DoWorker, ParaWorker } from './contrato.ts';
import { depsDoWorker } from './registro.ts';

type Escopo = { postMessage(m: unknown, transferir?: Transferable[]): void; onmessage: ((e: { data: unknown }) => void) | null };
const escopo = self as Escopo;

const nucleo = criarNucleo({ enviar: (m: DoWorker, t?: Transferable[]) => escopo.postMessage(m, t ?? []) }, depsDoWorker());
escopo.onmessage = (e: { data: unknown }) => nucleo.receber(e.data as ParaWorker);
escopo.postMessage({ t: 'pronto' } satisfies DoWorker);
