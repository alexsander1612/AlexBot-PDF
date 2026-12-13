/**
 * Tarefas da abertura do app (chamadas uma vez pelo main.tsx, depois do render; nunca atrasam a tela).
 *  - M-1 (Otto): se o banco não abrir (upgrade v2 falhou), avisa em pt-BR em vez de deixar o app mudo.
 *  - I-3/D61: na PRIMEIRA abertura depois de uma atualização (marca de versão em db.settings), roda em segundo plano a
 *    mesma varredura da aba Arquivos, para reconstruir o índice de arquivos permitidos do G09 sem o usuário perceber.
 *  - D118: apaga a antiga preferência de tema (limparTemaAntigo), testada em tests/ajustes-fase-c.test.ts.
 * A decisão (firstOpenScan) é pura e testada em tests/settings-luna.test.ts; a ligação com o app fica em runStartupTasks.
 */
export const VERSION_KEY = 'appVersionSeen';
/** Chave da antiga preferência de tema (claro/escuro/sistema). O app só tem tema escuro desde a Fase C (D118). */
export const LEGACY_THEME_KEY = 'theme';

/**
 * Apaga a preferência de tema que sobrou de versões anteriores. Qualquer valor (até corrompido) sai; sem a chave,
 * não faz nada; se o banco falhar, não derruba a abertura (a chave já é ignorada pela leitura das configurações).
 */
export async function limparTemaAntigo(s: { get(k: string): Promise<unknown>; delete(k: string): Promise<unknown> }): Promise<boolean> {
  try {
    if ((await s.get(LEGACY_THEME_KEY)) === undefined) return false;
    await s.delete(LEGACY_THEME_KEY);
    return true;
  } catch { return false; }
}
/** Mesmo intervalo da aba Arquivos: se houve varredura há menos de 10 min, não repete. */
export const RECENT_SCAN_MS = 10 * 60_000;
/** Espera antes de varrer, para a 1ª tela terminar de abrir. */
export const STARTUP_SCAN_DELAY_MS = 2500;

/**
 * A última varredura é recente (menos de 10 min)? L-2 (Teo): se o relógio voltou para trás (diferença negativa),
 * ela conta como ANTIGA e a varredura roda de novo, em vez de ficar "recente" até o relógio alcançar.
 */
export function scanIsRecent(lastStartedAt: number | undefined, now: number): boolean {
  if (lastStartedAt === undefined || !Number.isFinite(lastStartedAt)) return false;
  const age = now - lastStartedAt;
  return age >= 0 && age < RECENT_SCAN_MS;
}

export type FirstOpenResult = 'mesma-versao' | 'sem-permissao' | 'recente' | 'varrido' | 'falhou';

export interface FirstOpenDeps {
  version: string;
  getSeen(): Promise<unknown>;
  setSeen(v: string): Promise<void>;
  access(): Promise<string>;
  lastScanAt(): Promise<number | undefined>;
  scan(): Promise<unknown>;
  now(): number;
}

/**
 * Decide e roda a varredura da 1ª abertura. A marca só é gravada quando não há nada a fazer ou quando a varredura
 * terminou; se falhar, a próxima abertura tenta de novo.
 */
export async function firstOpenScan(d: FirstOpenDeps): Promise<FirstOpenResult> {
  if ((await d.getSeen()) === d.version) return 'mesma-versao';
  if ((await d.access()) !== 'granted') { await d.setSeen(d.version); return 'sem-permissao'; }   // ao dar a permissão, a aba Arquivos varre
  const last = await d.lastScanAt();
  if (scanIsRecent(last, d.now())) { await d.setSeen(d.version); return 'recente'; }
  try { await d.scan(); } catch { return 'falhou'; }
  await d.setSeen(d.version);
  return 'varrido';
}

export const DB_OPEN_ERROR = 'Não deu para abrir a lista de arquivos do app depois da atualização. Seus PDFs continuam no PC. Feche o app e abra de novo.';

/**
 * D90: voltar do Android fora do leitor. Fecha a camada de cima se for dispensável (folha, menu, seleção); camada
 * crítica não fecha; sem camadas, volta de tela (na Início sai do app). No leitor, quem trata é o ViewerHost (D22).
 */
async function installBackButton(): Promise<void> {
  // D5: Esc (teclado, web/desktop) age na mesma pilha quando não há <dialog> aberto (o <dialog> já trata o próprio Esc)
  const stack = await import('./backStack');
  window.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('dialog[open]')) return;
    if (stack.backAction(window.location.hash, 0) === 'leitor') return;
    if (stack.backStack.back() === 'fechou') e.preventDefault();
  });
  const { Capacitor } = await import('@capacitor/core');
  if (Capacitor.getPlatform() !== 'android') return;
  const { App } = await import('@capacitor/app');
  const { backStack, backAction, routerIdx } = await import('./backStack');
  await App.addListener('backButton', () => {
    const act = backAction(window.location.hash, routerIdx(window.history.state));
    if (act === 'leitor') return;
    if (backStack.back() !== 'vazio') return;
    if (act === 'sair') void App.exitApp();
    else if (act === 'voltar') window.history.back();
    else window.location.replace('#/inicio');   // idx 0: sem tela anterior nesta sessão → Início (D1)
  });
}

export function runStartupTasks(): void {
  void installBackButton().catch(e => console.warn('[abertura] voltar do Android não registrado', e));
  void (async () => {
    const { db } = await import('../core/db');
    const { showToast } = await import('./toast');
    try { await db.open(); }
    catch (e) {
      console.error('[db] falha ao abrir o banco', e);
      showToast({ text: DB_OPEN_ERROR, tone: 'error' });
      return;
    }
    void limparTemaAntigo(db.settings);
    await new Promise(r => setTimeout(r, STARTUP_SCAN_DELAY_MS));
    const files = await import('../core/files');
    if (!files.isAndroid) return;   // só o Android tem a varredura e o índice do G09
    const { version } = await import('../../package.json');
    const r = await firstOpenScan({
      version,
      getSeen: async () => (await db.settings.get(VERSION_KEY))?.value,
      setSeen: async v => { await db.settings.put({ key: VERSION_KEY, value: v }); },
      access: () => files.accessState(),
      lastScanAt: async () => (await db.scanRuns.orderBy('startedAt').last())?.startedAt,
      scan: () => files.scanDevice(),
      now: () => Date.now(),
    }).catch(() => 'falhou' as const);
    if (r === 'falhou') console.warn('[abertura] a varredura da 1ª abertura falhou; tenta de novo na próxima');
  })();
}
