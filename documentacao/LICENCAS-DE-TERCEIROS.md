# Licenças de terceiros do PDF PC

Para quem é: quem quer saber de quem são as bibliotecas e fontes usadas pelo programa, e com qual licença.

Atualizado em 12/12/2026. Em revisão até o build do exe novo. O rascunho de 11/12/2026 foi substituído.

Titular do programa: Alexsander Macedo.

## 1. De onde vem esta lista

1. A base da lista é o arquivo gerado pelo script base-android\scripts\licenses.mjs, que grava base-android\src\settings\licenses.json (gerado em 11/12/2026).
2. Esta versão tira da lista os componentes que só existem na parte Android (seção 5, item 1). O Electron e o Chromium entram, porque o programa de Windows os usa.
3. A tela de licenças do programa, em Configurações, ainda mostra a lista gerada em 11/12/2026, com os itens do Android. Esse ajuste no gerador ainda não foi feito (seção 6).

## 2. Programa principal e Electron

1. PDF PC, licença MIT, titular Alexsander Macedo, ano 2026. Arquivo LICENSE na raiz do projeto e na pasta do programa instalado.
2. Electron 45.7.0, licença MIT. Versão fixa no package.json da raiz. O arquivo de licença do Electron está na pasta do programa instalado (LICENSE).
3. Chromium, parte do Electron. O texto de licenças do Chromium está no arquivo LICENSES.chromium.html, que vai junto com o programa instalado, na mesma pasta do programa. A versão exata do Chromium: não verificado.

## 3. Bibliotecas diretas, com versão e licença

Os números são os do arquivo gerado em 11/12/2026.

1. @cantoo/pdf-lib, versão 2.3.2, licença MIT.
2. @capacitor/app, versão 6.0.2, licença MIT. O código atual ainda a usa. Sai quando a parte de Android for trocada.
3. @capacitor/core, versão 6.2.0, licença MIT. O código atual ainda a usa. Sai quando a parte de Android for trocada.
4. @pdf-lib/fontkit, versão 1.1.1, licença MIT.
5. Atkinson Hyperlegible Next, fonte da interface, licença OFL-1.1. A versão aparece como "VF".
6. Carlito, fonte embutida nos PDFs criados nas conversões, versão 1.104, licença OFL-1.1.
7. Chakra Petch, fonte dos títulos da interface, versão 1.000, licença OFL-1.1.
8. clsx, versão 2.1.1, licença MIT.
9. Dados de reconhecimento de texto (OCR), português e inglês, de @tesseract.js-data/por e @tesseract.js-data/eng, versão 1.0.0. A licença listada é Apache-2.0. Ainda não há parecer jurídico sobre esta licença. Se o Alex decidir, a questão vai ao jurídico. Até lá, fica como pendência.
10. dexie, versão 4.0.10, licença Apache-2.0.
11. dexie-react-hooks, versão 1.1.7, licença Apache-2.0.
12. docx, versão 9.16.2, licença MIT.
13. Trecho adaptado do stream-browserify, embutido no docx, versão 3.0.0, licença MIT.
14. Componentes do núcleo de OCR (Tesseract, Leptonica, libpng, zlib, libjpeg, LibTIFF, libwebp e giflib), licenças Apache-2.0, BSD, libpng, zlib, IJG, libtiff e MIT. Versões: as compiladas no tesseract.js-core 7.0.0.
15. Componentes do worker do Tesseract.js (buffer, ieee754 e base64-js), licenças MIT e BSD-3-Clause.
16. Fontes padrão do pdf.js, Foxit, versão 4.10.38, licença BSD-3-Clause.
17. Fontes padrão do pdf.js, Liberation Sans, versão 2.1.5, licença OFL-1.1. Cópia versionada em base-android\vendor-fontes\liberation-2.1.5\ (quatro arquivos TTF e a licença LICENSE_LIBERATION). Antes era a versão 1.07.4, cuja licença não estava provada; essa troca está registrada em INSIGHTS-DO-PROJETO.md.
18. Literata, fonte dos símbolos embutidos nos PDFs, versão 3.103, licença OFL-1.1. Não é usada na interface.
19. lucide-react, versão 0.460.0, licença ISC.
20. Mapas de caracteres do pdf.js (CMaps da Adobe, tabelas que ligam códigos de caractere às letras usadas no PDF), versão 4.10.38, licença BSD-3-Clause.
21. Noto Sans, fontes, licença OFL-1.1. A versão exata não verificada: o arquivo gerado diz "2.x".
22. pdfjs-dist, versão 4.10.38, licença Apache-2.0.
23. react, versão 18.3.1, licença MIT.
24. react-dom, versão 18.3.1, licença MIT.
25. react-router-dom, versão 6.30.6, licença MIT.
26. tesseract.js, versão 7.0.0, licença Apache-2.0.
27. utif2, versão 4.1.0, licença MIT.
28. xlsx, versão 0.20.3, licença Apache-2.0.
29. zustand, versão 5.0.1, licença MIT.

## 4. Bibliotecas indiretas

São 27 bibliotecas que vêm dentro das diretas. Todas estão no arquivo gerado, com versão e licença:

