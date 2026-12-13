# Manual do usuário do PDF PC

Para quem é: quem vai usar o PDF PC no dia a dia.

Atualizado em 12/12/2026. Versão do programa: 0.0.1. O pedido de 0.1.0 ainda não foi aplicado; essa decisão é do Alex.

Aviso: os passos abaixo foram tirados do código do programa. Alguns ainda não foram conferidos um a um na tela do Windows. Quando o nome de um botão ou de uma tela puder ser diferente do que está escrito aqui, o texto diz "não verificado" ou "A CONFIRMAR".

## 1. O que é o PDF PC

O PDF PC é um programa para o Windows que lê, edita e converte arquivos PDF. Ele é grátis, de código aberto (licença MIT) e feito por Alexsander Macedo.

Seus arquivos ficam neste PC. O código do programa não os envia para a internet. A medição de rede feita até agora está descrita em PRIVACIDADE.md, com o que cobre e o que não cobre.

## 2. As telas principais

1. Início: a tela inicial, com as ferramentas. Em janela de 768 px de largura ou mais, o AlexBot aparece grande nesta tela.
2. Arquivos: a lista dos arquivos que você abriu.
3. Favoritos: os arquivos que você marcou como favoritos.
4. Ferramentas: a lista de todas as ferramentas.
5. Configurações: as opções do programa.
6. Sobre: informações sobre o programa e as licenças.
7. Boas-vindas: a tela de apresentação, mostrada na primeira vez.

Essas telas existem no código do programa, com os mesmos nomes.

## 3. Abrir um arquivo PDF

1. Vá em Início ou em Ferramentas.
2. Clique no botão para escolher um arquivo do computador. O nome exato desse botão: A CONFIRMAR.
3. Escolha o PDF na janela que abrir.
4. O PDF abre no visualizador.

## 4. O visualizador e seus modos

O visualizador tem três modos de trabalho:

1. Ler: para ver as páginas, mudar de página e ampliar.
2. Comentar: para colocar comentários no arquivo.
3. Preencher e assinar: para preencher campos e colocar uma assinatura.

Os nomes internos (de código) desses modos são read, comment e fillsign. O nome que aparece na tela: A CONFIRMAR.

Passos para ler:

1. Abra o PDF.
2. Use as setas ou a barra de rolagem para mudar de página.
3. Para ampliar ou reduzir, use os botões de zoom. O nome exato deles: A CONFIRMAR.
4. Clicar numa miniatura leva à página dela.

Passos para comentar:

1. Abra o PDF e escolha o modo Comentar.
2. Clique no ponto da página onde quer o comentário.
3. Escreva o texto e confirme.

Passos para preencher e assinar:

1. Abra o PDF e escolha o modo Preencher e assinar.
2. Escolha o campo ou o tipo de marca que quer colocar.
3. Confirme. A assinatura fica salva para usar de novo, segundo o código.

## 5. Organizar páginas

Serve para girar, apagar, mover e extrair páginas.

1. Vá em Ferramentas.
2. Clique em Organizar páginas.
3. Escolha o PDF.
4. Faça a mudança desejada: girar, apagar, mover ou extrair.
5. Salve o resultado pela janela Salvar como.

## 6. Juntar PDFs

Serve para unir vários arquivos em um só.

1. Vá em Ferramentas.
2. Clique em Juntar PDFs.
3. Escolha os arquivos, na ordem em que devem aparecer.
4. Confira a ordem.
5. Salve o arquivo novo pela janela Salvar como.

## 7. Dividir PDF

Serve para separar um arquivo em partes.

1. Vá em Ferramentas.
2. Clique em Dividir PDF.
3. Escolha o PDF.
4. Escolha como quer separar. As opções exatas da tela: A CONFIRMAR.
5. Salve as partes. Se a ferramenta gera vários arquivos, eles ficam numa pasta ou em arquivos separados: A CONFIRMAR na tela.

## 8. Imagens para PDF

Serve para montar um PDF com imagens.

1. Vá em Ferramentas.
2. Clique em Imagens para PDF.
3. Escolha as imagens.
4. Confira a ordem.
5. Salve o PDF pela janela Salvar como.

## 9. Comprimir PDF

Serve para deixar o arquivo menor.

1. Vá em Ferramentas.
2. Clique em Comprimir PDF.
3. Escolha o PDF.
4. Inicie a compressão.
5. Salve o arquivo menor pela janela Salvar como.

Cuidado: o quanto o arquivo diminui depende do conteúdo. O programa não promete um tamanho exato. Confira a qualidade do arquivo depois de comprimir.

## 10. Proteger com senha

Serve para proteger o PDF com senha. O arquivo fica criptografado (embaralhado, e só se lê com a senha), no padrão AES-256, segundo a descrição do programa.

1. Vá em Ferramentas.
2. Clique em Proteger com senha.
3. Escolha o PDF.
4. Digite a senha e confirme.
5. Salve o arquivo protegido pela janela Salvar como.

Cuidados:

1. Guarde a senha. Sem ela, o arquivo não pode ser aberto.
2. Não há como recuperar a senha pelo programa.

## 11. Converter (PDF em outro formato)

