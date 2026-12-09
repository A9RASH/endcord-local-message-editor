# LocalMessageEditor (Endcord)

Client-side message editor plugin for **Endcord** (Discord desktop client mod). Edit any user's message locally on your screen, keep edits across Discord restarts, and revert any edited message back to its original text anytime.

## Features

- **Edit any message client-side**: Right-click any message and choose **Edit Message (Local)** (only visible to you; never sent to Discord).
- **Persists across restarts**: Saved in `Endcord.Api.DataStore` (`LocalMessageEditor_overrides_v1`) and automatically reapplied on startup, channel switches, message history loads, and live `MESSAGE_UPDATE` events.
- **Instant revert back to normal**:
  - Right-click an edited message -> **Revert Local Edit**
  - Click the **`(local edit)`** tag next to the message -> **Revert to Normal**
  - Run `/localclear` in chat to revert all local edits at once
- **Slash commands**:
  - `/localedits` — lists active client-side edits locally
  - `/localclear` — reverts all client-side edits back to normal

## Installation (Windows / Endcord)

### Quick Install (PowerShell)

Clone or download this repository and run `install.ps1`:

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

This copies `LocalMessageEditor.js` into `%APPDATA%\endcord\userplugins\`, backs up `%APPDATA%\endcord\dist\preload.js` to `%APPDATA%\endcord\backups\preload.js.bak`, and enables the `userplugins` loader in `preload.js`. Restart Discord afterward.

### Manual Install

1. Create `%APPDATA%\endcord\userplugins\` and copy `LocalMessageEditor.js` into it.
2. Back up `%APPDATA%\endcord\dist\preload.js`.
3. In `%APPDATA%\endcord\dist\preload.js`, wrap `A.webFrame.executeJavaScript(r).catch(...)` to also load `.js` files from `path.join(__dirname, "..", "userplugins")` after `renderer.js` executes (see `install.ps1` for the exact patch).
4. Fully restart Discord.

> **Note:** If Endcord updates and overwrites `dist\preload.js`, re-run `install.ps1` to re-enable the `userplugins` loader. Your saved edits in IndexedDB remain intact.
