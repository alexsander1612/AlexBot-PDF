/**
 * Sobre (D119; fase-c-visual 6.6, Prisma): rota /sobre, fora do Shell. Cena logo com a marca, autoria com o nome em
 * volume, versão lida do package.json e os três painéis do protótipo. A entrada para as licenças de código aberto
 * continua (a tela de licenças já existe em Configurações: /config?secao=licencas). Só tokens; 48 px de toque;
 * 360 e 1440 px. Sem links externos: o app não tem rede.
 */
import { ArrowLeft, Ban, ChevronRight, Monitor, Scale, ShieldCheck, Smartphone, WifiOff } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { version } from '../../package.json';
import { isAndroid } from '../core/files';
import { AppBar } from '../ui/chrome';
import { CenaSobre } from '../ui/cena';
import { IconButton } from '../ui/primitives';
import { Linhas, Painel } from '../ui/relevo';
import { Row, Section } from '../settings/parts';

export default function SobrePagina() {
  const nav = useNavigate();
  const voltar = () => (window.history.length > 1 ? nav(-1) : nav('/inicio', { replace: true }));

  return (
    <div className="min-h-full bg-surface md:bg-bg">
      <AppBar title="Sobre"
        leading={<IconButton label="Voltar" onClick={voltar}><ArrowLeft className="h-5 w-5" /></IconButton>} />
      <main className="mx-auto max-w-[720px] px-4 pb-[max(env(safe-area-inset-bottom),24px)]">
        <section aria-label="Criado por Alexsander Macedo" className="pt-4 text-center">
          <CenaSobre nome={isAndroid ? 'PDF' : 'PDF PC'} />
          <p className="font-hud text-hud-xs uppercase text-text-muted">Criado por</p>
          <p className="rv-volume font-hud text-hud-xl">Alexsander Macedo</p>
          {version ? <p className="mt-1 text-sm text-text-muted">Versão {version}</p> : null}
        </section>

        <ul className="mt-4 flex flex-col gap-3">
          <Painel como="li">
            <WifiOff className="h-[22px] w-[22px] flex-none text-fita" aria-hidden />
            <Linhas titulo="Sem internet" legenda={isAndroid ? 'Funciona inteiro offline; o aplicativo nem pede acesso à rede.' : 'O programa não usa a internet.'} />
          </Painel>
          <Painel como="li">
            <Ban className="h-[22px] w-[22px] flex-none text-fita" aria-hidden />
            <Linhas titulo="Sem anúncios" legenda="Gratuito, sem propaganda e sem rastreamento." />
          </Painel>
          <Painel como="li">
            {isAndroid ? <Smartphone className="h-[22px] w-[22px] flex-none text-fita" aria-hidden /> : <Monitor className="h-[22px] w-[22px] flex-none text-fita" aria-hidden />}
            <Linhas titulo="Seus arquivos ficam no PC" legenda={isAndroid ? 'Nada é enviado para fora do celular.' : 'Nada é enviado para fora do PC.'} />
          </Painel>
        </ul>

        <Section title="App">
          <Row icon={<ShieldCheck />} title="Boas-vindas e segurança" text="Como manter seus documentos seguros"
            onClick={() => nav('/boas-vindas')}
            control={<ChevronRight className="h-5 w-5 text-text-muted" aria-hidden />} />
          <Row icon={<Scale />} title="Licenças de código aberto" text="Bibliotecas e fontes usadas no app"
            onClick={() => nav('/config?secao=licencas')}
            control={<ChevronRight className="h-5 w-5 text-text-muted" aria-hidden />} />
        </Section>
      </main>
    </div>
  );
}
