/**
 * AlexBot (Apresentador): regras puras, sem React nem banco. Dizem QUAL dica mostrar em cada rota, quando o balão
 * aparece (uma vez por tela e de novo quando o usuário toca no personagem), o que o personagem está fazendo e quanto
 * do texto já foi digitado. Os textos seguem a norma culta e o roteiro aprovado (replica/design/aprovacao/index.html).
 */
import { PONTOS, type EstadoApresentador } from './motor.ts';
import { textoDePlataforma } from '../plataforma.ts';

/** Telas com dica própria. `convertendo` e `resultado` valem sobre a ferramenta enquanto a conversão roda ou termina. */
export const TELAS_APRESENTADOR = [
  'inicio', 'arquivos', 'favoritos', 'ferramentas', 'converter', 'para-pdf', 'ferramenta',
  'config', 'sobre', 'leitor', 'convertendo', 'resultado',
] as const;
export type Tela = typeof TELAS_APRESENTADOR[number];

/** Dica de cada tela (pt-BR). Uma por tela; o botão Fechar esconde, e o toque no personagem traz de volta. */
export const FALAS: Record<Tela, string> = {
  inicio: 'Oi! Eu sou o AlexBot, o apresentador do app. Aqui é o Início: seus PDFs recentes, atalhos e a placa Converter, que leva você ao conversor.',
  // Android = texto original do APK 0.9.3 (confere com tests/pc-varredura.test.ts); PC = texto de PC.
  arquivos: textoDePlataforma('Aqui ficam os PDFs deste aparelho. Toque em um arquivo para abri-lo.', 'Aqui ficam os PDFs deste PC. Clique em um arquivo para abri-lo.'),
  favoritos: 'Aqui aparecem só os arquivos que você marcou como favoritos.',
  ferramentas: 'Ferramentas: organizar, juntar, dividir, comprimir e proteger PDFs. As conversões ficam em destaque no topo.',
  converter: textoDePlataforma('Escolha o formato de saída: Word, Excel, PowerPoint, imagens, texto e mais. Tudo acontece no seu aparelho, sem internet.', 'Escolha o formato de saída: Word, Excel, PowerPoint, imagens, texto e mais. Tudo acontece no seu PC; a conversão não precisa de internet.'),
  'para-pdf': 'Aqui você leva Word, planilhas, slides, imagens e outros arquivos para PDF. Se quiser, junte vários em um só.',
  ferramenta: textoDePlataforma('Esta ferramenta trabalha só no seu aparelho. Escolha o arquivo e siga os passos na tela.', 'Esta ferramenta trabalha só no seu PC. Escolha o arquivo e siga os passos na tela.'),
  config: textoDePlataforma('Em Configurações você ajusta a aparência, a leitura e o AlexBot. Nada disso sai do seu aparelho.', 'Em Configurações você ajusta a aparência, a leitura e o AlexBot. Essas configurações ficam só neste PC.'),
  sobre: textoDePlataforma('Criado por Alexsander Macedo. Sem anúncios, sem internet e com os seus arquivos só no seu aparelho.', 'Criado por Alexsander Macedo. Sem anúncios, sem envio de dados e com os seus arquivos só no seu PC.'),
  leitor: textoDePlataforma('Você está lendo o PDF. Quando precisar de ajuda, toque em mim.', 'Você está lendo o PDF. Quando precisar de ajuda, clique em mim.'),
  convertendo: 'Convertendo! São quatro etapas: lendo, analisando, montando e gravando. Você pode cancelar quando quiser.',
  resultado: textoDePlataforma('Pronto! Abra o arquivo, compartilhe ou converta outro. O arquivo fica em Documentos/PDF.', 'Pronto! Você escolhe onde salvar o arquivo na janela Salvar como.'),
};

/** Rota (caminho, sem a parte do #) para a tela de dica. Telas fora da lista (ex.: /design) não têm apresentador. */
export function telaDaRota(caminho: string): Tela | null {
  const limpo = caminho.replace(/\/+$/, '') || '/';
  const partes = limpo.split('/').filter(Boolean);
  const [primeira, segunda] = partes;
  if (primeira === 'inicio' && partes.length === 1) return 'inicio';
  if (primeira === 'arquivos' && partes.length === 1) return 'arquivos';
  if (primeira === 'favoritos' && partes.length === 1) return 'favoritos';
  if (primeira === 'ferramentas') {
    if (partes.length === 1) return 'ferramentas';
    if (segunda === 'converter') return 'converter';
    if (segunda === 'para-pdf') return 'para-pdf';
    return 'ferramenta';
  }
  if (primeira === 'config' && partes.length === 1) return 'config';
  if (primeira === 'sobre' && partes.length === 1) return 'sobre';
  if (primeira === 'ver' && partes.length >= 2) return 'leitor';
  return null;
}

