/**
 * Proteger com senha: /ferramentas/proteger/:id?
 * Senha + confirmação + aviso de que não há recuperação. Sempre AES-256 (V5/R6), no worker. Salva como cópia.
 * A senha só vive no estado desta tela (memória); nunca é gravada nem registrada.
 * F5 (DB-6, D49, A-16): depois de proteger, oferece apagar o original sem senha e as cópias de segurança dele.
 * Padrão (D45): manter o original; a confirmação de verdade é a nativa do Android (fora do alcance do JS).
 */
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { LockKeyhole, Trash2 } from 'lucide-react';
import { protectPdf } from '../../core/edit';
import { db, removeDocument, type DocumentRow } from '../../core/db';
import { deleteProtectedOriginal, isAndroid, saveProtectedCopy } from '../../core/files';
import { showToast } from '../../app/toast';
import { userErrorText } from '../../settings/errors';
import { Button } from '../../ui/primitives';
import DocPicker from '../ui/DocPicker';
import { Notice, PasswordDialog, PasswordField, ToolFrame, Working, errorText, resultName, useSource } from '../ui/common';
import { passwordProblem } from './password';

export default function ProtectPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const { src, submitPassword } = useSource(id);
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ row: DocumentRow; origin: DocumentRow; offer: boolean } | null>(null);
  const [deleting, setDeleting] = useState(false);

  if (!id) {
    return (
      <ToolFrame title="Proteger com senha">
        <DocPicker intro="Escolha o PDF que vai ganhar uma senha." onPick={([d]) => d && nav(`/ferramentas/proteger/${d.id}`, { replace: true })} />
      </ToolFrame>
    );
  }

  const problem = passwordProblem(pw);
  const mismatch = pw2 !== pw;
  const run = async () => {
    setTried(true);
    if (src.status !== 'ready' || problem || mismatch) return;
    setError(null); setBusy(true);
    try {
      const out = await protectPdf(src.bytes, { userPassword: pw }, { password: src.password });
      const row = await saveProtectedCopy(resultName(src.doc.name, 'protegido'), out, src.doc);
      await db.documents.update(row.id, { pages: src.pdf.numPages }).catch(() => undefined);
      setPw(''); setPw2(''); setBusy(false);
      // a oferta só vale para original SEM senha, num arquivo de verdade do Android (o nativo confere de novo)
      setDone({ row, origin: src.doc, offer: isAndroid && !src.password && !src.doc.uri.startsWith('mem:') });
    } catch (e) { setError(errorText(e)); setBusy(false); }
  };

  const removeOriginal = async () => {
    if (!done) return;
    setDeleting(true);
    try {
      const r = await deleteProtectedOriginal(done.origin);
      if (!r) return;   // o usuário tocou em "Cancelar" na confirmação do Android: nada muda
      const o = done.origin;
      await removeDocument(o.id).catch(() => db.documents.update(o.id, { missing: true }));   // R-1: linha + miniatura + rascunhos
      setDone({ ...done, offer: false });
      showToast({ tone: 'success', text: r.backupsRemoved
        ? `Original apagado, com ${r.backupsRemoved} ${r.backupsRemoved === 1 ? 'cópia de segurança' : 'cópias de segurança'}.`
        : 'Original apagado. Agora só a versão com senha fica no PC.' });
    } catch (e) {
      showToast({ tone: 'error', text: userErrorText(e, 'Não foi possível apagar o original. Tente de novo.') });
    } finally { setDeleting(false); }
  };

  if (done) {
    return (
      <ToolFrame title="Proteger com senha">
        <div className="space-y-4 p-4">
          <Notice tone="success">Pronto. <strong className="break-all">{done.row.name}</strong> foi salvo com senha.</Notice>
          <Button block size="lg" icon={<LockKeyhole className="h-5 w-5" />} onClick={() => nav(`/ver/${done.row.id}`, { replace: true })}>Abrir o PDF protegido</Button>
          {done.offer && (
            <section aria-labelledby="h-original" className="space-y-3 rounded-lg border border-border p-4">
              <h2 id="h-original" className="text-base font-semibold">E o original sem senha?</h2>
              <p className="text-sm text-text-muted">
                O arquivo original, <strong className="break-all text-text">{done.origin.name}</strong>, continua no PC sem senha, junto com as cópias de segurança dele.
                Se quiser que só a versão protegida fique, apague o original. Isso não pode ser desfeito.
              </p>
              <Button block variant="secondary" loading={deleting} icon={<Trash2 className="h-5 w-5" />} onClick={() => void removeOriginal()}>
                Apagar o original e as cópias de segurança</Button>
            </section>
          )}
          <Button block variant="ghost" onClick={() => nav(-1)}>Concluir</Button>
        </div>
      </ToolFrame>
    );
  }

  return (
    <ToolFrame title="Proteger com senha">
      <div className="space-y-4 p-4">
        {(src.status === 'loading' || src.status === 'idle') && <Working label="Abrindo o PDF…" />}
        {src.status === 'error' && <>
          <Notice tone="error">{src.error}</Notice>
          <Button variant="secondary" onClick={() => nav('/ferramentas/proteger', { replace: true })}>Escolher outro PDF</Button>
        </>}
        {src.status === 'password' && <PasswordDialog open name={src.doc.name} wrong={src.wrong} onSubmit={submitPassword} onCancel={() => nav(-1)} />}
        {src.status === 'ready' && (
          <form className="space-y-4" onSubmit={e => { e.preventDefault(); void run(); }} noValidate>
            <p className="truncate text-sm text-text-muted" title={src.doc.name}>{src.doc.name}</p>
            {src.password && <Notice tone="info">Este PDF já tem senha. A nova senha substitui a antiga na cópia.</Notice>}
            <PasswordField id="nova-senha" label="Nova senha" value={pw} onChange={setPw} autoComplete="new-password"
              error={tried && problem ? problem : undefined} />
            <PasswordField id="confirma-senha" label="Repita a senha" value={pw2} onChange={setPw2} autoComplete="new-password"
              error={tried && !problem && mismatch ? 'As duas senhas não são iguais.' : undefined} />
            <p className="text-sm text-text-muted">Mínimo de 6 caracteres. Use letras sem acento, números e símbolos: assim a senha funciona em qualquer leitor de PDF.</p>
            <Notice tone="warning">
              Guarde bem a senha. Sem ela ninguém abre o arquivo, nem este app: não existe recuperação.
              O original não muda: o protegido é salvo como cópia (criptografia AES-256).
            </Notice>
            {error && <Notice tone="error">{error}</Notice>}
            {busy && <Working label="Criptografando…" />}
            <Button type="submit" block size="lg" loading={busy} icon={<LockKeyhole className="h-5 w-5" />}>Proteger e salvar cópia</Button>
          </form>
        )}
      </div>
    </ToolFrame>
  );
}
