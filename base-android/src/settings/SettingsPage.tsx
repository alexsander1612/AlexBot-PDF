/**
 * S21 Configurações (WP7). Rota /config; a subtela de licenças é /config?secao=licencas.
 * Tudo grava em db.settings via core/settings.ts. Nenhuma opção acessa a rede.
 */
import { lazy, ReactNode, Suspense, useEffect, useRef, useState } from 'react';
import { useNavigate, useNavigationType, useSearchParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ArrowLeft, ScrollText, File, MoonStar, UserRound, FolderX, FolderOpen, X, Inbox, Image, FilePen,
  ShieldCheck, Info, Scale, ChevronRight, WifiOff, FolderLock, KeyRound, PenLine, ArchiveRestore, Trash2,
  Sparkles, BookOpen, Bot, Volume2,
} from 'lucide-react';
import { version } from '../../package.json';
import { db } from '../core/db';
import { clearBackups, clearInbox, countBackups, isAndroid, shortFolder, stopScanAndWait, wipeAppData } from '../core/files';
import { countSignatures, clearSignatures } from '../viewer/modes/fillsign/signatures';
import { cancelarMiniaturas, retomarMiniaturas } from '../core/pdf/thumbAuto';
import { applyReduzirAnimacoes, AUTHOR_MAX, DefaultView, unignoreFolder, useIgnoredFolders, useSetting } from '../core/settings';
import { AppBar } from '../ui/chrome';
import { Button, Dialog, IconButton, Switch, TextField } from '../ui/primitives';
import { useEntradaEscalonada } from '../ui/movimento';
import { falarComAlexBot, vozDoAlexBotDisponivel } from '../ui/apresentador/voz';
import { textoDePlataforma } from '../ui/plataforma.ts';
import { showToast } from '../app/toast';
import { userErrorText } from './errors';
import { HelpItem } from './HelpSection';
import { Row, Section, Segmented } from './parts';

const LicensesView = lazy(() => import('./LicensesView'));

type Cleanup = 'inbox' | 'thumbs' | 'drafts';
const AMOSTRA_ALEXBOT = 'Oi! Eu sou o AlexBot, o apresentador do app. Posso ler as dicas em voz alta, se você quiser.';
const n = (x: number, one: string, many: string) => `${x.toLocaleString('pt-BR')} ${x === 1 ? one : many}`;

export default function SettingsPage() {
  const nav = useNavigate();
  const [params] = useSearchParams();
  const sub = params.get('secao') === 'licencas' ? 'licencas' : null;
  const back = () => (window.history.length > 1 ? nav(-1) : nav('/inicio', { replace: true }));

  return (
    <div className="min-h-full bg-surface md:bg-bg">
      <AppBar title={sub ? 'Licenças de código aberto' : 'Configurações'}
        leading={<IconButton label="Voltar" onClick={back}><ArrowLeft className="h-5 w-5" /></IconButton>} />
      <main className="mx-auto max-w-[720px] pb-[max(env(safe-area-inset-bottom),24px)]">
        {sub
          ? <Suspense fallback={<div className="p-4" aria-busy="true" />}><LicensesView /></Suspense>
          : <SettingsList onLicenses={() => nav('/config?secao=licencas')} onSobre={() => nav('/sobre')} onWiped={() => nav('/inicio', { replace: true })} />}
      </main>
    </div>
  );
}