1. @pdf-lib/standard-fonts 1.0.0 (MIT).
2. @pdf-lib/upng 1.0.1 (MIT).
3. @remix-run/router 1.23.4 (MIT).
4. bmp-js 0.1.0 (MIT).
5. color 4.2.3 (MIT).
6. color-convert 2.0.1 (MIT).
7. color-name 1.1.4 (MIT).
8. color-string 1.9.1 (MIT).
9. crypto-js 4.2.0 (MIT).
10. fflate 0.8.4 (MIT).
11. html-entities 2.6.0 (MIT).
12. idb-keyval 6.3.0 (Apache-2.0).
13. is-arrayish 0.3.4 (MIT).
14. is-url 1.2.4 (MIT).
15. js-tokens 4.0.0 (MIT).
16. loose-envify 1.4.0 (MIT).
17. nanoid 6.0.2 (MIT).
18. node-html-better-parser 1.5.9 (MIT).
19. pako 1.0.11 (MIT e Zlib).
20. react-router 6.30.6 (MIT).
21. regenerator-runtime 0.13.11 (MIT).
22. scheduler 0.23.2 (MIT).
23. simple-swizzle 0.2.4 (MIT).
24. tesseract.js-core 7.0.0 (Apache-2.0).
25. tslib 2.9.1 (0BSD).
26. wasm-feature-detect 1.10.1 (Apache-2.0).
27. zlibjs 0.3.1 (MIT).

## 5. Pontos abertos

1. Itens da parte nativa do Android retirados desta lista: @capacitor/android 6.2.4 (MIT), AndroidX (Apache-2.0; a linha ainda tem a versão "ver nome" no gerador), Apache Cordova Android 10.1.1 (Apache-2.0), Kotlin 1.9.10 e kotlinx.coroutines 1.6.4 (Apache-2.0). Eles não vão para o PDF PC de Windows.
2. @capacitor/core e @capacitor/app continuam aqui, porque o código atual ainda os usa.
3. Licença dos dados de OCR: sem parecer jurídico. Pendente.
4. Versão exata de Noto Sans e do Chromium: não verificadas.
5. A tela de licenças do programa ainda mostra a lista antiga, com os itens do Android (seção 6).

## 6. Ajuste pendente no gerador

Esta seção não muda o gerador. O gerador (base-android\scripts\licenses.mjs) e o arquivo base-android\src\settings\licenses.json continuam como estavam. Quem aplica o ajuste é o agente responsável pelo código, com aprovação do Alex.

Ajuste proposto (relatório da Dora de 11/12/2026, 23h02):
1. Tirar do gerador os itens nativos do Android listados na seção 5, item 1.
2. Manter @capacitor/core e @capacitor/app enquanto o código os usar.
3. Incluir Electron 45.7.0 (MIT) e Chromium, com o texto de LICENSES.chromium.html, que já vai junto com o programa instalado.
4. Ler também a raiz do projeto (package-lock.json e node_modules\electron), além da base-android.
5. Corrigir a linha da AndroidX ("ver nome") ou tirar o item.

Pendências desta seção: aprovação do Alex, aplicação pelo agente do código, e confirmação do Sérgio sobre o texto final.

## 7. Dicionários do corretor (embutidos, 12/12/2026, Elisa)

Pasta `dicionarios\` do projeto (detalhes e SHA-256 em `dicionarios\LEIA-ME.md`). Origem: asset `hunspell_dictionaries.zip` da release v45.7.0 do Electron (fonte oficial do próprio Electron). Licenças lidas nos READMEs do repositório `chromium/deps/hunspell_dictionaries` (branch main, texto de 2026-12-12; a versão exata de cada `.bdic` não foi conferida linha a linha).

| Arquivo | Idioma | Licença (fonte) | Obrigação | Situação |
|---|---|---|---|---|
| `pt-BR-3-0.bdic` | português (Brasil) | FONTES CONFLITANTES, licença NÃO determinada: (a) cabeçalho de `pt_BR.aff` (Raimundo Santos Moura, 2006-2010): LGPL 2.1; (b) `README.chromium` do repositório: tri-licença GPL/LGPL/MPL para os 39 dicionários; (c) `README_pt_BR.txt` (texto de 2002, Karpischek e Marcacini): GPL 2 | copyleft em qualquer das três: código-fonte ou oferta, e aviso de licença | Pendente, segundo plano (se for comercializar). Usado no programa. |
| `en-US-10-2.bdic` | inglês (EUA) | FONTES CONFLITANTES, licença NÃO determinada: (a) `README_en_US.txt`: SCOWL (Kevin Atkinson), VarCon, afixos BSD, WordNet 1.6 (Princeton), UKACD (J Ross Beresford), avisos permissivos; (b) `README.chromium`: tri-licença GPL/LGPL/MPL para os 39 dicionários, incluindo en_US | aviso de copyright em todas as cópias; UKACD pede o texto do aviso junto da redistribuição; WordNet não permite uso do nome da Princeton em publicidade | Pendente, segundo plano (se for comercializar). Usado no programa. |

Texto integral das licenças não foi copiado para esta lista (a leitura trouxe resumo). Antes de publicar, o advogado precisa: (1) dizer qual licença vale para cada `.bdic` deste release, já que as fontes não batem; (2) ver os textos completos. O zip traz `COPYING`, `COPYING.LGPL`, `COPYING.LESSER`, `COPYING.MPL`, `COPYING.GPL3`, `COPYING.MIT` e `COPYING.Apache`, além de `LICENSE` (Apache-2.0, dos scripts do repositório). Não verificado a qual dicionário cada um se aplica. Os `COPYING*` estão guardados em `Documentos\Claude\Lixo\2026-12-12\elisa-dicionarios\hunspell-45.7.0\licencas\` (e o zip em `...\hunspell-45.7.0\`).

---

Dora, documentadora, Organização e Documentação (documentacao-organizacao-dora)
