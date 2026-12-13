# Privacidade no PDF PC

Para quem é: qualquer pessoa que queira saber o que o programa faz com os seus arquivos.

Atualizado em 12/12/2026. Versão de 12/12/2026, em revisão até o build do exe novo. Os textos do programa seguem a redação de Sérgio, engenheiro de redes e de software, da auditoria final de 12/12/2026.

## 1. Resumo

Seus arquivos ficam neste PC. O código do programa não envia seus arquivos nem o texto deles para a internet.

O código do programa não envia seus arquivos nem o texto deles para a internet. O código do programa não tem rotina de telemetria nem de coleta de dados de uso. Ao abrir um link de PDF, quem faz a conexão é o navegador do Windows, por ação sua.

Limite desta afirmação: as medições de rede (seção 4) cobriram 30 a 40 segundos de partida e de uso, em um PC só com Windows, com o código desta versão rodando no Electron do projeto (não no exe empacotado). Não cobrem horas de uso, o IPv6 (este PC não tem rota), o Relatório de Erros do Windows nem os serviços internos do navegador embutido. Esses pontos estão na seção 3.

Aviso: se você usa OneDrive ou outro serviço que sincroniza pastas, os PDFs dentro dessas pastas são enviados por esse serviço, não pelo PDF PC.

## 2. O que o código mostra

Estes pontos foram conferidos no código por Sérgio, em 12/12/2026. As linhas citadas são as da auditoria dele, exceto onde está indicado: os números de main.js foram conferidos no código por Dora, em 12/12/2026, depois da frase final.

1. Pedidos de rede: o programa principal (main.js) cancela pedidos de rede que não sejam arquivos locais do próprio programa (file, blob e data), main.js:718-721. Permissões de tela ficam negadas, exceto a de copiar texto para a área de transferência, main.js:722-731.
2. Sem navegação para fora: a janela não muda para outro endereço e não abre janela nova, main.js:490 (navegação) e main.js:492 (janela nova).
3. Tela isolada: sandbox ligado, isolamento de contexto ligado e integração com o Node desligada, main.js:479-481.
4. Ferramentas de desenvolvimento: só se abrem com a variável PDFPC_DEV definida no computador de quem roda o programa, main.js:62 (variável PDFPC_DEV) e main.js:482 (devTools). Em uso normal, não abrem.
5. Ganchos de teste (pontos do código usados só pelos testes): os atalhos de teste só agem com PDFPC_DEV ou PDFPC_SMOKE definidas no computador. Risco aceito e registrado no registro interno do projeto (fora deste repositório) (R1). Também são ligados pela variável PDFPC_SMOKE, o que deixa esses ganchos ativos no pacote se a variável existir no computador (main.js:63). Registrado no registro interno do projeto (fora deste repositório) (R11 e R13).
6. Procurar PDFs: lê só nome, tamanho e data dos arquivos .pdf. Não abre nem envia o conteúdo. Não segue links nem junções (um tipo de atalho do Windows), e deixa de fora pastas do sistema, de programas e de dados de programa (lista em escaneio.js, linhas 18 a 21). O que a função faz para você está no MANUAL-DO-USUARIO.md.
7. Dados no computador: o banco de dados do programa fica no próprio computador. Lista em O-QUE-GRAVA-NO-PC.md.
8. Salvar só com a sua escolha: o programa só grava um arquivo novo depois que você escolhe o lugar e confirma pela janela Salvar como do Windows.

## 3. O que ainda não está confirmado

