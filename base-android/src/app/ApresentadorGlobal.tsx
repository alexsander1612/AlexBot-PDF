/**
 * AlexBot em todas as telas: a camada global do apresentador. Fica fixa acima da barra inferior e só recebe toques
 * no balão e no personagem (o resto da tela continua tocável).
 *
 * Regras (ver src/ui/apresentador/regras.ts):
 *  - a dica vem da rota; cada tela mostra a sua UMA VEZ por instalação, e de novo quando o usuário toca no personagem;
 *  - no leitor (/ver/:id) o balão só abre com toque, para não atrapalhar a leitura;
 *  - "Fechar" esconde o AlexBot da tela (desliga "Mostrar o AlexBot"); o botão AlexBot da barra inferior liga e desliga;
 *  - o balão recolhe sozinho após ~9 s sem toque (depois da digitação);
 *  - pensando durante uma conversão, feliz ao concluir (só leitura do estado do store, sem editá-lo).
 */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from 'react-router-dom';
import { useSetting } from '../core/settings';
import Apresentador from '../ui/apresentador/Apresentador';
import Balao from '../ui/apresentador/Balao';
import { FALAS, LARGURA_LAYOUT_PC, RECOLHER_MS, balaoAutomatico, ehRotaDeFerramenta, estadoDoPersonagem, jaApresentada, telaDaDica, telaDaRota, type FaseConversao } from '../ui/apresentador/regras';
import { ouvirSlotInicio, slotInicio } from '../ui/apresentador/slot';
import { calarAlexBot } from '../ui/apresentador/voz';
import { marcarApresentada } from '../ui/apresentador/prefs';
import { modoPC } from '../ui/plataforma';
import { X } from 'lucide-react';
import { EVENTO_EXPLICAR_ALEXBOT } from './PcBarra';

/** Módulo do store de conversão, carregado só nas rotas de ferramenta (lê o estado, não o altera). */
type Loja = typeof import('../tools/convert/trabalho.ts').trabalho;

/** Fase da conversão em curso (ou 'parado' quando não há rota de ferramenta ou o store ainda não carregou). */
function useFaseConversao(ativo: boolean): FaseConversao {
  const [loja, setLoja] = useState<Loja | null>(null);
  const [fase, setFase] = useState<FaseConversao>('parado');
  useEffect(() => {
    if (!ativo || loja) return;
    let vivo = true;
    import('../tools/convert/trabalho.ts').then(m => { if (vivo) setLoja(() => m.trabalho); }, () => undefined);
    return () => { vivo = false; };
  }, [ativo, loja]);
  useEffect(() => {
    if (!loja) return;
    setFase(loja.getState().fase);
    return loja.subscribe(s => setFase(s.fase));
  }, [loja]);
  return loja ? fase : 'parado';
}