/** Rotas de ferramenta: é onde a conversão em curso aparece (convertendo/resultado valem por cima delas). */
export function ehRotaDeFerramenta(tela: Tela | null): boolean {
  return tela === 'converter' || tela === 'para-pdf' || tela === 'ferramenta';
}

/** Fase da conversão (store de tools/convert), só o que o apresentador precisa. */
export type FaseConversao = 'parado' | 'andamento' | 'resultado' | 'erro' | 'cancelado';

/** Tela da dica a mostrar: a da rota, trocada por `convertendo`/`resultado` dentro das ferramentas. */
export function telaDaDica(rota: Tela | null, fase: FaseConversao): Tela | null {
  if (!rota) return null;
  if (!ehRotaDeFerramenta(rota)) return rota;
  if (fase === 'andamento') return 'convertendo';
  if (fase === 'resultado') return 'resultado';
  return rota;
}

/** Já foi apresentada nesta instalação? Telas de conversão só contam como vistas depois de mostradas. */
export function jaApresentada(tela: Tela, vistas: readonly string[]): boolean {
  return vistas.includes(tela);
}

/**
 * O balão abre sozinho? Uma vez por tela (se ainda não foi apresentada) e sempre que o usuário tocar no personagem.
 * No leitor (/ver) nunca abre sozinho: só com toque, para não atrapalhar a leitura.
 */
export function balaoAutomatico(tela: Tela, vistas: readonly string[], tocou: boolean): boolean {
  if (tocou) return true;
  if (tela === 'leitor') return false;
  return !jaApresentada(tela, vistas);
}

/** Estado do personagem: pensando na conversão, feliz ao concluir, falando enquanto digita, ocioso no resto. */
export function estadoDoPersonagem(fase: FaseConversao, rota: Tela | null, digitando: boolean): EstadoApresentador {
  if (fase === 'andamento') return 'pensando';
  if (fase === 'resultado' && ehRotaDeFerramenta(rota)) return 'feliz';
  if (digitando) return 'falando';
  return 'ocioso';
}

/** Primeiros `n` caracteres visíveis (sem partir emoji ou letra com acento composto por código de ponto). */
export function textoAte(texto: string, n: number): string {
  return Array.from(texto).slice(0, Math.max(0, n)).join('');
}

/** Quantos caracteres visíveis tem o texto (o contador da digitação usa esta conta). */
export function totalDeCaracteres(texto: string): number {
  return Array.from(texto).length;
}

/**
 * Largura do personagem na tela, em pixels CSS. Usada pelo canvas e pelo balão do PC (pc.css, --alexbot-altura).
 * Se mudar aqui, mude --alexbot-altura no pc.css: tests/pc-visual.test.ts confere as duas.
 */
export const LARGURA_PERSONAGEM = 92;
/**
 * Largura do AlexBot GRANDE na tela Início do PC (240 px = o teto de pc.css, clamp(160px, 18vw, 240px)).
 * Custo: a área do canvas cresce com o quadrado da largura; 240 px é cerca de 6,8 vezes os pixels de 92 px por quadro.
 * Só o PC usa este tamanho; o celular continua com LARGURA_PERSONAGEM.
 */
export const LARGURA_PERSONAGEM_GRANDE = 240;
/**
 * Largura da janela (px) a partir da qual o layout de PC vale (o limite de layout de src/styles/pc.css, 768 px).
 * Usado em TypeScript (ApresentadorGlobal) e repetido nas regras de @media do pc.css; tests/pc-inicio-alexbot.test.ts
 * confere que os dois números batem.
 */
export const LARGURA_LAYOUT_PC = 768;

/**
 * Tamanho do canvas em pixels reais. O QUE FAZ: pega a largura em pixels reais (CSS x DPR) e calcula a altura pela
 * proporção da imagem (PONTOS.altura / PONTOS.largura). COMO FAZ: o DPR é limitado a 1..2 (celular modesto não paga
 * mais que isso), e a altura é arredondada para inteiro, como o canvas exige.
 */
export function tamanhoDoCanvas(dpr: number, larguraCss: number = LARGURA_PERSONAGEM): { largura: number; altura: number } {
  // O QUE FAZ: calcula o tamanho do canvas em pixels reais para a largura CSS pedida (padrão: o personagem pequeno).
  // COMO FAZ: multiplica a largura CSS pelo DPR limitado a 1..2 e calcula a altura pela proporção da imagem.
  const d = Math.min(2, Math.max(1, Number.isFinite(dpr) ? dpr : 1));
  const largura = Math.round(larguraCss * d);
  return { largura, altura: Math.round((largura * PONTOS.altura) / PONTOS.largura) };
}

/** Tempo sem toque até o balão recolher sozinho. */
export const RECOLHER_MS = 9000;
/** Intervalo entre caracteres da digitação. */
export const DIGITACAO_MS = 28;
