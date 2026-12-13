'use strict';
/**
 * Processo principal do PDF PC (Electron). Roda no Windows e é o único que fala com o sistema de arquivos,
 * com o diálogo de abrir e salvar, com o Explorer e com o navegador. A tela (o app em base-android) só recebe
 * ids opacos e bytes lidos aqui, pela ponte preload.js (window.pdfpc). Quem chama: o próprio Electron, ao
 * abrir o app (ou um "Abrir com" de um segundo processo, que cai no evento second-instance).
 * Modos de teste (PDFPC_DEV e PDFPC_SMOKE) ficam atrás de MODO_TESTE; em produção não há atalho de teste.
 */
const { app, BrowserWindow, Menu, session, dialog, ipcMain, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { fileURLToPath, pathToFileURL } = require('url');
// Motor do escaneamento de PDFs (só lê nomes; sem Electron): fica num arquivo próprio para o teste em Node.
const { escanearPdfs, lerUnidadesFixas, LIMITE_PADRAO } = require('./escaneio');

const MB = 1024 * 1024;
const TITULO_APP = 'PDF PC';              // título da janela e nome conferido na fumaça
const CODIGO_SEGUNDA_INSTANCIA = 2;       // código de saída quando já há outra janela aberta
const TEMPO_LIMITE_FUMACA_MS = 12000;     // a fumaça sai sozinha depois disso, mesmo se algum teste travar
const TAMANHO_UNIDADE_WINDOWS = 3;        // tamanho de "C:\" no início de um caminho absoluto
const MAX_LINK = 2048;                    // tamanho máximo de um link que a tela pede para abrir
const MAX_NOME_AVISO = 120;               // nome de arquivo mostrado num aviso (corta o resto)

// Espelho de base-android/src/core/convert/formatos.ts (ENTRADAS) e limites.ts.
// tests/desktop-ponte.test.ts confere se estas listas continuam iguais às originais.
const FAMILIA_POR_EXTENSAO = {
  pdf: 'pdf',
  docx: 'zip', docm: 'zip', odt: 'zip', xlsx: 'zip', xlsm: 'zip', ods: 'zip', pptx: 'zip', pptm: 'zip', odp: 'zip',
  doc: 'ole', xls: 'ole',
  epub: 'zip',
  rtf: 'texto', txt: 'texto', text: 'texto', md: 'texto', markdown: 'texto', csv: 'texto', htm: 'texto', html: 'texto', xhtml: 'texto',
  svg: 'texto',
  jpg: 'imagem', jpeg: 'imagem', png: 'imagem', webp: 'imagem', gif: 'imagem', bmp: 'imagem', tif: 'imagem', tiff: 'imagem',
  heic: 'imagem', heif: 'imagem',
};
// svg tem teto próprio (limites.ts, LIMITES.svg), por isso fica fora da família texto.
const TETO_POR_FAMILIA = { pdf: 300 * MB, zip: 100 * MB, ole: 50 * MB, texto: 20 * MB, imagem: 50 * MB, svg: 5 * MB };

const RESERVADOS = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_CAMINHO = 1024;
const MAX_ABRIR = 20;      // arquivos por escolha no diálogo
const MAX_PENDENTES = 20;  // arquivos de "Abrir com" esperando a tela buscar
// ids guardados ao mesmo tempo: os do "Abrir com" (100) mais os de um escaneamento inteiro (até LIMITE_PADRAO).
const MAX_REGISTRO = LIMITE_PADRAO + 100;
const MAX_SALVOS = 50;     // arquivos salvos pelo app guardados (Mostrar na pasta e Abrir usam o id)
// Extensões que o app abre de um arquivo que ele mesmo salvou: as saídas de SAIDAS (core/convert/formatos.ts),
// menos html (abriria no navegador com scripts). Teste de paridade em tests/desktop-ponte.test.ts.
const EXTENSOES_SALVAS = new Set(['csv', 'docx', 'epub', 'jpg', 'md', 'odp', 'ods', 'odt', 'pdf', 'png', 'pptx', 'rtf', 'tiff', 'txt', 'webp', 'xls', 'xlsx']);

// Página que a janela carrega: o app compilado (base-android\dist) e, se ele não existir, a página de reserva
// index.html da raiz. A escolha é feita uma vez, na inicialização.
const PAGINA_APP = (() => {
  const compilado = path.join(__dirname, 'base-android', 'dist', 'index.html');
  return fs.existsSync(compilado) ? compilado : path.join(__dirname, 'index.html');
})();

// Pasta do app: tudo o que a janela pode ler do disco fica dentro dela (ver pedidoPermitido).
const PASTA_APP = path.dirname(PAGINA_APP);
// Modo de desenvolvimento (DevTools, devtools://) e modo de teste (gravação direta, fumaça). Em produção, os dois ficam desligados.
const MODO_DEV = process.env.PDFPC_DEV === '1';
const MODO_TESTE = MODO_DEV || process.env.PDFPC_SMOKE === '1';
// Guarda de depuração (12/12/2026): o pacote de produção não aceita porta nem inspetor de depuração. Sem isso,
// qualquer processo do mesmo usuário lê e dirige a janela pela porta (achado do Heitor, baixo).
// Só PDFPC_DEV=1 libera porta e inspetor. PDFPC_SMOKE NÃO libera (correção do Rafael, 12/12/2026): a fumaça não usa
// porta, então um SMOKE solto não pode abrir a depuração.
// Os switches são lidos pelo próprio Chromium (app.commandLine), que aceita "--", "-" e "/" e não diferencia maiúsculas.
const SWITCHES_DE_DEPURACAO = ['remote-debugging-port', 'remote-debugging-pipe', 'inspect', 'inspect-brk', 'inspect-brk-node', 'inspect-port', 'inspect-publish-uid'];
const DEPURACAO_PEDIDA = SWITCHES_DE_DEPURACAO.some((nome) => app.commandLine.hasSwitch(nome));
const BLOQUEAR_DEPURACAO = DEPURACAO_PEDIDA && !MODO_DEV; // sem PDFPC_DEV=1 (inclusive com PDFPC_SMOKE), o app sai antes de abrir janela
const CODIGO_DEPURACAO_RECUSADA = 3;                        // código de saída quando a guarda recusa o switch

// Rede da partida (teste de rede do Wesley, 12/12/2026): sem proxy, o Chromium não procura proxy automático
// (wpad, PAC) nem consulta a rede por ele. Tem de ser ligado antes de app.whenReady, por isso fica no topo.
app.commandLine.appendSwitch('no-proxy-server');
// Endereços IPv4 da rede local e de loopback (127, 10, 192.168, 169.254, 0 e 172.16 a 172.31): nunca são abertos por link.
const IP_LOCAL = /^(127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(1[6-9]|2\d|3[01])\.)/;

/**
 * Filtro de rede da janela. Analisa o endereço com new URL (nunca com startsWith).
 * file: só com host vazio e dentro da pasta do app (file://servidor/... é recusado: pode abrir autenticação de rede no Windows).
 * Nenhum endereço de rede é aberto aqui: a função só decide.
 */
function pedidoPermitido(endereco) {
  let u;
  try { u = new URL(endereco); } catch { return false; }
  if (u.protocol === 'blob:' || u.protocol === 'data:') return true;
  if (u.protocol === 'devtools:') return MODO_DEV;
  if (u.protocol !== 'file:' || u.hostname !== '') return false;
  let arquivo;
  try { arquivo = fileURLToPath(u); } catch { return false; }
  return arquivo.toLowerCase().startsWith(PASTA_APP.toLowerCase() + path.sep);
}

/** Link de PDF que a tela pede para abrir: só https e mailto, sem credenciais e sem endereço local. */
function linkPermitido(endereco) {
  if (typeof endereco !== 'string' || endereco.length > MAX_LINK) return false;
  let u;
  try { u = new URL(endereco); } catch { return false; }
  if (u.username || u.password) return false;
  if (u.protocol === 'mailto:') return true;
  if (u.protocol !== 'https:') return false;
  // Tira o ponto final do nome (FQDN): "localhost." é o mesmo host que "localhost" (auditoria, A4).
  const host = u.hostname.toLowerCase().replace(/\.+$/, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.startsWith('[') || IP_LOCAL.test(host)) return false;
  return true;
}

/**
 * Abre o link no navegador do Windows (ação do usuário, já confirmada na tela). Nunca abre dentro do app.
 * Confere de novo com linkPermitido antes; o log só diz que recusou ou que o navegador não abriu (sem o endereço).
 */
function abrirLinkExterno(endereco) {
  if (!linkPermitido(endereco)) { console.log('[pdfpc] link recusado (esquema ou endereço não permitido)'); return; }
  shell.openExternal(new URL(endereco).href).catch(() => console.log('[pdfpc] o navegador do Windows não abriu o link'));
}

// Ícone da janela: o da pasta instalador\assets (desenvolvimento, versão nova da Íris) e, se não houver, o que
// acompanha o app instalado (resources\app\pdfpc-256.png). Se nenhum existir, a janela sai com o ícone padrão.
const ICONE_APP = [path.join(__dirname, 'instalador', 'assets', 'pdfpc-256.png'), path.join(__dirname, 'pdfpc-256.png')].find((c) => fs.existsSync(c));
let janela = null;
let janelaPronta = false;          // true depois do did-finish-load
const registro = new Map();        // id -> { caminho, tamanho }: a tela só recebe o id, nunca o caminho
const pendentes = [];              // { id, nome, tamanho } aguardando arquivosIniciais()

/** Resultado de recusa de um caminho: ok false e um motivo fixo (formato, tamanho, link...) que a tela traduz em aviso. */
function recusa(motivo, extra = {}) { return { ok: false, motivo, ...extra }; }

/**
 * Confere um caminho que nasceu fora da tela (diálogo, linha de comando, segunda instância).
 * Devolve o caminho real, já conferido. Motivos são códigos fixos: o caminho não vai para o log nem para a tela.
 */
function conferirCaminho(entrada) {
  if (typeof entrada !== 'string' || entrada.length === 0 || entrada.length > MAX_CAMINHO) return recusa('caminho-invalido');
  // Só caminho absoluto com letra de unidade: recusa \\servidor, \\?\, relativo e barra normal.
  if (!/^[A-Za-z]:\\/.test(entrada)) return recusa('caminho-invalido');
  if (/[\u0000-\u001f<>"|?*]/.test(entrada)) return recusa('caminho-invalido');
  const resto = entrada.slice(TAMANHO_UNIDADE_WINDOWS);
  if (resto.includes(':')) return recusa('fluxo-alternativo');   // arquivo.pdf:fluxo
  if (resto.includes('\\\\')) return recusa('caminho-invalido'); // barras duplicadas
  for (const parte of resto.split('\\')) {
    if (parte.length === 0) return recusa('caminho-invalido');
    if (/[. ]$/.test(parte)) return recusa('nome-invalido');     // ponto ou espaço no fim
    const base = parte.includes('.') ? parte.slice(0, parte.indexOf('.')) : parte;
    if (RESERVADOS.test(base)) return recusa('nome-reservado');  // CON, NUL, COM1...
  }
  const ext = path.extname(entrada).slice(1).toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(FAMILIA_POR_EXTENSAO, ext)) return recusa('formato');
  const familia = FAMILIA_POR_EXTENSAO[ext];
  let info;
  try { info = fs.lstatSync(entrada); } catch { return recusa('nao-existe'); }
  if (info.isSymbolicLink()) return recusa('link');
  if (!info.isFile()) return recusa('nao-arquivo');
  let real;
  try { real = fs.realpathSync.native(entrada); } catch { return recusa('nao-existe'); }
  // Junção, pasta ligada ou nome curto (ARQUIV~1) mudam o caminho real: recusa. A pasta do OneDrive não muda.
  if (real.toLowerCase() !== path.resolve(entrada).toLowerCase()) return recusa('caminho-nao-canonico');
  if (info.size === 0) return recusa('vazio');
  const teto = ext === 'svg' ? TETO_POR_FAMILIA.svg : TETO_POR_FAMILIA[familia];
  if (info.size > teto) return recusa('tamanho', { limiteMb: Math.round(teto / MB) });
  return { ok: true, caminho: real, nome: path.basename(real), tamanho: info.size };
}

/** Só a página do próprio app, carregada do disco, fala com o principal (sem iframe e sem link externo). */
function remetenteConfiavel(evento) {
  try {
    if (!janela || evento.sender !== janela.webContents) return false;
    const quadro = evento.senderFrame;
    if (!quadro || quadro.frameTreeNodeId !== evento.sender.mainFrame.frameTreeNodeId) return false;
    const url = new URL(quadro.url);
    if (url.protocol !== 'file:') return false;
    return fileURLToPath(url).toLowerCase() === PAGINA_APP.toLowerCase();
  } catch {
    return false;
  }
}

/**
 * Guarda um arquivo aceito e devolve só { id, nome, tamanho } para a tela. O id é um UUID aleatório (opaco).
 * O mapa tem teto (MAX_REGISTRO): ao passar, o mais antigo sai.
 */
function registrar(info) {
  const id = crypto.randomUUID();
  registro.set(id, info);
  while (registro.size > MAX_REGISTRO) registro.delete(registro.keys().next().value);
  return { id, nome: info.nome, tamanho: info.tamanho };
}

/**
 * Arquivos que o próprio app salvou (download concluído pelo "Salvar como"). Mapa separado do registro de leitura:
 * a tela recebe só o id e o nome sugerido; o caminho fica aqui e só sai para o shell depois de conferido.
 */
const salvos = new Map();  // id -> caminho
function registrarSalvo(caminho) {
  const id = crypto.randomUUID();
  salvos.set(id, caminho);
  while (salvos.size > MAX_SALVOS) salvos.delete(salvos.keys().next().value);
  return id;
}

/** Devolve o caminho real do arquivo salvo, se ele ainda existe, é arquivo comum e tem extensão permitida. Senão, lança. */
function conferirSalvo(id) {
  if (typeof id !== 'string' || !UUID.test(id)) throw new Error('id-invalido');
  const caminho = salvos.get(id);
  if (!caminho) throw new Error('nao-encontrado');
  let info;
  try { info = fs.lstatSync(caminho); } catch { throw new Error('nao-encontrado'); }
  if (info.isSymbolicLink() || !info.isFile()) throw new Error('nao-arquivo');
  let real;
  try { real = fs.realpathSync.native(caminho); } catch { throw new Error('nao-encontrado'); }
  if (real.toLowerCase() !== path.resolve(caminho).toLowerCase()) throw new Error('caminho-nao-canonico');
  if (real.slice(TAMANHO_UNIDADE_WINDOWS).includes(':')) throw new Error('fluxo-alternativo');
  if (!EXTENSOES_SALVAS.has(path.extname(real).slice(1).toLowerCase())) throw new Error('extensao-nao-permitida');
  return real;
}

/** Modo de teste (PDFPC_TESTE_SHELL=1): o shell não é chamado; a ação vai para o arquivo PDFPC_TESTE_ACOES, se houver. */
function ehStubDeShell() { return MODO_TESTE && process.env.PDFPC_TESTE_SHELL === '1'; }
function registrarAcaoTeste(acao, caminho) {
  const arquivo = process.env.PDFPC_TESTE_ACOES;
  if (arquivo) fs.appendFileSync(arquivo, JSON.stringify({ acao, caminho }) + '\n');
}

// Corretor ortográfico com dicionários embutidos (sem download). A pasta "dicionarios" fica ao lado do main.js
// (dentro do programa). Os nomes dos .bdic são os que o Chromium deste Electron espera (fonte: zip oficial
// hunspell_dictionaries.zip da release v45.7.0; SHA-256 no dicionarios\LEIA-ME.md).
// Em modo de teste, PDFPC_TESTE_DICIONARIOS troca a pasta (usado no controle negativo: pasta vazia, sem dicionário).
const PASTA_DICIONARIOS_EMBUTIDOS = (MODO_TESTE && process.env.PDFPC_TESTE_DICIONARIOS) || path.join(__dirname, 'dicionarios');
const DICIONARIOS_EMBUTIDOS = ['pt-BR-3-0.bdic', 'en-US-10-2.bdic'];
const IDIOMAS_CORRETOR = ['pt-BR', 'en-US'];
// Endereço de download do dicionário: nunca deve ser usado. Loopback sem servidor; pedidoPermitido o recusa.
const URL_DOWNLOAD_CORRETOR = 'http://127.0.0.1:9/sem-download/';

/**
 * Prepara o corretor: copia os .bdic embutidos para a pasta de dicionários do perfil quando faltam ou têm
 * tamanho diferente, e liga os idiomas pt-BR e en-US. Quem chama: whenReady (antes de criarJanela).
 * Se a cópia falhar, avisa no console e segue: sem dicionário, o corretor fica sem palavras marcadas.
 */
function prepararCorretor() {
  // Pasta de dicionários do perfil. Medido (teste p6, --user-data-dir): o corretor em inglês leu os .bdic desta pasta,
  // e sem eles há tentativa de download (n1). Não separado: sessionData e userData (no teste, são a mesma pasta).
  // Português: não atribuído aos arquivos (ver dicionarios\LEIA-ME.md).
  const pastaPerfil = path.join(app.getPath('sessionData'), 'Dictionaries');
  try {
    fs.mkdirSync(pastaPerfil, { recursive: true });
    for (const nome of DICIONARIOS_EMBUTIDOS) {
      const origem = path.join(PASTA_DICIONARIOS_EMBUTIDOS, nome);
      const destino = path.join(pastaPerfil, nome);
      const tamanhoOrigem = fs.statSync(origem).size;
      const tamanhoDestino = fs.statSync(destino, { throwIfNoEntry: false })?.size;
      // Copia só quando falta ou o tamanho difere (evita regravar a cada início).
      if (tamanhoDestino !== tamanhoOrigem) fs.copyFileSync(origem, destino);
    }
  } catch (erro) {
    console.warn(`[corretor] não copiei os dicionários embutidos: ${erro.message}`);
  }
  // Ordem: primeiro o endereço de download (bloqueado), depois idiomas e ligar o corretor.
  const sessao = session.defaultSession;
  sessao.setSpellCheckerDictionaryDownloadURL(URL_DOWNLOAD_CORRETOR);
  sessao.setSpellCheckerLanguages(IDIOMAS_CORRETOR);
  sessao.setSpellCheckerEnabled(true);
}

/**
 * Registro do corretor ortográfico, SÓ em modo de teste (grava no arquivo de PDFPC_TESTE_ACOES). Anota os eventos de
 * dicionário (iniciado, baixando, pronto, falhou), os idiomas do corretor e o menu de contexto com a palavra marcada e
 * as sugestões. Só observa: não muda o corretor. Usado pelo teste de rede do Wesley (12/12/2026). Quem chama: whenReady.
 */
function registrarCorretorDeTeste() {
  const sessao = session.defaultSession;
  // Eventos de dicionário do Electron: cada um recebe o código do idioma; o código vai para o arquivo de teste.
  for (const evento of ['spellcheck-dictionary-initialized', 'spellcheck-dictionary-download-begin', 'spellcheck-dictionary-download-success', 'spellcheck-dictionary-download-failure']) {
    sessao.on(evento, (_e, idioma) => registrarAcaoTeste(evento, String(idioma ?? '')));
  }
  registrarAcaoTeste('corretor-idiomas', sessao.getSpellCheckerLanguages().join(','));
  registrarAcaoTeste('corretor-ativo', String(sessao.isSpellCheckerEnabled()));
  // Menu de contexto da janela: mostra a palavra que o corretor marcou e até cinco sugestões (só para o teste; o menu não aparece).
  janela.webContents.on('context-menu', (_e, params) => {
    const resumo = {
      editavel: params.isEditable,
      palavra: params.misspelledWord || '',
      sugestoes: (params.dictionarySuggestions || []).slice(0, 5),
      campo: params.inputFieldType,
      x: params.x,
      y: params.y,
    };
    registrarAcaoTeste('menu-contexto', JSON.stringify(resumo));
  });
}

/** Caminhos de "Abrir com" (argv de início ou de segunda instância). Ignora opções (--algo, -algo) e o '.' do modo de desenvolvimento. */
function caminhosDaLinhaDeComando(argv) {
  return argv.slice(1).filter((a) => typeof a === 'string' && !a.startsWith('-') && a !== '.');
}

/** Nome que a tela mostra numa recusa: só o nome do arquivo, sem pasta, e com limite de tamanho. */
function nomeParaAviso(caminho) {
  const nome = typeof caminho === 'string' ? path.basename(caminho) : '';
  return (nome || 'arquivo').slice(0, MAX_NOME_AVISO);
}

/**
 * Recebe caminhos de "Abrir com" (linha de comando ou segunda instância). Cada um é conferido; o aceito vai para
 * pendentes e o recusado também (com motivo, para a tela avisar). Avisa a tela só se a janela já carregou.
 */
function receberCaminhos(lista) {
  const novos = enfileirarCaminhos(lista);
  // Só um aviso sem dados: a tela busca a lista com arquivosIniciais(), então nada se perde se o aviso chegar antes.
  if (novos > 0 && janelaPronta && janela) janela.webContents.send('pdfpc:abrir-com');
}

/**
 * Só põe os caminhos na fila (sem avisar a tela). Faz: confere cada um, registra o aceito e guarda a recusa com o
 * motivo. Devolve quantos entraram. receberCaminhos usa esta função e depois avisa. O teste de fumaça também usa esta
 * função, para não disputar a fila com a própria tela (que pede a fila ao receber o aviso).
 */
function enfileirarCaminhos(lista) {
  let novos = 0;
  for (const caminho of lista) {
    if (pendentes.length >= MAX_PENDENTES) break;
    const r = conferirCaminho(caminho);
    if (!r.ok) {
      // A recusa também vai para a tela (aviso), no mesmo lugar dos aceitos; a tela não recebe caminho, só nome e motivo.
      pendentes.push({ id: '', nome: nomeParaAviso(caminho), tamanho: 0, recusa: { motivo: r.motivo, limiteMb: r.limiteMb } });
      novos++;
      continue;
    }
    pendentes.push(registrar(r));
    novos++;
  }
  return novos;
}

// Estado do escaneamento: se um está correndo, se a tela pediu parada, e os ids do último (saem do registro quando
// um novo começa, para a lista não crescer sem limite).
let escaneando = false;
let pedidoCancelar = false;
const escaneadosIds = new Set();

/**
 * Caminho para "Mostrar na pasta" (auditoria, A2). Faz: se o id é de um PDF achado pelo escaneamento, confere o arquivo
 * pelas mesmas regras do "Abrir com" (conferirCaminho: arquivo comum, sem link, existe, extensão da lista) e exige
 * extensão .pdf. Se não for escaneado, usa a conferência dos salvos (conferirSalvo). Devolve o caminho real ou lança
 * erro (a tela mostra aviso). Só o Explorer seleciona o arquivo: nada é aberto nem executado aqui.
 */
function caminhoParaMostrar(id) {
  if (typeof id === 'string' && escaneadosIds.has(id)) {
    const info = registro.get(id);
    if (!info) throw new Error('nao-encontrado');
    if (path.extname(info.caminho).toLowerCase() !== '.pdf') throw new Error('formato');
    const r = conferirCaminho(info.caminho);
    if (!r.ok) throw new Error(r.motivo);
    return r.caminho;
  }
  return conferirSalvo(id);
}

/**
 * Pastas onde o escaneamento começa, na ordem de prioridade: as do usuário (Documentos, Downloads, Área de Trabalho,
 * Imagens, OneDrive) e depois a raiz de cada unidade FIXA (C:\, D:\...; a lista vem de lerUnidadesFixas, que cai para
 * C: se não conseguir ler). Faz: junta sem repetir e tira as que não existem. Devolve { raizes, aviso }; o aviso vai
 * para a tela quando a lista de unidades falhou. Só com PDFPC_DEV=1 e PDFPC_TESTE_RAIZES (lista com ';') troca pela
 * árvore de teste, sem ler unidades.
 */
async function raizesDoEscaneamento() {
  if (MODO_DEV && process.env.PDFPC_TESTE_RAIZES) return { raizes: process.env.PDFPC_TESTE_RAIZES.split(';').filter(Boolean), aviso: '' };
  const candidatas = [app.getPath('documents'), app.getPath('downloads'), app.getPath('desktop'), app.getPath('pictures')];
  if (process.env.OneDrive) candidatas.push(process.env.OneDrive);
  const fixas = await lerUnidadesFixas();
  for (const unidade of fixas.unidades) candidatas.push(`${unidade}\\`);
  const raizes = [...new Set(candidatas)].filter((p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } });
  return { raizes, aviso: fixas.aviso };
}

/**
 * Roda uma varredura e devolve a lista para a tela. Faz: limpa os ids do escaneamento anterior; para cada PDF achado
 * passa pela mesma conferência do "Abrir com" (conferirCaminho: recusado não entra) e guarda no registro de ids; manda
 * o progresso para a janela. A tela recebe só id, nome, pasta (nome, não caminho), tamanho e data. Nunca o caminho.
 */
async function rodarEscaneamento() {
  escaneando = true;
  pedidoCancelar = false;
  for (const id of escaneadosIds) registro.delete(id);
  escaneadosIds.clear();
  const itens = [];
  let resumo;
  let aviso = '';
  try {
    const raizes = await raizesDoEscaneamento();
    aviso = raizes.aviso;
    resumo = await escanearPdfs({
      raizes: raizes.raizes,
      cancelado: () => pedidoCancelar,
      aoProgresso: (progresso) => { if (janela && !janela.isDestroyed()) janela.webContents.send('pdfpc:escanear-progresso', progresso); },
      aoAchar: (achado) => {
        const r = conferirCaminho(achado.caminho);
        if (!r.ok) return;
        const reg = registrar(r);
        escaneadosIds.add(reg.id);
        itens.push({ id: reg.id, nome: reg.nome, pasta: achado.pasta, bytes: achado.bytes, modificadoMs: Math.round(achado.modificadoMs) });
      },
    });
  } finally {
    escaneando = false;
    pedidoCancelar = false;
  }
  // aviso: texto curto quando alguma parte da lista de unidades não pôde ser lida (vazio quando tudo deu certo).
  return { ok: true, itens, total: itens.length, interrompido: resumo.interrompido, limiteAtingido: resumo.limiteAtingido, aviso };
}

/**
 * Registra os canais que a tela pode chamar (preload.js expõe cada um). Todo canal confere o remetente
 * (remetenteConfiavel) antes de fazer qualquer coisa; quem não passa recebe erro "nao-autorizado".
 */
function registrarIpc() {
  const negar = () => { throw new Error('nao-autorizado'); };

  // Versão do app (para a tela mostrar em Sobre).
  ipcMain.handle('pdfpc:versao', (evento) => {
    if (!remetenteConfiavel(evento)) negar();
    return app.getVersion();
  });

  // Abre a janela "Abrir" do Windows (filtro com os formatos aceitos). Cada caminho escolhido passa por conferirCaminho;
  // a lista é cortada em MAX_ABRIR, e o que sobra vai como recusa "quantidade".
  ipcMain.handle('pdfpc:abrir-arquivos', async (evento) => {
    if (!remetenteConfiavel(evento)) negar();
    // Teste automático (só em modo de teste): PDFPC_TESTE_ESCOLHA=<caminho>|<caminho> dispensa a janela. Mesma validação.
    const teste = MODO_TESTE && process.env.PDFPC_TESTE_ESCOLHA ? process.env.PDFPC_TESTE_ESCOLHA.split('|') : null;
    const escolha = teste ? { canceled: false, filePaths: teste } : await dialog.showOpenDialog(BrowserWindow.fromWebContents(evento.sender), {
      title: 'Abrir arquivo',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Documentos suportados', extensions: Object.keys(FAMILIA_POR_EXTENSAO) }],
    });
    if (escolha.canceled) return { arquivos: [], recusados: 0, recusas: [] };
    const arquivos = [];
    const recusas = [];
    for (const caminho of escolha.filePaths.slice(MAX_ABRIR)) {
      recusas.push({ nome: nomeParaAviso(caminho), motivo: 'quantidade' });
    }
    for (const caminho of escolha.filePaths.slice(0, MAX_ABRIR)) {
      const r = conferirCaminho(caminho);
      if (r.ok) arquivos.push(registrar(r));
      else recusas.push({ nome: nomeParaAviso(caminho), motivo: r.motivo, limiteMb: r.limiteMb });
    }
    return { arquivos, recusados: recusas.length, recusas };
  });

  // Entrega e esvazia a fila de "Abrir com" (cada item sai uma vez).
  ipcMain.handle('pdfpc:arquivos-iniciais', (evento) => {
    if (!remetenteConfiavel(evento)) negar();
    return pendentes.splice(0);
  });

  // Escaneamento de PDFs: a tela pede (pdfpc:escanear) e pode pedir parada (pdfpc:escanear-cancelar). Só a janela
  // confiável chama; enquanto um escaneamento corre, outro pedido recebe "em-andamento".
  ipcMain.handle('pdfpc:escanear', async (evento) => {
    if (!remetenteConfiavel(evento)) negar();
    if (escaneando) return { ok: false, motivo: 'em-andamento' };
    return rodarEscaneamento();
  });

  // Pedido de parada: vale só para o escaneamento que está correndo, e só da janela confiável.
  ipcMain.on('pdfpc:escanear-cancelar', (evento) => {
    if (remetenteConfiavel(evento) && escaneando) pedidoCancelar = true;
  });

  // Lê os bytes de um arquivo aceito, pelo id. Uma leitura por id (o id sai do registro), e o arquivo é conferido de novo
  // antes: se mudou de tamanho desde a escolha, a leitura é recusada.
  ipcMain.handle('pdfpc:ler-arquivo', async (evento, id) => {
    if (!remetenteConfiavel(evento)) negar();
    if (typeof id !== 'string' || !UUID.test(id)) throw new Error('id-invalido');
    const info = registro.get(id);
    if (!info) throw new Error('nao-encontrado');
    // "Abrir com" lê uma vez (o id sai do registro). Um id do escaneamento pode ser lido de novo enquanto o registro
    // existir (auditoria, A3): a lista da Procurar PDFs abre o mesmo arquivo mais de uma vez.
    if (!escaneadosIds.has(id)) registro.delete(id);
    const r = conferirCaminho(info.caminho);
    if (!r.ok) throw new Error(r.motivo);
    if (r.tamanho !== info.tamanho) throw new Error('mudou-desde-a-escolha');
    return new Uint8Array(await fs.promises.readFile(r.caminho));
  });

  // Mostrar na pasta: abre o Explorer com o arquivo selecionado (nunca uma pasta digitada pela tela).
  ipcMain.handle('pdfpc:mostrar-na-pasta', (evento, id) => {
    if (!remetenteConfiavel(evento)) negar();
    const caminho = caminhoParaMostrar(id);
    if (ehStubDeShell()) { registrarAcaoTeste('mostrar', caminho); return { ok: true }; }
    shell.showItemInFolder(caminho);
    return { ok: true };
  });

  // Abrir: abre o arquivo salvo com o programa padrão. Só extensões de SAIDAS; .exe, .bat, .ps1 etc. são recusados.
  ipcMain.handle('pdfpc:abrir-salvo', async (evento, id) => {
    if (!remetenteConfiavel(evento)) negar();
    const caminho = conferirSalvo(id);
    if (ehStubDeShell()) { registrarAcaoTeste('abrir', caminho); return { ok: true }; }
    const erro = await shell.openPath(caminho); // devolve texto de erro; vazio quando deu certo
    return { ok: erro === '' };
  });
}

/**
 * Cria a janela do app. Faz: tamanho, título, ícone, sem menu, web preferences seguras (sandbox, sem nodeIntegration,
 * contextIsolation, DevTools só em dev). Bloqueia navegação e janela nova (link abre fora, pelo navegador do Windows).
 * Em modo fumaça, liga os testes automáticos (testesDeFumaca) quando a página carrega.
 */
function criarJanela() {
  janelaPronta = false;
  janela = new BrowserWindow({
    width: 1100,
    height: 780,
    minWidth: 800,   // menor largura que a janela aceita (px lógicos); abaixo disso o layout quebra (não verificado visualmente)
    minHeight: 600,  // menor altura que a janela aceita (px lógicos)
    title: TITULO_APP,
    icon: ICONE_APP,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: MODO_DEV,
    },
  });
  janela.removeMenu();                                          // sem barra de menus em inglês (File, Edit, View)
  janela.on('page-title-updated', (evento) => evento.preventDefault()); // o título fica "PDF PC" (a página não troca)
  janela.on('closed', () => { janela = null; janelaPronta = false; });

  // Sem rede: bloqueia qualquer navegação para fora do arquivo local.
  janela.webContents.on('will-navigate', (evento) => evento.preventDefault());
  // Janela nova (link de PDF): nunca abre dentro do app; só https e mailto saem, pelo navegador do Windows.
  janela.webContents.setWindowOpenHandler(({ url }) => { abrirLinkExterno(url); return { action: 'deny' }; });
  janela.webContents.on('did-finish-load', () => { janelaPronta = true; });

  // Teste de fumaça (só quando PDFPC_SMOKE=1): registra erros e fecha sozinho.
  // Com PDFPC_TESTE_PASTA=<pasta>, roda também os testes de ligação com o Windows e sai com 1 se algo falhar.
  if (process.env.PDFPC_SMOKE === '1') {
    const pastaTeste = process.env.PDFPC_TESTE_PASTA;
    let testesConcluidos = !pastaTeste;
    janela.webContents.on('console-message', (e) => { if (e.level === 'error' || e.level === 'warning') console.log('[console]', e.level, e.message); });
    janela.webContents.on('did-fail-load', (e, codigo, descricao, url) => console.log('[falha ao carregar]', codigo, descricao, url));
    janela.webContents.on('did-finish-load', () => {
      console.log('[carregou]', janela.webContents.getURL(), '| titulo:', janela.getTitle());
      if (pastaTeste) {
        testesDeFumaca(janela, pastaTeste)
          .then((falhas) => { testesConcluidos = true; app.exit(falhas ? 1 : 0); })
          .catch((erro) => { testesConcluidos = true; console.log('[teste-ipc] erro:', erro && erro.message); app.exit(1); });
      }
    });
    setTimeout(() => {
      if (!testesConcluidos) { console.log('[teste-ipc] tempo esgotado antes do fim dos testes'); app.exit(1); }
      else app.quit();
    }, TEMPO_LIMITE_FUMACA_MS);
  }

  janela.loadFile(PAGINA_APP);
}

