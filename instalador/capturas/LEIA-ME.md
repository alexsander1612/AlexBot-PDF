# Capturas do instalador e do AlexBot (válidas)

Só ficam aqui as capturas que foram conferidas. As antigas ou erradas foram para
`a pasta Lixo do Ale, fora do projeto (2026-12-12\capturas-instalador-antigas\)`.

| Arquivo | O que mostra |
|---|---|
| `04-pagina-apresentacao-janela.png` | Página de boas-vindas do instalador (AlexBot e o texto corrigido), janela inteira. |
| `04-pagina-licenca-janela.png` | Página Licença de uso, com "Continuar" desabilitado (nenhuma opção marcada). |
| `04-licenca-canto-A.png` e `04-licenca-canto-B.png` | Recorte ampliado do canto de cima à direita da Licença, em dois instantes (cerca de 2,4 s de diferença). A medalha está em posições diferentes: é a prova de que a animação anda. |
| `04-comparacao-canto-licenca-ampliado.png` | Os dois recortes lado a lado, ampliados, para comparar. |
| `balao-alexbot\` | Prova do balão do AlexBot (ponta na altura da boca): antes e depois em 960 e 1090 px, e o depois em 1920 px do canto, com as medidas em JSON (`medidas-antes-c.json`, `medidas-depois.json`). |

Como foram tiradas: sem teclas. A janela é achada pelo PID e pelo título; a página é conferida pelo texto que a
janela expõe (UI Automation). O clique em Continuar foi feito com o mouse no centro do botão, depois de confirmar a
página e a janela em primeiro plano. Os processos foram encerrados pelos PIDs, e a pasta de teste não foi criada.
