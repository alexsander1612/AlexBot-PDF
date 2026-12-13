# Roda DENTRO do Windows Sandbox, sem rede. Grava tudo em C:\saidas (pasta compartilhada, gravável).
$ErrorActionPreference = 'Continue'
$out = 'C:\Users\WDAGUtilityAccount\Desktop\saidas\resultado.txt'
function Log($m){ ('{0} {1}' -f (Get-Date -Format 'HH:mm:ss'), $m) | Out-File -FilePath $out -Append -Encoding utf8 }
Log 'inicio do teste sem rede'
# 1) prova de que não há rede (esperado: falhar)
try { $r = Invoke-WebRequest -Uri 'https://example.com' -UseBasicParsing -TimeoutSec 8; Log "REDE EXISTE: status $($r.StatusCode)" } catch { Log "sem rede (esperado): $($_.Exception.Message)" }
Log ("adaptadores com IP: " + ((Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } | Measure-Object).Count))
# 2) instala em silencio
$dir = 'C:\pdfpc'
$i = Start-Process -FilePath 'C:\Users\WDAGUtilityAccount\Desktop\entrada\setup-pdf-pc.exe' -ArgumentList @('/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART','/CURRENTUSER',('/DIR="' + $dir + '"')) -Wait -PassThru
Log "instalador exit $($i.ExitCode)"
$exe = "$dir\PDF PC.exe"
Log "exe existe: $(Test-Path -LiteralPath $exe)"
if (Test-Path -LiteralPath $exe) {
  # 3) abre o app com um PDF (Abrir com)
  $a = Start-Process -FilePath $exe -ArgumentList @('C:\Users\WDAGUtilityAccount\Desktop\entrada\teste.pdf') -PassThru
  Start-Sleep -Seconds 20
  Log "app vivo: $(-not $a.HasExited)"
  $procs = Get-Process -Name 'PDF PC' -ErrorAction SilentlyContinue
  Log "processos PDF PC: $($procs.Count)"
  foreach ($q in $procs) { if ($q.MainWindowTitle) { Log "janela: '$($q.MainWindowTitle)'" } }
  # 4) conexoes TCP do app (esperado: nenhuma externa)
  $ids = @($procs | ForEach-Object { $_.Id })
  $c = Get-NetTCPConnection -ErrorAction SilentlyContinue | Where-Object { $ids -contains $_.OwningProcess -and $_.RemoteAddress -notin @('127.0.0.1','::1','0.0.0.0','::') }
  Log "conexoes TCP externas do app: $(@($c).Count)"
  foreach ($q in $procs) { Stop-Process -Id $q.Id -Force }
}
Log 'fim do teste'
Start-Sleep -Seconds 2
shutdown /s /t 0