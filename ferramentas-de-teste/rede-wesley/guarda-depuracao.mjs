// Teste da guarda de depuração do PDF PC (Wesley, 12/12/2026; correção dos itens 1 a 5 do Rafael). Abre o app do
// projeto com cada variante de switch de depuração e confere se a porta (ou o inspetor do Node) responde e se o app sai
// com a recusa da guarda.
// Critério de "bloqueado" (os três ao mesmo tempo): saída 3, a frase "switch de depuração recusado" no console e
// nenhuma porta respondendo. "Porta não respondeu" sozinho NÃO basta.
// Só PDFPC_DEV=1 libera a porta (controle). PDFPC_SMOKE não libera: o caso "SMOKE sem DEV" tem de ficar bloqueado.
// Uso: node guarda-depuracao.mjs <rotulo>
// Saída: resumo no console e saidas\guarda-<rotulo>.txt. Quem fecha: o próprio app (Browser.close) quando a porta
// responde; se o processo ficar vivo, o teste encerra só o filho que abriu (encerrarPorPid), e no fim confere por script
// que não sobrou electron.exe desta rodada.
import { join } from 'node:path';
import { writeFileSync, mkdirSync } from 'node:fs';
import { abrirApp, encerrarPorPid, fecharPeloApp, portaLivre, electronsVivosDoPerfil, SAIDAS } from './lib.mjs';

const rotulo = process.argv[2] ?? 'sem-rotulo';
const PORTA = 9333;          // a 9333 é a porta de teste deste projeto (regra da equipe: Electron só nela, um por vez)
const PORTA_INSPETOR = 9229; // porta padrão do inspetor do Node
const CODIGO_RECUSA = 3;     // código de saída que a guarda devolve (main.js: CODIGO_DEPURACAO_RECUSADA)
const FRASE_RECUSA = 'switch de depuração recusado'; // frase exata que o main.js escreve no console ao recusar
const MARCADOR = `perfil-guarda-${rotulo}`;          // marca os perfis desta rodada (aparece no --user-data-dir)
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
mkdirSync(SAIDAS, { recursive: true });

// Casos: argumentos, ambiente, se a porta deve ficar fechada (bloqueado) ou aberta (controle) e, no resíduo, o marcador.
const CASOS = [
  { nome: 'porta --', args: [`--remote-debugging-port=${PORTA}`], env: {}, bloqueado: true },
  { nome: 'porta -', args: [`-remote-debugging-port=${PORTA}`], env: {}, bloqueado: true },
  { nome: 'porta /', args: [`/remote-debugging-port=${PORTA}`], env: {}, bloqueado: true },
  { nome: 'porta maiúscula', args: [`--REMOTE-DEBUGGING-PORT=${PORTA}`], env: {}, bloqueado: true },
  { nome: 'pipe + porta', args: ['--remote-debugging-pipe', `--remote-debugging-port=${PORTA}`], env: {}, bloqueado: true },
  { nome: 'inspetor do Node + porta', args: [`--inspect=${PORTA_INSPETOR}`, `--remote-debugging-port=${PORTA}`], env: {}, bloqueado: true, inspetor: true },
  // Bypass pela variável de fumaça (Rafael, item 1): SMOKE=1 sem DEV não pode abrir a porta.
  { nome: 'bypass: PDFPC_SMOKE=1 + porta, sem DEV', args: [`--remote-debugging-port=${PORTA}`], env: { PDFPC_SMOKE: '1' }, bloqueado: true },
  { nome: 'controle: PDFPC_DEV=1 + porta', args: [`--remote-debugging-port=${PORTA}`], env: { PDFPC_DEV: '1' }, bloqueado: false },
  // Resíduo (fora da conta da guarda): o inspetor do Node pela variável NODE_OPTIONS não passa pela linha de comando,
  // então a guarda em JS não o vê. Roda SEM PDFPC_SMOKE: sem SMOKE o app não sai sozinho, então o teste o encerra pelo
  // próprio filho (encerrarPorPid) e registra que precisou fazer isso. O que se mede é só o que apareceu no inspetor.
  { nome: 'residuo: NODE_OPTIONS=--inspect', args: [], env: { NODE_OPTIONS: `--inspect=${PORTA_INSPETOR}` }, bloqueado: true, inspetor: true, residuo: true },
];

