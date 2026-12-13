// Registro dos modos do visualizador (CONGELADO: mudanças só pelo coordenador).
import type { ComponentType } from 'react';
import type { ModeId, ViewerMode } from '../types';
import type { EditOp } from '../../core/edit/ops';
import type { PageViewport } from '../../core/pdf/engine';
import read from './read';
import comment from './comment';
import fillsign from './fillsign';

export const modes: Record<ModeId, ViewerMode> = { read, comment, fillsign };
export const modeList: ViewerMode[] = [read, comment, fillsign];

type Preview = ComponentType<{ op: EditOp; viewport: PageViewport }>;
/** Previews de todos os modos juntos: o OpsLayer mostra as ops pendentes de qualquer modo. */
export const allPreviews: Partial<Record<EditOp['kind'], Preview>> = Object.assign({}, ...modeList.map(m => m.previews ?? {}));
