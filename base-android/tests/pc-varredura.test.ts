// node tests/pc-varredura.test.ts : varredura Android -> Windows (Íris, 11/12/2026).
// Confere, por leitura do código-fonte, que os recursos só do Android somem no PC (ou ganham texto de PC) e que o
// texto do Android continua o mesmo. Não roda a tela: a conferência visual no Electron é do Alex/coordenador.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FALAS } from '../src/ui/apresentador/regras.ts';

let n = 0;
function teste(nome: string, fn: () => void): void { fn(); n++; console.log(`ok ${n} ${nome}`); }
const lerSrc = (rel: string) => readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8');

// Atualizado pelo Wesley (11/12/2026, lacunas funcionais): no PC, Compartilhar do documento vira "Salvar uma cópia".
// Enviar em massa continua escondido no PC.
teste('Documento no PC: Compartilhar vira Salvar uma cópia (Início, Arquivos, documentos, leitor); Android igual', () => {
  // O rótulo "Salvar uma cópia" vem da constante ROTULO_SALVAR_COPIA (src/desktop/textos.ts), por isso o teste confere o nome e o valor.
  assert.match(lerSrc('desktop/textos.ts'), /ROTULO_SALVAR_COPIA = 'Salvar uma cópia'/);
  assert.match(lerSrc('pages/HomePage.tsx'), /!menuFor\.missing && <SheetItem[\s\S]*?\{modoPC\(\) \? ROTULO_SALVAR_COPIA : 'Compartilhar'\}<\/SheetItem>/);
  assert.match(lerSrc('pages/FilesPage.tsx'), /!menuFor\.missing && <SheetItem[\s\S]*?\{modoPC\(\) \? ROTULO_SALVAR_COPIA : 'Compartilhar'\}<\/SheetItem>/);
  assert.match(lerSrc('pages/docs/ui.tsx'), /\{modoPC\(\) \? 'Salvar uma cópia' : 'Compartilhar'\}<\/Button>/);
  assert.match(lerSrc('pages/docs/ui.tsx'), /!modoPC\(\) && <IconButton label="Enviar"/);
  assert.match(lerSrc('viewer/modes/read/DocNav.tsx'), /modoPC\(\)\s*\?\s*\{ l: ROTULO_SALVAR_COPIA/);
  assert.match(lerSrc('viewer/modes/read/DocNav.tsx'), /: \{ l: 'Compartilhar', s: 'Enviar'/);
});

// Atualizado pelo Wesley (11/12/2026): no PC, Abrir e Mostrar na pasta funcionam pela ponte; Android mantém Compartilhar.
teste('Resultado da conversão: Abrir no PC e Android; Mostrar na pasta no PC, Compartilhar no Android', () => {
  const src = lerSrc('tools/convert/Resultado.tsx');
  assert.match(src, /\{!multiplos && \(/);
  assert.ok(!/disabled=\{modoPC\(\)\}/.test(src), 'o item da lista não pode mais ficar desativado no PC');
  assert.match(src, /\{tamanhoLegivel\(a\.tamanho\)\} · \{textoDePlataforma\('toque para abrir', 'clique para abrir'\)\}/);
  assert.match(src, /modoPC\(\)\s*\?\s*<Tecla variante="borda-ouro" centro onClick=\{\(\) => arquivos\[0\] && void mostrarNaPasta\(arquivos\[0\]\)\}>Mostrar na pasta/);
  assert.match(src, /: <Tecla variante="borda-ouro" centro onClick=\{\(\) => arquivos\[0\] && void compartilhar\(\[arquivos\[0\]\]\)\}>Compartilhar/);
});

teste('Textos do conversor por plataforma; o Android mantém o texto antigo', () => {
  const src = lerSrc('tools/convert/avisos.ts');
  assert.match(src, /semAplicativoCompartilhar: textoDePlataforma\('Nenhum aplicativo instalado abre este tipo de arquivo\. Use Compartilhar\.'/);
  assert.match(src, /umPorVez: textoDePlataforma\('Clique em um arquivo para abri-lo\.'/);
  assert.match(src, /'Os arquivos ficam na pasta que você escolheu na janela Salvar como\.'/);
});

teste('Balão do AlexBot no resultado não manda compartilhar nem abrir no PC', () => {
  const src = lerSrc('ui/apresentador/regras.ts');
  assert.match(src, /resultado: textoDePlataforma\('Pronto! Abra o arquivo, compartilhe ou converta outro\./);
  assert.match(src, /'Pronto! Você escolhe onde salvar o arquivo na janela Salvar como\.'\)/);
});

teste('Gestos e ajuda do Android viram texto de mouse no PC (Comentar e assinatura)', () => {
  const tb = lerSrc('viewer/modes/comment/Toolbar.tsx');
  assert.match(tb, /textoDePlataforma\('Segure sobre o texto e arraste para selecionar', 'Arraste sobre o texto para selecionar'\)/);
  assert.match(tb, /textoDePlataforma\('Desenhe com o dedo ou a caneta', 'Desenhe com o mouse ou uma caneta digital'\)/);
  assert.match(lerSrc('viewer/modes/fillsign/SignaturePad.tsx'), /textoDePlataforma\('com o dedo ou a caneta', 'com o mouse ou uma caneta digital'\)/);
});

teste('Voz: o PC não cita Google nem a instalação de voz do Android', () => {
  const src = lerSrc('viewer/tts/VoiceSheet.tsx');
  assert.match(src, /'Nenhuma voz instalada funciona sem internet neste idioma\. Instale uma voz nas Configurações do Windows, na parte de fala ou voz\.'/);
  assert.match(src, /\{android && \(/); // o botão "Instalar vozes melhores" continua só no Android
});

teste('Sobre: ícone de tela no PC e de celular no Android', () => {
  const src = lerSrc('pages/SobrePagina.tsx');
  assert.match(src, /\{isAndroid \? <Smartphone /);
  assert.match(src, /: <Monitor /);
});

teste('Pastas ignoradas no PC não fala de seletor nem de Android', () => {
  assert.match(lerSrc('settings/SettingsPage.tsx'), /'Neste PC, você abre os arquivos pela janela do Windows\.'/);
});

teste('O texto do Android nos mesmos pontos continua igual', () => {
  assert.match(lerSrc('tools/convert/Resultado.tsx'), /toque para abrir/);
  assert.match(lerSrc('tools/convert/avisos.ts'), /Nenhum aplicativo instalado abre este tipo de arquivo\./);
  assert.match(lerSrc('viewer/tts/VoiceSheet.tsx'), /Abre as configurações de voz do Android\./);
});

// Texto do Android idêntico ao original (APK 0.9.3, assets/public/assets/index-DQoOzScB.js e Andamento-C0uIG_j_.js).
teste('Balões do AlexBot: texto do Android igual ao original do APK 0.9.3', () => {
  const originais: Record<string, string> = {
    arquivos: 'Aqui ficam os PDFs deste aparelho. Toque em um arquivo para abri-lo.',
    converter: 'Escolha o formato de saída: Word, Excel, PowerPoint, imagens, texto e mais. Tudo acontece no seu aparelho, sem internet.',
    ferramenta: 'Esta ferramenta trabalha só no seu aparelho. Escolha o arquivo e siga os passos na tela.',
    config: 'Em Configurações você ajusta a aparência, a leitura e o AlexBot. Nada disso sai do seu aparelho.',
    sobre: 'Criado por Alexsander Macedo. Sem anúncios, sem internet e com os seus arquivos só no seu aparelho.',
    leitor: 'Você está lendo o PDF. Quando precisar de ajuda, toque em mim.',
    resultado: 'Pronto! Abra o arquivo, compartilhe ou converta outro. O arquivo fica em Documentos/PDF.',
  };
  // No node o user agent não é Electron, então vale o texto do Android.
  for (const [tela, texto] of Object.entries(originais)) {
    assert.equal((FALAS as Record<string, string>)[tela], texto, `balão "${tela}" do Android mudou`);
  }
});

teste('Título e nome no PC: "PDF PC" na janela, na linha Sobre de Configurações e na cena da Sobre', () => {
  assert.match(lerSrc('ui/plataforma.ts'), /document\.title = 'PDF PC'/);
  assert.match(lerSrc('settings/SettingsPage.tsx'), /title=\{isAndroid \? 'PDF' : 'PDF PC'\}/);
  assert.match(lerSrc('pages/SobrePagina.tsx'), /<CenaSobre nome=\{isAndroid \? 'PDF' : 'PDF PC'\} \/>/);
});

teste('Sobre: "Sem internet" no PC diz "O programa não usa a internet."; Android igual', () => {
  const src = lerSrc('pages/SobrePagina.tsx');
  assert.match(src, /'O programa não usa a internet\.'/);
  assert.match(src, /'Funciona inteiro offline; o aplicativo nem pede acesso à rede\.'/);
});

console.log(`\n${n} testes passaram (pc-varredura).`);
