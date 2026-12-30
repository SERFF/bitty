<p align="center">
  <img src="assets/icon.png" alt="Bitty" width="128" height="128">
</p>

<h1 align="center">Bitty</h1>

<p align="center">
  <strong>Quick Bitwarden vault search from your menu bar.</strong>
  <br>
  A lightweight macOS menu bar app that lets you instantly search, browse, and copy credentials from your Bitwarden vault — without ever leaving what you're doing.
</p>

<p align="center">
  <a href="#installation">Installation</a> •
  <a href="#features">Features</a> •
  <a href="#keyboard-shortcuts">Keyboard Shortcuts</a> •
  <a href="#prerequisites">Prerequisites</a> •
  <a href="#development">Development</a> •
  <a href="#security">Security</a> •
  <a href="#contributing">Contributing</a> •
  <a href="#license">License</a>
</p>

---

## Features

- ⚡ **Instant search** — Search logins, notes, and cards by name, username, or URL
- ⌨️ **Global hotkey** — Toggle Bitty from anywhere with `Ctrl + Space` (configurable)
- 📋 **Keyboard copy** — Copy usernames, passwords, notes, or card details, and open URLs, without touching the mouse
- 🔒 **Auto-lock** — Vault automatically locks after 5 minutes of inactivity (configurable)
- 🧹 **Clipboard clearing** — Copied secrets are wiped from your clipboard after 30 seconds (configurable)
- 🔐 **2FA login** — Full two-factor authentication flow during login
- ⏱️ **2FA codes** — See the live code in the list and copy it with `Ctrl + T`; add one by selecting its QR code on your screen
- 📎 **Attachments** — Save attachments to Downloads and add new ones
- 🔑 **Password generator** — Generate strong passwords with configurable options
- ➕ **Add and edit** — Create logins, with their 2FA code, and change them without leaving the app
- 🔄 **Vault sync** — Sync your vault on demand from the tray menu
- 🚀 **Launch at login** — Optionally start Bitty when you log in
- 🌗 **Light and dark theme** — Follows macOS, or pick one yourself
- 🏠 **Self-hosted servers** — Works with bitwarden.com, bitwarden.eu, and your own server
- 🪟 **Native feel** — Frameless, transparent window with macOS vibrancy

## Prerequisites

Bitty requires **macOS 13 (Ventura)** or later and the **Bitwarden CLI** (`bw`).

### Install the Bitwarden CLI

```bash
# Using Homebrew (recommended)
brew install bitwarden-cli

# Or download directly from
# https://bitwarden.com/help/cli/#download-and-install
```

