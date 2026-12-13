'use strict';
/**
 * Escaneamento de PDFs do PC (só leitura de NOMES e de tamanho/data). Quem usa: main.js (canal pdfpc:escanear).
 * Este módulo não importa o Electron: roda em Node, e é testado assim (base-android\tests\escaneio.test.ts).
 *
 * O que faz: percorre as pastas pedidas (raizes), em ordem, e chama aoAchar para cada PDF encontrado. Não abre
 * nem lê o conteúdo do arquivo e não calcula hash. Não grava nada em disco.
 * Como faz: pilha explícita (sem recursão); fs.promises.opendir assíncrono; cede o laço de eventos a cada lote de
 * entradas; progresso no máximo 5 vezes por segundo; cancelamento checado a cada entrada; uma pasta que não abre
 * (acesso negado, sumiu) é pulada sem parar a varredura. Junções e links não são seguidos (ver realpath abaixo).
 */

const fs = require('fs');
const path = require('path');
const childProcess = require('child_process');

// Pastas que nunca entram: sistema, instalados e dados de programa. Comparação sem diferenciar maiúsculas.
const PASTAS_IGNORADAS = new Set([
  'windows', 'program files', 'program files (x86)', 'programdata', '$recycle.bin',
  'system volume information', 'appdata', 'node_modules', '.git',
]);

const LOTE_ENTRADAS = 200;          // a cada 200 entradas, o laço de eventos é cedido (a janela não congela)
const INTERVALO_PROGRESSO_MS = 200; // no máximo 5 avisos de progresso por segundo
const LIMITE_PADRAO = 50000;        // teto de PDFs achados numa varredura
const PROFUNDIDADE_MAXIMA = 64;     // quantos níveis de pasta a descida alcança (corta árvores anormalmente fundas)

/**
 * Diz se uma pasta deve ser pulada. Faz: confere o nome contra a lista acima e pula também as que começam com '$'
 * (lixeira e metadados do Windows) e com '.' (ocultas por convenção). Não lê o atributo oculto/sistema do Windows:
 * o Node não expõe esse atributo sem processo externo (fica como pendência no relatório).
 */
function ignorarPasta(nome) {
  const minusculo = nome.toLowerCase();
  return PASTAS_IGNORADAS.has(minusculo) || minusculo.startsWith('$') || minusculo.startsWith('.');
}

/** Cede a vez ao laço de eventos (espera o próximo ciclo de imediatos). */
const cederVez = () => new Promise((resolver) => setImmediate(resolver));

/**
 * Caminho real de uma pasta (sem links, junções nem nomes curtos), ou null se não der para ler. Faz: chama realpath
 * assíncrono. Usado para decidir se uma subpasta é a pasta de verdade (ver escanearPdfs).
 */
async function caminhoReal(caminho) {
  try { return await fs.promises.realpath(caminho); } catch { return null; }
}

/**
 * Faz a varredura. Recebe: raizes (lista de pastas, na ordem de prioridade), limite, profundidadeMaxima,
 * cancelado() (função que diz se parar), aoProgresso({pastasVistas, pdfsAchados, local}), aoAchar({caminho, bytes,
 * modificadoMs, pasta}) e agora() (relógio, injetável para teste). Devolve o resumo: pastasVistas, pdfsAchados,
 * interrompido, limiteAtingido.
 * Junções e pontos de montagem: uma subpasta só entra se o caminho real dela for a própria pasta dentro do caminho
 * real do pai (path.join(realPai, nome)). Junção aponta para outro lugar, então fica de fora mesmo que o Node a
 * reporte como pasta comum. Se o caminho real do pai não puder ser lido, nenhuma subpasta dele entra (falha fechada).
 * Dedup: um mesmo caminho (sem diferenciar maiúsculas) só sai uma vez, mesmo se a raiz se repetir.
 * O campo 'local' do progresso leva só o nome da pasta, não o caminho completo.
 */
