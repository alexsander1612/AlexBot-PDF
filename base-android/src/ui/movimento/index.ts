/**
 * Movimento do app (Ritmo, Fase C). Porta de entrada do pacote: importe daqui ou do arquivo de cada peça.
 *
 *   reduzir.ts       "reduzir animações": fonte única (função, assinatura e hook)
 *   tempos.ts        durações e curvas lidas dos tokens CSS, com reserva; MEDIDAS (distâncias, graus, tetos)
 *   troca.ts         troca de tela: lógica pura (sentido, plano, poses, pilha de camadas)
 *   TrocaDeTela.tsx  troca de tela: invólucro das rotas
 *   entrada.ts       entrada escalonada dos itens, com teto
 *   toque.ts         resposta de toque: lógica pura
 *   useToque.ts      resposta de toque: hook para a Tecla
 *   conclusao.ts     pulso de etapa, onda dos 100%, clarão e assentamento do selo
 *   progresso.ts     progresso mostrado, que persegue o real sem passar dele
 *
 * Tabela de movimento (o que anima, quando e com qual token):
 *   troca de tela, quem entra     transform  --t-tela      --curva-entra   | opacity --t-rapido linear
 *   troca de tela, quem sai       transform  --t-tela-sai  --curva-sai     | opacity --t-tela-sai linear
 *   troca com reduzir animações   opacity    --t-rapido    linear (só quem entra)
 *   entrada de item               transform + opacity  --t-item  --curva-entra, atraso de 26 ms por linha, teto de 220 ms
 *   tecla afunda / volta          transform (transição CSS)  --t-aperta --curva  /  --t-solta --curva-tecla
 *   pulso de etapa                transform  --t-pulso     --curva-mola
 *   onda de etapa / dos 100%      transform + opacity  --t-pulso / --t-onda  --curva
 *   selo do Resultado             transform  --t-pulso     --curva-mola    | opacity --t-rapido linear
 *   progresso mostrado            valor (não é animação de CSS): alcança o real em cerca de 140 ms, nunca passa dele
 */
export * from './reduzir.ts';
export * from './tempos.ts';
export * from './troca.ts';
export * from './TrocaDeTela.tsx';
export * from './entrada.ts';
export * from './toque.ts';
export * from './useToque.ts';
export * from './conclusao.ts';
export * from './progresso.ts';
