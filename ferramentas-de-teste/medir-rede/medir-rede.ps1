# medir-rede.ps1: prova (por medição) se o PDF PC abre alguma conexão de rede enquanto converte arquivos.
#
# O que faz: abre o app pelo robô de teste (que converte 2 TXT em PDF), e durante todo o tempo lê, a cada 200 ms,
# as conexões TCP e os endpoints UDP de TODOS os processos Electron da pasta do projeto. No fim grava um relatório
# com o que apareceu e diz se houve algum endereço que NÃO seja deste computador (127.0.0.1, ::1).
# Como faz: Get-NetTCPConnection / Get-NetUDPEndpoint (comandos de LEITURA do Windows, sem administrador), filtrados
# pelo caminho do executável dos processos. Não envia nada, não altera nada. Escreve só em medir-rede\saidas\.
# Limite honesto: mede o que o sistema operacional mostra a cada 200 ms; conexão que abra e feche entre duas leituras
# poderia escapar. Por isso o app também tem o bloqueio de rede no próprio Electron (webRequest só file:/blob:/data:).
# Uso (na raiz do projeto, com PowerShell 7 para os acentos saírem certos): pwsh -NoProfile -File ferramentas-de-teste\medir-rede\medir-rede.ps1

param([ValidateSet('conversao', 'fumaca')][string]$Modo = 'conversao')  # fumaca = partida + Procurar PDFs + canais do main (fumaca-electron.cjs)
$ErrorActionPreference = 'Stop'
$aqui = Split-Path -Parent $MyInvocation.MyCommand.Path
$raiz = (Resolve-Path (Join-Path $aqui '..\..')).Path
$saidas = Join-Path $aqui 'saidas'
$entradas = Join-Path $aqui 'entradas'
New-Item -ItemType Directory -Force $saidas, $entradas | Out-Null

# Dois TXT pequenos para converter (criados aqui, dentro do projeto).
$a = Join-Path $entradas 'a.txt'; $b = Join-Path $entradas 'b.txt'
Set-Content -LiteralPath $a -Value "Arquivo de teste A`nSegunda linha com acentos: ação, coração." -Encoding utf8
Set-Content -LiteralPath $b -Value "Arquivo de teste B`nOutra linha." -Encoding utf8

# Leitor de conexões em segundo plano (job), gravando uma linha por conexão vista.
$log = Join-Path $saidas 'conexoes-vistas.txt'
Set-Content -LiteralPath $log -Value '' -Encoding utf8
$prefixo = Join-Path $raiz 'node_modules\electron\dist'
$leitor = Start-Job -ArgumentList $prefixo, $log -ScriptBlock {
  param($prefixo, $log)
  while ($true) {
    $pids = @(Get-CimInstance Win32_Process -Filter "Name='electron.exe'" | Where-Object { $_.ExecutablePath -like "$prefixo*" } | ForEach-Object { $_.ProcessId })
    if ($pids.Count) {
      Get-NetTCPConnection -ErrorAction SilentlyContinue | Where-Object { $pids -contains $_.OwningProcess } |
        ForEach-Object { "TCP $($_.LocalAddress):$($_.LocalPort) -> $($_.RemoteAddress):$($_.RemotePort) $($_.State) pid=$($_.OwningProcess)" } | Add-Content -LiteralPath $log -Encoding utf8
      Get-NetUDPEndpoint -ErrorAction SilentlyContinue | Where-Object { $pids -contains $_.OwningProcess } |
        ForEach-Object { "UDP $($_.LocalAddress):$($_.LocalPort) pid=$($_.OwningProcess)" } | Add-Content -LiteralPath $log -Encoding utf8
    }
    Start-Sleep -Milliseconds 200
  }
}

# Roda o robô que converte os 2 arquivos (argumentos em array, caminho com espaço entre aspas pelo próprio PowerShell).
$env:PDFPC_DEV = '1'
$env:PDFPC_TESTE_SALVAR = $saidas
$env:PDFPC_TESTE_ESCOLHA = "$a|$b"
$env:N = '2'
if ($Modo -eq 'fumaca') {
  # Fumaça do main.js: partida do app, varredura de PDFs numa árvore de teste e os canais de arquivo (1 rodada).
  $saidaRobo = & node (Join-Path $raiz 'ferramentas-de-teste\robo-electron\fumaca-electron.cjs') '1' 2>&1
} else {
  $robo = Join-Path $raiz 'ferramentas-de-teste\robo-electron\usar13-txt.mjs'
  $saidaRobo = & node $robo 'rede' 2>&1
}
Stop-Job $leitor; Remove-Job $leitor -Force

# Relatório.
$vistas = @(Get-Content -LiteralPath $log | Where-Object { $_ }) | Sort-Object -Unique
$externas = @($vistas | Where-Object { $_ -match '^TCP' -and $_ -notmatch '-> (127\.0\.0\.1|::1):' -and $_ -notmatch '-> (0\.0\.0\.0|::):0' })
$relatorio = Join-Path $saidas "relatorio-rede-$Modo.txt"
@(
  "Medição de rede do PDF PC (modo: $Modo) em $(Get-Date -Format 'yyyy-MM-dd HH:mm')",
  "Resultado do robô: $((($saidaRobo | Select-String 'RESULTADO-FINAL|FIM') -join ' | '))",
  "Linhas distintas de conexão vistas: $($vistas.Count)",
  "Conexões TCP para fora deste computador: $($externas.Count)",
  ($externas | ForEach-Object { "  EXTERNA: $_" }),
  "Todas as linhas distintas:",
  ($vistas | ForEach-Object { "  $_" })
) | Set-Content -LiteralPath $relatorio -Encoding utf8
"Conexões externas: $($externas.Count). Linhas distintas vistas: $($vistas.Count). Relatório: $relatorio"
