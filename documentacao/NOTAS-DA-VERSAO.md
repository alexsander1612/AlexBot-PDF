# Notas da versão 0.0.1 do PDF PC

Para quem é: quem quer saber o que esta versão faz, o que foi testado e o que ainda não foi.

Atualizado em 12/12/2026. A documentação está em revisão até o build do instalador novo. A versão do programa é 0.0.1 (package.json). O pedido de 0.1.0 não foi aplicado; essa decisão é do Alex.

Números de testes relatados pelos agentes em 12/12/2026 (Wesley, Íris, Lia e Sérgio) não foram reconferidos. Eles estão marcados como "relatado".

## 1. O que há nesta versão

1. Programa para Windows, feito com Electron 45.7.0, com janela própria "PDF PC". Fonte: package.json.
2. Instalador setup-pdf-pc.exe. Instala só para o seu usuário, sem administrador, e aceita a licença em português com o texto original em inglês. Fonte: instalador\pdfpc.iss.
3. Função Procurar PDFs, nova nesta versão: lê o nome, o tamanho e a data dos arquivos .pdf de todas as unidades fixas do computador, com limite de 50.000 arquivos por busca. Não abre nem envia nenhum arquivo. Fontes: escaneio.js e o registro interno do projeto (fora deste repositório). Relatado: testes do motor e da tela passaram (Wesley e Íris).
4. Janela Salvar como do Windows para gravar arquivos, começando em Documentos. Fonte: main.js, linha 691.
5. Bloqueio de rede no programa principal: cancela pedidos de rede que não sejam arquivos do próprio programa. Fonte: auditoria do Sérgio, main.js. Os números mudaram: hoje o filtro está em main.js:718-721 (na auditoria eram as linhas 646 a 648).
6. Textos de privacidade do PC com a redação do Sérgio, aplicados no código (SettingsPage, regras, boasvindas e logica de Procurar PDFs). Fonte: auditoria final do Sérgio, 12/12/2026.
7. Conversão de PDF para Excel testada com um PDF de exemplo de três páginas e uma tabela (11/12/2026). Fonte: INSIGHTS-DO-PROJETO.md, seção "Primeiro uso real no Electron".
8. Medição de rede: conversão de 2 arquivos TXT, fumaça e partida do executável empacotado, sem nenhuma conexão para fora do computador. O que essa prova cobre e o que não cobre está em PRIVACIDADE.md, seção 4.

## 2. Tentado, mas não conferido

1. A gravação de arquivos pela janela Salvar como do Windows está no código, mas não há registro de teste com a janela real. O teste automático usa uma pasta de teste, não a janela. Fonte: main.js, linhas 45 e 46.
2. Ícone: o ícone novo aparece na janela do programa e na barra de tarefas (captura feita pela Íris). Não verificado: se o ícone novo está dentro do setup final. O relatório do Wesley diz que o arquivo da janela precisava ser copiado para o pacote.
3. Abrir com do Windows: testado só com o shell de teste. O Explorador de Arquivos não foi aberto de verdade (relatado pelo Wesley).
4. Fontes no Electron: a correção da Lia (core\fontes-app.ts) tem testes passando. O teste do programa empacotado, com o bundle recompilado, ainda está pendente.

## 3. Limites conhecidos

1. A desinstalação é feita pelo próprio instalador do programa (veja GUIA-DE-DESINSTALACAO.md). O setup é autoassinado (risco R2 no registro interno do projeto (fora deste repositório)).
2. PPTX, ODP, imagens e PDF escaneado não foram testados no programa Electron. Esses formatos precisam de teste antes de qualquer afirmação de funcionamento.
3. As outras conversões herdadas do app Android (além de PDF para Excel) não foram conferidas no PC.
4. O OCR pode errar letras e números. Antes de usar um valor, confira no original. O OCR aceita até 100 páginas por trabalho (base-android\src\core\convert\limites.ts, linha 34).
5. Limites de tamanho do arquivo de entrada (base-android\src\core\convert\limites.ts, linhas 10 a 25):
   1. PDF: 300 MB.
   2. Arquivos compactados (DOCX, XLSX, ODT, ODS, ODP, PPTX e EPUB): 100 MB.
   3. Word antigo (DOC) e Excel antigo (XLS): 50 MB.
   4. Texto (TXT, MD, CSV, RTF e HTML): 20 MB.
   5. Imagens (JPG, PNG, WEBP, GIF, BMP, TIFF e HEIC): 50 MB por arquivo.
   6. SVG: 5 MB.