function SettingsList({ onLicenses, onSobre, onWiped }: { onLicenses: () => void; onSobre: () => void; onWiped: () => void }) {
  const [reduzir, setReduzir] = useSetting('reduzirAnimacoes');
  const [view, setView] = useSetting('defaultView');
  const [night, setNight] = useSetting('night');
  const [thumbsAuto, setThumbsAuto] = useSetting('thumbsAuto');
  const [mostrarBot, setMostrarBot] = useSetting('apresentadorMostrar');
  const [vozBot, setVozBot] = useSetting('apresentadorVoz');
  const vozOk = vozDoAlexBotDisponivel();
  const ouvirAmostra = () => {
    void falarComAlexBot(AMOSTRA_ALEXBOT).then(ok => {
      if (!ok) showToast({ text: `${textoDePlataforma('Este aparelho', 'Este PC')} não tem voz de leitura disponível. O AlexBot continua mostrando o texto.`, tone: 'info' });
    });
  };
  /* Entrada escalonada das linhas (Ritmo): ao chegar em Ajustes, não ao voltar de Sobre ou Licenças (POP). Teto de 12. */
  const voltando = useNavigationType() === 'POP';
  const entrada = useEntradaEscalonada<HTMLDivElement>({ seletor: 'section > div > *', maximo: 12, ativa: !voltando });

  return (
    <div ref={entrada}>
      <Section title="Aparência">
        <Row icon={<Sparkles />} title="Reduzir animações"
          text={isAndroid
            ? 'Diminui os movimentos e efeitos das telas. Desligado, o app segue a opção de animações do aparelho.'
            : 'Diminui os movimentos e efeitos das telas. Desligado, as animações ficam ligadas, mesmo com as animações do Windows desligadas.'}
          control={<Switch label="Reduzir animações" checked={reduzir === 'sempre'} onChange={on => setReduzir(on ? 'sempre' : 'sistema')} />} />
      </Section>

      <Section title="AlexBot">
        <Row icon={<Bot />} title="Mostrar o AlexBot"
          text="O apresentador aparece com uma dica em cada tela, uma vez. Você pode fechar o balão a qualquer momento."
          control={<Switch label="Mostrar o AlexBot" checked={mostrarBot} onChange={setMostrarBot} />} />
        <Row icon={<Volume2 />} title="Voz do AlexBot"
          text={vozOk
            ? 'Lê as dicas em voz alta, com a voz do PC usada na leitura em voz. Desligada por padrão.'
            : `${textoDePlataforma('Este aparelho', 'Este PC')} não tem voz de leitura instalada. O AlexBot mostra as dicas só em texto.`}
          control={<Switch label="Voz do AlexBot" checked={vozBot} disabled={!vozOk} onChange={setVozBot} />} />
        <Row title="Ouvir uma amostra" text="Toca uma frase do AlexBot para você testar a voz."
          control={<Button variant="secondary" size="sm" onClick={ouvirAmostra}>Ouvir uma amostra</Button>} />
      </Section>

      <Section title="Leitura">
        <Row icon={<BookOpen />} title="Visualização padrão" text="Como um PDF abre pela primeira vez. Depois, cada arquivo lembra o seu modo." stack
          control={<Segmented<DefaultView> label="Visualização padrão" value={view} onChange={setView} options={[
            { value: 'continuous', label: 'Contínua', icon: <ScrollText /> },
            { value: 'single', label: 'Página única', icon: <File /> },
          ]} />} />
        <Row icon={<MoonStar />} title="Abrir no modo noturno" text="Inverte as cores das páginas para ler no escuro."
          control={<Switch label="Abrir no modo noturno" checked={night} onChange={setNight} />} />
      </Section>

      <Section title="Comentários"><AuthorField /></Section>

      <Section title="Arquivos">
        <Row icon={<Image />} title="Miniaturas automáticas"
          text={`Mostra a capa dos PDFs nas listas. É feita aos poucos, só dos arquivos à vista; PDFs com senha não ganham miniatura. Desligue se ${isAndroid ? 'o aparelho' : 'o PC'} ficar lento.`}
          control={<Switch label="Miniaturas automáticas" checked={thumbsAuto} onChange={setThumbsAuto} />} />
        {isAndroid && <Row icon={<FolderLock />} title="Onde ficam os PDFs que você cria"
          text="Na pasta Documents/PDF do PC. Outros apps com permissão para ver arquivos também conseguem abri-los, e eles continuam no PC mesmo se você desinstalar este app." />}
        {!isAndroid && <Row icon={<FolderLock />} title="Onde ficam os PDFs que você cria"
          text="Você escolhe a pasta e o nome do arquivo na janela Salvar como, do Windows. Nada é salvo sem você escolher." />}
        <IgnoredFolders />
      </Section>

      <Section title="Assinaturas"><Signatures /></Section>

      <Section title="Armazenamento">
        <Storage onDone={showToast} />
        {isAndroid && <Backups />}
        <WipeAll onWiped={onWiped} />
      </Section>

      <Section title="Privacidade">
        <Row icon={<WifiOff />} title="Funciona sem internet" text={isAndroid
          ? 'O app não tem permissão de acesso à internet. Nenhum arquivo, texto ou dado de uso sai do aparelho.'
          : 'Seus arquivos e textos não são enviados para a internet. O código do programa não tem rotina de envio de dados de uso.'} />
        <Row icon={<ShieldCheck />} title="Sem coleta de dados" text="Não há conta, anúncios, rastreamento nem estatísticas de uso. Seus PDFs, comentários e assinaturas ficam só neste PC." />
        {/* Decisão do Ale (12/12/2026, R5/R14): corretor ligado e o usuário é avisado do dicionário. */}
        {!isAndroid && (
          <Row icon={<ShieldCheck />} title="Corretor ortográfico" text="O navegador embutido pode baixar um dicionário de idioma da internet para sublinhar erros de digitação. Esse pedido não leva seus arquivos." />
        )}
      </Section>

      <Section title="Ajuda">
        <HelpItem icon={<KeyRound />} title="Senhas de PDFs antigos">
          <p>Alguns PDFs antigos têm duas senhas: a <strong>senha para abrir</strong> o arquivo e a <strong>senha de dono</strong>, que controla o que pode ser feito com ele, como imprimir ou copiar o texto.</p>
          <p>Se você abrir um PDF assim com a senha para abrir e salvar alguma alteração, o app grava o arquivo com a proteção atual e a senha de dono passa a ser igual à senha para abrir.</p>
          <p>Na prática: depois de salvar, quem tiver a senha para abrir também vai poder imprimir e copiar o texto desse PDF. Se essas restrições forem importantes, não salve alterações nesse arquivo e guarde o original.</p>
        </HelpItem>
      </Section>

      <Section title="Sobre">
        <Row icon={<Info />} title={isAndroid ? 'PDF' : 'PDF PC'} text={`Versão ${version} · gratuito, sem anúncios`} onClick={onSobre}
          control={<ChevronRight className="h-5 w-5 text-text-muted" aria-hidden />} />
        <Row icon={<Scale />} title="Licenças de código aberto" text="Bibliotecas e fontes usadas no app" onClick={onLicenses}
          control={<ChevronRight className="h-5 w-5 text-text-muted" aria-hidden />} />
      </Section>

    </div>
  );
}

