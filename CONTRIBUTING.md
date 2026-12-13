# Como contribuir

Obrigado por querer ajudar com o PDF PC. Este guia diz como.

## Antes de começar

1. Leia o [README.md](README.md), principalmente a seção de compilação.
2. Procure nas [Issues](../../issues) se o assunto já foi relatado.
3. Para falha de segurança, não abra Issue pública. Siga o [SECURITY.md](SECURITY.md).

## Como relatar um problema

Use o modelo de Issue "Relatar um erro" ou "Sugerir uma melhoria". Diga:

1. O que você fez, passo a passo.
2. O que esperava e o que aconteceu.
3. A versão do programa (a versão 0.0.1 está no `package.json`) e a versão do Windows.
4. Não envie PDFs particulares. Se precisar mostrar um arquivo, use um de teste sem dados pessoais.

## Como enviar uma mudança

1. Faça um fork do repositório e crie uma branch (ramificação) com um nome curto, por exemplo `correcao-busca`.
2. Faça a mudança pequena e focada. Uma mudança por pull request (pedido para incluir a mudança).
3. Rode os testes: na pasta `base-android`, `npm ci`, `npm run build` e `npm test`. Quatro suítes dependem de arquivos que não estão no repositório; veja o passo 3 da seção Compilar do README para pulá-las com `PDFPC_PULAR`.
4. Abra o pull request e preencha o modelo. Diga o que mudou e por quê.
5. Não inclua arquivos gerados (pastas `node_modules`, `dist` e instaladores). O `.gitignore` já cuida disso.
6. Não inclua dados pessoais, senhas, chaves ou caminhos do seu computador (por exemplo, o nome da sua pasta de usuário do Windows). Use caminhos relativos.

## Estilo

- Textos para o usuário e para a documentação em português do Brasil, com acentuação correta.
- Comentários de código explicam o que o trecho faz e como faz.

## Licença das contribuições

Ao enviar uma contribuição, você concorda que ela entra sob a licença MIT deste projeto (arquivo [LICENSE](LICENSE)).

## Código de conduta

Todos que participam seguem o [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
