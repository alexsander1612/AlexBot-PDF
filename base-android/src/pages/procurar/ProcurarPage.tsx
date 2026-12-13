/**
 * Procurar PDFs (PC): a tela que lista os PDFs achados no computador pela ponte do Windows (window.pdfpc).
 *
 * O QUE FAZ: botão Procurar (vira Cancelar durante a busca), progresso vivo, lista com busca por nome, ordenação,
 * agrupamento por pasta, menu de cada arquivo (Abrir, Mostrar na pasta, Favoritar) e os estados da busca.
 * COMO FAZ: a busca é da ponte (escanearPdfs), que devolve só ids e nomes; a tela nunca recebe nem envia caminho.
 * A lista é virtual (só as linhas visíveis entram no DOM), então aguenta até 50.000 itens sem travar.
 * Só existe no PC: fora dele, a rota manda de volta para Arquivos. Nada aqui faz rede.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { MoreHorizontal, ScanSearch, Search, Star } from 'lucide-react';
import { db } from '../../core/db';
import FalaAlexBot from '../../ui/apresentador/FalaAlexBot';
import { ApiPdfPc, ItemEscaneado, arquivosDaPonte, ponteOuWeb, prepararProximoSeletor } from '../../desktop/ponte';
import { modoPC } from '../../ui/plataforma';
import {
  Criterio, Linha, montarLinhas, janelaVisivel, ordenarItens, filtrarItens, posicoesDasLinhas,
  formatarBytes, formatarData, truncarLocal, ALTURA_CABECALHO, ALTURA_ITEM, TEXTO_BALAO, PonteEscaneio,
} from './logica';

/** Estados da busca. "vazio" é ok sem nada achado; "cancelado" e "limite" mantêm a lista do que foi achado. */
type Estado = 'nunca' | 'procurando' | 'pronto' | 'vazio' | 'cancelado' | 'limite' | 'erro';

const PROGRESSO_ZERO = { pastasVistas: 0, pdfsAchados: 0, local: '' };
/** Altura reservada para o menu (3 botões de 48 px + borda). Se a linha estiver nesta faixa do fim, o menu sobe. */
const ALTURA_MENU_ABRIR_PARA_CIMA = 170;

/** Nomes dos critérios de ordenação, no texto da tela. */
const CRITERIOS: { valor: Criterio; rotulo: string }[] = [
  { valor: 'nome', rotulo: 'Nome' },
  { valor: 'data', rotulo: 'Data (mais recente)' },
  { valor: 'tamanho', rotulo: 'Tamanho (maior)' },
  { valor: 'pasta', rotulo: 'Pasta' },
];

/** Tela "Procurar PDFs". `ponte` é injetável para teste; no app é a ponte do Windows. */
export default function ProcurarPage({ ponte }: { ponte?: PonteEscaneio }) {
  // Fora do PC esta tela não existe: volta para Arquivos (a barra lateral também só aparece no PC).
  if (!modoPC()) return <Navigate to="/arquivos" replace />;
  return <ProcurarNoPc ponte={ponte ?? (ponteOuWeb() as ApiPdfPc)} />;
}

