$protocolKey = "HKCU:\Software\Classes\comicviewer"

New-Item -Path $protocolKey -Force | Out-Null
Set-Item -Path $protocolKey -Value "URL:Comic Viewer Protocol"

New-ItemProperty `
    -Path $protocolKey `
    -Name "URL Protocol" `
    -Value "" `
    -PropertyType String `
    -Force | Out-Null

$commandKey = "$protocolKey\shell\open\command"

New-Item -Path $commandKey -Force | Out-Null

$exe = Join-Path $PSScriptRoot "ComicLibraryViewer.exe"

if (Test-Path $exe) {
    # 正式發布版：使用單一 EXE
    $command = '"{0}" "%1"' -f $exe
}
else {
    # 開發版：維持原本 Python 啟動方式
    $pythonw = (Get-Command pyw.exe -ErrorAction Stop).Source
    $script = Join-Path $PSScriptRoot "app\protocol_handler.py"
    $command = '"{0}" "{1}" "%1"' -f $pythonw, $script
}

Set-Item -Path $commandKey -Value $command

Write-Host "Comic Viewer protocol registered successfully!"
