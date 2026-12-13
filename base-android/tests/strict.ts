// tests/strict.ts : helper ÚNICO do "bugAberto" (Teo, OS-8 / D38). Não é suíte: o run-tests.mjs só roda *.test.ts.
//
// "bugAberto" = comportamento CORRETO esperado que hoje falha (bug registrado em replica/revisao/teo.md ou decisão
// ainda não entregue). Por padrão só imprime e não derruba o `npm test`. Se passar, avisa para virar teste normal.
//
// Modo STRICT (variável STRICT ou o sinônimo STRICT_IDS):
//   STRICT=1           todos os bugAberto do arquivo derrubam (rc 1)
//   STRICT=T1,T9       só esses ids derrubam (sem diferenciar maiúsculas); os outros continuam só imprimindo
//   (vazio ou 0)       nenhum derruba
// O arquivo roda até o fim mesmo em STRICT: as falhas são juntadas e o rc 1 sai no fechamento (fimStrict),
// para o dono ver todos os seus ids de uma vez. Id pedido que não existe no arquivo só gera aviso (pode estar em
// outro arquivo: T4 está em edicao e em robustez).

function lerIds(): { todos: boolean; ids: Set<string> } {
  const partes = [process.env.STRICT, process.env.STRICT_IDS]
    .flatMap(v => (v ?? '').split(','))
    .map(s => s.trim().toUpperCase())
    .filter(s => s && s !== '0');
  return { todos: partes.includes('1'), ids: new Set(partes.filter(s => s !== '1')) };
}

export interface Strict {
  /** Roda fn; true se passou (o chamador conta como teste ok). Nunca lança: a falha STRICT sai no fimStrict. */
  bugAberto(id: string, name: string, fn: () => Promise<void> | void): Promise<boolean>;
  /** Quantos bugAberto falharam (com ou sem STRICT). */
  readonly abertos: number;
  /** Imprime o resumo do STRICT e sai com rc 1 se algum id em STRICT falhou. Chamar no fim do arquivo. */
  fimStrict(): void;
}

export function criarStrict(): Strict {
  const { todos, ids } = lerIds();
  const vistos = new Set<string>();
  const falhasStrict: string[] = [];
  let abertos = 0;
  const conta = (id: string) => todos || ids.has(id.toUpperCase());
  return {
    get abertos() { return abertos; },
    async bugAberto(id, name, fn) {
      vistos.add(id.toUpperCase());
      try {
        await fn();
        console.log(`ATENÇÃO - ${id} parece corrigido (${name}): transforme em teste normal`);
        return true;
      } catch (e) {
        abertos++;
        const msg = String((e as Error)?.message ?? e).split('\n')[0].slice(0, 160);
        if (conta(id)) {
          falhasStrict.push(id);
          console.error(`FALHOU (STRICT) - ${id}: ${name}\n    (${msg})`);
        } else {
          console.log(`bug aberto - ${id}: ${name}\n    (${msg})`);
        }
        return false;
      }
    },
    fimStrict() {
      for (const id of ids) if (!vistos.has(id)) console.log(`aviso STRICT - nenhum bugAberto com id ${id} neste arquivo`);
      if (falhasStrict.length) {
        console.error(`FALHOU - STRICT: ${falhasStrict.length} bug(s) aberto(s) em modo estrito: ${[...new Set(falhasStrict)].join(', ')}`);
        process.exit(1);
      }
    },
  };
}
