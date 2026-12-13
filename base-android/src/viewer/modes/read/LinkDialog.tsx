/**
 * Links externos: nada abre sem confirmação. O diálogo mostra a URL inteira (com o domínio real, em punycode)
 * e explica que o link vai abrir em outro app (este leitor não acessa a internet).
 * Só http:, https: e mailto: chegam aqui; o resto é bloqueado em classifyUrl (core/pdf/links.ts).
 */
import { Copy, ExternalLink, Mail } from 'lucide-react';
import { Button, Dialog } from '../../../ui/primitives';
import { classifyUrl } from '../../../core/pdf/links';
import { useRead } from './store';

/** Valida a URL e, se for permitida, pede confirmação; se não, avisa que foi bloqueada. */
export function askOpenUrl(raw: string, toast: (t: string, tone?: 'info' | 'error') => void) {
  const c = classifyUrl(raw);
  if (!c.ok) { toast(`Link bloqueado. ${c.reason}`, 'error'); return; }
  useRead.getState().set({ pendingUrl: c });
}

async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* WebView sem permissão: tenta o jeito antigo */ }
  const ta = Object.assign(document.createElement('textarea'), { value: text, readOnly: true });
  ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.select();
  let ok = false; try { ok = document.execCommand('copy'); } catch { ok = false; }
  ta.remove();
  return ok;
}

export default function LinkDialog({ toast }: { toast: (t: string, tone?: 'info' | 'error') => void }) {
  const u = useRead(s => s.pendingUrl);
  const close = () => useRead.getState().set({ pendingUrl: null });
  const mail = u?.scheme === 'mailto';
  const open = () => {
    if (!u) return;
    // No Android o WebView entrega a navegação externa ao sistema (Intent VIEW): abre o navegador ou o e-mail.
    window.open(u.href, '_blank', 'noopener,noreferrer');
    close();
  };
  const copy = async () => {
    if (!u) return;
    toast((await copyText(mail ? u.host : u.href)) ? 'Link copiado' : 'Não deu para copiar. Selecione o endereço e copie à mão.');
    close();
  };
  return (
    <Dialog open={!!u} onClose={close} dismiss="dispensavel" title={mail ? 'Escrever um e-mail?' : 'Abrir link externo?'}
      actions={<>
        <Button variant="secondary" onClick={close}>Cancelar</Button>
        <Button variant="secondary" onClick={copy} icon={<Copy className="h-4 w-4" />}>Copiar</Button>
        <Button onClick={open} icon={mail ? <Mail className="h-4 w-4" /> : <ExternalLink className="h-4 w-4" />}>Abrir</Button>
      </>}>
      {u && <>
        <p>{mail ? 'O link vai abrir o seu app de e-mail para escrever para:' : 'Este link leva para fora do documento. Ele vai abrir em outro app (o navegador), porque este leitor não acessa a internet.'}</p>
        {!mail && <p className="mt-3">Site: <strong className="text-text">{u.host}</strong>{u.scheme === 'http' && ' (conexão sem criptografia)'}</p>}
        <p className="mt-2 max-h-40 select-all overflow-auto break-all rounded-md bg-surface p-3 font-mono text-xs text-text">{u.href}</p>
        <p className="mt-3">Só abra se você confia em quem enviou este PDF.</p>
      </>}
    </Dialog>
  );
}
