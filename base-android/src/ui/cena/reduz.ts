// "Reduzir animações" para a cena e o relevo: PONTO ÚNICO DE TROCA (Prisma, Fase C onda 1).
//
// A fonte da verdade é do Ritmo: `src/ui/movimento/reduzir.ts` (sistema OU interruptor do app, ao vivo; regra
// combinada com a Luna no canal em 12-07 17:51: html[data-reduzir-animacoes="1"] OU prefers-reduced-motion).
// Tudo em src/ui/cena/ consulta SÓ este arquivo: ninguém aqui chama matchMedia nem lê o atributo por conta
// própria. Se o utilitário do Ritmo mudar de nome ou de lugar, a troca é só nas duas linhas abaixo.
export { useReduzirAnimacoes as useReduzMovimento, reduzirAnimacoes as reduzMovimentoAgora } from '../movimento/reduzir';