async function escanearPdfs(opcoes) {
  const {
    raizes,
    limite = LIMITE_PADRAO,
    profundidadeMaxima = PROFUNDIDADE_MAXIMA,
    cancelado = () => false,
    aoProgresso = () => {},
    aoAchar = () => {},
    agora = () => Date.now(),
  } = opcoes;

  const pastasJaVistas = new Set();   // pastas já percorridas (evita repetir a mesma pasta por outra raiz)
  const arquivosJaVistos = new Set(); // PDFs já emitidos, por caminho minúsculo
  let pastasVistas = 0;
  let pdfsAchados = 0;
  let interrompido = false;
  let limiteAtingido = false;
  let ultimoProgresso = 0;

  // Emite o progresso se já passou o intervalo mínimo; senão não faz nada (limita a frequência).
  const avisarProgresso = (pasta) => {
    const momento = agora();
    if (momento - ultimoProgresso < INTERVALO_PROGRESSO_MS) return;
    ultimoProgresso = momento;
    aoProgresso({ pastasVistas, pdfsAchados, local: path.basename(pasta) });
  };

  for (const raiz of raizes) {
    if (interrompido || limiteAtingido) break;
    // Cada item da pilha leva a profundidade, para cortar a descida na profundidadeMaxima.
    const pilha = [{ caminho: path.resolve(raiz), profundidade: 0 }];
    while (pilha.length > 0) {
      if (cancelado()) { interrompido = true; break; }
      const { caminho: pasta, profundidade } = pilha.pop();
      const chave = pasta.toLowerCase();
      if (pastasJaVistas.has(chave)) continue;
      pastasJaVistas.add(chave);

      let dir;
      try { dir = await fs.promises.opendir(pasta); } catch { continue; } // acesso negado ou pasta sumida: pula
      pastasVistas++;
      // Caminho real desta pasta, usado para conferir as subpastas (junção não passa pela conferência).
      const realPasta = await caminhoReal(pasta);

      let contador = 0;
      try {
        for await (const entrada of dir) {
          contador++;
          if (contador % LOTE_ENTRADAS === 0) await cederVez();
          if (cancelado()) { interrompido = true; break; }
          // Links simbólicos são ignorados de saída.
          if (entrada.isSymbolicLink()) continue;
          const alvo = path.join(pasta, entrada.name);
          if (entrada.isDirectory()) {
            if (ignorarPasta(entrada.name)) continue;
            if (profundidade + 1 > profundidadeMaxima) continue;
            if (!realPasta) continue; // sem caminho real do pai: não desce (falha fechada)
            const realAlvo = await caminhoReal(alvo);
            // Só desce se o caminho real for a própria subpasta; junção ou ponto de montagem aponta para outro lugar.
            if (!realAlvo || realAlvo.toLowerCase() !== path.join(realPasta, entrada.name).toLowerCase()) continue;
            pilha.push({ caminho: alvo, profundidade: profundidade + 1 });
            continue;
          }
          if (!entrada.isFile() || !entrada.name.toLowerCase().endsWith('.pdf')) continue;
          const chaveArquivo = alvo.toLowerCase();
          if (arquivosJaVistos.has(chaveArquivo)) continue;
          arquivosJaVistos.add(chaveArquivo);
          let info;
          try { info = await fs.promises.stat(alvo); } catch { continue; } // sumiu entre a leitura da pasta e o stat
          pdfsAchados++;
          await aoAchar({ caminho: alvo, bytes: info.size, modificadoMs: info.mtimeMs, pasta: path.basename(pasta) });
          if (pdfsAchados >= limite) { limiteAtingido = true; break; }
        }
      } finally {
        await dir.close().catch(() => {}); // a pasta já pode ter fechado sozinha ao fim da leitura
      }
      avisarProgresso(pasta);
      if (interrompido || limiteAtingido) break;
    }
  }

  return { pastasVistas, pdfsAchados, interrompido, limiteAtingido };
}

// Comando fixo que lista as unidades FIXAS locais (DriveType=3: não rede, não removível, não óptica). Os argumentos
// são constantes, sem texto de usuário. Não é montado por concatenação de string.
const ARGUMENTOS_UNIDADES = [
  '-NoProfile', '-NonInteractive', '-Command',
  'Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3" | ForEach-Object { $_.DeviceID }',
];
const TEMPO_LIMITE_UNIDADES_MS = 8000;

/**
 * Caminho absoluto do PowerShell do próprio Windows: %SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe.
 * Faz: monta o caminho a partir da variável do sistema (SystemRoot, ou WINDIR se faltar) e confere que o arquivo existe.
 * Se não existir, lança 'powershell-ausente' (quem chama cai no fallback). Nome nu não é usado: o Windows procuraria
 * no diretório atual e no PATH, o que um arquivo plantado poderia aproveitar. (Auditoria, A1.)
 */
function caminhoPowerShell(ambiente = process.env, existe = fs.existsSync) {
  const raizSistema = ambiente.SystemRoot || ambiente.WINDIR;
  if (!raizSistema) throw new Error('sem-raiz-do-sistema');
  const caminho = path.join(raizSistema, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  if (!existe(caminho)) throw new Error('powershell-ausente');
  return caminho;
}

/**
 * Executor padrão: roda o PowerShell do sistema (caminho absoluto) com os argumentos fixos acima, sem janela e com
 * tempo limite. Faz: chama execFile com array de argumentos (sem shell). Devolve uma Promise com a saída (texto);
 * rejeita se o caminho não existir, se o comando falhar ou se estourar o tempo. execFile é injetável para teste.
 */
function executorPadrao(execFile = childProcess.execFile) {
  return new Promise((resolver, rejeitar) => {
    let caminho;
    try { caminho = caminhoPowerShell(); } catch (erro) { rejeitar(erro); return; }
    execFile(caminho, ARGUMENTOS_UNIDADES, { windowsHide: true, timeout: TEMPO_LIMITE_UNIDADES_MS }, (erro, saida) => {
      if (erro) rejeitar(erro); else resolver(String(saida));
    });
  });
}

/**
 * Lê as unidades fixas. Faz: chama o executor (padrão: o PowerShell acima), separa a saída por linha e aceita só o
 * formato de unidade ("C:"). Se o executor falhar ou estourar o tempo, ou não devolver nenhuma unidade válida,
 * devolve a lista de fallback (C:) com um aviso. Nunca lança: a varredura sempre segue.
 * Devolve { unidades: ['C:', ...], aviso: '' ou texto curto }.
 */
async function lerUnidadesFixas(executor = executorPadrao) {
  try {
    const saida = await executor();
    const unidades = String(saida).split(/\r?\n/).map((l) => l.trim()).filter((l) => /^[A-Z]:$/.test(l));
    if (unidades.length === 0) return { unidades: ['C:'], aviso: 'Nenhuma unidade fixa lida; só C: foi varrido.' };
    return { unidades: [...new Set(unidades)], aviso: '' };
  } catch {
    return { unidades: ['C:'], aviso: 'Não deu para listar as unidades fixas; só C: foi varrido.' };
  }
}

module.exports = {
  escanearPdfs, ignorarPasta, lerUnidadesFixas, executorPadrao, caminhoPowerShell,
  PASTAS_IGNORADAS, LIMITE_PADRAO, PROFUNDIDADE_MAXIMA, ARGUMENTOS_UNIDADES,
};
