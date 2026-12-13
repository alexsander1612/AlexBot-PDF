import { useState } from 'react';
import { Search, FolderSearch, Share2, Star, Pencil, Trash2, Layers, ArrowLeft, MoreVertical } from 'lucide-react';
import { Button, IconButton, FileRow, TextField, EmptyState, ProgressBar, Toast, Sheet, SheetItem, Dialog, ProBadge } from '../ui/primitives';
import { BottomNav, AppBar, Tab } from '../ui/chrome';

/** Rota /design: todos os componentes isolados, para conferir o design system (tema único, escuro). */
export default function DesignPage() {
  const [tab, setTab] = useState<Tab>('arquivos');
  const [sheet, setSheet] = useState(false);
  const [dialog, setDialog] = useState(false);
  const Sec = ({ t, children }: { t: string; children: React.ReactNode }) => (
    <section className="border-b border-border py-6"><h2 className="mb-3 px-4 text-sm font-semibold text-accent">{t}</h2>{children}</section>
  );
  return (
    <div className="min-h-full pb-bottomnav md:pb-0 md:pl-20">
      <AppBar title="Design system" />
      <main className="mx-auto max-w-[960px]">
        <Sec t="Cores (papéis)">
          <div className="grid grid-cols-3 gap-2 px-4 sm:grid-cols-6">
            {['bg', 'surface', 'surface-2', 'border', 'border-input', 'text', 'text-muted', 'accent', 'accent-soft', 'danger', 'success', 'warning', 'viewer-bg', 'pro'].map(c => (
              <div key={c} className="text-xs"><div className="h-12 rounded-md border border-border" style={{ background: `rgb(var(--c-${c}))` }} />{c}</div>
            ))}
          </div>
        </Sec>
        <Sec t="Tipografia">
          <div className="space-y-1 px-4">
            <p className="text-display">Display 28</p><p className="text-xl">Título XL 22</p><p className="text-lg">Título LG 18</p>
            <p className="text-base">Corpo 16: o rápido leitor de PDF.</p><p className="text-sm text-text-muted">Pequeno 14, apagado</p><p className="text-xs">Legenda 12</p>
          </div>
        </Sec>
        <Sec t="Botões">
          <div className="flex flex-wrap gap-3 px-4">
            <Button>Abrir PDF</Button><Button variant="secondary">Cancelar</Button><Button variant="ghost">Ver todos</Button>
            <Button variant="danger" icon={<Trash2 className="h-4 w-4" />}>Apagar</Button><Button variant="pro">Desbloquear Pro</Button>
            <Button loading>Salvando</Button><Button disabled>Desabilitado</Button><Button size="sm">Pequeno</Button><Button size="lg">Grande</Button>
          </div>
        </Sec>
        <Sec t="Busca e campos">
          <div className="grid gap-4 px-4 sm:grid-cols-2">
            <TextField placeholder="Buscar PDFs no PC" leading={<Search className="h-5 w-5 text-text-muted" />} />
            <TextField label="Senha do PDF" type="password" error="Senha incorreta. Tente de novo." />
          </div>
        </Sec>
        <Sec t="Linhas de arquivo">
          <FileRow name="Contrato de aluguel 2026.pdf" meta="Download · 1,2 MB · ontem" favorite onOpen={() => {}} onMore={() => setSheet(true)} />
          <FileRow name="Boleto-condominio-novembro.pdf" meta="WhatsApp Documents · 240 KB · 20 nov" selected onMore={() => {}} />
          <FileRow name="Carregando miniatura.pdf" meta="Documentos · 5 MB · 3 nov" loadingThumb onMore={() => {}} />
          <FileRow name="Relatório antigo.pdf" meta="" missing onMore={() => {}} />
        </Sec>
        <Sec t="Progresso, toast e estado vazio">
          <div className="space-y-4 px-4">
            <ProgressBar label="Procurando PDFs… 1.240 encontrados" />
            <ProgressBar label="Reconhecendo texto: página 3 de 8" value={38} />
            <Toast text="Destaque salvo no arquivo" action="Desfazer" />
            <Toast text="Não foi possível salvar. O arquivo é somente leitura." tone="error" action="Salvar cópia" />
          </div>
          <EmptyState icon={<FolderSearch />} title="Permita o acesso aos arquivos"
            text="Para mostrar todos os PDFs do seu celular, o app precisa de acesso aos arquivos. Nada sai do seu PC."
            action={<Button>Permitir acesso</Button>} />
        </Sec>
        <Sec t="Barras do visualizador">
          <div className="mx-4 overflow-hidden rounded-lg bg-viewer-bg">
            <div className="flex items-center text-on-viewer">
              <IconButton tone="onViewer" label="Voltar"><ArrowLeft className="h-5 w-5" /></IconButton>
              <span className="flex-1 truncate text-sm font-medium">Contrato de aluguel 2026.pdf</span>
              <IconButton tone="onViewer" label="Buscar"><Search className="h-5 w-5" /></IconButton>
              <IconButton tone="onViewer" label="Mais"><MoreVertical className="h-5 w-5" /></IconButton>
            </div>
            <div className="mx-auto my-4 h-40 w-28 pdf-paper rounded-paper shadow-paper" />
            <div className="pb-3 text-center"><span className="rounded-full bg-text/70 px-3 py-1 text-xs text-bg">12 / 48</span></div>
          </div>
        </Sec>
        <Sec t="Folha de ações e diálogo">
          <div className="flex gap-3 px-4"><Button variant="secondary" onClick={() => setSheet(true)}>Abrir folha</Button>
            <Button variant="secondary" onClick={() => setDialog(true)}>Abrir diálogo Pro</Button><ProBadge /></div>
        </Sec>
      </main>
      <Sheet open={sheet} onClose={() => setSheet(false)} title="Contrato de aluguel 2026.pdf">
        <SheetItem icon={<Share2 />}>Compartilhar</SheetItem><SheetItem icon={<Star />}>Favoritar</SheetItem>
        <SheetItem icon={<Pencil />}>Renomear</SheetItem><SheetItem icon={<Layers />} pro>Organizar páginas</SheetItem>
        <SheetItem icon={<Trash2 />} danger>Apagar</SheetItem>
      </Sheet>
      <Dialog dismiss="dispensavel" open={dialog} onClose={() => setDialog(false)} title="Função Pro"
        actions={<><Button variant="secondary" onClick={() => setDialog(false)}>Agora não</Button><Button variant="pro">Ver planos</Button></>}>
        Organizar páginas e juntar PDFs fazem parte do Pro. Tudo continua offline.
      </Dialog>
      <BottomNav value={tab} onChange={setTab} />
    </div>
  );
}
