# Política de assinatura de código (Code signing policy)

Free code signing provided by SignPath.io, certificate by SignPath Foundation.

Esta página descreve como o instalador do PDF PC será assinado quando a assinatura gratuita da SignPath Foundation for concedida. Até lá, o instalador usa um certificado autoassinado (o Windows avisa "editor desconhecido"; veja o README).

## Papéis

O projeto tem uma única pessoa mantenedora, que ocupa os três papéis exigidos:

- Authors (quem escreve o código): Alexsander Macedo.
- Reviewers (quem revisa as mudanças): Alexsander Macedo.
- Approvers (quem aprova cada assinatura): Alexsander Macedo. Cada versão assinada exige aprovação manual.

## Regras

- Só são assinados instaladores gerados pelo build automático (GitHub Actions) a partir do código deste repositório público.
- Os componentes do programa têm licença de código aberto, exceto os dicionários do corretor, cuja licença ainda não foi determinada; veja `NOTICE.md` e `documentacao/LICENCAS-DE-TERCEIROS.md`.
- Segundo o documento de privacidade, o programa não envia seus arquivos nem o texto deles para a internet. Alguns pontos ainda não foram medidos; veja `documentacao/PRIVACIDADE.md`. O instalador tem desinstalação.
- A conta do mantenedor no GitHub e na SignPath usa verificação em dois fatores.

## Estado

Ainda não concedida. Falta o build automático do instalador no CI e uma versão lançada.