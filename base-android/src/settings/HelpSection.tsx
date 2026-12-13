/** Itens da seção "Ajuda" de Configurações (F3/DB-5): lista expansível, padrão dos Ajustes do Android. Só tokens do design. */
import { ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';

export function HelpItem({ icon, title, children }: { icon?: ReactNode; title: string; children: ReactNode }) {
  return (
    <details className="group">
      <summary className="flex min-h-[64px] cursor-pointer list-none items-center gap-4 px-4 py-3 text-left active:bg-surface
        focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent [&::-webkit-details-marker]:hidden">
        {icon && <span className="shrink-0 text-text-muted [&>svg]:h-5 [&>svg]:w-5" aria-hidden>{icon}</span>}
        <span className="min-w-0 flex-1 text-base">{title}</span>
        <ChevronDown className="h-5 w-5 shrink-0 text-text-muted transition-transform group-open:rotate-180 motion-reduce:transition-none" aria-hidden />
      </summary>
      <div className="space-y-2 px-4 pb-4 pl-[52px] text-sm text-text-muted [&_strong]:font-semibold [&_strong]:text-text">{children}</div>
    </details>
  );
}
