// Contrato das operações de edição (CONGELADO: mudanças só pelo coordenador).
// Coordenadas sempre no espaço de usuário do PDF (pontos), via viewport.convertToPdfPoint.
export type Pt = [number, number]; export type Rect = [number, number, number, number]; export type RGB = [number, number, number];
interface Base { id: string; pageIndex: number }          // id = crypto.randomUUID()
export type AnnotOp = Base & (
  | { kind: 'highlight' | 'underline' | 'strike'; quads: Rect[]; color: RGB; opacity?: number; author?: string; contents?: string }
  | { kind: 'ink'; paths: Pt[][]; color: RGB; width: number; opacity?: number; author?: string }
  | { kind: 'note'; at: Pt; text: string; color: RGB; author?: string }
  | { kind: 'freeText'; rect: Rect; text: string; size: number; color: RGB; author?: string }
  | { kind: 'deleteAnnot'; annotId: string }               // id do pdf.js, ex. "12R"
  | { kind: 'setAnnotContents'; annotId: string; text: string });
export type FormOp = Base & (
  | { kind: 'formValue'; field: string; value: string | boolean }   // pageIndex = -1
  | { kind: 'stamp'; rect: Rect; glyph: 'check' | 'cross' | 'dot' | 'line' | 'date' | 'text'; text?: string }
  | { kind: 'image'; rect: Rect; png: Uint8Array });                 // assinatura/rubrica
export type EditOp = AnnotOp | FormOp;
export type PageSpec = { src: number; rotate?: 0 | 90 | 180 | 270 } | { blank: [number, number] };
export interface ApplyOpts { password?: string; flattenForms?: boolean }