/**
 * Testes de ligação com o Windows, rodados só na fumaça (PDFPC_SMOKE=1 com PDFPC_TESTE_PASTA). Cria arquivos de
 * teste numa pasta nova, confere cada regra (caminho, junção, "Abrir com", API exposta, filtro de rede, arquivos
 * salvos) e imprime PASSOU ou FALHOU. Devolve o número de falhas; o processo sai com 1 se houver alguma.
 */
async function testesDeFumaca(janelaTeste, pastaTeste) {
  let passou = 0;
  let falhou = 0;
  const confere = (nome, cond) => {
    if (cond) passou++; else falhou++;
    console.log(`[teste-ipc] ${cond ? 'PASSOU' : 'FALHOU'}: ${nome}`);
  };
  const motivoDe = (caminho) => { const r = conferirCaminho(caminho); return r.ok ? 'aceito' : r.motivo; };

  const base = fs.mkdtempSync(path.join(pastaTeste, 'pdfpc-teste-'));
  const pdf = path.join(base, 'ok.pdf');
  fs.writeFileSync(pdf, '%PDF-1.4\n%teste\n');
  fs.writeFileSync(path.join(base, 'ruim.exe'), 'MZ');
  fs.writeFileSync(path.join(base, 'vazio.pdf'), '');
  fs.mkdirSync(path.join(base, 'pasta.pdf'));
  const alvo = path.join(base, 'alvo');
  fs.mkdirSync(alvo);
  fs.writeFileSync(path.join(alvo, 'dentro.pdf'), '%PDF-1.4\n');
  let juncao = true;
  try { fs.symlinkSync(alvo, path.join(base, 'atalho'), 'junction'); } catch (e) { juncao = false; console.log('[teste-ipc] NÃO VERIFICADO: junção não criada (', e.code, ')'); }
  let linkArquivo = true;
  try { fs.symlinkSync(pdf, path.join(base, 'link.pdf'), 'file'); } catch (e) { linkArquivo = false; console.log('[teste-ipc] NÃO VERIFICADO: link de arquivo não criado (', e.code, ')'); }

  confere('UNC (\\\\servidor) recusado', motivoDe('\\\\servidor\\compartilhado\\a.pdf') === 'caminho-invalido');
  confere('caminho \\\\?\\ recusado', motivoDe('\\\\?\\C:\\x\\a.pdf') === 'caminho-invalido');
  confere('caminho relativo recusado', motivoDe('a.pdf') === 'caminho-invalido');
  confere('fluxo alternativo (:) recusado', motivoDe(pdf + ':fluxo') === 'fluxo-alternativo');
  confere('nome reservado CON recusado', motivoDe(path.join(base, 'CON.pdf')) === 'nome-reservado');
  confere('nome com ponto no fim recusado', motivoDe(path.join(base, 'x.pdf.')) === 'nome-invalido');
  confere('extensão .exe recusada', motivoDe(path.join(base, 'ruim.exe')) === 'formato');
  confere('arquivo vazio recusado', motivoDe(path.join(base, 'vazio.pdf')) === 'vazio');
  confere('pasta com nome de PDF recusada', motivoDe(path.join(base, 'pasta.pdf')) === 'nao-arquivo');
  confere('arquivo inexistente recusado', motivoDe(path.join(base, 'nao-existe.pdf')) === 'nao-existe');
  if (juncao) confere('arquivo dentro de junção recusado', motivoDe(path.join(base, 'atalho', 'dentro.pdf')) !== 'aceito');
  if (linkArquivo) confere('link de arquivo recusado', motivoDe(path.join(base, 'link.pdf')) === 'link');
  confere('PDF comum aceito', motivoDe(pdf) === 'aceito');
  if (process.env.PDFPC_TESTE_PDF_EXISTENTE) {
    confere('PDF que já existe (pasta do OneDrive) aceito', motivoDe(process.env.PDFPC_TESTE_PDF_EXISTENTE) === 'aceito');
  }

  // "Abrir com": caminho entra como pendente, a tela busca, lê uma vez e não lê de novo. Usa enfileirarCaminhos (sem
  // aviso), para o teste ser o único a pedir a fila; com o aviso, a tela pediria a fila ao mesmo tempo (corrida).
  enfileirarCaminhos([pdf, path.join(base, 'ruim.exe')]);
  const pendente = await janelaTeste.webContents.executeJavaScript(`(async () => {
    const todos = await window.pdfpc.arquivosIniciais();
    const lista = todos.filter((x) => !x.recusa);
    const recusados = todos.filter((x) => x.recusa);
    const primeiro = lista[0];
    const bytes = primeiro ? await window.pdfpc.lerArquivo(primeiro.id) : null;
    const segunda = primeiro ? await window.pdfpc.lerArquivo(primeiro.id).then(() => 'leu', () => 'recusou') : null;
    return { quantos: lista.length, nome: primeiro ? primeiro.nome : '', bytes: bytes ? bytes.byteLength : -1, segunda, recusado: recusados.length === 1 ? recusados[0].recusa.motivo : 'nenhuma' };
  })()`);
  confere('Abrir com: só o PDF válido fica pendente (o .exe foi recusado)', pendente.quantos === 1 && pendente.nome === 'ok.pdf');
  confere('Abrir com: a tela lê os bytes certos', pendente.bytes === fs.statSync(pdf).size);
  confere('Abrir com: segunda leitura do mesmo id recusada', pendente.segunda === 'recusou');
  confere('Abrir com: o .exe chega como recusa com motivo formato (aviso na tela)', pendente.recusado === 'formato');

  // Superfície exposta ao renderer.
  const estado = await janelaTeste.webContents.executeJavaScript(`({
    pdfpc: typeof window.pdfpc,
    ipcRenderer: typeof window.ipcRenderer,
    require: typeof window.require,
    process: typeof window.process,
    metodos: window.pdfpc ? Object.keys(window.pdfpc).sort().join(',') : ''
  })`);
  confere('preload expõe só window.pdfpc (sem ipcRenderer, require ou process)',
    estado.pdfpc === 'object' && estado.ipcRenderer === 'undefined' && estado.require === 'undefined' && estado.process === 'undefined');
  confere('janela com título PDF PC e sem barra de menus', janelaTeste.getTitle() === TITULO_APP && !janelaTeste.isMenuBarVisible() && Menu.getApplicationMenu() === null);
  confere('API mínima (11 funções, inclui o escaneamento)', estado.metodos === 'abrir,abrirArquivos,aoAbrirCom,aoProgressoEscaneamento,aoSalvar,arquivosIniciais,cancelarEscaneamento,escanearPdfs,lerArquivo,mostrarNaPasta,versao');
  const idInvalido = await janelaTeste.webContents.executeJavaScript(`(async () => {
    try { await window.pdfpc.lerArquivo('../../etc/passwd'); return 'leu'; } catch (e) { return 'recusou'; }
  })()`);
  confere('lerArquivo com id que não é UUID recusado', idInvalido === 'recusou');

  // Fontes do app (registro.ts e edit/fonts.ts usam fetch de um endereço file:). Só informativo: mostra se o fetch funciona no Electron.
  const fonte = await janelaTeste.webContents.executeJavaScript(`(async () => {
    try {
      const r = await fetch(new URL('fonts/NotoSans-Regular.ttf', document.baseURI).href);
      const b = await r.arrayBuffer();
      return 'ok:' + b.byteLength;
    } catch (e) { return 'erro:' + (e && e.message); }
  })()`);
  console.log(`[teste-ipc] INFORMATIVO fetch de fonte file: -> ${fonte}`);

  // Filtro de rede e de links: funções puras, testadas sem abrir nenhum endereço (nada de file://servidor real: tentaria autenticação SMB).
  const arquivoApp = pathToFileURL(path.join(PASTA_APP, 'fonts', 'NotoSans-Regular.ttf')).href;
  confere('filtro: arquivo do app (file:, host vazio, dentro da pasta) liberado', pedidoPermitido(arquivoApp));
  confere('filtro: file:// com servidor (UNC) recusado', !pedidoPermitido('file://servidor/compartilhado/x.ttf'));
  confere('filtro: file:/// fora da pasta do app recusado', !pedidoPermitido('file:///C:/Windows/win.ini'));
  confere('filtro: https recusado (sem rede)', !pedidoPermitido('https://exemplo.invalido/x'));
  confere('filtro: blob: e data: liberados (locais)', pedidoPermitido('blob:file:///x') && pedidoPermitido('data:text/plain,a'));
  confere('filtro: devtools:// recusado fora do modo dev', pedidoPermitido('devtools://devtools/bundled/x') === MODO_DEV);
  confere('filtro: endereço inválido recusado', !pedidoPermitido('file:%%'));
  confere('link: https liberado', linkPermitido('https://exemplo.invalido/pagina'));
  confere('link: mailto liberado', linkPermitido('mailto:alguem@exemplo.invalido'));
  confere('link: http recusado', !linkPermitido('http://exemplo.invalido/'));
  confere('link: javascript: recusado', !linkPermitido('javascript:alert(1)'));
  confere('link: file: recusado', !linkPermitido('file:///C:/Windows/win.ini'));
  confere('link: intent: recusado', !linkPermitido('intent://exemplo/#Intent;end'));
  confere('link: com credenciais recusado', !linkPermitido('https://usuario:senha-falsa@exemplo.invalido/'));
  confere('link: localhost e IP local recusados', !linkPermitido('https://localhost/') && !linkPermitido('https://127.0.0.1/') && !linkPermitido('https://192.168.0.1/'));
  confere('link (A4): localhost com ponto final recusado', !linkPermitido('https://localhost./') && !linkPermitido('https://LOCALHOST../'));
  const permissao = await janelaTeste.webContents.executeJavaScript(`(async () => {
    try { return typeof Notification === 'undefined' ? 'sem-api' : await Notification.requestPermission(); } catch (e) { return 'erro'; }
  })()`);
  confere('permissão de notificação negada pelo principal', permissao === 'denied' || permissao === 'sem-api');
  console.log(`[teste-ipc] INFORMATIVO permissão de notificação -> ${permissao}`);

  // Arquivos salvos (Mostrar na pasta e Abrir): só extensão de SAIDAS, arquivo comum, id conhecido.
  const salvoOk = path.join(base, 'salvo.txt');
  fs.writeFileSync(salvoOk, 'teste');
  const idOk = registrarSalvo(salvoOk);
  confere('arquivo salvo .txt aceito pelo id', conferirSalvo(idOk) === fs.realpathSync.native(salvoOk));
  const salvoBat = path.join(base, 'salvo.bat');
  fs.writeFileSync(salvoBat, 'echo teste');
  const motivoSalvo = (id) => { try { conferirSalvo(id); return 'aceito'; } catch (e) { return e.message; } };
  confere('arquivo salvo renomeado para .bat é recusado', motivoSalvo(registrarSalvo(salvoBat)) === 'extensao-nao-permitida');
  confere('id desconhecido é recusado', motivoSalvo('00000000-0000-4000-8000-000000000000') === 'nao-encontrado');
  confere('id com formato errado é recusado', motivoSalvo('../../etc') === 'id-invalido');
  const salvoSumiu = path.join(base, 'sumiu.pdf');
  fs.writeFileSync(salvoSumiu, '%PDF-1.4');
  const idSumiu = registrarSalvo(salvoSumiu);
  fs.rmSync(salvoSumiu); // varredura-ok: remove só o arquivo de teste que a própria fumaça criou na pasta temporária de teste
  confere('arquivo salvo que sumiu é recusado', motivoSalvo(idSumiu) === 'nao-encontrado');
  // Paridade: toda saída de SAIDAS (menos html) está na lista de Abrir. Confere pelo texto de formatos.ts.
  // Na fumaça do código-fonte confere a paridade; no pacote (sem src) fica como aviso. O teste de Node cobre a paridade sempre.
  const formatosTs = path.join(__dirname, 'base-android', 'src', 'core', 'convert', 'formatos.ts');
  if (fs.existsSync(formatosTs)) {
    const extSaidas = [...fs.readFileSync(formatosTs, 'utf8').matchAll(/extensao: '([a-z0-9]+)'/g)].map((m) => m[1]).filter((e) => e !== 'html');
    confere('lista de Abrir cobre todas as saídas (menos html)', extSaidas.every((e) => EXTENSOES_SALVAS.has(e)) && extSaidas.length > 0);
  } else {
    console.log('[teste-ipc] INFORMATIVO paridade de Abrir não conferida aqui (src não vem no pacote; o teste de Node confere)');
  }
  // Escaneamento (só com PDFPC_DEV=1 e PDFPC_TESTE_RAIZES): acha os PDFs da árvore de teste, lê pelo id certo, recusa
  // um id inventado, recusa a segunda chamada enquanto a primeira corre, e confere que a página não travou no meio.
  if (MODO_DEV && process.env.PDFPC_TESTE_RAIZES) {
    const achado = await janelaTeste.webContents.executeJavaScript(`(async () => {
      let batimentos = 0;
      const relogio = setInterval(() => { batimentos++; }, 1);
      const primeira = window.pdfpc.escanearPdfs();
      const segunda = await window.pdfpc.escanearPdfs();
      const r = await primeira;
      clearInterval(relogio);
      if (!r.ok) return { erro: r.motivo };
      const ok = r.itens.find((i) => i.nome.toLowerCase() === 'ok.pdf');
      const bytesLidos = ok ? (await window.pdfpc.lerArquivo(ok.id)).byteLength : -1;
      const segundaLeitura = ok ? await window.pdfpc.lerArquivo(ok.id).then(() => 'leu', () => 'recusou') : 'sem-item';
      const mostrado = ok ? await window.pdfpc.mostrarNaPasta(ok.id).then((r) => (r.ok ? 'ok' : 'falhou'), () => 'erro') : 'sem-item';
      const inventado = await window.pdfpc.lerArquivo('00000000-0000-4000-8000-000000000000').then(() => 'leu', () => 'recusou');
      return {
        total: r.total, bytesLidos, bytesNaLista: ok ? ok.bytes : -2, inventado, segundaLeitura, mostrado,
        segunda: segunda.ok ? 'aceita' : segunda.motivo, batimentos,
        campos: r.itens.length ? Object.keys(r.itens[0]).sort().join(',') : '',
      };
    })()`);
    if (achado.erro) {
      confere('escaneamento: a lista veio', false);
    } else {
      confere('escaneamento: acha os 1504 PDFs da árvore de teste (sem pasta ignorada)', achado.total === 1504);
      confere('escaneamento: o id de ok.pdf lê o arquivo certo (mesmo tamanho da lista)', achado.bytesLidos === achado.bytesNaLista && achado.bytesLidos > 0);
      confere('escaneamento: id inventado é recusado pela página', achado.inventado === 'recusou');
      confere('escaneamento (A3): o id de ok.pdf pode ser lido de novo', achado.segundaLeitura === 'leu');
      confere('escaneamento (A2): "Mostrar na pasta" funciona para item escaneado', achado.mostrado === 'ok');
      confere('escaneamento: segunda chamada enquanto corre recebe em-andamento', achado.segunda === 'em-andamento');
      confere('escaneamento: a página segue respondendo durante a varredura', achado.batimentos > 0);
      confere('escaneamento: cada item tem id, nome, pasta, bytes e data, sem caminho', achado.campos === 'bytes,id,modificadoMs,nome,pasta');
    }
  }
  console.log(`[teste-ipc] INFORMATIVO userData do app -> ${app.getPath('userData')}`);

  console.log(`[teste-ipc] resumo: ${passou} passaram, ${falhou} falharam`);
  return falhou;
}

