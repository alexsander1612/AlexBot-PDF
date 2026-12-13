// Medição única do escaneamento de PDFs neste PC (Wesley, 12/12/2026).
// O que faz: roda o mesmo motor do app (escaneio.js) sobre as pastas do usuário e a raiz C:\, e imprime só contagens
// e tempo. Não imprime caminhos nem nomes de arquivo. Não abre nem lê nenhum PDF: só nomes, tamanho e data.
// Como roda: node escanear-pc-uma-vez.cjs (a partir de qualquer pasta; o caminho do motor é relativo a este arquivo).
const os = require('os');
const path = require('path');
const fs = require('fs');
const { escanearPdfs } = require(path.join(__dirname, '..', '..', 'escaneio.js'));

// Mesma ordem do app: pastas do usuário primeiro, depois a raiz do sistema.
const candidatas = [
  path.join(os.homedir(), 'Documents'),
  path.join(os.homedir(), 'Downloads'),
  path.join(os.homedir(), 'Desktop'),
  path.join(os.homedir(), 'Pictures'),
  process.env.OneDrive,
  path.parse(os.homedir()).root,
].filter(Boolean);
const raizes = [...new Set(candidatas)].filter((p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } });

(async () => {
  const inicio = Date.now();
  let bytesTotal = 0;
  let quantidade = 0;
  const r = await escanearPdfs({
    raizes,
    aoAchar: (a) => { quantidade++; bytesTotal += a.bytes; },
  });
  const segundos = ((Date.now() - inicio) / 1000).toFixed(1);
  console.log(JSON.stringify({
    raizesUsadas: raizes.length,
    pastasVistas: r.pastasVistas,
    pdfsAchados: r.pdfsAchados,
    interrompido: r.interrompido,
    limiteAtingido: r.limiteAtingido,
    gigabytesSomados: Number((bytesTotal / 1024 ** 3).toFixed(2)),
    segundos: Number(segundos),
  }));
})();