/* ---------- autor dos comentários ---------- */
function AuthorField() {
  const [author, setAuthor, loaded] = useSetting('author');
  const [text, setText] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const timer = useRef<number>();
  const pending = useRef<string | null>(null);   // texto digitado que ainda não foi gravado
  const value = text ?? (loaded ? author : '');
  const save = (v: string) => {
    clearTimeout(timer.current); pending.current = null;
    setAuthor(v).then(() => setSaved(true)).catch(() => showToast({ text: 'Não deu para salvar o seu nome.', tone: 'error' }));
  };
  // G71: ao sair da tela (ou o app ir para segundo plano) antes dos 700 ms, grava na hora em vez de perder o que foi digitado
  const saveRef = useRef(setAuthor); saveRef.current = setAuthor;
  useEffect(() => {
    const flush = () => { if (pending.current === null) return; const v = pending.current; pending.current = null; clearTimeout(timer.current); saveRef.current(v).catch(() => undefined); };
    const onHide = () => { if (document.visibilityState === 'hidden') flush(); };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onHide);
    return () => { window.removeEventListener('pagehide', flush); document.removeEventListener('visibilitychange', onHide); flush(); };
  }, []);
  return (
    <Row icon={<UserRound />} title="Seu nome nos comentários" stack
      text="Aparece como autor das notas e marcações que você salva. Esse nome fica gravado dentro do PDF: quem receber o arquivo consegue vê-lo. Em branco, fica “Eu”."
      control={<>
        <TextField aria-label="Seu nome nos comentários" id="cfg-author" value={value} maxLength={AUTHOR_MAX} placeholder="Eu" autoComplete="name"
          onChange={e => { const v = e.target.value; setText(v); setSaved(false); pending.current = v; clearTimeout(timer.current); timer.current = window.setTimeout(() => save(v), 700); }}
          onBlur={() => text !== null && pending.current !== null && save(text)} />
        <span className="mt-1 block h-5 text-xs text-text-muted" aria-live="polite">{saved ? 'Salvo' : ''}</span>
      </>} />
  );
}

