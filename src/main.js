const { app, BrowserWindow, clipboard, dialog, globalShortcut, ipcMain, Tray, Menu, nativeImage, nativeTheme, screen, powerMonitor, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const AutoLaunch = require('auto-launch');
const bitwarden = require('./bitwarden');
const settings = require('./settings');
const vaultCache = require('./vaultCache');
const totpScan = require('./totpScan');

const ALLOWED_COPY_FIELDS = new Set([
    'username', 'password', 'totp', 'uri', 'notes', 'cardholder', 'number', 'expiry', 'code',
]);

const autoLauncher = new AutoLaunch({
    name: 'Bitty',
    mac: {
        useLaunchAgent: true,
    },
});

let mainWindow = null;
let tray = null;
let previousApp = null;
let autoLockTimer = null;

function savePreviousApp() {
    return new Promise((resolve) => {
        execFile(
            'osascript',
            ['-e', 'tell application "System Events" to get name of first application process whose frontmost is true'],
            (error, stdout) => {
                if (!error && stdout.trim()) {
                    previousApp = stdout.trim();
                }
                resolve();
            }
        );
    });
}

function restorePreviousApp() {
    if (!previousApp) return;

    const sanitized = previousApp.replace(/[^a-zA-Z0-9 ._-]/g, '');
    execFile(
        'osascript',
        ['-e', `tell application "${sanitized}" to activate`]
    );
    previousApp = null;
}

let forceQuit = false;
let pickerOpen = false;

function getWindowPosition(windowWidth, windowHeight) {
    const { width: screenWidth } = screen.getPrimaryDisplay().workAreaSize;
    const position = settings.get('windowPosition');
    const y = 100;

    switch (position) {
        case 'left':
            return { x: 20, y };
        case 'right':
            return { x: screenWidth - windowWidth - 20, y };
        case 'cursor': {
            const cursor = screen.getCursorScreenPoint();
            const x = Math.max(0, Math.min(cursor.x - Math.round(windowWidth / 2), screenWidth - windowWidth));
            return { x, y };
        }
        default:
            return { x: Math.round((screenWidth - windowWidth) / 2), y };
    }
}

function createWindow() {
    const windowWidth = 700;
    const windowHeight = 450;
    const { x, y } = getWindowPosition(windowWidth, windowHeight);

    mainWindow = new BrowserWindow({
        width: windowWidth,
        height: windowHeight,
        x,
        y,
        frame: false,
        show: false,
        resizable: false,
        movable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        alwaysOnTop: true,
        skipTaskbar: true,
        transparent: true,
        vibrancy: 'under-window',
        visualEffectState: 'active',
        roundedCorners: true,
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            nodeIntegration: false,
            contextIsolation: true,
        },
    });

    mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

    mainWindow.on('close', (e) => {
        if (!forceQuit) {
            e.preventDefault();
            hideWindow();
        }
    });

    mainWindow.on('hide', () => {
        mainWindow.webContents.send('window:hide');
    });

    mainWindow.on('blur', () => {
        hideWindow();
    });
}

function getAutoLockMs() {
    const minutes = settings.get('autoLockMinutes');
    return minutes > 0 ? minutes * 60 * 1000 : 0;
}

function resetAutoLockTimer() {
    if (autoLockTimer) clearTimeout(autoLockTimer);

    const ms = getAutoLockMs();
    if (ms <= 0) return;

    autoLockTimer = setTimeout(lockVault, ms);
}

async function lockVault() {
    if (autoLockTimer) clearTimeout(autoLockTimer);

    const locking = bitwarden.lock();
    mainWindow?.webContents.send('vault:locked');

    try {
        await locking;
    } catch (error) {
        // Bitty itself is locked already; only the CLI call failed.
        console.error('[Bitty] Locking the CLI failed:', error.message);
    }
}

async function showWindow() {
    if (!mainWindow) return;

    resetAutoLockTimer();
    await savePreviousApp();

    const [width, height] = mainWindow.getSize();
    const { x, y } = getWindowPosition(width, height);
    mainWindow.setPosition(x, y);

    mainWindow.setAlwaysOnTop(true, 'floating');
    mainWindow.show();
    mainWindow.focus();

    execFile(
        'osascript',
        ['-e', `tell application "System Events" to set frontmost of every process whose unix id is ${process.pid} to true`]
    );

    mainWindow.webContents.send('window:show');

    setTimeout(() => {
        mainWindow?.setAlwaysOnTop(true, 'normal');
    }, 150);
}

