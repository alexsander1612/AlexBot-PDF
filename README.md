<div align="center">

<img src="docs/visual/banner.svg" alt="Banner do PDF PC: leitor e editor de PDF gratuito para Windows, com licença MIT e a frase Seus arquivos ficam neste PC" width="860">

<img src="docs/visual/alexbot.webp" width="220" alt="AlexBot, o mascote do PDF PC">

# PDF PC

**Abra, junte, divida, comprima, proteja e converta PDFs no seu computador com Windows, sem pagar nada.**

[![Licença MIT](https://img.shields.io/badge/Licen%C3%A7a-MIT-3FD0C9?labelColor=07090C)](LICENSE)
[![Windows 64 bits](https://img.shields.io/badge/Windows-64_bits-3FD0C9?labelColor=07090C)](#instalar)
[![Gratuito](https://img.shields.io/badge/Gratuito-sim-3FD0C9?labelColor=07090C)](#recursos)
[![Código aberto](https://img.shields.io/badge/C%C3%B3digo-aberto-3FD0C9?labelColor=07090C)](LICENSE)

<a href="#instalar">Instalar</a> · <a href="#recursos">Recursos</a> · <a href="#privacidade">Privacidade</a> · <a href="#compilar">Compilar</a> · <a href="#contribuir">Contribuir</a>

</div>

> **In English (short):** PDF PC is a free, open-source (MIT license) PDF reader and editor for Windows, by Alexsander Macedo. AlexBot is its mascot. The program's code does not send your files or their text to the internet. Some points have not been measured yet (browser services, error reporting and the network behavior of the PDF search); see the privacy document. A test in a Windows Sandbox with the network disabled passed 25 of 25 checks (install, open PDF, conversions); it does not cover the spell checker or the AlexBot voice. The installer is signed only with a self-made certificate, so Windows may show an "unknown publisher" warning.

## Conheça o AlexBot

<a id="alexbot"></a>

O AlexBot é o mascote do PDF PC. Ele aparece na tela de boas-vindas do instalador e, em janela de 768 px de largura ou mais, fica grande na tela Início do programa.

Em Configurações, você mostra ou esconde o AlexBot e a voz dele. A voz sem internet no PC ainda não está confirmada.

## Recursos

<a id="recursos"></a>

<img src="docs/visual/recursos.svg" alt="Seis funções do PDF PC em cartões: Ler e abrir, Juntar, Dividir, Comprimir, Proteger e Converter" width="860">

As funções estão descritas, uma a uma, no manual: [documentacao/MANUAL-DO-USUARIO.md](documentacao/MANUAL-DO-USUARIO.md). São elas:

1. Abrir um arquivo PDF e navegar pelo visualizador, com os modos de leitura.
2. Organizar páginas.
3. Juntar PDFs.
4. Dividir PDF.
5. Imagens para PDF.
6. Comprimir PDF.
7. Proteger com senha.
8. Converter PDF em outros formatos.
9. Reconhecer texto (OCR).
10. Procurar PDFs no computador. Segundo [PRIVACIDADE.md](documentacao/PRIVACIDADE.md), seção 2, item 6, essa função lê só nome, tamanho e data. A rede dela ainda não foi medida (seção 3, item 1).
11. Salvar um arquivo, sempre depois de você escolher o lugar.

O que ainda não funciona, ou funciona com limite, está em [documentacao/NOTAS-DA-VERSAO.md](documentacao/NOTAS-DA-VERSAO.md) e no manual, seção 16 ("Limites conhecidos"). Esta versão é a 0.0.1.

## Instalar

<a id="instalar"></a>

Para Windows de 64 bits, em três passos:

1. Baixe o arquivo `setup-pdf-pc.exe` na página Releases deste repositório. A primeira versão para baixar ainda não foi publicada.
2. Confira o arquivo antes de abrir. No PowerShell, rode `Get-FileHash -Algorithm SHA256` seguido do caminho do arquivo entre aspas duplas. O resultado deve ser igual ao valor publicado na página de lançamento: **SHA-256: ainda não definido (será publicado na página de lançamento)**. Se for diferente, não instale.
3. Abra o instalador e siga as telas. Ele usa só a sua conta de usuário e não pede administrador.

Para desinstalar, veja [documentacao/GUIA-DE-DESINSTALACAO.md](documentacao/GUIA-DE-DESINSTALACAO.md).

### Aviso do Windows (SmartScreen)

O Windows pode mostrar um aviso de editor desconhecido ao abrir o instalador. Isso acontece porque o instalador é assinado com um certificado autoassinado, sem empresa certificadora. A meta é trocar por uma assinatura gratuita da SignPath Foundation; veja [CODE-SIGNING.md](CODE-SIGNING.md).

Para continuar, clique em "Mais informações" e depois em "Executar assim mesmo". O texto exato da tela depende da versão do Windows; isso ainda não foi conferido na tela.

O certificado público do projeto está em `instalador/PDF-PC-autoassinado.cer`. Ele serve só para conferência; não precisa ser instalado.

### Telas do instalador

1. Tela de boas-vindas, com o AlexBot. Clique em Continuar.
2. Licença de uso. Marque "Eu concordo com a licença" para seguir. A licença vem em português e, logo abaixo, no texto original em inglês.
3. Pasta de instalação. O padrão fica na sua pasta de usuário, em `%LOCALAPPDATA%\Programs\PDF PC`.
4. Atalhos. O do menu Iniciar é sempre criado. O da Área de Trabalho e a associação a arquivos .pdf são opcionais e vêm desmarcados.
5. Clique em Instalar, espere terminar e clique em Concluir.

![Tela Licença de uso do instalador, com a opção de concordância e o botão Continuar](docs/visual/capturas/instalador-licenca.png)

Legenda: tela Licença de uso. Enquanto a opção de concordância não for marcada, o botão Continuar fica desabilitado.

Mais capturas estão em `instalador/capturas/`. Elas não foram conferidas uma a uma nesta versão do README.

## Privacidade

<a id="privacidade"></a>

Frase aprovada, do documento de privacidade: **Seus arquivos ficam neste PC. O código do programa não envia seus arquivos nem o texto deles para a internet.**

Pontos que ainda não estão provados ou que dependem de você (texto completo em [documentacao/PRIVACIDADE.md](documentacao/PRIVACIDADE.md)):

1. Se a pasta Documentos (ou outra) estiver sincronizada com o OneDrive, os PDFs dentro dela são enviados pelo OneDrive, não pelo PDF PC.
2. O corretor ortográfico usa dicionários que acompanham o programa (pasta dicionarios), sem download: nas medições, com esses arquivos não houve tentativa de baixar dicionário. Em inglês está provado; em português ainda não está provado que a correção vem desses arquivos. Detalhes em PRIVACIDADE.md, seção 3, item 3, e licenças em [NOTICE.md](NOTICE.md).
3. Os serviços do navegador embutido e o Relatório de Erros do Windows não foram medidos em horas de uso (PRIVACIDADE.md, seção 3, item 4).
4. O programa foi testado sem rede em um Windows Sandbox com a rede desativada em 12/12/2026: 25 de 25 verificações de instalação, abertura de PDF e conversões passaram. Esse teste não cobre o corretor ortográfico, a voz do AlexBot nem uso por muito tempo (PRIVACIDADE.md, seção 4).

Para apagar os seus dados dentro do programa, use Configurações, seção Armazenamento. Os arquivos que você salvou em outras pastas você apaga pelo Windows.

<!-- APOIE O PROJETO (espaço pronto; hoje não aparece na página).
Para ligar: 1) crie a pasta apoie/ e guarde nela a imagem do QR do Pix como pix-qr.png;
2) apague as marcas de comentário (a abertura e o fechamento) em volta do bloco abaixo e troque o texto do copia e cola;
3) use uma chave Pix ALEATÓRIA, porque este repositório é público. Veja apoie/LEIA-ME.md.

## Apoie o projeto

O PDF PC é grátis e de código aberto. Se ele ajudou você, pode apoiar com qualquer valor pelo Pix. Apoiar é opcional e não muda nada no programa.

![QR Code do Pix](apoie/pix-qr.png)

Pix copia e cola: `COLE-AQUI-O-CODIGO-PIX`
-->

## Compilar

<a id="compilar"></a>

<details>
<summary>Passo a passo para compilar o código</summary>

Pré-requisito: Node.js 24 (a versão que o CI usa; outras não foram testadas).

1. Na pasta `base-android`, rode `npm ci` e depois `npm run build`. O build gera `base-android/dist`, que a janela carrega.
2. Na raiz do projeto, rode `npm install` e depois `npm start` (roda `electron .`). A raiz tem um `.npmrc` com `ignore-scripts` (desliga os scripts de instalação dos pacotes). Por isso o `npm install` não baixa o Electron: ele é baixado na primeira execução de `npm start`, então é preciso internet nessa vez (testado com o Electron 45.7.0 em 13/12/2026).
3. Para os testes, na pasta `base-android`, use o Node 24 (o mesmo do CI) e rode `PDFPC_PULAR=cena.test.ts,escaneio.test.ts,thumbs.test.ts,tools.test.ts npm test` (no PowerShell: `$env:PDFPC_PULAR="cena.test.ts,escaneio.test.ts,thumbs.test.ts,tools.test.ts"; npm test`). Essas quatro suítes dependem de arquivos que não estão neste repositório.

Os scripts estão em `package.json` (raiz e `base-android/package.json`).

</details>

## Estrutura de pastas

<details>
<summary>Ver o que cada pasta tem</summary>

| Pasta ou arquivo | O que tem |
|---|---|
| `base-android/` | O app (React, TypeScript e Vite) que roda dentro da janela. Testes em `base-android/tests/`. |
| `main.js`, `preload.js`, `escaneio.js`, `index.html`, `package.json` | A casca do programa (Electron) e a busca de PDFs. |
| `instalador/` | Script do instalador (`pdfpc.iss`), textos e capturas. |
| `documentacao/` | Guias para quem usa e para quem testa. |
| `prototipo-desktop/` | Protótipo de tela, separado do app. |
| `ferramentas/` | Registro de origem das ferramentas usadas (arquivos ORIGEM.txt). |
| `ferramentas-de-teste/` | Roteiros e scripts de teste e de medição. |

Origem da versão Android: a pasta `base-android/` contém o aplicativo (Capacitor) que serve de base ao PDF PC para Windows; este repositório não traz um app Android pronto para instalar. Ele também não inclui arquivos de teste com entradas maliciosas nem ferramentas de ataque. Esses arquivos ficam fora do repositório; por isso as suítes `cena`, `escaneio`, `thumbs` e `tools` não rodam aqui (veja a seção de testes em Compilar).

</details>

## Contribuir, segurança e licença

<a id="contribuir"></a>

- Como contribuir: [CONTRIBUTING.md](CONTRIBUTING.md).
- Código de conduta: [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
- Vulnerabilidade: [SECURITY.md](SECURITY.md). Não abra Issue pública para falha de segurança.
- Mudanças: [CHANGELOG.md](CHANGELOG.md).
- Licença: MIT, texto em [LICENSE](LICENSE). Licenças de terceiros: [NOTICE.md](NOTICE.md) e [documentacao/LICENCAS-DE-TERCEIROS.md](documentacao/LICENCAS-DE-TERCEIROS.md).

Contato, denúncia de conteúdo ou de direito autoral e dúvidas de privacidade: use as Issues (a página de problemas e pedidos) deste repositório. Não há e-mail público. Falhas de segurança: veja [SECURITY.md](SECURITY.md).

---

Feito por Alexsander Macedo. Licença MIT.