function ProcurarNoPc({ ponte }: { ponte: PonteEscaneio }) {
  const nav = useNavigate();
  const [estado, setEstado] = useState<Estado>('nunca');
  const [itens, setItens] = useState<ItemEscaneado[]>([]);
  const [progresso, setProgresso] = useState(PROGRESSO_ZERO);
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  const [cancelando, setCancelando] = useState(false);
  const [busca, setBusca] = useState('');
  const [criterio, setCriterio] = useState<Criterio>('nome');
  const [agrupar, setAgrupar] = useState(false);
  const [menuAberto, setMenuAberto] = useState<string | null>(null);
  const [favoritados, setFavoritados] = useState<ReadonlySet<string>>(new Set());
  const [rolagem, setRolagem] = useState(0);
  const [alturaVisivel, setAlturaVisivel] = useState(480);
  const listaRef = useRef<HTMLDivElement>(null);
  const vivo = useRef(true);

  // Marca se a tela ainda está montada (um resultado que chega depois de sair da tela não mexe em nada).
  useEffect(() => { vivo.current = true; return () => { vivo.current = false; }; }, []);

  // Mede a área da lista quando ela aparece e ao mudar o tamanho da janela (a lista virtual precisa da altura visível).
  // Refaz a medida quando a lista surge (temLista), porque antes dela não existe elemento para medir.
  const temLista = itens.length > 0;
  useLayoutEffect(() => {
    const medir = () => { if (listaRef.current) setAlturaVisivel(listaRef.current.clientHeight); };
    medir();
    window.addEventListener('resize', medir);
    return () => window.removeEventListener('resize', medir);
  }, [temLista]);

  // Fecha o menu de um arquivo ao tocar fora dele ou apertar Esc.
  useEffect(() => {
    if (!menuAberto) return;
    const fora = (e: MouseEvent) => {
      const alvo = e.target as HTMLElement | null;
      if (!alvo?.closest('[data-menu-arquivo]')) setMenuAberto(null);
    };
    const tecla = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuAberto(null); };
    document.addEventListener('mousedown', fora);
    document.addEventListener('keydown', tecla);
    return () => { document.removeEventListener('mousedown', fora); document.removeEventListener('keydown', tecla); };
  }, [menuAberto]);

  // Derivados: a lista que aparece = (resultado) filtrado pela busca, ordenado, agrupado ou não, e as posições das linhas.
  const visiveis = useMemo(() => ordenarItens(filtrarItens(itens, busca), criterio), [itens, busca, criterio]);
  const linhas: Linha[] = useMemo(() => montarLinhas(visiveis, agrupar), [visiveis, agrupar]);
  const topos = useMemo(() => posicoesDasLinhas(linhas), [linhas]);
  const { inicio, fim } = janelaVisivel(topos, rolagem, alturaVisivel);

  /** Inicia uma busca: assina o progresso, pede a varredura à ponte e trata o resultado. */
  async function procurar() {
    setEstado('procurando');
    setItens([]);
    setProgresso(PROGRESSO_ZERO);
    setErro('');
    setAviso('');
    setCancelando(false);
    setMenuAberto(null);
    const parar = ponte.aoProgressoEscaneamento((p) => { if (vivo.current) setProgresso(p); });
    try {
      const r = await ponte.escanearPdfs();
      if (!vivo.current) return;
      if (!r.ok) {
        setErro(r.motivo === 'em-andamento' ? 'Já há uma busca em andamento. Espere ela terminar.' : 'A busca não pôde começar.');
        setEstado('erro');
        return;
      }
      setItens(r.itens);
      if (r.interrompido) setEstado('cancelado');
      else if (r.limiteAtingido) setEstado('limite');
      else setEstado(r.itens.length === 0 ? 'vazio' : 'pronto');
    } catch {
      if (!vivo.current) return;
      setErro('Não consegui fazer a busca. Tente de novo.');
      setEstado('erro');
    } finally {
      parar();
    }
  }

  /** Pede a parada. A ponte termina a pasta atual e devolve o que já achou (a tela mostra "cancelado"). */
  function cancelar() {
    setCancelando(true);
    ponte.cancelarEscaneamento();
  }

  /**
   * Abre um arquivo achado no leitor do app. Faz: lê pelo id, põe no fluxo de "Abrir com" (o mesmo do pickFiles)
   * e leva para /ver/:id. Se a ponte recusar o arquivo, o aviso aparece e a tela fica como está.
   */
  async function abrirNoLeitor(item: ItemEscaneado): Promise<string | null> {
    const arquivos = await arquivosDaPonte(ponte as ApiPdfPc, [{ id: item.id, nome: item.nome, tamanho: item.bytes }]);
    if (arquivos.length === 0) return null;
    prepararProximoSeletor(arquivos);
    // Import dinâmico: o módulo de arquivos só carrega quando a pessoa usa a ação (igual ao "Abrir com").
    const { pickFiles } = await import('../../core/files');
    const linhasDb = await pickFiles();
    return linhasDb[0]?.id ?? null;
  }

  async function abrir(item: ItemEscaneado) {
    setMenuAberto(null);
    try {
      const id = await abrirNoLeitor(item);
      if (id) nav(`/ver/${id}`);
      else setAviso(`Não deu para abrir ${item.nome}.`);
    } catch {
      setAviso(`Não deu para abrir ${item.nome}.`);
    }
  }

  async function mostrarNaPasta(item: ItemEscaneado) {
    setMenuAberto(null);
    try {
      const r = await ponte.mostrarNaPasta(item.id);
      if (!r.ok) setAviso(`Não deu para mostrar ${item.nome} na pasta.`);
    } catch {
      setAviso(`Não deu para mostrar ${item.nome} na pasta.`);
    }
  }

  /** Favorita: registra o arquivo no app (igual a abrir) e marca favorite = 1 no banco; o pickFiles zera o favorito, então regrava. */
  async function favoritar(item: ItemEscaneado) {
    setMenuAberto(null);
    try {
      const id = await abrirNoLeitor(item);
      if (!id) { setAviso(`Não deu para favoritar ${item.nome}.`); return; }
      await db.documents.update(id, { favorite: 1 });
      setFavoritados((s) => new Set(s).add(item.id));
      setAviso(`${item.nome} foi para Favoritos.`);
    } catch {
      setAviso(`Não deu para favoritar ${item.nome}.`);
    }
  }

  const ocupado = estado === 'procurando';
  const textoEstado = textoDoEstado(estado, progresso, itens.length, erro);

  return (
    <main className="pc-procura" aria-labelledby="pc-procura-titulo">
      {/* Cabeçalho: título e o balão do AlexBot (texto curto; "Vou olhar só os nomes..." do projeto). */}
      <header className="pc-procura-topo">
        <h1 id="pc-procura-titulo" className="pc-procura-titulo">Procurar PDFs</h1>
        <FalaAlexBot nomeRegiao="O AlexBot explica esta tela" texto={TEXTO_BALAO} />
      </header>

      {/* Controles da busca: um botão que vira Cancelar durante a busca. */}
      <div className="pc-procura-acoes">
        {ocupado ? (
          <button type="button" className="pc-procura-botao" onClick={cancelar} disabled={cancelando}>
            {cancelando ? 'Cancelando…' : 'Cancelar'}
          </button>
        ) : (
          <button type="button" className="pc-procura-botao pc-procura-botao-primario" onClick={() => void procurar()}>
            <ScanSearch className="pc-procura-ic" aria-hidden="true" />
            {estado === 'nunca' ? 'Procurar' : 'Procurar de novo'}
          </button>
        )}
        {/* Região viva: o leitor de tela anuncia o andamento sem precisar de foco. */}
        <p className="pc-procura-estado" role="status" aria-live="polite">{textoEstado}</p>
      </div>

      {aviso && (
        <p className="pc-procura-aviso" role="alert">{aviso} <button type="button" className="pc-procura-link" onClick={() => setAviso('')}>Fechar</button></p>
      )}

      {/* Resultado: só aparece com lista (achado, mesmo se cancelado ou no limite). */}
      {temLista && (
        <section className="pc-procura-resultado" aria-label="PDFs encontrados">
          <div className="pc-procura-filtros">
            <div className="pc-procura-campo">
              <Search className="pc-procura-ic-pequeno" aria-hidden="true" />
              <input type="search" aria-label="Buscar pelo nome" value={busca} placeholder="Buscar pelo nome"
                onChange={(e) => { setBusca(e.target.value); setRolagem(0); if (listaRef.current) listaRef.current.scrollTop = 0; }} />
            </div>
            <label className="pc-procura-campo pc-procura-campo-curto">
              <span>Ordenar</span>
              <select value={criterio} onChange={(e) => setCriterio(e.target.value as Criterio)}>
                {CRITERIOS.map((c) => <option key={c.valor} value={c.valor}>{c.rotulo}</option>)}
              </select>
            </label>
            <label className="pc-procura-marcar">
              <input type="checkbox" checked={agrupar} onChange={(e) => setAgrupar(e.target.checked)} />
              <span>Agrupar por pasta</span>
            </label>
            <p className="pc-procura-contagem" aria-live="polite">{visiveis.length} de {itens.length}</p>
          </div>

          {/* Lista virtual: a altura total é a soma das linhas; só as da janela visível são montadas. */}
          <div ref={listaRef} className="pc-procura-rolagem" onScroll={(e) => setRolagem(e.currentTarget.scrollTop)}>
            <ul className="pc-procura-lista" role="list" style={{ height: topos[linhas.length] ?? 0 }}>
              {linhas.slice(inicio, fim).map((linha, k) => {
                const i = inicio + k;
                const topo = topos[i];
                if (linha.tipo === 'cab') {
                  return (
                    <li key={linha.chave} className="pc-procura-cab" style={{ top: topo, height: ALTURA_CABECALHO }}>
                      <span className="pc-procura-cab-nome" title={linha.pasta}>{truncarLocal(linha.pasta)}</span>
                      <span className="pc-procura-cab-qtd">{linha.qtd} {linha.qtd === 1 ? 'PDF' : 'PDFs'}</span>
                    </li>
                  );
                }
                const item = linha.item;
                const menu = menuAberto === item.id;
                return (
                  <li key={linha.chave} className="pc-procura-item" style={{ top: topo, height: ALTURA_ITEM }}>
                    <button type="button" className="pc-procura-abrir" onClick={() => void abrir(item)}
                      aria-label={`Abrir ${item.nome}, na pasta ${item.pasta}`}>
                      <span className="pc-procura-nome">{item.nome}</span>
                      <span className="pc-procura-meta">
                        {agrupar ? null : <span>{truncarLocal(item.pasta, 28)}</span>}
                        <span>{formatarBytes(item.bytes)}</span>
                        <span>{formatarData(item.modificadoMs)}</span>
                        {favoritados.has(item.id) && <span className="pc-procura-fav"><Star className="pc-procura-ic-pequeno" aria-hidden="true" />Favorito</span>}
                      </span>
                    </button>
                    <div data-menu-arquivo className="pc-procura-menu-wrap">
                      <button type="button" className="pc-procura-mais" aria-haspopup="true" aria-expanded={menu}
                        aria-label={`Mais opções de ${item.nome}`} onClick={() => setMenuAberto(menu ? null : item.id)}>
                        <MoreHorizontal className="pc-procura-ic-pequeno" aria-hidden="true" />
                      </button>
                      {menu && (
                        // Perto do fim da área visível, o menu abre para CIMA (senão a rolagem corta o último item).
                        <div className={`pc-procura-menu${topo - rolagem > alturaVisivel - ALTURA_MENU_ABRIR_PARA_CIMA ? ' pc-procura-menu-cima' : ''}`} role="group" aria-label={`Opções de ${item.nome}`}>
                          <button type="button" onClick={() => void abrir(item)}>Abrir</button>
                          <button type="button" onClick={() => void mostrarNaPasta(item)}>Mostrar na pasta</button>
                          <button type="button" onClick={() => void favoritar(item)}>Favoritar</button>
                        </div>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        </section>
      )}
    </main>
  );
}

/**
 * Texto de estado da busca, em pt-BR simples. Faz: escolhe a frase pelo estado; durante a busca mostra as pastas,
 * os PDFs achados e o nome da pasta atual (truncado; a ponte só manda o nome, não o caminho).
 */
export function textoDoEstado(estado: Estado, p: { pastasVistas: number; pdfsAchados: number; local: string }, total: number, erro: string): string {
  switch (estado) {
    case 'procurando':
      return `Procurando… ${p.pastasVistas} pastas vistas, ${p.pdfsAchados} PDFs achados${p.local ? `. Agora em: ${truncarLocal(p.local, 36)}` : ''}`;
    case 'pronto': return `Achei ${total} PDFs.`;
    case 'vazio': return 'Nenhum PDF encontrado nas pastas que eu olhei.';
    case 'cancelado': return `Busca cancelada. Mantive os ${total} PDFs que já achei.`;
    case 'limite': return `Achei o limite de ${total} PDFs da lista. Use a busca pelo nome para encontrar o resto.`;
    case 'erro': return erro || 'Não consegui fazer a busca.';
    default: return 'Nenhuma busca feita ainda.';
  }
}