Serve para transformar um PDF em outro tipo de arquivo.

1. Vá em Ferramentas e escolha Converter. Na tela, esse item também aparece como "PDF em outro formato".
2. Escolha o PDF.
3. Escolha o formato de saída na lista.
4. Confira as opções que aparecerem.
5. Converta e salve pela janela Salvar como.

Formatos de saída previstos no código (tabela SAIDAS em base-android\src\core\convert\formatos.ts): PDF, Word (DOCX), Texto OpenDocument (ODT), RTF, Texto (TXT), Excel (XLSX), Excel antigo (XLS), Planilha OpenDocument (ODS), CSV, PowerPoint (PPTX), Apresentação OpenDocument (ODP), JPG, PNG, WEBP, TIFF, HTML e EPUB. Quais aparecem para cada PDF: A CONFIRMAR na tela.

Estado de teste: a conversão para Excel foi testada com um PDF de exemplo. Os outros formatos ainda não foram conferidos no PC. Veja NOTAS-DA-VERSAO.md.

## 12. Reconhecer texto (OCR)

O OCR (reconhecimento óptico de caracteres) lê o texto de uma página digitalizada, como uma foto ou um scanner. Ele faz isso no seu computador, com os arquivos do próprio programa.

Cuidado: o OCR pode errar letras e números. Antes de usar um valor, confira no original, principalmente cifras, datas e totais.

Como usar: A CONFIRMAR, porque a opção aparece dentro da conversão, conforme a tela.

## 13. Configurações

As seções existentes são estas (os textos vêm do código):

1. Aparência: a opção Reduzir animações desliga o movimento da tela. Quando ela está ligada, as animações param, a entrada dos itens não acontece e a troca de tela fica só com transparência. No PC, vale só este interruptor do programa: a preferência de movimento do Windows não é seguida, por decisão do Alex.
2. AlexBot: mostrar ou esconder o AlexBot, a voz dele e uma amostra da voz. A voz offline no PC ainda não está confirmada: A CONFIRMAR.
3. Leitura: visualização padrão e modo noturno, que inverte as cores das páginas.
4. Comentários: o nome do autor dos comentários.
5. Arquivos: miniaturas automáticas, que são as imagens pequenas das capas.
6. Assinaturas: as assinaturas salvas.
7. Armazenamento: limpar os arquivos recebidos, as miniaturas e apagar tudo.
8. Privacidade: os textos do programa dizem que os seus arquivos ficam neste PC e que o código do programa não os envia para a internet. A medição de rede está em PRIVACIDADE.md.
9. Ajuda.
10. Licenças de código aberto: a lista de programas de terceiros usados no PDF PC. Fica na área de Configurações, na tela de licenças.

Cuidado com "apagar tudo": essa opção apaga o banco de dados do programa e as configurações guardadas. Leia O-QUE-GRAVA-NO-PC.md antes de usar.

## 14. Salvar um arquivo

Quando você gera um arquivo novo, o programa abre a janela Salvar como do Windows.

1. A janela começa na pasta Documentos, com um nome sugerido.
2. Você pode escolher outra pasta e mudar o nome.
3. Clique em Salvar.

O arquivo só é gravado se você confirmar. O programa não grava nenhum arquivo seu sem você escolher o lugar.

## 15. Procurar PDFs

Serve para achar os arquivos PDF espalhados pelo computador.

1. Clique em Procurar PDFs na barra lateral (entre Ferramentas e AlexBot).
2. Clique em Procurar. A busca só começa com esse clique.
3. O programa lê o nome, o tamanho e a data dos arquivos .pdf de todas as unidades fixas do computador (por exemplo C: e D:). Ele não abre nem envia nenhum arquivo.
4. Pastas do Windows, de programas e de dados de programas ficam de fora. Pastas com nome começando por ponto ou por $ também ficam de fora.
5. Enquanto busca, a tela mostra o progresso. Você pode cancelar.
6. A lista aceita busca por nome, ordenação e agrupamento por pasta. Cada busca mostra até 50.000 arquivos.
7. No menu de cada arquivo: Abrir e Favoritar registram o arquivo no programa (na pasta Escolhidos), como acontece com o Abrir com. Mostrar na pasta abre o Explorador de Arquivos com o arquivo selecionado.
8. A lista não fica gravada no computador. Ela some quando você fecha o programa ou faz outra busca.

Não verificado: o tempo de busca em outros computadores. A busca não lê o atributo de arquivo oculto ou de sistema, porque o programa não tem como ler esse atributo nesta versão (relatório do Wesley, 12/12/2026).

## 16. Limites conhecidos

Aviso quando alguns caracteres trocam de fonte: se alguns caracteres do texto não puderem usar a fonte escolhida, o programa troca por outra e mostra o aviso "Alguns caracteres do texto não puderam usar a fonte escolhida e foram trocados por outra. Confira o resultado." O texto do aviso está no código; a sua exibição na tela não foi confirmada.

Veja NOTAS-DA-VERSAO.md para a lista completa dos limites desta versão.

---

Dora, documentadora, Organização e Documentação (documentacao-organizacao-dora)
