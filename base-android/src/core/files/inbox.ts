/**
 * "Abrir com" e "Compartilhar" (F02): ponte com o plugin nativo OpenWith.
 * Os PDFs recebidos de outros apps ficam em filesDir/inbox/<uuid>.pdf (nome em disco aleatório);
 * o nome original só serve para exibição.
 */
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export interface ReceivedFile { path: string; displayName: string; size: number; mtime: number }

interface OpenWithPlugin {
  share(opts: { path: string; title?: string }): Promise<void>;
  /** D90: vários PDFs pelo ACTION_SEND_MULTIPLE (cópias em cache/share/<uuid>/, 15 min, D46). */
  shareFiles(opts: { paths: string[] }): Promise<{ shared: number; failed: { path: string; code: string; reason: string }[]; code: 'OK' | 'PARTIAL' }>;
  clearInbox(opts?: { maxAgeDays?: number }): Promise<{ deleted: number }>;
  inboxPath(): Promise<{ path: string }>;
  /** D46/D47: mantém o recebido depois de fechar o app (há rascunho ou foi salvo). Só aceita arquivo do inbox. */
  keepReceived(opts: { path: string }): Promise<void>;
  addListener(ev: 'received', fn: (d: ReceivedFile) => void): Promise<PluginListenerHandle>;
  addListener(ev: 'receiveFailed', fn: (d: { message: string }) => void): Promise<PluginListenerHandle>;
}
const Native = registerPlugin<OpenWithPlugin>('OpenWith');
const android = Capacitor.getPlatform() === 'android';

/** Caminhos recebidos nesta sessão (liberados para leitura antes mesmo do upsert no banco). */
const received = new Set<string>();
let inboxDir: string | null = null;

/** Pasta canônica do inbox (cache em memória). */
export async function getInboxDir(): Promise<string | null> {
  if (!android) return null;
  if (inboxDir === null) {
    try { inboxDir = (await Native.inboxPath()).path; } catch { inboxDir = null; }
  }
  return inboxDir;
}

/** O caminho é um PDF do inbox recebido nesta sessão? */
export function isReceivedPath(path: string): boolean {
  return received.has(path);
}

/** O caminho está dentro do inbox (sem "..")? */
export async function isInboxPath(path: string): Promise<boolean> {
  const dir = await getInboxDir();
  return !!dir && path.startsWith(dir + '/') && !path.includes('/../') && path.toLowerCase().endsWith('.pdf');
}

/** Ouve PDFs recebidos. O nativo guarda o evento até haver ouvinte (retainUntilConsumed). */
export async function onReceived(fn: (f: ReceivedFile) => void): Promise<PluginListenerHandle | null> {
  if (!android) return null;
  return Native.addListener('received', f => { received.add(f.path); fn(f); });
}

/** Ouve falhas ao receber (arquivo não é PDF, grande demais, sem permissão...). */
export async function onReceiveFailed(fn: (message: string) => void): Promise<PluginListenerHandle | null> {
  if (!android) return null;
  return Native.addListener('receiveFailed', d => fn(d.message));
}

/** Abre o seletor de compartilhamento do Android com uma cópia do PDF. */
export async function shareFile(path: string, title: string): Promise<void> {
  await Native.share({ path, title });
}

/** D90: envia vários PDFs de uma vez (seletor do Android). Ver shareFiles em core/files. */
export async function shareFilesNative(paths: string[]): Promise<{ shared: number; failed: { path: string; code: string; reason: string }[]; code: 'OK' | 'PARTIAL' }> {
  return Native.shareFiles({ paths });
}

/** Apaga os recebidos (todos, ou só os mais velhos que maxAgeDays). */
export async function clearInbox(maxAgeDays?: number): Promise<number> {
  if (!android) return 0;
  received.clear();
  kept.clear();
  return (await Native.clearInbox({ maxAgeDays })).deleted;
}

/** Recebidos já marcados para ficar nesta sessão (uma chamada por documento). */
const kept = new Set<string>();

/**
 * D47: pede ao nativo para NÃO apagar este recebido ao fechar o app (o documento ganhou rascunho ou foi salvo).
 * No navegador/PWA não há plugin: não faz nada. Erro passageiro libera nova tentativa; recusa de caminho, não.
 */
export async function keepReceived(path: string): Promise<void> {
  if (!android || kept.has(path)) return;
  kept.add(path);
  try {
    await Native.keepReceived({ path });
  } catch (e) {
    if ((e as { code?: string })?.code !== 'PATH_DENIED') kept.delete(path);
  }
}

/**
 * A-15: o que fazer quando um documento muda (decisão pura, testada em tests/salvar.test.ts).
 * - keep: recebido por "Abrir com" com alterações e sem senha: pedir ao nativo para mantê-lo JÁ na 1ª alteração,
 *   sem esperar o rascunho chegar ao banco (sair logo depois não pode levar o arquivo embora). Com senha não há
 *   rascunho (G07/I-01), então o recebido segue a regra normal: só fica se for salvo (o commitWrite nativo mantém).
 * - draftNow: 1ª alteração de um recebido (nada no rascunho ainda): grava o rascunho na hora, sem o debounce de 1 s.
 */
export function receivedEditPlan(s: { source?: string; hasPassword: boolean; opsCount: number; writtenCount: number | null }): { keep: boolean; draftNow: boolean } {
  const edited = s.source === 'openWith' && !s.hasPassword && s.opsCount > 0;
  return { keep: edited, draftNow: edited && !s.writtenCount };
}