function hideWindow() {
    if (!mainWindow || pickerOpen || !mainWindow.isVisible()) return;
    mainWindow.hide();

    if (settings.get('lockOnClose')) {
        lockVault();
    }
}

// For pickers that need the screen: hides Bitty without locking the vault or
// losing the item that is open.
async function withWindowHidden(action) {
    pickerOpen = true;
    mainWindow.hide();
    try {
        return await action();
    } finally {
        pickerOpen = false;
        resetAutoLockTimer();
        mainWindow.show();
        mainWindow.focus();
    }
}

function getFreePath(dir, fileName) {
    const safeName = path.basename(fileName || '').replace(/[\0-\x1f:]/g, '_').replace(/^\.+/, '') || 'attachment';
    const { name, ext } = path.parse(safeName);

    let candidate = path.join(dir, safeName);
    for (let i = 1; fs.existsSync(candidate); i++) {
        candidate = path.join(dir, `${name} (${i})${ext}`);
    }
    return candidate;
}

function dismissAndRestore() {
    hideWindow();
    restorePreviousApp();
}

async function createTray() {
    const iconPath = path.join(__dirname, '..', 'assets', 'iconTemplate.png');
    const icon = nativeImage.createFromPath(iconPath);
    icon.setTemplateImage(true);

    tray = new Tray(icon);
    tray.setToolTip('Bitty');

    await updateTrayMenu();
}

async function updateTrayMenu() {
    const shortcut = settings.get('globalShortcut');
    const shortcutDisplay = shortcut.replace('Control', 'Ctrl').replace('+', '+');

    const contextMenu = Menu.buildFromTemplate([
        {
            label: `Show (${shortcutDisplay})`,
            click: () => showWindow(),
        },
        {
            label: 'Sync Vault',
            click: () => {
                if (bitwarden.isUnlocked()) backgroundSync();
            },
        },
        { type: 'separator' },
        {
            label: 'Settings…',
            click: () => openSettings(),
        },
        { type: 'separator' },
        {
            label: 'Lock Vault',
            click: () => lockVault(),
        },
        { type: 'separator' },
        {
            label: 'Quit',
            click: () => app.quit(),
        },
    ]);

    tray.setContextMenu(contextMenu);
}

function registerShortcut(shortcut) {
    globalShortcut.unregisterAll();

    try {
        return globalShortcut.register(shortcut, async () => {
            if (mainWindow?.isVisible()) {
                dismissAndRestore();
            } else {
                await showWindow();
            }
        });
    } catch (error) {
        // Electron throws on a key it does not know.
        console.error('[Bitty] Invalid shortcut:', error.message);
        return false;
    }
}

async function openSettings() {
    if (!mainWindow) return;
    await showWindow();

    if (!bitwarden.isUnlocked()) return;

    mainWindow.webContents.send('window:openSettings');
}

let backgroundBusy = false;
// The vault opens from the cache before the CLI is unlocked. Changes wait for this.
let backgroundTask = Promise.resolve();

function runInBackground(action) {
    backgroundBusy = true;

    const task = action().finally(() => {
        // Locking and unlocking again can start a new task before this one ends.
        if (backgroundTask === task) backgroundBusy = false;
    });
    backgroundTask = task;
}

let changeTask = Promise.resolve();

// A sync that runs next to a change could bring the old version of the item back.
function changeVault(action) {
    const task = backgroundTask.then(action);
    changeTask = task.catch(() => { });
    return task;
}

// Without a connection the vault stays open with the items that are there.
async function syncAndRefresh() {
    try {
        await changeTask;
        await bitwarden.sync();
        await bitwarden.refreshItems();
        console.log('[Bitty] Background sync complete');
        mainWindow?.webContents.send('vault:syncComplete');
    } catch (error) {
        if (!bitwarden.isUnlocked()) return;
        console.error('[Bitty] Background sync failed:', error.message);
        mainWindow?.webContents.send('vault:syncFailed');
    }
}

function backgroundSync() {
    if (backgroundBusy) return;
    runInBackground(syncAndRefresh);
}