/* ---------- pastas ignoradas ---------- */
function IgnoredFolders() {
  const list = useIgnoredFolders();
  const [busy, setBusy] = useState<string | null>(null);
  return (
    <>
      <Row icon={<FolderX />} title="Pastas ignoradas"
        text={isAndroid
          ? 'O localizador não procura PDFs nessas pastas. Para ignorar uma pasta, clique em ⋮ ao lado de um arquivo, na aba Arquivos.'
          : 'Neste PC, você abre os arquivos pela janela do Windows.'} />
      {list === undefined && <div className="mx-4 my-3 h-12 rounded-md bg-surface-2 motion-safe:animate-pulse" role="status"><span className="sr-only">Carregando pastas ignoradas</span></div>}
      {list && list.length === 0 && <p className="px-4 py-3 pl-[52px] text-sm text-text-muted">Nenhuma pasta ignorada.</p>}
      {list && list.length > 0 && (
        <ul aria-label="Pastas ignoradas">
          {list.map(r => (
            <li key={r.id} className="flex min-h-[56px] items-center gap-3 pl-[52px] pr-1">
              <FolderOpen className="h-5 w-5 shrink-0 text-text-muted" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm">{shortFolder(r.path)}</span>
                <span className="block truncate text-xs text-text-muted">{r.path}</span>
              </span>
              <IconButton label={`Voltar a procurar em ${shortFolder(r.path)}`} disabled={busy === r.id}
                onClick={async () => { setBusy(r.id); try { await unignoreFolder(r.path); } finally { setBusy(null); } }}>
                <X className="h-5 w-5" />
              </IconButton>
            </li>
          ))}
          <li className="px-4 pb-3 pl-[52px] text-xs text-text-muted">Ao tirar uma pasta da lista, os PDFs dela voltam na próxima procura.</li>
        </ul>
      )}
    </>
  );
}

/* ---------- armazenamento ---------- */
function Storage({ onDone }: { onDone: (t: { text: string; tone?: 'success' | 'error' }) => unknown }) {
  const counts = useLiveQuery(async () => ({
    inbox: await db.documents.filter(d => d.source === 'openWith' && !d.missing).count(),
    thumbs: await db.thumbs.count(),
    drafts: await db.drafts.count(),
  }), []);
  const [ask, setAsk] = useState<Cleanup | null>(null);
  const [busy, setBusy] = useState(false);

  const info: Record<Cleanup, { title: string; text: string; confirm: string; icon: ReactNode; count?: number; hidden?: boolean }> = {
    inbox: {
      title: 'Arquivos recebidos', icon: <Inbox />, count: counts?.inbox, hidden: !isAndroid,
      text: 'Cópias dos PDFs abertos a partir de outros apps (WhatsApp, e-mail…). Os originais nesses apps não são afetados. Cópias com mais de 30 dias já são apagadas sozinhas.',
      confirm: 'As cópias dos PDFs recebidos de outros apps serão apagadas deste PC. Eles continuam no app de onde vieram. Os que você salvou em outra pasta não são afetados.',
    },
    thumbs: {
      title: 'Miniaturas', icon: <Image />, count: counts?.thumbs,
      text: 'Imagens pequenas das capas mostradas nas listas. São refeitas quando você abre o PDF.',
      confirm: 'As miniaturas serão apagadas e refeitas aos poucos, quando os PDFs forem abertos de novo.',
    },
    drafts: {
      title: 'Rascunhos não salvos', icon: <FilePen />, count: counts?.drafts,
      text: 'Alterações que ficaram pendentes (por exemplo, se o app fechou antes de salvar). Servem para recuperar o trabalho.',
      confirm: 'As alterações que não foram salvas em nenhum PDF serão perdidas. Isso não pode ser desfeito.',
    },
  };

  const run = async (k: Cleanup) => {
    setBusy(true);
    try {
      if (k === 'inbox') {
        const removed = await clearInbox();
        // os registros apontam para cópias que não existem mais: marca como sumidos (não apaga: preserva favoritos)
        await db.documents.filter(d => d.source === 'openWith' && !d.missing).modify({ missing: true });
        onDone({ text: removed ? `${n(removed, 'arquivo recebido apagado', 'arquivos recebidos apagados')}.` : 'Não havia arquivos recebidos para apagar.', tone: 'success' });
      } else if (k === 'thumbs') {
        const c = await db.thumbs.count(); await db.thumbs.clear();
        onDone({ text: c ? `${n(c, 'miniatura apagada', 'miniaturas apagadas')}.` : 'Não havia miniaturas.', tone: 'success' });
      } else {
        const c = await db.drafts.count(); await db.drafts.clear();
        onDone({ text: c ? `${n(c, 'rascunho apagado', 'rascunhos apagados')}.` : 'Não havia rascunhos.', tone: 'success' });
      }
    } catch (e) {
      onDone({ text: errText(e, 'Não deu para limpar. Tente de novo.'), tone: 'error' });
    } finally { setBusy(false); setAsk(null); }
  };

  return (
    <>
      {(Object.keys(info) as Cleanup[]).filter(k => !info[k].hidden).map(k => {
        const it = info[k];
        const label = it.count === undefined ? 'Contando…' : k === 'inbox' ? n(it.count, 'arquivo na lista', 'arquivos na lista') : k === 'thumbs' ? n(it.count, 'miniatura', 'miniaturas') : n(it.count, 'rascunho', 'rascunhos');
        return (
          <Row key={k} icon={it.icon} title={it.title} stack text={<>{it.text}<span className="mt-1 block font-medium text-text">{label}</span></>}
            control={<Button variant="secondary" size="sm" onClick={() => setAsk(k)} disabled={it.count === 0 && k !== 'inbox'}>Limpar</Button>} />
        );
      })}
      <Dialog open={ask !== null} onClose={() => !busy && setAsk(null)} title={ask ? `Limpar ${info[ask].title.toLowerCase()}?` : ''}
        actions={<>
          <Button variant="ghost" onClick={() => setAsk(null)} disabled={busy}>Cancelar</Button>
          <Button variant="danger" loading={busy} onClick={() => ask && run(ask)}>Limpar</Button>
        </>}>
        {ask ? info[ask].confirm : null}
      </Dialog>
    </>
  );
}

