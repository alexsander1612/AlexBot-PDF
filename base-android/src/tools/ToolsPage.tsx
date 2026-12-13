import { useNavigate } from 'react-router-dom';
import { AppBar, Secao } from '../ui/chrome';
import { Linhas, Medalha, Tecla } from '../ui/relevo';
import { tools } from './registry';
import { codigoDaFerramenta, separarFerramentas } from './ferramentas-da-tela';

/**
 * Aba Ferramentas (Prisma, paridade com o protótipo aprovado, fase-c-visual 6.7). Duas teclas de destaque para as
 * conversões (medalha com o ícone da ferramenta, inclinação sob o dedo) e a grade das outras, em relevo.
 * Sem cena 3D: o protótipo não tem cena nesta tela. Textos e rotas vêm do registro; nada muda de comportamento.
 */
export default function ToolsPage() {
  const nav = useNavigate();
  const { conversao, outras } = separarFerramentas(tools);
  return (
    <div>
      <AppBar title="Ferramentas" />
      <div className="px-4 pb-4 md:mx-auto md:max-w-3xl">
        <Secao>Converter</Secao>
        <div className="flex flex-col gap-3">
          {conversao.map(t => (
            <Tecla key={t.id} variante="borda-ouro" inclina onClick={() => nav(t.route)} classeFace="min-h-[72px]">
              <Medalha>{t.icon}</Medalha>
              <Linhas titulo={t.label} legenda={t.description} />
              <span aria-hidden className="h-2 w-2 flex-none rotate-45 bg-accent" />
            </Tecla>
          ))}
        </div>

        <Secao>Organizar e proteger</Secao>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          {outras.map(t => (
            <Tecla key={t.id} onClick={() => nav(t.route)} classeFace="min-h-[76px] flex-col items-start justify-center gap-0.5">
              <span aria-hidden className="font-hud text-hud-sm text-accent">{codigoDaFerramenta(t.id)}</span>
              <Linhas titulo={t.label} legenda={t.description} />
            </Tecla>
          ))}
        </div>
      </div>
    </div>
  );
}
