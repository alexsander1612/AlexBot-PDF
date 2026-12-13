import { createElement, Fragment } from 'react';
import { BookOpen } from 'lucide-react';
import type { ViewerMode } from '../../types';
import DocNav from './DocNav';
import SearchPanel from './SearchPanel';
import NavPanel from './NavPanel';
import SearchHighlights from './SearchHighlights';
import TtsHighlight from '../../tts/TtsHighlight';

/** Realces sobre a página: resultados da busca e a frase que está sendo lida em voz. */
const ReadOverlay: NonNullable<ViewerMode['PageOverlay']> = p => createElement(Fragment, null, createElement(SearchHighlights, p), createElement(TtsHighlight, p));

/** Modo Ler: busca (barra superior), miniaturas e sumário (painel), realce da busca e da leitura em voz nas páginas. */
const read: ViewerMode = {
  id: 'read', label: 'Ler', icon: createElement(BookOpen),
  textSelectable: true, tapTogglesChrome: true,
  TopActions: SearchPanel,
  Panel: NavPanel,
  PageOverlay: ReadOverlay,
  BottomBar: DocNav,
};
export default read;