/** Mensagem em pt-BR do erro (O-10): só o texto dos códigos conhecidos do nativo; o resto vira o padrão. */
const errText = userErrorText;

/* ---------- assinaturas guardadas (G21; funções da Flora) ---------- */
function Signatures() {
  const count = useLiveQuery(() => countSignatures().catch(() => -1), []);
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const n = await clearSignatures();
      showToast({ tone: 'success', text: n ? `${n === 1 ? '1 assinatura apagada' : `${n.toLocaleString('pt-BR')} assinaturas e rubricas apagadas`}.` : 'Não havia assinaturas guardadas.' });
    } catch (e) { showToast({ tone: 'error', text: errText(e, 'Não deu para apagar as assinaturas. Tente de novo.') }); }
    finally { setBusy(false); setAsk(false); }
  };
  const label = count === undefined ? 'Contando…' : count < 0 ? 'Não deu para contar' : n(count, 'guardada', 'guardadas');
  return (
    <>
      <Row icon={<PenLine />} title="Assinaturas e rubricas guardadas" stack
        text={<>Ficam só neste PC, para assinar mais rápido. Apagar não muda os PDFs que você já assinou.<span className="mt-1 block font-medium text-text">{label}</span></>}
        control={<Button variant="secondary" size="sm" onClick={() => setAsk(true)} disabled={!count || count < 0}>Apagar</Button>} />
      <Dialog open={ask} onClose={() => !busy && setAsk(false)} title="Apagar as assinaturas guardadas?"
        actions={<><Button variant="ghost" onClick={() => setAsk(false)} disabled={busy}>Cancelar</Button>
          <Button variant="danger" loading={busy} onClick={() => void run()}>Apagar</Button></>}>
        As assinaturas e rubricas guardadas saem deste PC. Os PDFs já assinados continuam iguais. Isso não pode ser desfeito.
      </Dialog>
    </>
  );
}

