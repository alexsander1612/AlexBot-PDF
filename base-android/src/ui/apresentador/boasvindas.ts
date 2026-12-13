import { textoDePlataforma } from '../plataforma.ts';

/**
 * Boas-vindas do AlexBot: o conteúdo e as regras puras (sem React nem banco).
 * A tela explica o cuidado de não deixar documentos na internet e por que este aplicativo é mais seguro por não usar
 * a rede. Cada afirmação aqui corresponde a algo verificável no projeto (veja `PROVAS_DE_SEGURANCA`); o teste
 * tests/boasvindas.test.ts confere o manifesto do Android e o texto, para a tela não prometer o que o app não faz.
 */

/** Quando a tela abre sozinha: no início do app, se a pessoa não a desligou, e nunca por cima de um PDF aberto de outro app. */
export function deveAbrirBoasVindas(ocultar: boolean, caminho: string): boolean {
  if (ocultar) return false;
  return !/^\/ver(\/|$)/.test(caminho) && !/^\/boas-vindas\/?$/.test(caminho);
}

export interface Topico { titulo: string; texto: string }

/** 1. O cuidado: documentos na internet. */
export const CUIDADOS: Topico[] = [
  { titulo: 'Sites de conversão guardam cópias', texto: 'Ao enviar um contrato, um exame ou um documento pessoal para um site de “converter PDF grátis”, você entrega uma cópia a um servidor que não é seu. Você não sabe por quanto tempo ela fica guardada, quem pode vê-la nem se será usada para outros fins.' },
  { titulo: 'O que nunca deve ir para a internet', texto: 'RG, CPF, CNH, comprovantes, extratos, laudos, contratos, declarações e qualquer papel com dados seus ou de outras pessoas. Um vazamento não tem volta: apagar depois não desfaz a cópia.' },
  { titulo: 'Redes abertas e links estranhos', texto: 'Evite enviar documentos por Wi-Fi público e desconfie de mensagens que pedem um arquivo ou levam a um “site para converter”. Golpistas usam esses pedidos para coletar dados.' },
  { titulo: 'Compartilhe só o necessário', texto: 'Quando precisar mandar um documento, envie apenas para quem precisa, proteja com senha e combine a senha por outro canal.' },
];

/** 2. Por que este aplicativo é mais seguro: o princípio (sem internet) e os critérios que decorrem dele. */
export const GARANTIAS: Topico[] = [
  // Texto por plataforma (Íris, 11/12/2026): o PC usa a frase revisada pelo Sérgio; o celular mantém o texto dele.
  textoDePlataforma(
    { titulo: 'Não tem permissão de internet', texto: 'O Android bloqueia a rede para este aplicativo: ele não declara acesso à internet, então não consegue enviar nada para fora, nem por engano nem por falha futura.' },
    { titulo: 'Seus arquivos ficam neste PC', texto: 'Os seus arquivos ficam neste PC. O código do programa não os envia para a internet.' },
  ),
  textoDePlataforma(
    { titulo: 'Tudo acontece no seu aparelho', texto: 'Abrir, juntar, dividir, comprimir, proteger, converter formatos e reconhecer texto (OCR) são feitos aqui dentro. Seus arquivos não passam por servidor nenhum.' },
    { titulo: 'Tudo acontece no seu PC', texto: 'Abrir, juntar, dividir, comprimir, proteger e converter formatos são feitos aqui dentro. Seus arquivos são tratados neste PC e o código do programa não os envia para a internet.' },
  ),
  textoDePlataforma(
    { titulo: 'Sem conta, sem anúncios, sem rastreamento', texto: 'Você não cria cadastro nem informa e-mail. Não há propaganda nem coleta de uso, porque não existe para onde enviar.' },
    { titulo: 'Sem conta, sem anúncios, sem rastreamento', texto: 'Você não cria cadastro nem informa e-mail. Não há propaganda. O código do programa não tem rotina de coleta de dados de uso.' },
  ),
  textoDePlataforma(
    { titulo: 'Sem cópia de segurança na nuvem', texto: 'O backup automático do Android está desligado para o app: seus documentos e preferências não vão para a nuvem sem você saber.' },
    { titulo: 'Sem cópia na nuvem', texto: 'O código do programa não envia seus documentos para nenhum serviço de nuvem.' },
  ),
  textoDePlataforma(
    { titulo: 'Só pede o acesso necessário', texto: 'O app pede o acesso a todos os arquivos do aparelho apenas para encontrar, abrir e salvar PDFs e os arquivos convertidos. Como ele não tem internet, nada do que ele enxerga sai do celular. Ele não usa contatos, mensagens, localização, câmera nem microfone.' },
    { titulo: 'Só abre o que você escolhe', texto: 'O programa abre os arquivos que você escolhe e salva o que você manda salvar. Ele não usa contatos, mensagens, localização, câmera nem microfone.' },
  ),
  { titulo: 'Só abre o que você manda abrir', texto: 'Ele recebe PDFs de outros aplicativos quando você escolhe “Abrir com”, mas links de páginas da internet não abrem o app.' },
  { titulo: 'Proteção com senha de verdade', texto: 'A ferramenta “Proteger com senha” criptografa o PDF com AES-256. A senha não é guardada nem enviada a lugar algum.' },
  { titulo: 'Código aberto e transparente', texto: 'As bibliotecas usadas são de código aberto e estão listadas em Configurações, em Licenças.' },
];

/** 3. Seus cuidados: o que continua dependendo de você. */
export const SEUS_CUIDADOS: Topico[] = [
  { titulo: 'Ao compartilhar, o outro app assume', texto: 'Se você enviar um arquivo por WhatsApp, e-mail ou nuvem, esse aplicativo o transmite pela internet. A partir daí, a proteção deste app não alcança. Compartilhe com consciência.' },
  { titulo: 'Os arquivos convertidos ficam no PC', texto: 'Você escolhe a pasta de cada arquivo na janela Salvar como. Apague os que não precisar mais e proteja seu usuário do Windows com senha.' },
  { titulo: 'Instale só de fonte confiável', texto: 'Instale este aplicativo apenas do arquivo que veio de quem o criou e confira o código de verificação (SHA-256) informado.' },
];

export const TITULO_BOASVINDAS = 'Boas-vindas';
export const FALA_BOASVINDAS = 'Oi! Eu sou o AlexBot. Antes de começar, vou explicar em poucos minutos como manter seus documentos seguros.';
export const ROTULO_BOTAO_MENU = 'Boas-vindas';
export const AVISO_REATIVADA = 'Boas-vindas reativadas: a tela volta a abrir ao iniciar o aplicativo.';
export const ROTULO_NAO_MOSTRAR = 'Não mostrar ao abrir o aplicativo';
