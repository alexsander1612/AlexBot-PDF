import { createElement } from 'react';
import { PenTool } from 'lucide-react';
import type { ViewerMode } from '../../types';
import FillSignBar from './FillSignBar';
import FillSignOverlay from './FillSignOverlay';
import { fillsignPreviews } from './previews';

/** Modo Preencher e assinar (WP3): campos AcroForm, texto livre, marcas, data, assinatura e rubrica. */
const fillsign: ViewerMode = {
  id: 'fillsign', label: 'Preencher e assinar', icon: createElement(PenTool),
  textSelectable: false, tapTogglesChrome: false,
  PageOverlay: FillSignOverlay,
  BottomBar: FillSignBar,
  previews: fillsignPreviews,
};
export default fillsign;
