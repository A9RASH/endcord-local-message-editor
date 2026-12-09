# local_message_editor/install.ps1
$ErrorActionPreference = "Stop"

$endcordDir = Join-Path $env:APPDATA "endcord"
$distDir = Join-Path $endcordDir "dist"
$preloadPath = Join-Path $distDir "preload.js"
$backupsDir = Join-Path $endcordDir "backups"
$backupPath = Join-Path $backupsDir "preload.js.bak"
$userpluginsDir = Join-Path $endcordDir "userplugins"
$pluginSrc = Join-Path $PSScriptRoot "LocalMessageEditor.js"
$pluginDst = Join-Path $userpluginsDir "LocalMessageEditor.js"

if (!(Test-Path $preloadPath)) {
    throw "Could not find Endcord preload.js at $preloadPath. Make sure Endcord is installed."
}
if (!(Test-Path $pluginSrc)) {
    throw "Could not find LocalMessageEditor.js next to install.ps1."
}

New-Item -ItemType Directory -Force -Path $userpluginsDir | Out-Null
New-Item -ItemType Directory -Force -Path $backupsDir | Out-Null

Copy-Item -Force $pluginSrc $pluginDst
Write-Host "Copied plugin to $pluginDst"

if (!(Test-Path $backupPath)) {
    Copy-Item $preloadPath $backupPath
    Write-Host "Backed up preload.js to $backupPath"
}

$raw = [System.IO.File]::ReadAllText($preloadPath)
$needle = 'A.webFrame.executeJavaScript(r).catch(n=>{throw oe(t),n})'
$replacement = 'A.webFrame.executeJavaScript(r).then(()=>{try{let u=(0,le.join)(__dirname,"..","userplugins");if(c.existsSync(u)){for(let f of c.readdirSync(u).sort()){if(f.endsWith(".js")){let s=c.readFileSync((0,le.join)(u,f),"utf-8");A.webFrame.executeJavaScript(s+"\n//# sourceURL=file:///EndcordUserPlugin/"+f).catch(err=>console.error("[EndcordUserPlugin]",f,err))}}}}catch(err){console.error("[EndcordUserPlugin]",err)}}).catch(n=>{throw oe(t),n})'

if ($raw.Contains('EndcordUserPlugin')) {
    Write-Host "preload.js userplugins loader is already enabled."
} elseif ($raw.Contains($needle)) {
    [System.IO.File]::WriteAllText($preloadPath, $raw.Replace($needle, $replacement), [System.Text.UTF8Encoding]::new($false))
    Write-Host "Enabled userplugins loader in $preloadPath"
} else {
    throw "Unexpected preload.js format; could not patch automatically."
}

Write-Host "Done! Restart Discord to load LocalMessageEditor."