// Uma única instância: um segundo "Abrir com" chega à primeira pelo evento second-instance. Sem a trava, esta instância sai.
if (BLOQUEAR_DEPURACAO) {
  // Switch de depuração em produção: sai antes de qualquer janela ou porta. A mensagem é curta e não mostra o valor.
  console.log('[pdfpc] switch de depuração recusado: o PDF PC não aceita porta de depuração sem PDFPC_DEV=1. Nada foi aberto.');
  app.exit(CODIGO_DEPURACAO_RECUSADA);
} else if (!app.requestSingleInstanceLock()) {
  console.log('[pdfpc] Outra janela do PDF PC já está aberta. Esta instância não roda (nada foi aberto).');
  app.exit(CODIGO_SEGUNDA_INSTANCIA);
} else {
  app.on('second-instance', (_evento, argv) => {
    if (janela) { if (janela.isMinimized()) janela.restore(); janela.focus(); }
    receberCaminhos(caminhosDaLinhaDeComando(argv));
  });

  // Ao iniciar: liga as regras de rede e de permissão, os canais, o menu e a janela, e recebe os caminhos da linha de comando.
  app.whenReady().then(() => {
    // DNS seguro (DoH) em modo 'off', a pedido do coordenador. Não medimos o efeito dele sozinho: no net log de
    // 12/12/2026 a partida caiu a zero só com 'no-proxy-server', e o DoH não mudou o log. A API só vale depois de
    // 'ready' (documentação do Electron 45), por isso fica aqui e não no topo.
    app.configureHostResolver({ secureDnsMode: 'off' });
    // Corretor com dicionários embutidos (sem download): copia os .bdic e liga pt-BR e en-US (ver prepararCorretor).
    prepararCorretor();
    // Totalmente offline: só arquivos locais; qualquer outra requisição é cancelada.
    session.defaultSession.webRequest.onBeforeRequest((detalhes, retorno) => {
      retorno({ cancel: !pedidoPermitido(detalhes.url) });
    });
    // Nenhuma permissão do navegador (notificação, câmera, localização, microfone...) é concedida sozinha.
    // Exceção: escrever na área de transferência (copiar link); não dá para ler nada por ela.
    session.defaultSession.setPermissionRequestHandler((_janela, permissao, cb) => {
      if (MODO_TESTE) registrarAcaoTeste('permissao-pedida', permissao);
      cb(permissao === 'clipboard-sanitized-write');
    });
    session.defaultSession.setPermissionCheckHandler((_janela, permissao) => {
      if (MODO_TESTE) registrarAcaoTeste('permissao-consultada', permissao);
      return permissao === 'clipboard-sanitized-write';
    });
    // Salvar arquivos: abre a janela "Salvar como" do Windows, começando em Documentos, com o nome sugerido.
    // (PDFPC_TESTE_SALVAR=<pasta> só vale em modo de teste: salva direto nessa pasta, sem janela.)
    session.defaultSession.on('will-download', (_evento, item) => {
      const nome = path.basename(item.getFilename() || 'arquivo');
      const pastaTeste = MODO_TESTE ? process.env.PDFPC_TESTE_SALVAR : undefined;
      if (MODO_TESTE) registrarAcaoTeste('download-iniciado', nome);
      if (pastaTeste) item.setSavePath(path.join(pastaTeste, nome));
      else item.setSaveDialogOptions({ title: 'Salvar como', defaultPath: path.join(app.getPath('documents'), nome) });
      // Ao terminar, guarda o caminho salvo no principal e avisa a tela só com o id e o nome sugerido (sem caminho).
      item.once('done', (_e, estado) => {
        if (MODO_TESTE) registrarAcaoTeste('download-terminou', `${nome}:${estado}`);
        const id = estado === 'completed' && item.getSavePath() ? registrarSalvo(item.getSavePath()) : '';
        if (janela && !janela.isDestroyed()) janela.webContents.send('pdfpc:salvo', { id, nome, estado });
      });
    });
    registrarIpc();
    Menu.setApplicationMenu(null); // nenhum menu padrão do Electron (atalhos de recarregar e de DevTools somem junto)
    criarJanela();
    if (MODO_TESTE) registrarCorretorDeTeste(); // só em teste: anota o corretor (a janela já existe aqui)
    receberCaminhos(caminhosDaLinhaDeComando(process.argv));
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) criarJanela();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
