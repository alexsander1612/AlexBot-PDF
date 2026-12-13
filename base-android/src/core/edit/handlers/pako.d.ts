/**
 * Tipagem mínima do pako 1.x (dependência do @cantoo/pdf-lib, que já vem no node_modules; sem @types instalado).
 * Só o que o bomb.ts usa: o Inflate em streaming (A-09).
 */
declare module 'pako' {
  export class Inflate {
    constructor(opts?: { chunkSize?: number });
    push(data: Uint8Array, mode?: number | boolean): boolean;
    onData: (chunk: Uint8Array) => void;
    onEnd: (status: number) => void;
    ended: boolean;
    err: number;
  }
  const pako: { Inflate: typeof Inflate; deflate(data: Uint8Array, opts?: { level?: number }): Uint8Array };
  export default pako;
}
