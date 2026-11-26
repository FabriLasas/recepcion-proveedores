# Arma el APK de "Recepcion de Proveedores":
# 1) build de produccion de Angular, 2) sync de Capacitor, 3) compilar con Gradle.
# El .apk final queda en la raiz del proyecto como RecepcionProveedores.apk.
#
# Necesita JAVA_HOME y ANDROID_HOME. Si no estan definidos, usa las rutas que deja
# Android Studio por defecto en Windows. Para las notificaciones push hace falta
# app\android\app\google-services.json del proyecto de Firebase (no se sube al repo).

$ErrorActionPreference = "Stop"

if (-not $env:JAVA_HOME) { $env:JAVA_HOME = "$env:LOCALAPPDATA\Programs\Android Studio\jbr" }
if (-not $env:ANDROID_HOME) { $env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk" }
$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME

$root = $PSScriptRoot

# Los comandos externos (npx, gradlew) no cortan el script solos si fallan:
# sin esto, un build roto igual copiaria el APK viejo como si fuera el nuevo.
function Exigir([string]$paso) {
  if ($LASTEXITCODE -ne 0) { throw "Fallo: $paso (codigo $LASTEXITCODE). No se genero el APK." }
}

Set-Location "$root\app"

Write-Host "== 1/3 Build Angular (produccion) ==" -ForegroundColor Cyan
npx ng build --configuration production
Exigir "build de Angular"

Write-Host "== 2/3 Sync Capacitor -> Android ==" -ForegroundColor Cyan
npx cap sync android
Exigir "sync de Capacitor"

Write-Host "== 3/3 Compilar APK con Gradle ==" -ForegroundColor Cyan
Set-Location "$root\app\android"
& ".\gradlew.bat" assembleDebug
Exigir "compilacion con Gradle"

$apk = "$root\app\android\app\build\outputs\apk\debug\app-debug.apk"
Copy-Item $apk "$root\RecepcionProveedores.apk" -Force

Set-Location $root
Write-Host "`nListo: $root\RecepcionProveedores.apk" -ForegroundColor Green
