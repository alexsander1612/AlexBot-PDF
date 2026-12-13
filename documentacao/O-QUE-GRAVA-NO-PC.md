# O que o PDF PC grava no seu computador

Para quem é: quem quer saber o que fica guardado no computador e onde.

Atualizado em 12/12/2026. Em revisão até o build do exe novo. O rascunho de 11/12/2026 foi substituído.

## 1. Resumo

1. O programa grava os dados dele numa pasta do seu usuário no Windows: %APPDATA%\PDF PC.
2. Ele grava um arquivo novo só quando você escolhe o lugar e confirma, pela janela Salvar como do Windows.
3. O programa não guarda relatórios de erro nem arquivos de registro (logs) de uso.

## 2. Pasta de dados do programa

Caminho: %APPDATA%\PDF PC, ou seja, a pasta AppData\Roaming\PDF PC dentro da sua pasta de usuário. O nome vem do nome do programa ("PDF PC") no pacote instalado. O desinstalador apaga essa pasta só se você responder Sim à pergunta (veja GUIA-DE-DESINSTALACAO.md).

Dentro dessa pasta ficam:

1. O banco de dados do programa, chamado pdfapp, no formato IndexedDB (um formato de banco de dados do navegador embutido no programa).
2. As tabelas desse banco: documents (lista dos arquivos, com nome, pasta, tamanho, datas, favorito e etiquetas), drafts (rascunhos), signatures (assinaturas), scanRuns (registros de varredura), roots (pastas de origem), settings (configurações) e thumbs (miniaturas, as imagens pequenas das capas).
3. Pequenos registros no armazenamento local do navegador embutido, com nomes de chave que começam por "leitorpdf.". Exemplo: o registro de falhas na criação de miniaturas.
4. Dados internos do navegador embutido, como cache (cópias temporárias) e registros de GPU (da placa de vídeo). Quais pastas aparecem e quanto ocupam: não verificado.

Não verificado: se os bytes (o conteúdo bruto) dos PDFs abertos ficam dentro do banco, ou se fica só o caminho do arquivo. Também não verificado: se scanRuns e roots ainda são usados no PC, já que vêm da versão de origem.

## 3. Arquivos que você salva

1. Quando um PDF é gerado (por exemplo ao juntar, dividir, comprimir, proteger, converter ou assinar), o programa abre a janela Salvar como do Windows.
2. A janela começa na pasta Documentos, com o nome sugerido. Você pode trocar a pasta e o nome.
3. O arquivo só é gravado depois que você confirma. A janela é do próprio Windows, e o programa só recebe o caminho que você escolheu.

## 4. Procurar PDFs

1. Procurar PDFs não grava lista de arquivos em disco. A lista fica só na memória enquanto o programa está aberto, com um limite de 50.000 arquivos por busca.
2. Ao clicar em Abrir, Favoritar ou no fluxo de Abrir com, o arquivo entra na lista de arquivos do programa, na pasta Escolhidos, no banco de dados. O mesmo acontece com o Abrir com do Windows. Favoritar também marca o arquivo como favorito no banco.

## 5. O que o programa não grava

1. Não há arquivo de log de uso nem de erros. O programa escreve no console (o painel de mensagens técnicas) só quando o modo de teste está ligado por variável de ambiente (modo feito para o desenvolvimento).
2. Não há gravação de cópias de arquivos recebidos de outros apps. Esse fluxo não existe no PC.
3. A variável de teste PDFPC_TESTE_SALVAR salva direto numa pasta, mas só para o teste automático. O usuário não a usa.

## 6. Como conferir o que foi gravado

1. Abra a pasta %APPDATA%\PDF PC.
2. Confira o tamanho e a data das pastas.
3. Não envie esses arquivos para ninguém. Eles contêm nomes de arquivo, configurações e assinaturas.

## 7. Pendências

1. Confirmar se os bytes dos PDFs ficam no banco.
2. Confirmar o que a opção de apagar tudo remove (veja GUIA-DE-DESINSTALACAO.md).
3. Confirmar quais pastas do navegador embutido aparecem e quanto ocupam.

---

Dora, documentadora, Organização e Documentação (documentacao-organizacao-dora)
