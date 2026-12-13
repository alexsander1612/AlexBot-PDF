#!/usr/bin/env python3
"""Trilha de auditoria IMUTÁVEL (COMP_05): cada evento é uma linha JSON com o hash SHA-256 da linha anterior.
Qualquer edição ou remoção no meio quebra a cadeia, e o `verificar` acusa.

  python3 -I trilha.py registrar <projeto_dir> <EVENTO> <ator> "descrição"
  python3 -I trilha.py verificar <projeto_dir>
  python3 -I trilha.py ler <projeto_dir> [n]

Eventos: GATE_APPROVAL, CR_APPROVAL, PROD_DEPLOY, APK_BUILD, SPONSOR_DECISION, VENDOR_ADMISSION, DATA_DELETION.
Nunca registre segredos nem dados pessoais na descrição.
"""
import datetime as dt, fcntl, hashlib, json, os, re, sys
from pathlib import Path

EVENTOS = {'GATE_APPROVAL', 'CR_APPROVAL', 'PROD_DEPLOY', 'APK_BUILD', 'SPONSOR_DECISION', 'VENDOR_ADMISSION', 'DATA_DELETION'}
SEGREDO = re.compile(r'(?i)(password|senha)\s*[=:]\s*\S+|-----BEGIN|\bsk-[A-Za-z0-9]{16,}|\bgsk_|\bAIza')


def arquivo(proj): return Path(proj) / 'replica' / 'governanca' / 'trilha.log'


def h(s): return hashlib.sha256(s.encode('utf-8')).hexdigest()


def registrar(proj, ev, ator, desc):
    if ev not in EVENTOS: sys.exit(f'evento inválido: {ev}')
    if SEGREDO.search(desc): sys.exit('RECUSADO: a descrição parece conter um segredo.')
    f = arquivo(proj); f.parent.mkdir(parents=True, exist_ok=True)
    with open(f, 'a+', encoding='utf-8') as fp:
        fcntl.flock(fp, fcntl.LOCK_EX)
        fp.seek(0); linhas = [l for l in fp.read().splitlines() if l.strip()]
        ant = json.loads(linhas[-1])['hash'] if linhas else '0' * 64
        reg = {'n': len(linhas) + 1, 'quando': dt.datetime.now().isoformat(timespec='seconds'), 'evento': ev,
               'ator': ator, 'descricao': desc[:600], 'anterior': ant}
        reg['hash'] = h(ant + json.dumps({k: v for k, v in reg.items() if k != 'hash'}, ensure_ascii=False, sort_keys=True))
        fp.seek(0, os.SEEK_END); fp.write(json.dumps(reg, ensure_ascii=False) + '\n')
    print(f"registrado #{reg['n']} {ev}")


def verificar(proj):
    f = arquivo(proj)
    if not f.exists(): print('trilha vazia'); return
    ant = '0' * 64
    for i, l in enumerate([l for l in f.read_text(encoding='utf-8').splitlines() if l.strip()], 1):
        r = json.loads(l)
        esperado = h(ant + json.dumps({k: v for k, v in r.items() if k != 'hash'}, ensure_ascii=False, sort_keys=True))
        if r.get('anterior') != ant or r.get('hash') != esperado or r.get('n') != i:
            sys.exit(f'TRILHA ADULTERADA na linha {i}')
        ant = r['hash']
    print(f'trilha íntegra: {i} evento(s)')


if __name__ == '__main__':
    a = sys.argv[1:]
    if len(a) >= 5 and a[0] == 'registrar': registrar(a[1], a[2], a[3], ' '.join(a[4:]))
    elif len(a) == 2 and a[0] == 'verificar': verificar(a[1])
    elif len(a) >= 2 and a[0] == 'ler':
        f = arquivo(a[1]); n = int(a[2]) if len(a) > 2 else 20
        for l in (f.read_text(encoding='utf-8').splitlines()[-n:] if f.exists() else []):
            r = json.loads(l); print(f"#{r['n']} {r['quando']} {r['evento']} [{r['ator']}] {r['descricao']}")
    else: print(__doc__)