6. Limites de páginas: 2.000 nos modos de texto e 300 nos modos com imagem (limites.ts, linhas 31 a 34).
7. Na conversão para Excel testada, a linha de título de cada página ("Relatório de teste - página N") não apareceu no Excel, nem na aba Texto. Fonte: INSIGHTS-DO-PROJETO.md, seção "Primeiro uso real no Electron", achado 1.
8. Na mesma conversão, o aviso "3 tabelas não ficaram com as colunas certas" apareceu, mas as três tabelas saíram certas. O aviso parece enganoso; a causa provável é que o título foi contado como tabela. Não confirmado. Depois desse teste, a base foi alterada, mas esse efeito no Excel não foi retestado.
9. Colunas de números ambíguas em CSV (como "1.234", que vale 1234 em português e 1,234 em inglês) ficam como texto e geram aviso (leitores\csv.ts). O pedido de enviar tabelas ambíguas de PDF para a aba Texto com aviso: não verificado no código.
10. Fontes do app (os tipos de letra): o endereço das fontes no Electron foi corrigido (seção 2, item 4). O teste com o programa empacotado ainda não foi feito.
11. Ainda há textos de origem que não foram adaptados ao PC. Um exemplo visível: a descrição da ferramenta "Imagens para PDF" fala em "fotos da galeria" (base-android\src\tools\registry.ts, linha 20). Esse texto será trocado.
12. A tela de armazenamento fala de arquivos recebidos de WhatsApp e e-mail. Esse fluxo não existe no PC. Esse texto será trocado.
13. "Abrir com" do Windows: não testado com o Explorador de Arquivos de verdade (seção 2, item 3).
14. A voz do AlexBot sem internet, no PC, não está confirmada.
15. Barra de título: segue a do Windows até o Alex decidir.
16. Animações: ligadas por padrão, por decisão do Alex. O interruptor "Reduzir animações" desliga o movimento da tela. No PC, a preferência de movimento do Windows não é seguida, por decisão do Alex (base-android\src\ui\movimento\reduzir.ts).
17. Procurar PDFs não tem limite de tempo. A busca termina quando termina de ler as pastas, quando chega a 50.000 arquivos, ou quando você cancela.
18. Telas em DPI de 125% e 150%: não testadas.
19. Fallback (fonte de reserva) silencioso para Helvetica quando uma fonte de anotação falha (edit\handlers\annot.ts): decisão do Alex, pendente. Risco R4 no registro interno do projeto (fora deste repositório). Atualização de 12/12/2026: o Alex decidiu que o programa vai avisar na tela quando alguns caracteres trocarem de fonte, em vez de trocar sem aviso. O texto do aviso já está no código (src\viewer\useDocument.ts). Se ele aparece na tela, isso não foi confirmado. O trecho "silencioso" acima descreve o estado antes dessa decisão.
20. Licenças: a lista que o programa mostra ainda tem componentes que não são do PC. O Electron e o Chromium ainda não estão nela. A proposta de ajuste está em LICENCAS-DE-TERCEIROS.md, seção 6.

## 4. Segurança e privacidade

1. Auditoria final do Sérgio, 12/12/2026: parecer "liberar com ressalvas". As ressalvas estão em PRIVACIDADE.md, seção 3, e no registro interno do projeto (fora deste repositório).
2. Riscos de segurança conhecidos e aceitos estão no registro interno do projeto (fora deste repositório): ganchos de teste no pacote (R1), instalador autoassinado (R2), medição de rede por amostragem (R3) e fallback de fonte (R4). Ainda abertos: corretor ortográfico (R5 e R14, confirmação escrita do Alex pendente), serviços internos do Chromium e Relatório de Erros do Windows (R6), medição de rede reaberta para o público (R7), guarda de depuração (R13) e ganchos de teste no pacote público (R11). Aceito pelo Alex em 12/12/2026: react-router (R12). Guarda de depuração: o programa recusa porta ou inspetor de depuração sem a variável PDFPC_DEV=1, fecha antes de abrir janela e sai com código 3 (main.js:72 e main.js:699-702). Resíduo conhecido: NODE_OPTIONS=--inspect só seria fechado pelos fuses do Electron (R10); decisão pendente.
3. SHA-256 do setup-pdf-pc.exe final: a definir após o build final. O valor que circulou antes está superado e não vale mais. Quando o instalador sair, o valor novo entra no GUIA-DE-INSTALACAO.md, seção 3, com o modo de conferir por Get-FileHash.
4. O pentest final (teste de invasão) previsto na regra da equipe não foi registrado. A auditoria final do Sérgio está no item 1. Regra da equipe: PADRAO-DA-EQUIPE.md, seção 4, item 7. Para distribuir, a regra pede o pentest. Estado em 12/12/2026: o pentest final continua não registrado. O GUIA-DO-TESTADOR não diz que quem instala o setup de teste está ciente (busca feita em 12/12/2026; essa frase não foi encontrada no guia). Se o teste com testadores conta como distribuição (item 4.7 do padrão) é decisão de processo do coordenador e do Gabriel; ainda não decidida.

## 5. Não verificado nesta documentação

1. Uso em outras versões do Windows, com outras resoluções de tela e outras quantidades de memória.
2. Funcionamento sem internet: O programa foi testado sem rede em um Windows Sandbox com a rede desativada em 12/12/2026: 25 de 25 verificações de instalação, abertura de PDF e conversões passaram. Esse teste não cobre o corretor ortográfico, a voz do AlexBot nem uso por muito tempo (PRIVACIDADE.md, seção 4). A regra de bloqueio também existe no código. As medições de rede estão em PRIVACIDADE.md, seção 4, com o que não cobrem.
3. Funcionamento completo das páginas Boas-vindas, Visualizador, Configurações e Sobre na versão do PC. A verificação visual da Íris cobriu só parte delas.
4. Fuses do Electron (opções de segurança do programa): não verificados.
5. Gitleaks, Semgrep e Trivy (ferramentas de busca de segredos e vulnerabilidades): não instalados.

## 6. Documentação

1. A revisão de português desta documentação foi feita pela Vera em 12/12/2026 (documentacao\REVISAO-VERA.md).
2. Os guias foram reescritos na versão final em 12/12/2026 por Dora, documentadora, Organização e Documentação (documentacao-organizacao-dora). O texto anterior está numa cópia em Lixo\2026-12-12\documentacao-rascunho-11-12\.

---

Dora, documentadora, Organização e Documentação (documentacao-organizacao-dora)
