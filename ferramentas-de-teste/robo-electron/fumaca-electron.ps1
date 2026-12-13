# Obsoleto (Wesley, 12/12/2026): o lançamento com PowerShell falhou com o caminho "PDF PC" (saída vazia).
# Use o lançador em Node, que passa os argumentos num array, sem shell:
#   node ferramentas-de-teste\robo-electron\fumaca-electron.cjs 3
# Este arquivo fica só como aviso; não roda nada.
Write-Host 'Use: node ferramentas-de-teste\robo-electron\fumaca-electron.cjs [rodadas]'