export default function ApresentadorGlobal() {
  const loc = useLocation();
  const [mostrar, setMostrar, carregouMostrar] = useSetting('apresentadorMostrar');
  const [voz] = useSetting('apresentadorVoz');
  const [vistas, setVistas, carregouVistas] = useSetting('apresentadorVistas');
  const carregou = carregouMostrar && carregouVistas;

  const rota = telaDaRota(loc.pathname);
  const fase = useFaseConversao(ehRotaDeFerramenta(rota));
  const tela = telaDaDica(rota, fase);

  const [aberto, setAberto] = useState(false);
  const [digitando, setDigitando] = useState(false);
  const [toques, setToques] = useState(0);
  const vistasRef = useRef(vistas);
  vistasRef.current = vistas;
  const gravarVistas = useRef(setVistas);
  gravarVistas.current = setVistas;

  // Tela nova (ou fase nova da conversão): abre o balão se a dica ainda não foi vista, e marca como vista.
  useEffect(() => {
    setDigitando(false);
    if (!tela || !carregou || !mostrar) { setAberto(false); return; }
    const auto = balaoAutomatico(tela, vistasRef.current, false);
    setAberto(auto);
    if (auto && !jaApresentada(tela, vistasRef.current)) {
      void gravarVistas.current(marcarApresentada(vistasRef.current, tela)).catch(() => undefined);
    }
  }, [tela, carregou, mostrar]);

  // Ligado de novo pela barra inferior (ou por Ajustes): mostra a dica da tela na hora.
  const mostrarAntes = useRef(mostrar);
  useEffect(() => {
    if (carregou && mostrar && !mostrarAntes.current) setAberto(true);
    mostrarAntes.current = mostrar;
  }, [mostrar, carregou]);

  // A barra lateral do PC pede a explicação da tela (o balão abre, mesmo que já tenha sido visto).
  useEffect(() => {
    const explicar = () => { setAberto(true); setToques(t => t + 1); };
    window.addEventListener(EVENTO_EXPLICAR_ALEXBOT, explicar);
    return () => window.removeEventListener(EVENTO_EXPLICAR_ALEXBOT, explicar);
  }, []);

  // Recolhe sozinho após um tempo sem toque (só depois que a digitação termina).
  useEffect(() => {
    if (!aberto || digitando) return;
    const id = window.setTimeout(() => setAberto(false), RECOLHER_MS);
    return () => window.clearTimeout(id);
  }, [aberto, digitando, toques]);

  // AlexBot na Início do PC: o personagem grande vai para a coluna da própria página (ver slot.ts e pc.css, "AlexBot GRANDE").
  // O QUE FAZ: guarda a coluna registrada pela Início e se a janela tem 768 px ou mais.
  // COMO FAZ: useState começa com a coluna atual; ouvirSlotInicio atualiza quando ela muda; matchMedia atualiza a janela.
  // "naPagina" só vale no PC, na rota Início e em janela larga. Fora disso, o AlexBot segue no canto, como antes.
  const noPC = modoPC();
  const [slot, setSlot] = useState<HTMLElement | null>(() => slotInicio());
  useEffect(() => ouvirSlotInicio(() => setSlot(slotInicio())), []);
  const [larga, setLarga] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia(`(min-width: ${LARGURA_LAYOUT_PC}px)`);
    const aoMudar = () => setLarga(mq.matches);
    aoMudar();
    mq.addEventListener('change', aoMudar);
    return () => mq.removeEventListener('change', aoMudar);
  }, []);
  const naPagina = noPC && rota === 'inicio' && larga;

  if (!carregou || !mostrar || !tela) return null;

  const tocar = () => { setAberto(true); setToques(t => t + 1); };
  // Fechar esconde tudo (some da tela); o botão AlexBot da barra inferior (ou Ajustes) traz de volta.
  const fechar = () => { calarAlexBot(); setAberto(false); void setMostrar(false).catch(() => undefined); };
  const estado = estadoDoPersonagem(fase, rota, aberto && digitando);

  // No PC: o X fica acima da cabeça do personagem (e não no balão), com 48 px de toque. No celular, como antes.
  // O QUE FAZ: escolhe o layout. COMO FAZ: no PC, o contêiner ganha a classe pc-apres-canto (o balão vai para o lado
  // do personagem, com a ponta na boca: ver pc.css). No celular a string da classe fica igual à de antes.
  // Na Início do PC (naPagina), o mesmo conteúdo vai para a coluna da página em vez do canto (ver o retorno abaixo).
  const personagem = <Apresentador estado={estado} onToque={tocar} grande={naPagina} />;
  // Conteúdo do AlexBot (balão, X no PC e personagem). É o mesmo nos dois lugares: no canto fixo e na coluna da Início.
  const conteudo = (
    <>
      {aberto && <Balao key={tela} texto={FALAS[tela]} falar={voz} onFechar={fechar} onDigitando={setDigitando} fecharNoBalao={!noPC} />}
      {noPC
        ? <div className="pc-apres">
            <button type="button" onClick={fechar} aria-label="Fechar o AlexBot" title="Fechar o AlexBot" className="pc-apres-x">
              <X aria-hidden />
            </button>
            {personagem}
          </div>
        : personagem}
    </>
  );
  if (naPagina) {
    // Início do PC, janela larga: o AlexBot grande é desenhado DENTRO da coluna da página (portal), no fluxo do texto,
    // então não cobre botões. Se a coluna ainda não existe (a página carrega depois), não desenha nada por enquanto.
    if (!slot) return null;
    return createPortal(<div className="pointer-events-none flex items-end pc-apres-canto pc-apres-grande">{conteudo}</div>, slot);
  }
  // Canto fixo, como antes (no Android e no PC fora da Início).
  return (
    <div className={`pointer-events-none fixed right-2 z-30 flex flex-col items-end gap-2 bottom-[calc(theme(spacing.bottomnav)+env(safe-area-inset-bottom)+8px)] md:bottom-[calc(env(safe-area-inset-bottom)+8px)]${noPC ? ' pc-apres-canto' : ''}`}>
      {conteudo}
    </div>
  );
}