function backgroundUnlockAndSync(password) {
    runInBackground(async () => {
        try {
            console.log('[Bitty] Background unlock starting...');
            await bitwarden.unlock(password);
            console.log('[Bitty] Background unlock successful, syncing...');
        } catch (error) {
            // Locked on purpose, and maybe already opened again.
            if (error instanceof bitwarden.VaultLockedError) return;

            console.error('[Bitty] Background unlock failed:', error.message);
            bitwarden.closeVault();
            vaultCache.clearPasswordHash();
            mainWindow?.webContents.send('vault:unlockFailed');
            return;
        }

        await syncAndRefresh();
    });
}

function registerIpcHandlers() {
    ipcMain.handle('vault:search', async (_event, query) => {
        try {
            if (typeof query !== 'string') return { success: false, error: 'Invalid query' };
            resetAutoLockTimer();
            const items = bitwarden.searchItems(query).map(bitwarden.toPublicItem);
            return { success: true, items };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('vault:item', async (_event, id) => {
        try {
            if (typeof id !== 'string') return { success: false, error: 'Invalid id' };
            resetAutoLockTimer();
            const item = bitwarden.toPublicItem(bitwarden.getItemById(id));
            return { success: true, item };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('vault:copy', async (_event, id, field) => {
        try {
            if (typeof id !== 'string') return { success: false, error: 'Invalid id' };
            if (!ALLOWED_COPY_FIELDS.has(field)) return { success: false, error: 'Invalid field' };
            resetAutoLockTimer();
            const copied = await bitwarden.copyField(id, field);
            if (copied) {
                dismissAndRestore();
            }
            return { success: copied };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // Runs every few seconds while a code is on screen, so it must not count as
    // activity for the auto-lock.
    ipcMain.handle('vault:totp', (_event, id) => {
        if (typeof id !== 'string') return { success: false, error: 'Invalid id' };
        const pending = bitwarden.getPendingTotp(id);
        const totp = pending || bitwarden.getTotp(id);
        return totp ? { success: true, ...totp } : { success: false };
    });

    ipcMain.handle('vault:scanTotp', async (_event, id, skipClipboard) => {
        try {
            if (typeof id !== 'string') return { success: false, error: 'Invalid id' };
            resetAutoLockTimer();
            let secret = skipClipboard === true ? null : await totpScan.readClipboard();
            const fromClipboard = Boolean(secret);

            if (!secret) {
                totpScan.requireScreenAccess();
                secret = await withWindowHidden(() => totpScan.readScreen());
            }
            return { success: true, fromClipboard, ...bitwarden.previewTotp(id, secret) };
        } catch (error) {
            console.error('[Bitty] Adding a 2FA code failed:', error.message);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('vault:saveTotp', async (_event, id, clearClipboard) => {
        try {
            if (typeof id !== 'string') return { success: false, error: 'Invalid id' };
            resetAutoLockTimer();
            await changeVault(() => bitwarden.savePendingTotp(id));
            if (clearClipboard === true) clipboard.clear();
            return { success: true };
        } catch (error) {
            console.error('[Bitty] Saving the 2FA code failed:', error.message);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('vault:cancelTotp', () => {
        bitwarden.cancelTotp();
    });

    ipcMain.handle('vault:downloadAttachment', async (_event, id, attachmentId) => {
        try {
            const attachment = bitwarden.getItemById(id)?.attachments?.find((a) => a.id === attachmentId);
            if (!attachment) return { success: false, error: 'Attachment not found' };
            resetAutoLockTimer();
            await backgroundTask;

            const target = getFreePath(app.getPath('downloads'), attachment.fileName);
            await bitwarden.downloadAttachment(id, attachmentId, target);
            shell.showItemInFolder(target);
            return { success: true, fileName: path.basename(target) };
        } catch (error) {
            console.error('[Bitty] Attachment download failed:', error.message);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('vault:addAttachment', async (_event, id) => {
        try {
            if (typeof id !== 'string') return { success: false, error: 'Invalid id' };
            resetAutoLockTimer();

            const { canceled, filePaths } = await withWindowHidden(() => {
                app.focus({ steal: true });
                return dialog.showOpenDialog({ buttonLabel: 'Attach', properties: ['openFile'] });
            });
            if (canceled || filePaths.length === 0) return { success: false, cancelled: true };

            await changeVault(() => bitwarden.addAttachment(id, filePaths[0]));
            return { success: true, fileName: path.basename(filePaths[0]) };
        } catch (error) {
            console.error('[Bitty] Adding the attachment failed:', error.message);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('vault:isUnlocked', () => {
        return { unlocked: bitwarden.isUnlocked() };
    });

    ipcMain.handle('vault:status', async () => {
        try {
            const status = await bitwarden.getStatus();
            return { success: true, status, unlocked: bitwarden.isUnlocked() };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('vault:unlock', async (_event, password) => {
        try {
            if (typeof password !== 'string') return { success: false, error: 'Invalid password' };
            console.log('[Bitty] Unlocking vault...');

            const passwordMatches = vaultCache.verifyPassword(password);
            vaultCache.setEncryptionKey(password);
            const hadCache = bitwarden.loadCachedItems(password);

            if (passwordMatches && hadCache) {
                console.log('[Bitty] Password verified locally, showing cached vault...');
                resetAutoLockTimer();
                backgroundUnlockAndSync(password);
                return { success: true, fromCache: true };
            }

            await bitwarden.unlock(password);
            console.log('[Bitty] Unlock successful');
            resetAutoLockTimer();
            vaultCache.savePasswordHash(password);

            if (hadCache) {
                console.log('[Bitty] Loaded vault from cache, syncing in background...');
                backgroundSync();
                return { success: true, fromCache: true };
            }

            console.log('[Bitty] No cache found, loading items...');
            await bitwarden.listItems();
            console.log('[Bitty] Items loaded');
            return { success: true };
        } catch (error) {
            console.error('[Bitty] Unlock failed:', error.message);
            // The cache may be open already, for example with an old password.
            if (!(error instanceof bitwarden.VaultLockedError)) bitwarden.closeVault();
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('vault:login', async (_event, email, password) => {
        try {
            if (typeof email !== 'string' || typeof password !== 'string') return { success: false, error: 'Invalid credentials' };
            console.log('[Bitty] Logging in...');
            const result = await bitwarden.login(email, password);

            if (result.needsCode) {
                console.log('[Bitty] Verification code required');
                return { success: false, needsCode: true };
            }

            resetAutoLockTimer();
            vaultCache.setEncryptionKey(password);
            vaultCache.savePasswordHash(password);

            const hadCache = bitwarden.loadCachedItems(password);

            if (hadCache) {
                console.log('[Bitty] Loaded vault from cache, syncing in background...');
                backgroundSync();
                return { success: true, fromCache: true };
            }

            console.log('[Bitty] No cache found, loading items...');
            await bitwarden.listItems();
            console.log('[Bitty] Items loaded');
            return { success: true };
        } catch (error) {
            console.error('[Bitty] Login failed:', error.message);
            vaultCache.clearEncryptionKey();
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('vault:submitCode', async (_event, code, password) => {
        try {
            if (typeof code !== 'string') return { success: false, error: 'Invalid code' };
            console.log('[Bitty] Submitting verification code...');
            await bitwarden.submitCode(code);
            console.log('[Bitty] Verification successful');
            resetAutoLockTimer();

            if (typeof password === 'string' && password) {
                vaultCache.setEncryptionKey(password);
                vaultCache.savePasswordHash(password);
            }

            const hadCache = bitwarden.loadCachedItems(password);

            if (hadCache) {
                console.log('[Bitty] Loaded vault from cache, syncing in background...');
                backgroundSync();
                return { success: true, fromCache: true };
            }

            console.log('[Bitty] No cache found, loading items...');
            await bitwarden.listItems();
            console.log('[Bitty] Items loaded');
            return { success: true };
        } catch (error) {
            console.error('[Bitty] Code submission failed:', error.message);
            vaultCache.clearEncryptionKey();
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('vault:lock', async () => {
        try {
            await lockVault();
            return { success: true };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('vault:sync', async () => {
        try {
            resetAutoLockTimer();
            await bitwarden.sync();
            await bitwarden.refreshItems();
            return { success: true };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('vault:create', async (_event, data) => {
        try {
            if (!data || typeof data.name !== 'string') return { success: false, error: 'Invalid item data' };
            resetAutoLockTimer();
            console.log('[Bitty] Creating item...');
            await changeVault(() => bitwarden.createItem(data));
            if (data.withTotp === true && data.clearClipboard === true) clipboard.clear();
            console.log('[Bitty] Item created');
            return { success: true };
        } catch (error) {
            console.error('[Bitty] Create failed:', error.message);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('vault:update', async (_event, id, changes, totpOptions) => {
        try {
            if (typeof id !== 'string' || !changes || typeof changes !== 'object') return { success: false, error: 'Invalid item data' };
            resetAutoLockTimer();
            const withTotp = totpOptions?.withTotp === true;
            await changeVault(() => bitwarden.updateLogin(id, changes, withTotp));
            if (withTotp && totpOptions.clearClipboard === true) clipboard.clear();
            return { success: true };
        } catch (error) {
            console.error('[Bitty] Saving the changes failed:', error.message);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('vault:delete', async (_event, id) => {
        try {
            if (typeof id !== 'string') return { success: false, error: 'Invalid id' };
            resetAutoLockTimer();
            await changeVault(() => bitwarden.deleteItem(id));
            return { success: true };
        } catch (error) {
            console.error('[Bitty] Deleting the item failed:', error.message);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('vault:generatePassword', async (_event, options) => {
        try {
            const password = await bitwarden.generatePassword(options);
            return { success: true, password };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('shell:openUrl', async (_event, url) => {
        if (typeof url !== 'string') return { success: false, error: 'Invalid URL' };
        if (!url.startsWith('http://') && !url.startsWith('https://')) return { success: false, error: 'Invalid URL protocol' };
        await shell.openExternal(url);
        dismissAndRestore();
        return { success: true };
    });

    ipcMain.handle('window:dismiss', () => {
        dismissAndRestore();
    });

    ipcMain.handle('settings:get', () => {
        return settings.getAll();
    });

    ipcMain.handle('settings:save', async (_event, newSettings) => {
        const previous = settings.getAll();
        const serverUrlValid = settings.isValidValue('serverUrl', newSettings?.serverUrl);
        let saved = settings.save(
            serverUrlValid ? newSettings : { ...newSettings, serverUrl: previous.serverUrl }
        );

        nativeTheme.themeSource = saved.theme;

        if (previous.globalShortcut !== saved.globalShortcut) {
            if (!registerShortcut(saved.globalShortcut)) {
                registerShortcut(previous.globalShortcut);
                saved = settings.save({ ...saved, globalShortcut: previous.globalShortcut });
            }
        }

        if (previous.autoLockMinutes !== saved.autoLockMinutes) {
            resetAutoLockTimer();
        }

        if (previous.launchAtLogin !== saved.launchAtLogin) {
            if (saved.launchAtLogin) {
                await autoLauncher.enable();
            } else {
                await autoLauncher.disable();
            }
        }

        if (previous.showInDock !== saved.showInDock) {
            if (saved.showInDock) {
                app.dock?.show();
            } else {
                app.dock?.hide();
            }
        }

        await updateTrayMenu();

        if (previous.serverUrl !== saved.serverUrl) {
            try {
                await bitwarden.changeServer(saved.serverUrl);
            } catch (error) {
                console.error('[Bitty] Changing the server failed:', error.message);
            }
            mainWindow?.webContents.send('window:show');
        }

        return saved;
    });
}

app.dock?.hide();

app.whenReady().then(() => {
    // Never visible, but macOS only handles Cmd+C, Cmd+V and Cmd+A in text
    // fields when an Edit menu has those shortcuts.
    Menu.setApplicationMenu(Menu.buildFromTemplate([
        { label: 'Bitty', submenu: [{ role: 'about' }] },
        { role: 'editMenu' },
    ]));
    nativeTheme.themeSource = settings.get('theme');
    createWindow();
    createTray();
    registerIpcHandlers();
    if (!registerShortcut(settings.get('globalShortcut'))) {
        registerShortcut(settings.getDefaults().globalShortcut);
    }

    powerMonitor.on('lock-screen', () => {
        if (settings.get('lockOnScreenLock')) lockVault();
    });
});

app.on('before-quit', () => {
    forceQuit = true;
});

app.on('will-quit', () => {
    globalShortcut.unregisterAll();
});

app.on('window-all-closed', (e) => {
    e.preventDefault();
});

app.on('activate', (e) => {
    e.preventDefault();
});
