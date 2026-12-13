# Roteiro de lançamento (release)

Este roteiro é para quem publica uma versão. Quem só usa o programa não precisa dele.

Regra principal: o instalador (`setup-pdf-pc.exe`) NÃO entra no git. Ele vai como arquivo anexado (asset) da página Releases, depois do lançamento. O `.gitignore` bloqueia `*.exe`.

## 1. Conferir a versão

1. Confira o número em `package.json` (raiz) e em `base-android/package.json`. Os dois precisam ser iguais.
2. Atualize o [CHANGELOG.md](CHANGELOG.md): mova o que está em "Não lançado" para a nova versão, com a data.

## 2. Conferir o código

1. Na pasta `base-android`, rode `npm ci`, `npm run build` e `npm test`.
2. Todos precisam passar, com as quatro suítes que dependem de arquivos fora do repositório puladas por `PDFPC_PULAR` (veja o README, seção Compilar). Se algum falhar, pare e não publique.

## 3. Gerar o instalador

O procedimento de geração do instalador não está descrito neste repositório nesta versão (não verificado). Ele segue o roteiro interno do projeto. Anote o caminho do arquivo gerado.

## 4. Calcular SHA-256 e tamanho

Para cada arquivo publicado, calcule o hash e o tamanho.

1. No PowerShell: `Get-FileHash -Algorithm SHA256 "caminho do arquivo"`.
2. No Git Bash: `sha256sum "caminho do arquivo"`.
3. Tamanho em bytes: `(Get-Item "caminho do arquivo").Length`.

Registre os valores na nota de versão e em `documentacao/GUIA-DE-INSTALACAO.md`, seção 3, que hoje diz "a definir após o build final".

## 5. Nota de versão

1. Escreva a nota em português, com o que mudou, os limites e o SHA-256.
2. Diga que o instalador não é assinado por empresa certificadora, e explique o aviso do Windows (SmartScreen), como em `README.md`.

## 6. Tag e Release

1. A tag é anotada (`git tag -a`), com o número da versão. Só é criada pelo mantenedor.
2. A Release recebe o instalador e a nota. O repositório não guarda o instalador.

## 7. Depois de publicar

1. Confira no navegador que o link de download abre e que o SHA-256 do arquivo baixado é igual ao publicado.
2. Se algo estiver errado, não apague nada: avise o mantenedor e publique uma correção com número novo.
