# Textos do instalador do PDF PC (para o Ale ler e ajustar)

Fonte dos textos: `instalador\pdfpc.iss`, seção `[Messages]` (Íris, 11/12/2026). Os nomes entre `[ ]` são preenchidos pelo Inno: `[name]` vira "PDF PC".
Os textos padrão de botões e páginas que não estão aqui vêm do idioma do Inno (`BrazilianPortuguese.isl` e `Default.isl`).

## Ordem das páginas

1. Apresentação (AlexBot)
2. Licença
3. Pasta de instalação
4. Atalhos e opções (tarefas, em `[Tasks]`, não alteradas)
5. Pronto para instalar
6. Instalando
7. Concluído

## Português (pt-BR)

### Janela e botões

| Chave | Texto |
|---|---|
| SetupAppTitle | Instalação do PDF PC |
| SetupWindowTitle | %1 - Instalação |
| ExitSetupTitle | Sair da instalação |
| ExitSetupMessage | A instalação não terminou. Se você sair agora, o PDF PC não será instalado. Você pode rodar o instalador de novo quando quiser. Sair da instalação? |
| ButtonBack | < Voltar |
| ButtonNext | Continuar > |
| ButtonInstall | Instalar |
| ButtonFinish | Concluir |
| ButtonCancel | Cancelar |

### 1. Apresentação (AlexBot)

- Título: Oi! Eu sou o AlexBot.
- Texto: Vou instalar o PDF PC no seu computador. Ele é grátis, de código aberto (licença MIT) e feito por Alexsander Macedo. Seus PDFs ficam neste PC. O código do programa não envia seus arquivos nem o texto deles para a internet. Clique em Continuar para ver a licença.

### 2. Licença

- Título da página: Licença de uso
- Fala do AlexBot (topo da página): Oi! Eu sou o AlexBot. Esta é a licença do PDF PC: você pode usar, copiar e mudar o programa de graça. Leia e, se concordar, continue.
- Texto antes da caixa de aceite: Para continuar, marque a opção abaixo. O arquivo traz a tradução em português e, depois, o texto original em inglês.
- Aceite: Eu concordo com a licença
- Recusa: Eu não concordo com a licença

O texto da licença fica em `instalador\licenca-instalador.txt`: português primeiro, depois o original em inglês, com a nota "Tradução de cortesia; em caso de dúvida vale o texto original em inglês." entre os dois. Titular: Alexsander Macedo.

### 3. Pasta de instalação

- Título: Pasta de instalação
- Texto: Onde o [name] deve ser instalado?
- Texto da pasta: O instalador vai colocar o [name] nesta pasta.
- Texto de avanço: Para continuar, clique em Continuar. Se quiser outra pasta, clique em Procurar.

### 4. Atalhos e opções

- Título: Atalhos e opções
- Pergunta: Quer criar atalhos?
- Texto: Escolha o que o instalador deve fazer além de instalar o [name], depois clique em Continuar.
- As opções em si (atalho na Área de Trabalho e associação de .pdf) estão em `[Tasks]` e não foram alteradas.

### 5. Pronto para instalar

- Título: Pronto para instalar
- Texto: O [name] está pronto para ser instalado no seu computador.
- Texto: Clique em Instalar para continuar, ou em Voltar para rever as escolhas.
- Texto (sem voltar): Clique em Instalar para continuar.

### 6. Instalando

- Título: Instalando
- Texto: Espere um pouco enquanto o [name] é instalado no seu computador.

### 7. Concluído

- Título (padrão do Inno, sem chave própria)
- Texto: Pronto! O [name] está instalado.
- Texto: O [name] foi instalado no seu computador. Abra pelo menu Iniciar ou pelo atalho que você criou.
- Texto final: Clique em Concluir para fechar o instalador.

## Inglês (en)

Mesma estrutura, em inglês:

| Chave | Texto |
|---|---|
| SetupAppTitle | PDF PC Setup |
| SetupWindowTitle | %1 - Setup |
| ExitSetupTitle | Exit Setup |
| ExitSetupMessage | Setup is not complete. If you exit now, PDF PC will not be installed. You can run this setup again at any time. Exit Setup? |
| ButtonBack | < Back |
| ButtonNext | Continue > |
| ButtonInstall | Install |
| ButtonFinish | Finish |
| ButtonCancel | Cancel |
| WelcomeLabel1 | Hi! I'm AlexBot. |
| WelcomeLabel2 | I'll install [name] on your computer. It is free, open source (MIT license) and made by Alexsander Macedo. Your PDFs stay on your PC. The program's code does not send your files or their text to the internet. Click Continue to read the license. |
| WizardLicense | License |
| LicenseLabel | Hi! I'm AlexBot. This is the PDF PC license: you can use, copy and change the program for free. Read it and, if you agree, continue. |
| LicenseLabel3 | To continue, check the option below. The file has a Portuguese translation first, then the original English text. |
| LicenseAccepted | I accept the license |
| LicenseNotAccepted | I do not accept the license |
| WizardSelectDir | Installation folder |
| SelectDirDesc | Where should [name] be installed? |
| SelectDirLabel3 | The installer will put [name] in this folder. |
| SelectDirBrowseLabel | To continue, click Continue. To choose another folder, click Browse. |
| WizardSelectTasks | Shortcuts and options |
| SelectTasksDesc | Do you want to create shortcuts? |
| SelectTasksLabel2 | Choose what the installer should do besides installing [name], then click Continue. |
| WizardReady | Ready to install |
| ReadyLabel1 | [name] is ready to be installed on your computer. |
| ReadyLabel2a | Click Install to continue, or Back to review your choices. |
| ReadyLabel2b | Click Install to continue. |
| WizardInstalling | Installing |
| InstallingLabel | Please wait while [name] is installed on your computer. |
| FinishedHeadingLabel | Done! [name] is installed. |
| FinishedLabelNoIcons | [name] has been installed on your computer. |
| FinishedLabel | [name] has been installed on your computer. Open it from the Start menu or from the shortcut you created. |
| ClickFinish | Click Finish to close Setup. |

