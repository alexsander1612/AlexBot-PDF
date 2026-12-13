/**
 * Leitura em voz (A-07, decisão do usuário): aviso curto na PRIMEIRA vez que o usuário toca em "Ouvir".
 * Usa o Dialog de ui/primitives (useDialog, D13: só fecha por ação do usuário; Esc/voltar = Cancelar).
 * O foco vai para o primeiro botão (Cancelar) e os dois botões levam o texto do aviso como descrição (leitor de tela).
 * Texto (A-11): promete só o que o app garante (sem internet, só vozes offline); o motor de voz é de outra empresa.
 * Mesmo sentido da política de privacidade, seção 4.
 * "Entendi, ouvir" grava `ttsNoticeSeen` e começa a leitura; "Cancelar" não grava (o aviso volta no próximo toque).
 */
import { Button, Dialog } from '../../ui/primitives';
import { textoDePlataforma } from '../../ui/plataforma.ts';

export const TTS_NOTICE_TITLE = 'Antes de ouvir';
export const TTS_NOTICE_TEXT =
  textoDePlataforma('O texto é lido pelo motor de voz do seu Android, neste PC. ', 'O texto é lido pelo motor de voz instalado neste PC. ') +
  'O app usa só vozes offline e não envia nada pela internet.';

export default function TtsNotice({ open, onAccept, onCancel }: { open: boolean; onAccept: () => void; onCancel: () => void }) {
  return (
    <Dialog open={open} onClose={onCancel} title={TTS_NOTICE_TITLE} dismiss="dispensavel"
      actions={<>
        <Button variant="ghost" onClick={onCancel} aria-describedby="tts-notice-text">Cancelar</Button>
        <Button onClick={onAccept} aria-describedby="tts-notice-text">Entendi, ouvir</Button>
      </>}>
      <p id="tts-notice-text">{TTS_NOTICE_TEXT}</p>
      <p className="mt-2">Este aviso aparece só uma vez.</p>
    </Dialog>
  );
}
