// Demonstração da cena 3D e do relevo para o mostruário (Prisma, Fase C onda 1; fase-c-visual.md, seção 8).
// NÃO está ligada a nenhuma rota: quem cuida do mostruário (src/pages/DesignPage.tsx, da Dália) monta
// `<DemonstracaoRelevo3D />` onde quiser. Mostra UMA cena por vez (limite da seção 5) e todos os estados:
// as quatro variantes, andamento de 0 a 100%, etapa, modo leve e pausa; teclas, painel, placa, medalha e pilha.
import { useState } from 'react';
import { CenaConvertendo, CenaInicio, CenaResultado, CenaSobre } from './Cena3D';
import { Linhas, Medalha, Painel, Pilha, Placa, Tecla } from '../relevo';

type Qual = 'inicio' | 'convertendo' | 'resultado' | 'sobre';
const CENAS: ReadonlyArray<readonly [Qual, string]> = [['inicio', 'Início'], ['convertendo', 'Convertendo'], ['resultado', 'Resultado'], ['sobre', 'Sobre']];
const ETAPAS = 4;

export function DemonstracaoRelevo3D() {
  const [qual, setQual] = useState<Qual>('inicio');
  const [pct, setPct] = useState(40);
  const [leve, setLeve] = useState(false);
  const [pausada, setPausada] = useState(false);
  const [toques, setToques] = useState(0);
  const progresso = pct / 100;
  const etapa = Math.min(ETAPAS - 1, Math.floor(progresso * ETAPAS));

  return (
    <section aria-label="Cena 3D e relevo" className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3">
        {CENAS.map(([id, nome]) => (
          <Tecla key={id} centro variante={qual === id ? 'borda-ouro' : 'padrao'} aria-pressed={qual === id} onClick={() => setQual(id)}>{nome}</Tecla>
        ))}
      </div>

      {qual === 'inicio' && <CenaInicio aoConverter={() => setToques(n => n + 1)} rotuloEsquerda="Sem internet" rotuloDireita="Pronto" leve={leve} pausada={pausada} />}
      {qual === 'convertendo' && <CenaConvertendo progresso={progresso} etapa={etapa} legenda={`página ${Math.min(12, Math.floor(progresso * 12) + 1)} de 12`} leve={leve} pausada={pausada} />}
      {qual === 'resultado' && <CenaResultado leve={leve} pausada={pausada} />}
      {qual === 'sobre' && <CenaSobre leve={leve} pausada={pausada} />}
      <p role="status" className="text-sm text-text-muted">Toques na placa do Início: {toques}</p>

      <label className="flex min-h-tap items-center gap-3 text-sm">
        <span className="flex-none">Andamento: {pct}%</span>
        <input className="min-h-tap flex-1" type="range" min={0} max={100} step={1} value={pct} onChange={ev => setPct(Number(ev.target.value))} />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <Tecla centro aria-pressed={leve} onClick={() => setLeve(v => !v)}>{leve ? 'Modo leve: ligado' : 'Modo leve: desligado'}</Tecla>
        <Tecla centro aria-pressed={pausada} onClick={() => setPausada(v => !v)}>{pausada ? 'Cena pausada' : 'Cena em movimento'}</Tecla>
      </div>

      <Tecla variante="borda-ouro" inclina classeFace="min-h-[72px]" onClick={() => setToques(n => n + 1)}>
        <Medalha><span className="font-hud text-hud-sm">PDF</span></Medalha>
        <Linhas titulo="Tecla de destaque" legenda="Borda dourada, com inclinação sob o dedo" />
      </Tecla>
      <Tecla href="#/design"><Linhas titulo="Tecla que é link" legenda="Mesmo relevo, elemento de link" /></Tecla>
      <Tecla variante="ouro" centro onClick={() => setToques(n => n + 1)}><Linhas titulo="Tecla dourada" legenda="Ação principal da tela" /></Tecla>
      <Tecla variante="ouro" centro disabled>Tecla desligada</Tecla>
      <Painel>
        <Pilha />
        <Linhas titulo="Painel parado" legenda="Mesma face, sem toque" />
        <Placa titulo="Placa" legenda="sobre a cena" />
      </Painel>
      <Painel><Pilha grande /><Linhas titulo="Pilha grande" legenda="Decoração ao lado do nome do arquivo" /></Painel>
    </section>
  );
}