## Ícones

- Ícone do instalador (SetupIconFile) e do desinstalador (UninstallDisplayIcon): `instalador\assets\pdfpc.ico`. Feito do ícone de launcher do Android atual: fundo `#07090C` (de `values\ic_launcher_background.xml`) e frente `drawable-nodpi\ic_launcher_alex.png` (de `fonte-android-completo\leitorpdf\android\app\src\main\res\`), com cantos arredondados de 22%. Tamanhos 16, 24, 32, 48, 64, 128 e 256 px.
- Correção: a versão anterior vinha do `icon.svg` "Folha com fita" do APK 0.9.3, que NÃO é o launcher atual. Foi substituída.
- Confirmação: a composição confere com o launcher adaptativo (`mipmap-anydpi-v26\ic_launcher.xml`). Não há pasta `mipmap-xxxhdpi` no APK extraído nem em `fonte-android-completo`, então a comparação é de composição, não de bytes.
- Ele é copiado para a pasta do programa como `pdfpc.ico` e usado nos atalhos.
- Versão PNG 256 para a janela do Electron e a barra de tarefas (para o Wesley): `instalador\assets\pdfpc-256.png`, mesmo desenho.

## Imagens (painel lateral e canto)

- `instalador\assets\WizardImage.bmp` (164 x 314) e `WizardImage@2x.bmp` (328 x 628): AlexBot, hexágonos e nome "PDF PC".
- `instalador\assets\WizardSmallImage.bmp` (55 x 58) e `@2x` (110 x 116): mini-orbe dourado. A imagem estática, com fundo quadrado `#07090C` de antes, foi substituída pela animação abaixo.

## Animação do orbe no canto (página de Licença, Pasta e Instalar)

- Fonte: `instalador\assets\orbe-quadros.bmp`, 150 quadros de 55 x 58 empilhados (55 x 8700), BMP de 24 bits, 1.461.654 bytes (cerca de 1,4 MB). Gerado por `renderizar-orbe\main.js` a partir da medalha do `pc.css` (anel tracejado girando, satélite turquesa, núcleo dourado parado).
- Fundo: OPACO, pintado com `#2B2B2B`, a cor real do cabeçalho do tema escuro (medida em pixels de captura, em vários pontos). Por que não é transparente: o alfa de 32 bits não chegou ao controle do Inno; o fundo preto aparecia como quadrado. Como o fundo é exatamente a cor do cabeçalho, não há halo claro nas bordas.
- Velocidade (constante `ORBE_INTERVALO` em `pdfpc.iss`, com comentário para o Ale ajustar): 60 ms por quadro x 150 quadros = 9,0 s por volta, parecido com os 9 s do orbe da barra lateral. Para mais rápido, reduza `ORBE_INTERVALO`. Não baixar de cerca de 50 ms, para não travar.
- Pausa: `DeinitializeSetup` desliga o temporizador ao fechar o instalador. Sem rede.
- DPI: a imagem é fixa em 55 x 58 px. Em 125% ou 150% o Inno redimensiona o controle; NÃO testado nessas escalas. Pendência.
- Prova feita: duas capturas do canto em instantes separados por cerca de 2,4 s mostram o satélite em posições diferentes; o fundo é `#2B2B2B`. Arquivos: `instalador\capturas\canto-pasta-A.png`, `canto-pasta-B.png` e `comparacao-canto-pasta-ampliado.png`.

## Pendências de texto

- A linha de editora (AppPublisher) continua "PDF PC". Não foi pedido para mudar; confirmar com o Ale.
- A página de conclusão usa o título padrão do Inno, porque a chave `WizardFinished` não existe nesta versão.
- Os textos foram escritos por Íris e não passaram pela Vera nem pelo Sérgio. O texto de privacidade foi trocado em 12/12/2026 pela redação do Sérgio ("O código do programa não os envia para a internet").

Assinatura: Íris, designer e artista visual, Engenharia (Interface) (design-engenharia-iris)
