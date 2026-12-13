/**
 * Escolher uma assinatura/rubrica salva, criar uma nova ou apagar (com confirmação).
 * Sem nenhuma salva, abre direto o quadro de criação.
 */
import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Plus, Trash2 } from 'lucide-react';
import { Button, Dialog, IconButton, Sheet } from '../../../ui/primitives';
import type { SignatureRow } from '../../../core/db';
import SignaturePad from './SignaturePad';
import { deleteSignature, kindLabel, listSignatures, MAX_SAVED, rowToImage, saveSignature, type SigImage, type SigKind } from './signatures';

export interface SignaturesSheetProps {
  kind: SigKind;
  onPick(sig: SigImage): void;
  onClose(): void;
  toast(text: string, tone?: 'info' | 'error'): void;
}

export default function SignaturesSheet({ kind, onPick, onClose, toast }: SignaturesSheetProps) {
  const rows = useLiveQuery(() => listSignatures(kind), [kind]);
  const [creating, setCreating] = useState(false);
  const [confirm, setConfirm] = useState<SignatureRow | null>(null);
  const label = kindLabel(kind);
  const plural = kind === 'signature' ? 'assinaturas' : 'rubricas';

  /* nenhuma salva: vai direto para o quadro */
  useEffect(() => { if (rows && rows.length === 0) setCreating(true); }, [rows]);

  const pickRow = async (r: SignatureRow) => {
    try { onPick(await rowToImage(r)); } catch { toast(`Não foi possível usar esta ${label}.`, 'error'); }
  };
  const created = async (sig: SigImage, save: boolean) => {
    if (save) {
      try { await saveSignature(kind, sig); } catch (e) { toast((e as Error).message, 'error'); }
    }
    setCreating(false);
    onPick(sig);
  };
  const remove = async () => {
    if (!confirm) return;
    await deleteSignature(confirm.id);
    setConfirm(null);
    toast(`${label[0].toUpperCase()}${label.slice(1)} apagada deste PC.`);
  };

  if (!rows) return null;   // carregando (rápido: IndexedDB local)
  if (creating) {
    return <SignaturePad kind={kind} canSave={rows.length < MAX_SAVED}
      onCancel={() => { setCreating(false); if (!rows.length) onClose(); }} onDone={created} />;
  }

  return (
    <>
      <Sheet open={!confirm} onClose={onClose} title={kind === 'signature' ? 'Assinar' : 'Rubricar'}>
        <p className="px-4 pb-2 text-sm text-text-muted">Suas {plural} ficam só neste PC e só entram no PDF que você salvar.</p>
        <ul className="px-2" aria-label={`${plural[0].toUpperCase()}${plural.slice(1)} salvas`}>
          {rows.map((r, i) => (
            <li key={r.id} className="flex items-center gap-1">
              <button onClick={() => pickRow(r)} aria-label={`Usar ${label} salva ${i + 1}`}
                className="pdf-paper flex h-16 min-w-0 flex-1 items-center justify-center rounded-lg border border-border p-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent active:brightness-95">
                <img src={r.png} alt="" className="max-h-full max-w-full object-contain" />
              </button>
              <IconButton label={`Apagar ${label} ${i + 1}`} onClick={() => setConfirm(r)}><Trash2 className="h-5 w-5" /></IconButton>
            </li>
          ))}
        </ul>
        <div className="flex flex-col gap-1 px-4 pt-3">
          <Button variant="secondary" icon={<Plus className="h-4 w-4" />} onClick={() => setCreating(true)}>
            {rows.length < MAX_SAVED ? `Criar nova ${label}` : `Usar outra ${label} (sem salvar)`}
          </Button>
          {rows.length >= MAX_SAVED && <p className="text-xs text-text-muted">Limite de {MAX_SAVED} {plural} salvas. Apague uma para salvar outra.</p>}
        </div>
      </Sheet>
      <Dialog open={!!confirm} onClose={() => setConfirm(null)} title={`Apagar esta ${label}?`}
        actions={<><Button variant="secondary" onClick={() => setConfirm(null)}>Cancelar</Button><Button variant="danger" onClick={remove}>Apagar</Button></>}>
        {confirm && <img src={confirm.png} alt={`${label} que será apagada`} className="pdf-paper mb-2 max-h-20 rounded-md border border-border object-contain p-1" />}
        Ela sai deste PC. Os PDFs que você já assinou continuam como estão.
      </Dialog>
    </>
  );
}
