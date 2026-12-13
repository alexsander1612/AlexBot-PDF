; PDF PC - script do instalador (Inno Setup 6.7.4).
; O QUE FAZ: instala o PDF PC na pasta do próprio usuário, sem administrador, com a apresentação do AlexBot,
; a licença (em português, com o original em inglês) e o orbe animado no canto da tela.
; COMO COMPILAR: na pasta instalador, rodar ISCC.exe pdfpc.iss (ver TEXTOS-DO-INSTALADOR.md e o LEIA-ME das imagens).
; 100% offline: nenhuma seção [Code] usa rede; nenhuma atualização automática.
;
; PONTO DE TROCA da página de licença: a linha "LicenseFile" (aponta para licenca-instalador.txt, ao lado deste arquivo).
; Para trocar o texto, edite o arquivo apontado (ou a linha) e recompile.

#define MyAppName "PDF PC"
#define MyAppVersion "0.0.1"
; Publicador: decisão do Ale em 12/12/2026 (antes: "PDF PC").
#define MyAppPublisher "Alexsander Macedo"
#define MyAppExe "PDF PC.exe"

; [Setup]: identidade do programa, pastas, compressão e aparência do assistente.
; AppId: identificador fixo do programa. NÃO mude: é ele que o Windows usa para reconhecer a instalação anterior.
[Setup]
AppId={{E230710A-4012-4556-83F0-36E6CDE34E21}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName={#MyAppName} {#MyAppVersion}
AppPublisher={#MyAppPublisher}
DefaultDirName={localappdata}\Programs\{#MyAppName}
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
; Sem administrador: instala em %LOCALAPPDATA%, só para o usuário que roda o instalador.
; Sem "PrivilegesRequiredOverridesAllowed": a linha de comando NÃO troca isso. Antes existia "commandline", que
; aceitava /ALLUSERS (instalar para todos, com administrador); nesse modo {localappdata}, HKCU e {userappdata}
; apontavam para o perfil do administrador e a limpeza de dados atingia esse perfil (auditoria do Sérgio, A7, 12/12/2026).
PrivilegesRequired=lowest
; Só Windows 64 bits (x64). Arquitetura do Electron do app: não conferida nesta revisão (pendência).
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
; Saída: instalador\saida\setup-pdf-pc.exe (ou o caminho passado no ISCC /O).
OutputDir=saida
OutputBaseFilename=setup-pdf-pc
; Compressão LZMA2 com um bloco só (SolidCompression): um arquivo comprimido de uma vez, sem tamanho medido nesta revisão.
Compression=lzma2
SolidCompression=yes
; Apresentação do AlexBot: a página de boas-vindas aparece (o padrão do Inno a esconde; os exemplos oficiais escrevem "no").
DisableWelcomePage=no
; Aparência (Íris): modo escuro fixo; imagens em instalador\assets (BMP, geradas pelos scripts de ferramentas-de-imagem).
WizardStyle=modern dark
WizardImageFile=assets\WizardImage.bmp
WizardSmallImageFile=assets\WizardSmallImage.bmp
UninstallDisplayName={#MyAppName}
; Ícone do instalador e do desinstalador: ícone de launcher do Android (gerado em assets\pdfpc.ico).
SetupIconFile=assets\pdfpc.ico
UninstallDisplayIcon={app}\pdfpc.ico
; Licença apresentada pelo AlexBot: português primeiro, original em inglês logo abaixo (ver TEXTOS-DO-INSTALADOR.md).
LicenseFile=licenca-instalador.txt
; ChangesAssociations: avisa o Windows que as associações de arquivo podem mudar (a tarefa "assocpdf", opcional).
ChangesAssociations=yes
; Sem atualização automática e sem envio de dados: nada nesta seção de Setup chama a rede.

[Languages]
Name: "brazilianportuguese"; MessagesFile: "compiler:Languages\BrazilianPortuguese.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[Messages]
; Textos do instalador (Íris, 11/12/2026). Lista completa em TEXTOS-DO-INSTALADOR.md. Tom: simples, sem internet, nada de celular.
brazilianportuguese.SetupAppTitle=Instalação do PDF PC
brazilianportuguese.SetupWindowTitle=%1 - Instalação
brazilianportuguese.ExitSetupTitle=Sair da instalação
brazilianportuguese.ExitSetupMessage=A instalação não terminou. Se você sair agora, o PDF PC não será instalado.%n%nVocê pode rodar o instalador de novo quando quiser.%n%nSair da instalação?
brazilianportuguese.ButtonBack=< &Voltar
brazilianportuguese.ButtonNext=&Continuar >
brazilianportuguese.ButtonInstall=&Instalar
brazilianportuguese.ButtonFinish=&Concluir
brazilianportuguese.ButtonCancel=Cancelar
brazilianportuguese.WelcomeLabel1=Oi! Eu sou o AlexBot.
brazilianportuguese.WelcomeLabel2=Vou instalar o [name] no seu computador. Ele é grátis, de código aberto (licença MIT) e feito por Alexsander Macedo.%n%nSeus PDFs ficam neste PC. O código do programa não envia seus arquivos nem o texto deles para a internet.%n%nClique em Continuar para ver a licença.
brazilianportuguese.WizardLicense=Licença de uso
brazilianportuguese.LicenseLabel=Oi! Eu sou o AlexBot. Esta é a licença do PDF PC: você pode usar, copiar e mudar o programa de graça. Leia e, se concordar, continue.
brazilianportuguese.LicenseLabel3=Para continuar, marque a opção abaixo. O arquivo traz a tradução em português e, depois, o texto original em inglês.
brazilianportuguese.LicenseAccepted=Eu &concordo com a licença
brazilianportuguese.LicenseNotAccepted=Eu &não concordo com a licença
brazilianportuguese.WizardSelectDir=Pasta de instalação
brazilianportuguese.SelectDirDesc=Onde o [name] deve ser instalado?
brazilianportuguese.SelectDirLabel3=O instalador vai colocar o [name] nesta pasta.
brazilianportuguese.SelectDirBrowseLabel=Para continuar, clique em Continuar. Se quiser outra pasta, clique em Procurar.
brazilianportuguese.WizardSelectTasks=Atalhos e opções
brazilianportuguese.SelectTasksDesc=Quer criar atalhos?
brazilianportuguese.SelectTasksLabel2=Escolha o que o instalador deve fazer além de instalar o [name], depois clique em Continuar.
brazilianportuguese.WizardReady=Pronto para instalar
brazilianportuguese.ReadyLabel1=O [name] está pronto para ser instalado no seu computador.
brazilianportuguese.ReadyLabel2a=Clique em Instalar para continuar, ou em Voltar para rever as escolhas.
brazilianportuguese.ReadyLabel2b=Clique em Instalar para continuar.
brazilianportuguese.WizardInstalling=Instalando
brazilianportuguese.InstallingLabel=Espere um pouco enquanto o [name] é instalado no seu computador.
brazilianportuguese.FinishedHeadingLabel=Pronto! O [name] está instalado.
brazilianportuguese.FinishedLabelNoIcons=O [name] foi instalado no seu computador.
brazilianportuguese.FinishedLabel=O [name] foi instalado no seu computador. Abra pelo menu Iniciar ou pelo atalho que você criou.
brazilianportuguese.ClickFinish=Clique em Concluir para fechar o instalador.
brazilianportuguese.ClickNext=Clique em Continuar para avançar, ou em Cancelar para sair da instalação.
english.SetupAppTitle=PDF PC Setup
english.SetupWindowTitle=%1 - Setup
english.ExitSetupTitle=Exit Setup
english.ExitSetupMessage=Setup is not complete. If you exit now, PDF PC will not be installed.%n%nYou can run this setup again at any time.%n%nExit Setup?
english.ButtonBack=< &Back
english.ButtonNext=&Continue >
english.ButtonInstall=&Install
english.ButtonFinish=&Finish
english.ButtonCancel=Cancel
english.WelcomeLabel1=Hi! I'm AlexBot.
english.WelcomeLabel2=I'll install [name] on your computer. It is free, open source (MIT license) and made by Alexsander Macedo.%n%nYour PDFs stay on your PC. The program's code does not send your files or their text to the internet.%n%nClick Continue to read the license.
english.WizardLicense=License
english.LicenseLabel=Hi! I'm AlexBot. This is the PDF PC license: you can use, copy and change the program for free. Read it and, if you agree, continue.
english.LicenseLabel3=To continue, check the option below. The file has a Portuguese translation first, then the original English text.
english.LicenseAccepted=I &accept the license
english.LicenseNotAccepted=I &do not accept the license
english.WizardSelectDir=Installation folder
english.SelectDirDesc=Where should [name] be installed?
english.SelectDirLabel3=The installer will put [name] in this folder.
english.SelectDirBrowseLabel=To continue, click Continue. To choose another folder, click Browse.
english.WizardSelectTasks=Shortcuts and options
english.SelectTasksDesc=Do you want to create shortcuts?
english.SelectTasksLabel2=Choose what the installer should do besides installing [name], then click Continue.
english.WizardReady=Ready to install
english.ReadyLabel1=[name] is ready to be installed on your computer.
english.ReadyLabel2a=Click Install to continue, or Back to review your choices.
english.ReadyLabel2b=Click Install to continue.
english.WizardInstalling=Installing
english.InstallingLabel=Please wait while [name] is installed on your computer.
english.FinishedHeadingLabel=Done! [name] is installed.
english.FinishedLabelNoIcons=[name] has been installed on your computer.
english.FinishedLabel=[name] has been installed on your computer. Open it from the Start menu or from the shortcut you created.
english.ClickFinish=Click Finish to close Setup.
english.ClickNext=Click Continue to go on, or Cancel to exit Setup.

[Tasks]
; Atalho na Área de Trabalho: opcional, desmarcado por padrão.
Name: "desktopicon"; Description: "Criar atalho na Área de Trabalho"; Flags: unchecked
; Associação de .pdf: OPCIONAL, desmarcada por padrão. "Abrir com" do Windows funciona sem ela.
Name: "assocpdf"; Description: "Usar o PDF PC para abrir arquivos .pdf (opcional)"; Flags: unchecked

[Files]
; Pacote de distribuição: Electron 45.7.0 renomeado + app (main.js, preload.js, base-android\dist). Sem arquivo de desenvolvimento.
Source: "app\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
; Ícone copiado para {app} (usado pelos atalhos e pelo desinstalador). Única linha de [Files] acrescentada na apresentação (Íris).
Source: "assets\pdfpc.ico"; DestDir: "{app}"; Flags: ignoreversion
; Animação do orbe no canto do assistente (Íris): 150 quadros numa tira só, extraída só na hora (dontcopy, não vai para {app}).
Source: "assets\orbe-quadros.bmp"; Flags: dontcopy

[Icons]
Name: "{group}\{#MyAppName}"; Filename: "{app}\{#MyAppExe}"; IconFilename: "{app}\pdfpc.ico"
Name: "{group}\Desinstalar {#MyAppName}"; Filename: "{uninstallexe}"; IconFilename: "{app}\pdfpc.ico"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExe}"; IconFilename: "{app}\pdfpc.ico"; Tasks: desktopicon

[Registry]
; Só se a pessoa marcou a tarefa "assocpdf". Gravado no perfil do usuário (HKCU), sem administrador.
Root: HKCU; Subkey: "Software\Classes\.pdf\OpenWithProgids"; ValueType: string; ValueName: "PDFPC.Documento"; ValueData: ""; Flags: uninsdeletevalue; Tasks: assocpdf
Root: HKCU; Subkey: "Software\Classes\PDFPC.Documento"; ValueType: string; ValueName: ""; ValueData: "Documento PDF (PDF PC)"; Flags: uninsdeletekey; Tasks: assocpdf
Root: HKCU; Subkey: "Software\Classes\PDFPC.Documento\shell\open\command"; ValueType: string; ValueName: ""; ValueData: """{app}\{#MyAppExe}"" ""%1"""; Flags: uninsdeletekey; Tasks: assocpdf

[Run]
Filename: "{app}\{#MyAppExe}"; Description: "Abrir o {#MyAppName}"; Flags: nowait postinstall skipifsilent unchecked

[Code]
// Desinstalador: pergunta se apaga os dados internos do programa. Padrão: NÃO.
// O QUE FAZ: depois de remover os arquivos do programa, pergunta se apaga também a pasta de dados do usuário
// (configurações e lista de documentos). Os PDFs salvos em outras pastas nunca são apagados.
// COMO FAZ: na etapa usPostUninstall abre a caixa Sim/Não com o botão "Não" marcado (MB_DEFBUTTON2) e, só se a pessoa
// escolher Sim, apaga {userappdata}\PDF PC. Em desinstalação silenciosa, SuppressibleMsgBox assume "Não".
procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usPostUninstall then
  begin
    // SuppressibleMsgBox: na desinstalação silenciosa (/SUPPRESSMSGBOXES) assume "Não" e não trava.
    if SuppressibleMsgBox('Apagar também os dados internos do PDF PC (configurações e lista de documentos do programa)? Os PDFs que você salvou em outras pastas não são apagados.',
              mbConfirmation, MB_YESNO or MB_DEFBUTTON2, IDNO) = IDYES then
      DelTree(ExpandConstant('{userappdata}\PDF PC'), True, True, True);
  end;
end;

// ---------------------------------------------------------------------------
// ORBE ANIMADO NO CANTO DO ASSISTENTE (Íris, 11/12/2026)
// O QUE FAZ: troca, a cada ORBE_INTERVALO ms, a miniatura do canto (a medalha dourada) por um quadro da animação.
// COMO FAZ: a tira assets\orbe-quadros.bmp (150 quadros de 55 x 58 empilhados, BMP 24 bits OPACO com o fundo do
// cabeçalho #2B2B2B) é extraída só na hora (dontcopy, não vai para a pasta do programa). Um temporizador do Windows
// chama OrbeAvanca; cada chamada recorta um quadro com BitBlt e o entrega ao assistente. Sem rede.
// Opaco de propósito: o alfa não chega ao controle do Inno (o preto virava quadrado).
// VELOCIDADE (ajustável pelo Ale): uma volta = ORBE_INTERVALO x ORBE_QUADROS. Hoje 60 ms x 150 = 9,0 s, igual ao orbe
// da barra lateral. Mais rápido: reduza ORBE_INTERVALO (não baixe de ~50 ms, ou trava). Se mudar ORBE_QUADROS, gere a tira de novo.
// ---------------------------------------------------------------------------
const
  ORBE_QUADROS = 150;                  // quadros na tira
  ORBE_LARG = 55;                      // largura de um quadro (px)
  ORBE_ALT = 58;                       // altura de um quadro (px)
  ORBE_INTERVALO = 60;                 // ms entre quadros (ver a velocidade acima)
  ORBE_TIMER_ID = 1;                   // número do temporizador do Windows (o mesmo para ligar e desligar)
  ORBE_ARQUIVO = 'orbe-quadros.bmp';   // nome da tira dentro do instalador
  SRCCOPY = $00CC0020;                 // operação do BitBlt: copia os pixels tal como estão

var
  OrbeTira: TBitmap;      // a tira inteira, carregada uma vez
  OrbeQuadro: TBitmap;    // o quadro que está aparecendo agora
  OrbeCb: LongWord;       // endereço da função de retorno do temporizador (CreateCallback)
  OrbeTimerId: Integer;   // resultado de SetTimer: 0 se o temporizador não foi criado
  OrbeAtual: Integer;     // índice do quadro atual (0 a ORBE_QUADROS - 1)

// Funções do Windows que o Pascal Script não traz: vêm das DLLs do sistema (external).
// BitBlt (gdi32): copia um retângulo de pixels de um canvas para outro.
function BitBlt(hdcDest: LongInt; nXDest, nYDest, nWidth, nHeight: Integer; hdcSrc: LongInt; nXSrc, nYSrc: Integer; dwRop: LongInt): LongInt; external 'BitBlt@gdi32.dll stdcall';
// SetTimer / KillTimer (user32): ligam e desligam um temporizador que chama uma função a cada N ms.
function SetTimer(hWnd: LongInt; nIDEvent, uElapse: Integer; lpTimerFunc: LongWord): Integer; external 'SetTimer@user32.dll stdcall';
function KillTimer(hWnd: LongInt; uIDEvent: Integer): LongInt; external 'KillTimer@user32.dll stdcall';

// Avança um quadro e o mostra no assistente. Chamada pelo temporizador a cada ORBE_INTERVALO ms.
// O QUE FAZ: troca a miniatura do canto pelo próximo quadro da animação.
// COMO FAZ: soma 1 ao índice (volta a 0 depois do último), recorta esse quadro da tira com BitBlt e entrega o bitmap ao assistente.
procedure OrbeAvanca();
begin
  OrbeAtual := (OrbeAtual + 1) mod ORBE_QUADROS;
  BitBlt(OrbeQuadro.Canvas.Handle, 0, 0, ORBE_LARG, ORBE_ALT, OrbeTira.Canvas.Handle, 0, OrbeAtual * ORBE_ALT, SRCCOPY);
  WizardForm.WizardSmallBitmapImage.Bitmap.Assign(OrbeQuadro);
end;

// Função de retorno do Windows (mensagem WM_TIMER).
// O QUE FAZ: só repassa o tique a OrbeAvanca.
// COMO FAZ: o próprio Windows chama esta função a cada ORBE_INTERVALO ms (ligada por CreateCallback).
function OrbeCallback(hWnd, uMsg, idEvent, dwTime: Integer): Integer;
begin
  OrbeAvanca();
  Result := 0;
end;

// Prepara a animação quando o instalador abre.
// O QUE FAZ: carrega a tira e liga o temporizador.
// COMO FAZ: extrai a tira para a pasta temporária ({tmp}), carrega em TBitmap, cria o quadro de 55 x 58 px, deixa o
// fundo da miniatura sem cor própria (clNone, para o fundo do cabeçalho aparecer) e liga o temporizador na janela do instalador.
procedure InitializeWizard();
begin
  ExtractTemporaryFile(ORBE_ARQUIVO);
  OrbeTira := TBitmap.Create;
  OrbeTira.LoadFromFile(ExpandConstant('{tmp}\' + ORBE_ARQUIVO));
  OrbeQuadro := TBitmap.Create;
  OrbeQuadro.Width := ORBE_LARG;
  OrbeQuadro.Height := ORBE_ALT;
  OrbeAtual := 0;
  WizardForm.WizardSmallBitmapImage.BackColor := clNone;
  OrbeCb := CreateCallback(@OrbeCallback);
  OrbeTimerId := SetTimer(WizardForm.Handle, ORBE_TIMER_ID, ORBE_INTERVALO, OrbeCb);
end;

// Encerra a animação quando o instalador fecha.
// O QUE FAZ: desliga o temporizador e libera os bitmaps (sem vazamento de memória).
// COMO FAZ: desliga o temporizador primeiro, para o Windows não chamar uma função de um objeto já liberado; depois libera.
procedure DeinitializeSetup();
begin
  if OrbeTimerId <> 0 then KillTimer(WizardForm.Handle, ORBE_TIMER_ID);
  OrbeTimerId := 0;
  if Assigned(OrbeTira) then OrbeTira.Free;
  if Assigned(OrbeQuadro) then OrbeQuadro.Free;
end;
