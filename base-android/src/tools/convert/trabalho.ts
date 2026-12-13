/** O trabalho de conversão da app: o `converter` real do núcleo e a ponte real. Única ligação com core/convert. */
import { converter } from '../../core/convert/index.ts';
import { criarTrabalho } from './store.ts';
import { ponteConversao } from './ponte.ts';

export const trabalho = criarTrabalho({
  converter,
  telaAcesa: ligada => { void ponteConversao().telaAcesa(ligada); },
});
