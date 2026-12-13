import { createElement } from 'react';
import { MessageSquareText } from 'lucide-react';
import type { ViewerMode } from '../../types';
import CommentBar from './Toolbar';
import CommentOverlay from './overlays/PageOverlay';
import CommentsList from './CommentsList';
import { commentPreviews } from './previews';

/** Modo Comentar (S09 + S10): destacar, sublinhar, riscar, nota, texto, caneta, borracha e lista de comentários. */
const comment: ViewerMode = {
  id: 'comment', label: 'Comentar', icon: createElement(MessageSquareText),
  textSelectable: true, tapTogglesChrome: false,
  BottomBar: CommentBar,
  PageOverlay: CommentOverlay,
  Panel: CommentsList,
  previews: commentPreviews,
};
export default comment;