Bitty looks for the CLI at `/opt/homebrew/bin/bw`. If you installed it elsewhere, see [Bitwarden CLI path](#bitwarden-cli-path).

> [!NOTE]
> You must have an existing Bitwarden account. Bitty authenticates through the official Bitwarden CLI — your master password is never stored by Bitty.

## Installation

There is no prebuilt download yet, so build Bitty from source. You need Node.js 22.12 or later (24 recommended).

```bash
# Clone the repository
git clone https://github.com/SERFF/bitty.git
cd bitty

# Install dependencies
npm install

# Run in development mode
npm start

# Build the macOS .dmg
npm run build
```

## Usage

1. **Launch Bitty** — the app icon appears in your menu bar
2. **Press `Ctrl + Space`** to open the search window
3. **Type to search** your vault entries
4. **Navigate** with the arrow keys and press `Enter` or `→` to open an entry
5. **Pick a field** with the arrow keys and press `Enter` to copy it, or `←` to go back
6. The window auto-dismisses after copying, and focus returns to your previous app

Without a connection to your server, Bitty opens with the items from the last sync and shows **Not synced** at the bottom.

### 2FA codes

Logins with an authenticator key show their live code in the list. Press `Ctrl + T` to copy it. After you copy a password from the detail view, the 2FA code is already selected the next time you open Bitty: press `Ctrl + Space`, then `Enter`.

To add a code to a login, press `Ctrl + T` on it. Bitty first looks at your clipboard for a setup key or a screenshot of a QR code. If there is none, drag a rectangle around the QR code on your screen. Bitty shows the new code; press `Enter` to save it or `Esc` to cancel.

Reading the QR code from the screen needs the macOS **Screen Recording** permission. Bitty asks for it the first time; reopen Bitty after you allow it. Without it, use the clipboard instead. To replace an existing code, press `Ctrl + E` on the login and then `Ctrl + T`. The new code is only saved when you press `Ctrl + S`; the old key is gone after that.

For a new login, press `Ctrl + T` in the form. The code is saved together with the login.

### Editing a login

Press `Ctrl + E` on a login to change its name, username, password, URL, or notes, and `Ctrl + S` to save. Bitty only sends the fields you changed, and stops if another device changed the same field. Bitwarden keeps the old password in the password history. If a login has more than one URL, you edit the first one.

### Deleting an item

Open the item, press `Cmd + ⌫` (or choose **Move to trash…** at the bottom), and confirm with `Enter`. The item goes to the trash of Bitwarden, where you can restore it. Bitty does not show the trash.

### Notes and cards

Secure notes and cards are in the same list as your logins. The number and security code of a card are masked; press `Space` to show one. After you copy the card number, the expiry date is selected the next time you open Bitty, and then the security code.

Identities and SSH keys are not shown. You can delete them, but create and edit logins only.

### Attachments

Attachments are listed in the detail view. `Enter` saves one to your Downloads folder and shows it in Finder; **Add attachment…** uploads a file.

> [!NOTE]
> Adding attachments needs Bitwarden Premium or a self-hosted server that offers it, such as Vaultwarden. Bitty calculates 2FA codes itself, so those work with any plan.

### Authentication

On first launch (or after your session expires), Bitty will prompt you to log in:

| Status | What to do |
|---|---|
| **Unauthenticated** | Enter your email and master password |
| **Locked** | Enter your master password to unlock |
| **2FA required** | Enter your verification code when prompted, or press `Esc` to go back |

## Keyboard Shortcuts

### Global

| Shortcut | Action |
|---|---|
| `Ctrl + Space` | Toggle Bitty window (change it in Settings) |

### Search View

| Shortcut | Action |
|---|---|
| `↑` `↓` | Navigate results |
| `Enter` / `→` | View item details |
| `Ctrl + T` | Copy the 2FA code, or add one |
| `Ctrl + E` | Edit the login |
| `Ctrl + N` | Create new login |
| `Cmd + ,` | Open Settings |
| `Esc` | Close window |

### Detail View

| Shortcut | Action |
|---|---|
| `↑` `↓` | Navigate fields |
| `Enter` | Copy the field, open the URL, or save the attachment |
| `Ctrl + T` | Copy the 2FA code, or add one |
| `Ctrl + E` | Edit the login |
| `Cmd + ⌫` | Move the item to the trash |
| `Space` | Show or hide the password, card number, or security code |
| `←` / `Esc` | Back to list |

### New and Edit Login View

| Shortcut | Action |
|---|---|
| `Ctrl + S` | Save item |
| `Ctrl + G` | Generate password |
| `Ctrl + T` | Add or replace the 2FA code |
| `Tab` | Next field |
| `Esc` | Cancel |

### Tray Menu

Click the menu bar icon for additional options:

- **Show** — Open the search window
- **Sync Vault** — Pull latest changes from Bitwarden (the vault must be unlocked)
- **Settings…** — Open Settings (the vault must be unlocked)
- **Lock Vault** — Immediately lock the vault
- **Quit** — Exit Bitty

## Settings

Open Settings with `Cmd + ,` or from the tray menu.

| Section | Options |
|---|---|
| **Security** | Auto-lock timeout, clipboard clearing, lock on close, lock on screen lock |
| **General** | Global shortcut, launch at login, show in Dock |
| **Appearance** | Theme, window position, results per page |
| **Password Generator** | Default length and character sets |
| **Bitwarden CLI** | CLI path, server URL |

### Bitwarden CLI path

If `bw` is not at `/opt/homebrew/bin/bw`, set the path under **Settings → Bitwarden CLI → CLI path**. Settings only opens while the vault is unlocked, so if Bitty can't find `bw` on first launch, create `~/Library/Application Support/bitty/settings.json` instead and restart Bitty:

```json
{ "bwPath": "/your/custom/path/to/bw" }
```

### Server URL

Leave this empty to use the server that the CLI is configured for, which is bitwarden.com by default. For the EU region use `https://vault.bitwarden.eu`; for a self-hosted server enter its full `https://` address. Press `Enter` to apply it; changing the server signs you out. To sign in to another server on first launch, run `bw config server <url>` before you start Bitty.

## Security

Bitty is designed with security in mind:

- **No plaintext credentials on disk** — Bitty never writes your master password or session key to disk; both are only held in memory.
- **Encrypted cache** — To open quickly, Bitty stores your logins, notes, and cards, including the keys for 2FA codes, in `~/Library/Application Support/bitty/vault-cache.json`, encrypted with AES-256-GCM. The key is derived from your master password with scrypt.
- **Password hash** — A salted scrypt hash of your master password is stored in `password-hash.json` in the same folder, so Bitty can check it before the CLI responds. Anyone who can read these files can try to guess your master password offline, so use a strong one.
- **2FA keys** — The keys stay in the main process; the window only receives the current code. Attachments you save are written to Downloads without encryption.
- **Auto-lock** — The vault locks automatically after 5 minutes of inactivity by default.
- **Clipboard clearing** — Copied credentials are cleared from the clipboard after 30 seconds by default.
- **Context isolation** — The renderer process runs with `contextIsolation: true` and `nodeIntegration: false`, communicating with the main process only through a restricted IPC bridge.
- **Content Security Policy** — Strict CSP prevents loading of external scripts, styles, or images.
- **Input validation** — All IPC handlers validate input types and restrict copy fields to an explicit allowlist.
- **Official CLI** — All vault operations go through the official Bitwarden CLI, so you benefit from Bitwarden's own encryption and security model.

## Tech Stack

| Layer | Technology |
|---|---|
| Framework | [Electron](https://www.electronjs.org/) |
| Vault Backend | [Bitwarden CLI](https://bitwarden.com/help/cli/) |
| QR codes | [jsQR](https://github.com/cozmo/jsQR) |
| Auto Launch | [auto-launch](https://github.com/Teamwork/node-auto-launch) |
| Build | [electron-builder](https://www.electron.build/) |

## Project Structure

```
bitty/
├── .github/                 # CI and Dependabot
├── assets/
│   ├── icon.icns            # macOS app icon
│   ├── icon.png             # Source icon
│   ├── iconTemplate.png     # Menu bar tray icon
│   └── iconTemplate@2x.png # Menu bar tray icon (Retina)
├── src/
│   ├── main.js              # Electron main process
│   ├── bitwarden.js         # Bitwarden CLI wrapper
│   ├── preload.js           # Context bridge (IPC API)
│   ├── totp.js              # 2FA code generation
│   ├── totpScan.js          # Reads 2FA keys from the clipboard or screen
│   ├── settings.js          # Persistent settings with schema validation
│   ├── vaultCache.js        # Encrypted vault cache (AES-256-GCM)
│   └── renderer/
│       ├── index.html       # App markup
│       ├── styles.css       # Styling
│       └── app.js           # Renderer logic
├── tests/
│   ├── bitwarden.test.mjs   # Bitwarden module tests
│   ├── settings.test.mjs    # Settings validation tests
│   ├── totp.test.mjs        # 2FA code tests
│   ├── totpScan.test.mjs    # QR code scan tests
│   ├── vaultCache.test.mjs  # Vault cache encryption tests
│   └── e2e/                 # Tests that run the real app with a fake bw
├── vitest.config.mjs
├── package.json
└── README.md
```

## Development

### Running locally

```bash
npm install
npm start
```

The app will launch and appear in your menu bar. Press `Ctrl + Space` to open the search window.

### Running the tests

```bash
npm test
```

The end-to-end tests start the real app with a fake `bw` and an empty profile, so they never touch your own vault:

```bash
npm run test:e2e
```

Bitty opens on your screen while they run.

### Building for distribution

```bash
npm run build
```

This creates a `.dmg` file in the `dist/` directory.

## Contributing

Contributions are welcome! Here's how to get started:

1. **Fork** the repository
2. **Create a branch** for your feature or fix:
   ```bash
   git checkout -b feature/my-awesome-feature
   ```
3. **Make your changes** and test them locally with `npm test` and `npm start`
4. **Commit** with a clear, descriptive message
5. **Open a Pull Request** against `main`

### Ideas for contributions

- Windows / Linux support
- Folder-based browsing
- Browser extension integration

## License

This project is licensed under the **MIT License** — see the [LICENSE](LICENSE) file for details.

---

<p align="center">
  Made with ❤️ by <a href="https://serff-webdevelopment.nl">Serff Webdevelopment</a>
</p>
