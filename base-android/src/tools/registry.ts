// Registro das ferramentas (CONGELADO: mudanças só pelo coordenador). App 100% gratuito: sem "pro".
import { createElement, lazy, LazyExoticComponent, ComponentType, ReactNode } from 'react';
import { Layers, Combine, Scissors, Images, Minimize2, LockKeyhole } from 'lucide-react';

import { ferramentasDeConversao } from './convert/rotas';
import { textoDePlataforma } from '../ui/plataforma.ts';

export interface ToolDef {
  id: string;            // pasta em src/tools/<id>/
  label: string;
  description: string;
  icon: ReactNode;
  route: string;         // caminho base; a página recebe o documento em /:id opcional
  Page: LazyExoticComponent<ComponentType>;
}

export const tools: ToolDef[] = [
  { id: 'organize', label: 'Organizar páginas', description: 'Girar, apagar, mover e extrair páginas', icon: createElement(Layers), route: '/ferramentas/organizar', Page: lazy(() => import('./organize')) },
  { id: 'merge', label: 'Juntar PDFs', description: 'Unir vários arquivos em um só', icon: createElement(Combine), route: '/ferramentas/juntar', Page: lazy(() => import('./merge')) },
  { id: 'split', label: 'Dividir PDF', description: 'Separar um arquivo em partes', icon: createElement(Scissors), route: '/ferramentas/dividir', Page: lazy(() => import('./split')) },
  { id: 'images', label: 'Imagens para PDF', description: textoDePlataforma('Montar um PDF com fotos da galeria', 'Montar um PDF com imagens do seu PC'), icon: createElement(Images), route: '/ferramentas/imagens', Page: lazy(() => import('./images')) },
  { id: 'compress', label: 'Comprimir PDF', description: 'Deixar o arquivo menor', icon: createElement(Minimize2), route: '/ferramentas/comprimir', Page: lazy(() => import('./compress')) },
  { id: 'protect', label: 'Proteger com senha', description: 'Criptografar o PDF (AES-256)', icon: createElement(LockKeyhole), route: '/ferramentas/proteger', Page: lazy(() => import('./protect')) },
  ...ferramentasDeConversao,
];

/** Acha a ferramenta pelo trecho da URL (ex.: "organizar"). */
export const toolBySlug = (slug: string | undefined) => tools.find(t => t.route === `/ferramentas/${slug}`);
