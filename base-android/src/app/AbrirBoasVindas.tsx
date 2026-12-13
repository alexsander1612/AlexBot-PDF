/**
 * Abre as Boas-vindas ao iniciar o app (uma decisão por inicialização), a menos que a pessoa as tenha desligado ou o
 * app tenha sido aberto direto em um PDF (/ver/...). Não renderiza nada.
 */
import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useSetting } from '../core/settings';
import { deveAbrirBoasVindas } from '../ui/apresentador/boasvindas';

let decidido = false;

export default function AbrirBoasVindas() {
  const nav = useNavigate();
  const { pathname } = useLocation();
  const [ocultar, , carregou] = useSetting('boasVindasOcultar');
  useEffect(() => {
    if (decidido || !carregou) return;
    decidido = true;
    if (deveAbrirBoasVindas(ocultar, pathname)) nav('/boas-vindas', { replace: true, state: { aoIniciar: true } });
  }, [carregou, ocultar, pathname, nav]);
  return null;
}
