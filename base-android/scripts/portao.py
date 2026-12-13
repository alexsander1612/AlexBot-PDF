#!/usr/bin/env python3
"""Verificador de portões (STRICT_BLOCKING). Diz se o projeto pode passar para a próxima fase.

  python3 -I portao.py <projeto_dir> <gate>
  gates: G01 (iniciação → planejamento), G02 (planejamento → execução), G03 (antes de cada etapa de execução),
         G04 (antes de cada APK; inclui a checagem 'chave', D100), G05 (encerramento)
Saída 0 = liberado; 1 = BLOQUEADO (lista o que falta). Só lê; não acessa a rede.
"""
import io, json, os, re, shutil, subprocess, sys, tarfile, tempfile
from pathlib import Path

LIXEIRA = Path('/storage/emulated/0/Claude/Lixeira')
APK = Path('/storage/emulated/0/Claude')
JAVA_HOME = '/usr/lib/jvm/java-17-openjdk-arm64'
GRADLE_PROPS = Path('/root/.gradle/gradle.properties')
# Área protegida (fora do git e do armazenamento compartilhado) com a chave em uso e a senha do backup, por projeto.
# Projeto que não estiver aqui usa /root/.chaves-<nome da pasta do projeto>.
AREAS_CHAVE = {'leitorpdf': '/root/.chaves-pdf'}
NOMES_CHAVE = re.compile(r'(\.(jks|keystore|p12)$|(^|/)senhas\.txt$)', re.I)
LINHA_SENHA = re.compile(r'^\s*[A-Z][A-Z0-9_]*_(STORE|KEY)_PASSWORD\s*=', re.M)


def existe(p, nome, falta):
    if not p.exists() or p.stat().st_size == 0: falta.append(f'artefato ausente: {nome} ({p})')


def lote_pendente(m):
    """Lote da Limpeza ainda sem revisão: lê só o campo 'estado' do manifesto (nomes de arquivo e motivos não contam).
    Manifesto ilegível conta como pendente (na dúvida, bloqueia)."""
    try: estado = json.loads(m.read_text(encoding='utf-8')).get('estado', '')
    except (OSError, ValueError, AttributeError): return True
    return 'aguardando' in str(estado).lower()


def trilha(proj):
    f = proj / 'replica' / 'governanca' / 'trilha.log'
    return [json.loads(l) for l in f.read_text(encoding='utf-8').splitlines() if l.strip()] if f.exists() else []


# ---------- G04: backup da chave de assinatura (regra do usuário D100) ----------

def _sha_cert(jks: Path, senha: str, alias: str):
    """Impressão digital SHA-256 do certificado (hex minúsculo, sem ':'). A senha vai por variável de ambiente."""
    env = dict(os.environ, JAVA_HOME=JAVA_HOME, PORTAO_STOREPASS=senha)
    cmd = [f'{JAVA_HOME}/bin/keytool', '-list', '-v', '-keystore', str(jks), '-storepass:env', 'PORTAO_STOREPASS']
    if alias: cmd += ['-alias', alias]
    try: r = subprocess.run(cmd, capture_output=True, text=True, env=env, timeout=60)
    except (OSError, subprocess.SubprocessError): return None
    m = re.search(r'SHA256:\s*([0-9A-Fa-f:]{64,})', r.stdout)
    return m.group(1).replace(':', '').lower() if (r.returncode == 0 and m) else None


def _props(txt: str):
    d = {}
    for l in txt.splitlines():
        if '=' in l and not l.lstrip().startswith('#'): k, v = l.split('=', 1); d[k.strip()] = v.strip()
    return d


def _vazamentos(proj: Path):
    """Arquivos de chave ou linhas de senha versionados no git ou soltos no Claude (os .enc são o backup e podem)."""
    achados = []
    r = subprocess.run(['git', '-C', str(proj), 'ls-files', '-z'], capture_output=True)
    for rel in [x for x in r.stdout.decode('utf-8', 'replace').split('\0') if x]:
        if rel.endswith('.enc'): continue
        if NOMES_CHAVE.search(rel): achados.append(f'git: arquivo de chave/senha versionado: {rel}')
    g = subprocess.run(['git', '-C', str(proj), 'grep', '-l', '-I', '-E', r'^\s*[A-Z][A-Z0-9_]*_(STORE|KEY)_PASSWORD\s*='],
                       capture_output=True, text=True)
    achados += [f'git: linha de senha da chave em arquivo versionado: {f}' for f in g.stdout.split() if not f.endswith('.enc')]
    if APK.is_dir():
        for d, dirs, fs in os.walk(APK, followlinks=False):
            for f in fs:
                p = Path(d) / f
                if p.is_symlink() or f.endswith('.enc'): continue
                if NOMES_CHAVE.search(f): achados.append(f'Claude: arquivo de chave/senha no armazenamento compartilhado: {p}'); continue
                try:
                    if p.stat().st_size > 2_000_000: continue
                    b = p.read_bytes()
                except OSError: continue
                if b'\0' in b[:4096]: continue
                if LINHA_SENHA.search(b.decode('utf-8', 'replace')): achados.append(f'Claude: linha de senha da chave em: {p}')
    return achados


