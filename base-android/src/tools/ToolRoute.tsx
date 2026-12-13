import { Navigate, useParams } from 'react-router-dom';
import { toolBySlug } from './registry';

/** /ferramentas/:tool/:id? → página da ferramenta (lazy). */
export default function ToolRoute() {
  const { tool } = useParams();
  const t = toolBySlug(tool);
  if (!t) return <Navigate to="/ferramentas" replace />;
  return <t.Page />;
}