/* ---------- cópias de segurança (F4/D48; a confirmação é a nativa do Android, S-B1) ---------- */
function Backups() {
  const [st, setSt] = useState<{ count: number; bytes: number } | 'carregando' | 'erro'>('carregando');
  const [busy, setBusy] = useState(false);
  const load = () => {
    setSt('carregando');
    countBackups().then(setSt).catch(e => {
      setSt('erro');
      showToast({ tone: 'error', text: errText(e, 'Não foi possível calcular o espaço das cópias de segurança.') });
    });
  };
  useEffect(load, []);
  const run = async () => {
    setBusy(true);
    try {
      const r = await clearBackups();
      if (r === null) return;   // cancelou no diálogo do Android: nada muda
      showToast({ tone: 'success', text: r.removed ? `${n(r.removed, 'cópia de segurança apagada', 'cópias de segurança apagadas')} (${fmtBytes(r.bytes)}).` : 'Não havia cópias de segurança.' });
      load();
    } catch (e) { showToast({ tone: 'error', text: errText(e, 'Não foi possível apagar as cópias de segurança. Tente de novo.') }); }
    finally { setBusy(false); }
  };
  const label = st === 'carregando' ? 'Calculando…' : st === 'erro' ? 'Não deu para calcular' : st.count ? `${n(st.count, 'cópia', 'cópias')}, ${fmtBytes(st.bytes)}` : 'Nenhuma cópia';
  return (
    <Row icon={<ArchiveRestore />} title="Cópias de segurança" stack
      text={<>Antes de gravar por cima de um PDF, o app guarda uma cópia do arquivo como era, para o caso de algo dar errado. Elas podem conter versões sem senha.<span className="mt-1 block font-medium text-text">{label}</span></>}
      control={<div className="flex gap-2">
        <Button variant="secondary" size="sm" loading={busy} onClick={() => void run()} disabled={st === 'carregando' || (st !== 'erro' && st.count === 0)}>Apagar</Button>
        {st === 'erro' && <Button variant="ghost" size="sm" onClick={load}>Tentar de novo</Button>}
      </div>} />
  );
}
const fmtBytes = (b: number) => (b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024)).toLocaleString('pt-BR')} KB` : `${(b / 1024 / 1024).toFixed(1).replace('.', ',')} MB`);

/**
 * S-B11 (lado JS): apaga o banco inteiro (db.delete: some também o que o clear() deixaria no IndexedDB até compactar)
 * e recria vazio; limpa o localStorage/sessionStorage do app (disjuntor das miniaturas, avisos) e solta a pausa do
 * motor de miniaturas (sem 'tentando' no banco novo, o retomar zera o registro de quedas). "Reduzir animações" volta a seguir o aparelho.
 */
async function wipeLocal(): Promise<void> {
  db.close();
  await db.delete();
  await db.open();
  for (const st of [globalThis.localStorage, globalThis.sessionStorage]) {
    try {
      if (!st) continue;
      const keys: string[] = [];
      for (let i = 0; i < st.length; i++) { const k = st.key(i); if (k && k.startsWith('leitorpdf.')) keys.push(k); }
      for (const k of keys) st.removeItem(k);
    } catch { /* armazenamento bloqueado: nada a limpar */ }
  }
  await retomarMiniaturas().catch(() => undefined);
  applyReduzirAnimacoes('sistema');
}

/* ---------- apagar todos os dados (G22/D26: 1ª confirmação aqui, 2ª nativa no Android) ---------- */
function WipeAll({ onWiped }: { onWiped: () => void }) {
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      await stopScanAndWait();          // S-B12: varredura atrasada não repõe a lista depois do wipe
      const r = await wipeAppData();   // Android: mostra a 2ª confirmação; null = cancelou
      if (r === null) { setAsk(false); return; }
      cancelarMiniaturas();
      await wipeLocal();
      setAsk(false);
      showToast({ tone: 'success', text: 'Pronto: os dados do app foram apagados. Seus PDFs continuam nas pastas do PC.' });
      onWiped();
    } catch (e) {
      showToast({ tone: 'error', text: errText(e, 'Não foi possível apagar todos os dados do app. Tente de novo.') });
    } finally { setBusy(false); }
  };
  return (
    <>
      <Row icon={<Trash2 />} danger title="Apagar todos os dados do app" onClick={() => setAsk(true)}
        text="Volta o app ao estado de recém-instalado. Seus PDFs nas pastas do PC não são apagados." />
      <Dialog open={ask} onClose={() => !busy && setAsk(false)} title="Apagar todos os dados do app?"
        actions={<><Button variant="ghost" onClick={() => setAsk(false)} disabled={busy}>Cancelar</Button>
          <Button variant="danger" loading={busy} onClick={() => void run()}>Continuar</Button></>}>
        <p>Serão apagados deste PC: a lista de PDFs, favoritos e recentes, rascunhos não salvos, assinaturas guardadas, pastas ignoradas,
          configurações, miniaturas, os arquivos recebidos de outros apps e as cópias de segurança.</p>
        <p className="mt-2">Seus PDFs nas pastas do {isAndroid ? 'PC, inclusive os da pasta Documents/PDF,' : 'PC'} <strong>não</strong> são apagados.
          {isAndroid ? ' O Android vai pedir uma última confirmação.' : ''} Isso não pode ser desfeito.</p>
      </Dialog>
    </>
  );
}
