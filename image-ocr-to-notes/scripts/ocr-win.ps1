param([Parameter(Mandatory=$true)][string]$Path)
<#
  单张图片 OCR，走 Windows 自带的 Media.Ocr（离线，不联网）。
  必须用 Windows PowerShell 5.1 跑（powershell.exe），PowerShell 7 没有 WinRT 投影。
  输出：识别到的文字，按行拼接；失败时退出码 2 并往 stderr 写原因。
#>
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder,Windows.Foundation,ContentType=WindowsRuntime]
$null = [Windows.Storage.StorageFile,Windows.Foundation,ContentType=WindowsRuntime]

$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]
function Await($op, $type) { $asTask.MakeGenericMethod($type).Invoke($null, @($op)).Result }

[Console]::OutputEncoding = [Text.Encoding]::UTF8

if (-not (Test-Path -LiteralPath $Path)) { [Console]::Error.WriteLine("图片不存在: $Path"); exit 2 }

$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if (-not $engine) { [Console]::Error.WriteLine('NO_ENGINE: 系统没有可用的 OCR 语言包'); exit 2 }

$file    = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($Path)) ([Windows.Storage.StorageFile])
$stream  = Await ($file.OpenAsync(0)) ([Windows.Storage.Streams.IRandomAccessStream])
$decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$bitmap  = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
$res     = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])

$lines = foreach ($line in $res.Lines) {
  (($line.Words | ForEach-Object { $_.Text }) -join '')
}
$lines -join "`n"
