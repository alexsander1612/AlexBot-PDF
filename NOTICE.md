# Avisos de terceiros (NOTICE)

O PDF PC é distribuído sob a licença MIT (arquivo [LICENSE](LICENSE)).

O programa usa componentes de terceiros, cada um com a sua própria licença. A lista dos componentes e as licenças de cada um estão em [documentacao/LICENCAS-DE-TERCEIROS.md](documentacao/LICENCAS-DE-TERCEIROS.md).

Este arquivo só aponta para essa lista. Se você redistribuir o programa, cumpra o texto de cada licença listada lá.

## English (short)

PDF PC is released under the MIT license (see [LICENSE](LICENSE)). It uses third-party components, each under its own license. The full list, with the license text of each one, is in [documentacao/LICENCAS-DE-TERCEIROS.md](documentacao/LICENCAS-DE-TERCEIROS.md).


## Dicionários do corretor ortográfico (pasta dicionarios)

Os arquivos `pt-BR-3-0.bdic` (português do Brasil) e `en-US-10-2.bdic` (inglês dos EUA) vêm do arquivo `hunspell_dictionaries.zip` da versão v45.7.0 do Electron, que reúne os dicionários do projeto Chromium. Origem, tamanhos e SHA-256 estão em `dicionarios/LEIA-ME.md`.

Licença (declarada pelas fontes; todas são licenças aprovadas pela OSI): o arquivo do dicionário de português (`pt-BR-3-0.bdic`) vem do Chromium (Electron 45.7.0); sua origem é provavelmente o VERO, do projeto LibreOffice (https://github.com/LibreOffice/dictionaries/tree/master/pt_BR), mas isso não foi confirmado (o README do VERO declara LGPLv3 e MPL); o dicionário de inglês cita SCOWL e avisos permissivos, e o README do Chromium fala em tripla licença GPL, LGPL ou MPL. As fontes do projeto Chromium não concordam entre si. Para o português, o cabeçalho do dicionário diz LGPL 2.1, o arquivo README do Chromium fala em tripla licença GPL, LGPL ou MPL, e um texto antigo do dicionário diz GPL 2. Para o inglês, o texto do dicionário cita avisos permissivos (SCOWL, BSD, WordNet, UKACD) e o README do Chromium fala na mesma tripla licença. A licença exata não foi determinada, e isto não é parecer jurídico. Por prudência, trate esses dois arquivos como sujeitos a licença de copyleft (GPL, LGPL ou MPL): eles são dados distribuídos junto do programa, sem alteração, e o código-fonte completo do projeto está neste repositório. Não alteramos o conteúdo deles. Se você é titular dos direitos e quer que sejam removidos, abra uma Issue.