1. Procurar PDFs: a medição da fumaça não diz se a busca de PDFs entrou nela. Não verificado. Não há medição de rede feita pelo uso real da função.
2. Fontes do app: os pedidos de fontes com endereço de arquivo local foram corrigidos em core\fontes-app.ts, para aceitar só as fontes do próprio programa. O teste com o programa instalado ainda não foi feito.
3. Corretor ortográfico (o campo de Preencher e assinar): está ligado. Nas rodadas de uso medidas em 12/12/2026, com digitação, nenhum download de dicionário apareceu no log de rede. Não foi provado que o corretor marca erros: a palavra errada não chegou ao menu de contexto em nenhuma rodada. Não foi provado que o dicionário nunca é baixado em outras condições. Por decisão do Ale (12/12/2026), o corretor continua ligado. Atualização de 13/12/2026: o código agora embute os dicionários de inglês e português (pasta dicionarios) e aponta o endereço de download para um destino inválido; com os arquivos presentes, a medição não mostrou tentativa de download em nenhum dos dois idiomas, e sem eles houve tentativas. Vale para o próximo instalador (o atual, de 12/12/2026, ainda não os leva). Em português não está provado que a correção venha desses arquivos. Texto anterior, ainda válido para o instalador atual: o navegador embutido pode baixar um dicionário de idioma da internet para o corretor; pela documentação do Electron, esse pedido leva o idioma e o endereço IP do PC (não foi medido aqui), não o texto digitado, mas é uma conexão que o código do programa não controla. Riscos R5 e R14 aceitos pelo Ale.
4. Telemetria e serviços internos: o código do programa não tem rotina de telemetria (conferido por busca no código, nenhuma ocorrência). Os serviços do navegador embutido (verificação de segurança, atualização de componentes, variações de teste, DNS) e o Relatório de Erros do Windows não foram medidos em horas de uso. Não está provado que eles não enviam nada. Segue aberto (R6).
5. Tela Armazenamento: o texto ainda fala de arquivos recebidos de WhatsApp e e-mail. Esse fluxo não existe no PC. Esse texto será tirado do programa; até lá, não vale como informação sobre o PC.

## 4. O que foi medido de rede

As medições foram feitas em 12/12/2026. Os relatórios estão em ferramentas-de-teste\medir-rede\saidas\.

1. Conversão de 2 arquivos TXT (relatorio-rede.txt): nenhuma conexão para fora do computador. Apareceram três linhas só no próprio computador: a porta local 9333, usada pelo robô de teste para controlar o programa. Essa porta é do teste, não do programa instalado.
2. Fumaça do programa principal (relatorio-rede-fumaca.txt): nenhuma conexão para fora do computador. Veja o item 3.1 quanto à busca de PDFs.
3. Partida do executável empacotado (relatorio-rede-empacotado.txt): nenhuma linha de conexão. Esta medição é do pacote antigo e vale só como registro. O net log novo ainda não foi feito no exe empacotado.

O que essas medições não cobrem:

1. A busca de PDFs feita pelo usuário (veja a seção 3, item 1).
2. Conexões UDP e consultas de nome (DNS): o net log de 12/12/2026 registrou 0 tentativas na partida e no uso de 30 a 40 segundos. O IPv6 não foi exercitado: este PC não tem rota IPv6.
3. Uso por muito tempo, outros formatos de conversão (PPTX, ODP, imagens e OCR), e o instalador em si.
4. A medição lê as conexões por amostragem, a cada 200 ms. Esse risco está aceito e registrado no registro interno do projeto (fora deste repositório) (R3). (medição antiga; superada pelo net log de 12/12/2026 para partida e uso, mas ainda vale para a rede fora do Chromium. Registro: R7.)

Há também a proteção no próprio programa: ele cancela pedidos de rede que não sejam arquivos do próprio programa (seção 2, item 1). Essa proteção foi conferida no código, não por medição.

## 5. Como apagar os seus dados

1. Dentro do programa, em Configurações, na seção Armazenamento, há a opção de apagar tudo. Ela apaga o banco de dados do programa e as configurações guardadas. Detalhes e cuidados estão em GUIA-DE-DESINSTALACAO.md.
2. Os arquivos que você salvou em outras pastas continuam lá. Você os apaga pelo próprio Windows.

## 6. Pendências deste texto

1. Provas que faltam, em ordem: a busca de PDFs medida; UDP e DNS; o programa instalado.
2. Itens da seção 3, com confirmação do Sérgio.
3. Texto final, aprovado pelo Alex.

## 7. Contato

Contato de privacidade e denúncia de conteúdo ou de direito autoral: pelas Issues do repositório do projeto (https://github.com/alexsander1612/AlexBot-PDF/issues). Falhas de segurança: relato privado pelo recurso Report a vulnerability do GitHub (SECURITY.md). Não há e-mail público.

---

Dora, documentadora, Organização e Documentação (documentacao-organizacao-dora)
