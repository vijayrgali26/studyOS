$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path

function Test-StudyOSUrl($url) {
  try {
    $response = Invoke-WebRequest -UseBasicParsing $url -TimeoutSec 3
    return $response.StatusCode -eq 200
  } catch {
    return $false
  }
}

function Show-StudyOSError($message) {
  Add-Type -AssemblyName System.Windows.Forms
  [System.Windows.Forms.MessageBox]::Show($message, 'StudyOS launcher', 'OK', 'Error') | Out-Null
}

try {
  if (!(Test-Path (Join-Path $root 'server\.env'))) {
    throw 'The server configuration file is missing: server\.env'
  }
  if (!(Get-Command npm -ErrorAction SilentlyContinue)) {
    throw 'Node.js and npm were not found. Install Node.js, then try again.'
  }

  if (!(Test-StudyOSUrl 'http://localhost:5000/api/health')) {
    $serverCommand = "cd /d `"$root`" && npm run server"
    Start-Process -FilePath $env:ComSpec -ArgumentList @('/k', $serverCommand) -WorkingDirectory $root -WindowStyle Minimized
  }
  if (!(Test-StudyOSUrl 'http://localhost:5173/')) {
    $clientCommand = "cd /d `"$root`" && npm --prefix client run dev -- --host 0.0.0.0 --port 5173 --strictPort"
    Start-Process -FilePath $env:ComSpec -ArgumentList @('/k', $clientCommand) -WorkingDirectory $root -WindowStyle Minimized
  }

  $deadline = (Get-Date).AddSeconds(60)
  do {
    if ((Test-StudyOSUrl 'http://localhost:5000/api/health') -and (Test-StudyOSUrl 'http://localhost:5173/')) {
      Start-Process 'http://localhost:5173/'
      exit 0
    }
    Start-Sleep -Seconds 2
  } while ((Get-Date) -lt $deadline)

  throw 'StudyOS did not start. Check that the MongoDB service is running and review the minimized server window.'
} catch {
  Show-StudyOSError $_.Exception.Message
  exit 1
}