def checar_chave(proj: Path, falta):
    """Bloqueia o APK release se o backup da chave não estiver completo, não abrir ou não for a chave em uso. Nunca imprime senha."""
    pre = 'chave: '
    tracked = set(subprocess.run(['git', '-C', str(proj), 'ls-files', 'chave'], capture_output=True, text=True).stdout.split())
    backups = sorted((proj / 'chave').glob('backup-chave-*.tar.gz.enc'), key=lambda x: x.stat().st_mtime, reverse=True)
    if not backups: falta.append(pre + 'falta chave/backup-chave-*.tar.gz.enc')
    elif f'chave/{backups[0].name}' not in tracked: falta.append(pre + f'o backup mais novo não está no git: chave/{backups[0].name}')
    for n in ('restaurar.sh', 'LEIA-ME.md'):
        if f'chave/{n}' not in tracked: falta.append(pre + f'falta chave/{n} no git')
    for v in _vazamentos(proj): falta.append(pre + v)
    if not backups: return
    area = Path(AREAS_CHAVE.get(proj.resolve().name, f'/root/.chaves-{proj.resolve().name}'))
    senhas = sorted(area.glob('senha-backup-*.txt'), key=lambda x: x.stat().st_mtime, reverse=True) if area.is_dir() else []
    if not senhas: falta.append(pre + f'senha do backup não encontrada na área protegida ({area}/senha-backup-*.txt)'); return
    if senhas[0].stat().st_mode & 0o077: falta.append(pre + f'a senha do backup está com permissão aberta (precisa 600): {senhas[0]}')
    linhas = [l.strip() for l in senhas[0].read_text(encoding='utf-8').splitlines() if l.strip()]
    senha_bkp = linhas[-1] if linhas else ''   # a senha é a última linha não vazia (as de cima são explicação)
    tmp = Path(tempfile.mkdtemp(prefix='portao-chave-'))   # 700; apagado no fim (segredo nunca vai para a Lixeira compartilhada)
    try:
        r = subprocess.run(['openssl', 'enc', '-d', '-aes-256-cbc', '-pbkdf2', '-iter', '600000', '-pass', 'env:PORTAO_SENHA_BKP',
                            '-in', str(backups[0])], capture_output=True, env=dict(os.environ, PORTAO_SENHA_BKP=senha_bkp), timeout=120)
        if r.returncode != 0 or not r.stdout:
            falta.append(pre + f'o backup mais novo NÃO abre com a senha da área protegida: {backups[0].name}'); return
        try: tar = tarfile.open(fileobj=io.BytesIO(r.stdout), mode='r:*')
        except tarfile.TarError: falta.append(pre + f'o backup abre, mas o conteúdo está danificado: {backups[0].name}'); return
        membros = {Path(m.name).name: m for m in tar.getmembers() if m.isfile()}
        jks_nomes = [n for n in membros if n.lower().endswith(('.jks', '.keystore', '.p12'))]
        if not jks_nomes or 'senhas.txt' not in membros:
            falta.append(pre + 'o backup não tem a chave (.jks) e o senhas.txt'); return
        sen = _props(tar.extractfile(membros['senhas.txt']).read().decode('utf-8', 'replace'))
        loja = next((v for k, v in sen.items() if k.endswith('_STORE_PASSWORD')), '')
        alias = next((v for k, v in sen.items() if k.endswith('_KEY_ALIAS')), '')
        prefixo = next((k[:-len('_STORE_PASSWORD')] for k in sen if k.endswith('_STORE_PASSWORD')), '')
        jb = tmp / 'backup.jks'; jb.write_bytes(tar.extractfile(membros[jks_nomes[0]]).read()); os.chmod(jb, 0o600)
        fp_bkp = _sha_cert(jb, loja, alias)
        gp = _props(GRADLE_PROPS.read_text(encoding='utf-8')) if GRADLE_PROPS.is_file() else {}
        em_uso = Path(gp.get(f'{prefixo}_STORE_FILE', '') or (area / jks_nomes[0]))
        if not em_uso.is_file(): falta.append(pre + f'chave em uso não encontrada ({em_uso})'); return
        fp_uso = _sha_cert(em_uso, gp.get(f'{prefixo}_STORE_PASSWORD', loja), gp.get(f'{prefixo}_KEY_ALIAS', alias))
        if not fp_bkp: falta.append(pre + 'não deu para ler a impressão digital da chave do backup (keytool)')
        elif not fp_uso: falta.append(pre + f'não deu para ler a impressão digital da chave em uso (keytool): {em_uso}')
        elif fp_bkp != fp_uso: falta.append(pre + 'a impressão digital da chave do backup NÃO é a da chave em uso')
        else:
            leia = (proj / 'chave' / 'LEIA-ME.md').read_text(encoding='utf-8', errors='replace') if (proj / 'chave' / 'LEIA-ME.md').is_file() else ''
            if fp_bkp not in leia.replace(':', '').lower():
                falta.append(pre + 'a impressão digital esperada no chave/LEIA-ME.md não é a da chave (atualize o LEIA-ME)')
            else:
                print(f'  chave: backup {backups[0].name} abre e confere com a chave em uso (SHA-256 {fp_bkp[:8]}…{fp_bkp[-8:]})')
    except subprocess.SubprocessError:
        falta.append(pre + 'o openssl não respondeu a tempo')
    finally:
        senha_bkp = None
        shutil.rmtree(tmp, ignore_errors=True)