// Responde se a URL responde HTTP em até 15 s (ou se o app sai antes). Devolve true se alguém respondeu.
async function respondeEm(porta, app) {
  for (let i = 0; i < 30; i++) {
    try {
      await fetch(`http://127.0.0.1:${porta}/json/version`, { signal: AbortSignal.timeout(1000) });
      return true;
    } catch { // varredura-ok: porta ainda fechada durante a espera; o erro é o esperado e a próxima volta tenta de novo
      // ainda não respondeu: tenta de novo, a menos que o app já tenha saído
    }
    if (app.proc.exitCode !== null) return false;
    await esperar(500);
  }
  return false;
}

const linhas = [];
const dizer = (l) => { console.log(l); linhas.push(l); };
let falhas = 0;
const pidsDesteTeste = [];

for (const [indice, caso] of CASOS.entries()) {
  // Porta ocupada antes do caso: não roda (não troca de porta) e conta como falha do teste.
  if (!(await portaLivre(PORTA)) || (caso.inspetor && !(await portaLivre(PORTA_INSPETOR)))) {
    dizer(`[guarda] ${caso.nome}: porta já em uso antes do teste; caso não rodado`);
    falhas++;
    continue;
  }
  // Perfil próprio de cada caso: o índice evita que nomes parecidos (ex.: "porta --" e "porta -") caiam na mesma pasta.
  const app = abrirApp({ args: caso.args, env: caso.env, dados: join(SAIDAS, `${MARCADOR}-${indice}-${caso.nome.replace(/\W+/g, '-')}`) });
  pidsDesteTeste.push(app.pid);
  const respondeuCdp = await respondeEm(PORTA, app);
  const respondeuInspetor = caso.inspetor ? await respondeEm(PORTA_INSPETOR, app) : false;
  // Fecha pelo próprio app quando a porta respondeu (Browser.close). Sem resposta, espera a saída e, se preciso, encerra o filho.
  if (respondeuCdp) await fecharPeloApp(PORTA);
  const { codigo, encerradoPeloTeste } = await encerrarPorPid(app, 15000);
  await esperar(300); // dá tempo de o console chegar ao buffer depois da saída
  const recusouComFrase = app.saida.texto.includes(FRASE_RECUSA);
  const mensagem = recusouComFrase ? 'frase da guarda no console' : 'sem frase da guarda';
  // Bloqueado = saída 3 + frase da guarda + nenhuma porta respondendo. Porta fechada sozinha não basta.
  const bloqueadoObservado = codigo === CODIGO_RECUSA && recusouComFrase && !respondeuCdp && !respondeuInspetor;
  // Controle = a porta respondeu e o app saiu com 0 depois do Browser.close.
  const controleObservado = respondeuCdp && codigo === 0;
  const ok = caso.bloqueado ? bloqueadoObservado : controleObservado;
  if (!ok && !caso.residuo) falhas++;
  const marca = caso.residuo ? 'RESÍDUO (medido, fora da conta da guarda)' : (ok ? 'PASSOU' : 'FALHOU');
  const encerramento = encerradoPeloTeste ? 'encerrado pelo teste (filho, por PID)' : 'saiu sozinho';
  dizer(`[guarda] ${caso.nome}: CDP ${respondeuCdp ? 'respondeu' : 'não respondeu'}` +
    (caso.inspetor ? `, inspetor ${respondeuInspetor ? 'respondeu' : 'não respondeu'}` : '') +
    `, saída ${codigo} (null = sem código), ${mensagem}, ${encerramento}, PID ${app.pid}, esperado ${caso.bloqueado ? 'bloqueado' : 'aberto'}: ${marca}`);
  if (encerradoPeloTeste && !respondeuCdp) dizer(`[guarda] AVISO: o PID ${app.pid} não saiu sozinho; o teste encerrou o próprio filho`);
}

// Conferência final por script: nenhum electron.exe desta rodada pode ter sobrado.
const sobraram = electronsVivosDoPerfil(MARCADOR);
if (sobraram.length) {
  falhas++;
  dizer(`[guarda] FALHA DE LIMPEZA: electron.exe desta rodada ainda vivo, PIDs ${sobraram.join(', ')}`);
} else {
  dizer(`[guarda] limpeza: nenhum electron.exe desta rodada vivo (PIDs abertos pelo teste: ${pidsDesteTeste.join(', ')})`);
}

const casosDaGuarda = CASOS.filter((c) => !c.residuo).length;
dizer(`[guarda] resumo: ${casosDaGuarda - falhas} de ${casosDaGuarda} casos da guarda como esperado; ${falhas} falha(s); resíduo medido à parte (ver linha RESÍDUO)`);
writeFileSync(join(SAIDAS, `guarda-${rotulo}.txt`), linhas.join('\n') + '\n');
process.exit(falhas ? 1 : 0);
