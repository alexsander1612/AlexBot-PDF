// Confere um net log do Chromium/Electron do PDF PC (só leitura) e conta as tentativas de rede, DNS e proxy.
// Uso: node verificar-netlog.mjs <arquivo.json> [rótulo]
// Tentativa = evento de proxy (PAC_, WPAD_), de resolução de nome (HOST_RESOLVER_, DNS_TRANSACTION, DNS_TASK), de
// conexão (UDP_CONNECT, TCP_CONNECT, SOCKET_CONNECT) ou de pedido com endereço que não é file:, blob: ou data:.
// Não conta como tentativa: DNS_CONFIG_CHANGED e PROXY_CONFIG_CHANGED (são leituras de configuração), SOCKET_ALIVE e
// SOCKET_OPEN (criação de soquete sem conexão). Sai com código 1 se achar qualquer tentativa; 0 se não achar nenhuma.
import { readFileSync } from 'node:fs';

const arquivo = process.argv[2];
const rotulo = process.argv[3] ?? arquivo;
if (!arquivo) { console.error('uso: node verificar-netlog.mjs <arquivo.json> [rótulo]'); process.exit(2); }

// O log pode estar sem o fechamento do JSON se o processo saiu de forma abrupta: fecha o texto antes de ler.
const texto = readFileSync(arquivo, 'utf8');
let log;
try { log = JSON.parse(texto); } catch { log = JSON.parse(texto.replace(/,\s*$/, '') + ']}'); }

// Mapa número -> nome do tipo de evento, lido das próprias constantes do log.
const nomePorNumero = new Map(Object.entries(log.constants?.logEventTypes ?? {}).map(([nome, numero]) => [numero, nome]));

// Padrão dos tipos que contam como tentativa (ver o cabeçalho). Os de configuração e de soquete sem conexão ficam de fora.
const TENTATIVA = /^(PAC_|WPAD_|HOST_RESOLVER_|DNS_TRANSACTION|DNS_TASK|UDP_CONNECT|TCP_CONNECT|SOCKET_CONNECT|URL_REQUEST_START_JOB|HTTP_STREAM_JOB)/;
const SEM_TENTATIVA = new Set(['DNS_CONFIG_CHANGED', 'PROXY_CONFIG_CHANGED', 'SOCKET_ALIVE', 'SOCKET_OPEN']);
// Endereços locais que não são rede: arquivos do próprio app e blobs/dados embutidos.
const LOCAL = /^(file:|blob:|data:)/;

const porTipo = new Map();   // nome do tipo -> quantos eventos
const alvos = new Set();     // hosts, endereços e URLs (sem query) citados nas tentativas

for (const ev of log.events ?? []) {
  const nome = nomePorNumero.get(ev.type) ?? `tipo-${ev.type}`;
  const p = ev.params ?? {};
  // URL: só conta a tentativa se o endereço não for local (um pedido de file: é o app lendo o próprio disco).
  const url = [p.url, p.original_url].find((u) => typeof u === 'string' && u) ?? '';
  const ehUrlRede = url !== '' && !LOCAL.test(url);
  const ehTentativa = (TENTATIVA.test(nome) && !SEM_TENTATIVA.has(nome) && (!nome.startsWith('URL_REQUEST') || ehUrlRede || nome.startsWith('UDP') || nome.startsWith('TCP') || nome.startsWith('SOCKET')));
  if (!ehTentativa) continue;
  porTipo.set(nome, (porTipo.get(nome) ?? 0) + 1);
  // Destino: host, endereço, nome consultado ou URL sem a query (a query pode trazer dado do usuário).
  for (const c of [p.host, p.host_port_pair, p.hostname, p.dns_query, p.query_name, p.address]) if (typeof c === 'string' && c) alvos.add(c);
  if (ehUrlRede) alvos.add(url.split('?')[0].split('#')[0]);
}

console.log(`[verificar] ${rotulo}`);
console.log(`[verificar] eventos no log: ${(log.events ?? []).length}`);
console.log(`[verificar] TENTATIVAS de rede, DNS ou proxy: ${[...porTipo.values()].reduce((a, b) => a + b, 0)}`);
for (const [nome, n] of [...porTipo.entries()].sort((a, b) => b[1] - a[1])) console.log(`  ${n}  ${nome}`);
if (alvos.size) {
  console.log('[verificar] destinos citados (sem query):');
  for (const a of alvos) console.log(`  ${a}`);
}
const achouAlgo = porTipo.size > 0;
console.log(`[verificar] resultado: ${achouAlgo ? 'FALHOU (há tentativas)' : 'passou (nenhuma tentativa)'}`);
process.exit(achouAlgo ? 1 : 0);