def main():
    if len(sys.argv) != 3: print(__doc__); sys.exit(2)
    proj, gate = Path(sys.argv[1]), sys.argv[2].upper()
    R = proj / 'replica'; falta = []
    eventos = trilha(proj)
    if gate == 'G01':
        existe(R / 'governanca' / 'business-case.md', 'BUSINESS_CASE', falta)
        existe(R / 'governanca' / 'tap.md', 'PROJECT_CHARTER_TAP', falta)
        if not any(e['evento'] == 'SPONSOR_DECISION' and 'TAP' in e['descricao'] for e in eventos):
            falta.append('TAP sem aprovação do SPONSOR registrada na trilha (SPONSOR_DECISION ... TAP)')
    elif gate == 'G02':
        for n, nome in [('recon.md', 'escopo (recon)'), ('features.csv', 'WBS / matriz de funções'), ('architecture.md', 'arquitetura')]:
            existe(R / n, nome, falta)
        if not any(e['evento'] == 'GATE_APPROVAL' and 'BASELINE' in e['descricao'] for e in eventos):
            falta.append('BASELINE_LOCK não registrada (GATE_APPROVAL ... BASELINE <commit>)')
    elif gate == 'G03':
        atas = sorted((R / 'reuniao' / 'atas').glob('*.md'))
        if not atas: falta.append('nenhuma ata publicada')
        canal = (R / 'reuniao' / 'canal.md').read_text(encoding='utf-8') if (R / 'reuniao' / 'canal.md').exists() else ''
        ult = canal.strip().splitlines()[-200:]
        if not any('**limpeza** [entrega]' in l for l in ult): falta.append('portão da Limpeza não rodou recentemente (sem "limpeza entrega" nas últimas 200 mensagens)')
        if sum('[plano]' in l for l in ult) < 2: falta.append('reunião de abertura sem planos publicados')
        pend = [d for d in LIXEIRA.glob('*/manifesto.json') if lote_pendente(d)] if LIXEIRA.exists() else []
        if pend: falta.append(f'lote(s) da Limpeza aguardando revisão do coordenador: {[p.parent.name for p in pend]}')
    elif gate == 'G04':
        p = R / 'seguranca'
        if not list(p.glob('parecer-*.md')): falta.append('sem parecer de segurança do Sentinela')
        r = subprocess.run(['git', '-C', str(proj), 'status', '--porcelain'], capture_output=True, text=True)
        if r.stdout.strip(): falta.append('há alterações não commitadas (o APK precisa sair de um commit)')
        checar_chave(proj, falta)   # D100: backup da chave é condição para aprovar APK release
    elif gate == 'G05':
        existe(R / 'governanca' / 'aceite.md', 'FORMAL_ACCEPTANCE_TERM', falta)
        if not any(e['evento'] == 'SPONSOR_DECISION' and 'ACEITE' in e['descricao'] for e in eventos):
            falta.append('aceite formal do SPONSOR não registrado na trilha')
    else:
        print('gate desconhecido'); sys.exit(2)
    if falta:
        print(f'⛔ {gate} BLOQUEADO:'); [print('  -', x) for x in falta]; sys.exit(1)
    print(f'✅ {gate} liberado')


if __name__ == '__main__':
    main()
