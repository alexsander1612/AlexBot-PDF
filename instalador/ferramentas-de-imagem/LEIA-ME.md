# Ferramentas de imagem do instalador (PDF PC)

Estes três scripts geram as imagens que o instalador e o app usam. Eles rodam com o Electron que já está na pasta
do projeto (`node_modules\electron`), não instalam nada e não usam rede. Cada script é independente (sem caminhos
da máquina: tudo é relativo à própria pasta).

## O que cada script gera

| Script (pasta) | Gera (em `instalador\assets`) | Usado por |
|---|---|---|
| `renderizar-icone` | `pdfpc.ico` (7 tamanhos: 16, 24, 32, 48, 64, 128, 256) e `pdfpc-256.png` | ícone do instalador e do desinstalador (`SetupIconFile`, `UninstallDisplayIcon`, atalhos); `pdfpc-256.png` é a janela do Electron e a barra de tarefas (Wesley) |
| `renderizar-orbe` | `orbe-quadros.bmp` (tira de 150 quadros, 55 x 58), `WizardSmallImage.bmp` (quadro 0, 55 x 58) e `WizardSmallImage@2x.bmp` (quadro 0, 110 x 116) | orbe animado no canto do instalador (`[Code]` do `pdfpc.iss`) e a imagem estática inicial |
| `renderizar-instalador` | `WizardImage.bmp` (164 x 314) e `WizardImage@2x.bmp` (328 x 628) | painel lateral do instalador (`WizardImageFile`) |

A pasta `..\assets` é a que o `pdfpc.iss` lê. Cada script aceita `--saida <pasta>` para gravar em outro lugar
(útil para conferir antes de substituir o que está em uso).

## Como regerar (na raiz do projeto `PDF PC`)

Em PowerShell:

```
.\node_modules\electron\dist\electron.exe .\instalador\ferramentas-de-imagem\renderizar-icone
.\node_modules\electron\dist\electron.exe .\instalador\ferramentas-de-imagem\renderizar-orbe
.\node_modules\electron\dist\electron.exe .\instalador\ferramentas-de-imagem\renderizar-instalador
```

Cuidado com o caminho (a pasta do projeto tem espaço: "PDF PC"). Passe o caminho entre aspas, e não use `Start-Process
-ArgumentList` com o caminho solto: o Electron recebe um pedaço do caminho, não gera nada e fica aberto (foi o que
aconteceu com a Íris em 12/12/2026: o processo ficou vivo após 120 s e foi encerrado pelo PID). Modelo que funciona:

```
$e = 'C:\...\PDF PC\node_modules\electron\dist\electron.exe'
$s = 'C:\...\PDF PC\instalador\ferramentas-de-imagem\renderizar-icone'
$p = Start-Process -FilePath $e -ArgumentList @("`"$s`"") -PassThru -WindowStyle Hidden
$p.WaitForExit(120000) | Out-Null   # espera o fim; electron.exe é de janela, então o & não espera
```

Para conferir sem mexer nos arquivos em uso, acrescente `--saida <pasta de teste>` a cada linha e compare o resultado
(por exemplo, com `sha256sum`).

Depois de regerar, o instalador precisa ser compilado de novo (`ISCC.exe pdfpc.iss`, na pasta `instalador`) e assinado.
O script de instalador não é gerado por estes scripts.

## Fontes de cada imagem (entradas, todas do próprio projeto)

- Ícone: launcher de Android atual, `origem-android\fonte-android-completo\leitorpdf\android\app\src\main\res\`
  (`drawable-nodpi\ic_launcher_alex.png`, a frente; `values\ic_launcher_background.xml`, a cor de fundo `#07090C`).
  Cantos arredondados de 22% do lado. NÃO usa mais o `icon.svg` antigo ("Folha"), que não é o ícone do app.
- Orbe: a medalha da barra lateral, com as medidas do `base-android\src\styles\pc.css` (ver constantes no topo do script).
  Fundo opaco `#2B2B2B`, a cor real do cabeçalho do tema escuro do Inno (medida em captura).
- Painel lateral: `prototipo-desktop\img\alexbot.webp` (AlexBot), `base-android\public\fonts\ChakraPetch-Bold.ttf`
  (Chakra Petch; a licença da fonte ainda precisa ser conferida no arquivo de licenças do projeto) e o desenho de hexágonos de `hexagonos.svg`.

## Verificação feita (11 e 12/12/2026)

- `renderizar-icone`: o código NÃO compara sozinho com o arquivo em uso (a frase antiga desta linha estava errada, corrigida pela Íris em 12/12/2026). A conferência é feita com `sha256sum` e com as provas em `instalador\capturas\icone-sem-caixa\`.
- `renderizar-orbe`: a tira gerada tem o mesmo hash do arquivo em uso (`478b5a41...`), ou seja, a mesma animação byte a byte.
- `renderizar-instalador`: os dois painéis têm o mesmo hash dos arquivos em uso (`5443bc81...` e `6ddb42b8...`).
- A miniatura 1x do orbe é o quadro 0 da tira: 2 bytes de 9744 diferem, de 1 nível de cor (arredondamento do antisserrilhado).

## Por que algumas coisas são assim

- A miniatura do canto vem do script do orbe, e não do painel, para ser o mesmo quadro da animação. Antes existia
  uma miniatura antiga com fundo quadrado, que foi removida.
- As imagens são BMP de 24 bits porque o Inno aceita esse formato sem dúvida. O alfa não chegou ao controle do Inno,
  por isso os quadros são opacos.
- Os `@2x` ficaram. O Inno pode usar a versão de DPI alto automaticamente; isso não foi confirmado na documentação
  instalada. Não remova sem testar em 125% e 150% de escala.
- Os PNG de prévia não vão mais para `assets`. O `renderizar-icone` (12/12/2026) grava as prévias por tamanho
  (`icone-<tamanho>.png`) e o `resumo-ultima-geracao.txt` em `instalador\capturas\icone-sem-caixa\`, DENTRO do projeto
  (antes iam para `%TEMP%`). Conferido no código em 12/12/2026, ainda fora do projeto e não alterado (pendência):
  `renderizar-instalador` grava as prévias em `%TEMP%\pdfpc-imagens-conferencia` e o resumo em `%TEMP%\renderizar-instalador-ok.txt`;
  `renderizar-orbe` grava o resumo em `%TEMP%\pdfpc-orbe-ok.txt`.

## Cuidados

- Estes scripts gravam nos arquivos em uso quando não se passa `--saida`. Confira antes de regerar.
- Não encontrei pasta `mipmap-xxxhdpi` no APK extraído nem na fonte de Android conferida; o ícone usado é o adaptativo (fundo + frente).
- Quando o desenho mudar no pc.css, mude também as constantes no topo de `renderizar-orbe\main.js` e regere.

Assinatura: Íris, designer e artista visual, Engenharia (Interface) (design-engenharia-iris)
