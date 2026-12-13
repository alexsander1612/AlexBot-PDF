# Guia de instalação do PDF PC

Para quem é: quem vai instalar o PDF PC no próprio computador com Windows.

Atualizado em 12/12/2026. Em revisão até o build do exe novo. O rascunho de 11/12/2026 foi substituído.

## 1. Antes de instalar

1. O PDF PC é grátis, de código aberto (licença MIT) e feito por Alexsander Macedo.
2. Sem internet: O programa foi testado sem rede em um Windows Sandbox com a rede desativada em 12/12/2026: 25 de 25 verificações de instalação, abertura de PDF e conversões passaram. Esse teste não cobre o corretor ortográfico, a voz do AlexBot nem uso por muito tempo (PRIVACIDADE.md, seção 4). O roteiro do instalador não tem nenhum passo que use a internet, e não há atualização automática (conferido em instalador\pdfpc.iss).
3. A instalação é só para o seu usuário. Não precisa de administrador, e a instalação não altera outros usuários do computador.
4. O programa é para Windows de 64 bits (x64).
5. Versão mínima do Windows, espaço em disco e memória necessária: não verificado.

## 2. Como instalar

1. Abra o arquivo setup-pdf-pc.exe.
2. O Windows pode mostrar um aviso de editor desconhecido. Isso acontece porque o instalador é autoassinado, ou seja, assinado pelo próprio projeto, sem empresa certificadora. A decisão sobre esse modo de assinatura está registrada no registro interno do projeto (fora deste repositório) (riscos R2 e R8). Antes de continuar, confira o arquivo como mostra a seção 3.
3. Tela 1, apresentação do AlexBot: leia e clique em Continuar.
4. Tela 2, licença de uso: a licença vem em português e, logo abaixo, o texto original em inglês. Para continuar, marque "Eu concordo com a licença". Se não concordar, a instalação não segue.
5. Tela 3, pasta de instalação: o caminho padrão é %LOCALAPPDATA%\Programs\PDF PC, dentro da sua pasta de usuário. Para outra pasta, clique em Procurar.
6. Tela 4, atalhos e opções:
   1. O atalho no menu Iniciar é sempre criado.
   2. O atalho na Área de Trabalho é opcional, e vem desmarcado.
   3. Usar o PDF PC para abrir arquivos .pdf é opcional, e vem desmarcado. A associação só é feita se você marcar. Sem ela, o "Abrir com" do Windows continua funcionando.
7. Tela 5, pronto para instalar: confira as escolhas e clique em Instalar.
8. Tela 6, instalando: espere terminar.
9. Tela 7, fim: clique em Concluir. O programa não abre sozinho, a menos que você marque "Abrir o PDF PC".

## 3. Conferir o instalador antes de rodar

1. O SHA-256 final do setup-pdf-pc.exe: a definir após o build final. Quando estiver publicado, compare com o valor que o seu computador calcular para o arquivo. Para calcular, no PowerShell, rode Get-FileHash -Algorithm SHA256 seguido do caminho do arquivo entre aspas duplas. Se forem diferentes, não instale e avise pelas Issues deste repositório.
2. O certificado público do projeto está em instalador\PDF-PC-autoassinado.cer, na pasta do projeto. Ele serve só para conferência. Não é preciso instalá-lo nem importá-lo no Windows.
3. A impressão digital (thumbprint) do certificado e a assinatura do arquivo não foram conferidas. Esse ponto é não verificado.

## 4. Requisitos

1. Sistema: Windows de 64 bits (x64).
2. Versão mínima do Windows: não verificado.
3. Espaço em disco: não verificado.
4. Memória: não verificado.
5. Internet: as medições de rede feitas até agora não mostraram conexão para fora do computador. O programa foi testado sem rede em um Windows Sandbox com a rede desativada em 12/12/2026: 25 de 25 verificações de instalação, abertura de PDF e conversões passaram. Esse teste não cobre o corretor ortográfico, a voz do AlexBot nem uso por muito tempo (PRIVACIDADE.md, seção 4). As medições estão descritas em PRIVACIDADE.md, com o que cobrem e o que não cobrem.

## 5. Primeiro uso depois de instalar

1. Ao abrir pela primeira vez, o programa mostra a tela de boas-vindas, com o AlexBot. Ela explica que os seus arquivos ficam neste PC.
2. Depois, a tela Início aparece com as ferramentas. Em janela de 768 px de largura ou mais, o AlexBot aparece grande nessa tela (em janela menor, fica no canto, como antes).

## 6. Se algo der errado na instalação

1. Não envie o arquivo do instalador nem o PDF por e-mail ou nuvem.
2. Anote a mensagem que apareceu, com as palavras da tela.
3. Siga o GUIA-DO-TESTADOR.md para relatar o erro.

## 7. Onde estão os outros guias

1. Desinstalação: GUIA-DE-DESINSTALACAO.md.
2. O que o programa grava no PC: O-QUE-GRAVA-NO-PC.md.
3. Privacidade: PRIVACIDADE.md.
4. Licenças de terceiros: LICENCAS-DE-TERCEIROS.md.

---

Dora, documentadora, Organização e Documentação (documentacao-organizacao-dora)
