/**
 * Fase C (C14, Luna): definições das duas rotas do conversor, prontas para o registro de ferramentas.
 * Formato igual ao de `tools` em src/tools/registry.ts (ToolDef). As páginas entram com `lazy`: este módulo não
 * carrega o conversor até a rota ser aberta. Não importa registry.ts (sem ciclo).
 *   /ferramentas/converter/:id?   PDF em outro formato (andamento e resultado são estados da mesma página)
 *   /ferramentas/para-pdf         outro formato em PDF
 */
import { createElement, lazy } from 'react';
import type { ComponentType, LazyExoticComponent, ReactNode } from 'react';
import { FileOutput, FilePlus2 } from 'lucide-react';

export interface RotaDeConversao {
  id: string;
  label: string;
  description: string;
  icon: ReactNode;
  /** Caminho base (sem :id); o ToolRoute do app casa /ferramentas/:tool/:id? com este valor. */
  route: string;
  Page: LazyExoticComponent<ComponentType>;
}

export const ROTA_CONVERTER = '/ferramentas/converter';
export const ROTA_PARA_PDF = '/ferramentas/para-pdf';

export const ferramentasDeConversao: RotaDeConversao[] = [
  {
    id: 'converter',
    label: 'PDF em outro formato',
    description: 'Word, Excel, PowerPoint, imagem, texto e mais',
    icon: createElement(FileOutput),
    route: ROTA_CONVERTER,
    Page: lazy(() => import('./ConverterPagina')),
  },
  {
    id: 'para-pdf',
    label: 'Outro formato em PDF',
    description: 'Word, Excel, imagens e outros arquivos viram PDF',
    icon: createElement(FilePlus2),
    route: ROTA_PARA_PDF,
    Page: lazy(() => import('./ParaPdfPagina')),
  },
];
