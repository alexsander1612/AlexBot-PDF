/**
 * Rota /ver/:id. E-04 (G62): `key={id}` remonta o visualizador ao trocar de documento (ex.: "Salvar cópia" navega
 * para a cópia), para nenhum estado do documento anterior (zoom, modo, painel, diálogos, histórico) vazar para o novo.
 */
import { useParams } from 'react-router-dom';
import ViewerHost from '../viewer/ViewerHost';

export default function ViewerPage() {
  const { id = '' } = useParams();
  return <ViewerHost key={id} />;
}
