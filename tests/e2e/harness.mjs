import fs from 'fs';
import os from 'os';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import { _electron } from 'playwright-core';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));

const login = (id, name) => ({
    id, type: 1, name, notes: null,
    login: { username: 'user', password: `secret-${id}`, totp: null, uris: [{ uri: `https://${name.toLowerCase()}.test` }] },
});

// Starts Bitty with a fake `bw` and an empty profile. Never uses the real vault.
// One at a time: Bitty hides when another window takes the focus.
export async function startBitty({ settings = {}, flags = [], items = [] } = {}) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bitty-e2e-'));
    const vaultDir = path.join(root, 'vault');
    const profile = path.join(root, 'profile');
    fs.mkdirSync(vaultDir);
    fs.mkdirSync(profile);

    const flag = (name) => fs.writeFileSync(path.join(vaultDir, name), '');
    const unflag = (name) => fs.rmSync(path.join(vaultDir, name), { force: true });
    const itemsFile = path.join(vaultDir, 'items.json');
    fs.writeFileSync(itemsFile, JSON.stringify([login('1', 'Gmail'), login('2', 'GitHub'), ...items]));
    fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify({ bwPath: path.join(here, 'fake-bw.cjs'), ...settings }));
    flags.forEach(flag);

    const app = await _electron.launch({
        executablePath: require('electron'),
        args: ['--no-sandbox', `--user-data-dir=${profile}`, path.join(here, '..', '..')],
        env: { ...process.env, FAKE_BW_DIR: vaultDir },
    });
    const page = await app.firstWindow();
    page.setDefaultTimeout(5000);
    // The email or password field appears once `bw status` has answered.
    await page.waitForFunction(() => ['email-input', 'password-input'].some((id) => document.getElementById(id).style.display === ''));

    const bitty = {
        app,
        page,
        flag,
        unflag,
        profile,
        calls: () => fs.readFileSync(path.join(vaultDir, 'calls.log'), 'utf-8').trim().split('\n'),
        items: () => JSON.parse(fs.readFileSync(itemsFile, 'utf-8')),
        setItems: (list) => fs.writeFileSync(itemsFile, JSON.stringify(list)),
        // What the global shortcut does, without the parts that need macOS.
        async show() {
            await app.evaluate(({ BrowserWindow }) => {
                const [window] = BrowserWindow.getAllWindows();
                window.show();
                window.focus();
                window.webContents.send('window:show');
            });
            // The window picks the focused field 50 ms after it opens.
            await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 200)));
        },
        hide: () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close()),
        lock: () => page.evaluate(() => window.bitty.lock()),
        isUnlocked: () => page.evaluate(async () => (await window.bitty.isUnlocked()).unlocked),
        async unlock() {
            await page.fill('#password-input', 'pw');
            await page.press('#password-input', 'Enter');
            await page.waitForSelector('#search-view:not(.hidden)');
        },
        async waitForStatus(text) {
            await page.waitForFunction((t) => document.getElementById('status-indicator').textContent.trim() === t, text);
        },
        // Opens the vault once, so the next unlock comes from the cache.
        async fillCache() {
            await bitty.unlock();
            await page.waitForSelector('.result-item');
            await bitty.lock();
            await bitty.show();
            await page.waitForSelector('#unlock-view:not(.hidden)');
        },
        async stop() {
            unflag('hold-unlock');
            await app.evaluate(({ app: electronApp }) => electronApp.exit(0)).catch(() => { });
            await app.close().catch(() => { });
            fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
        },
    };

    await bitty.show();
    return bitty;
}
