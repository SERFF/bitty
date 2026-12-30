import { describe, it, expect, afterEach } from 'vitest';
import { startBitty } from './harness.mjs';

describe('window', () => {
    let bitty;

    afterEach(() => bitty?.stop());

    async function reopen() {
        await bitty.hide();
        await bitty.show();
        // The window restores its focus 50 ms after it opens.
        await new Promise((resolve) => setTimeout(resolve, 300));
    }

    async function startUnlocked(options) {
        bitty = await startBitty(options);
        await bitty.unlock();
        await bitty.page.waitForSelector('.result-item');
        return bitty.page;
    }

    async function startWaitingForCode() {
        bitty = await startBitty({ flags: ['logged-out', 'needs-code'] });
        const { page } = bitty;
        await page.fill('#email-input', 'user@example.test');
        await page.fill('#password-input', 'pw');
        await page.press('#password-input', 'Enter');
        await page.waitForSelector('#code-input:visible');
        return page;
    }

    async function submitCode(page, code) {
        await page.fill('#code-input', code);
        await page.press('#code-input', 'Enter');
    }

    it('still asks for the verification code after a look at another window', async () => {
        const page = await startWaitingForCode();
        await reopen();
        await submitCode(page, '123456');
        await page.waitForSelector('.result-item');
    });

    it('accepts the right code after a wrong one', async () => {
        const page = await startWaitingForCode();
        await submitCode(page, '000000');
        await page.waitForSelector('text=That code did not work');
        await submitCode(page, '123456');
        await page.waitForSelector('.result-item');
    });

    it('goes back from the code to the sign-in form', async () => {
        const page = await startWaitingForCode();
        await page.press('#code-input', 'Escape');
        expect(await page.isVisible('#email-input')).toBe(true);
        expect(await page.isVisible('#code-input')).toBe(false);
    });

    it('keeps a new login that is not saved yet', async () => {
        const page = await startUnlocked();
        await page.keyboard.press('Control+n');
        await page.fill('#add-name', 'New');
        await page.fill('#add-username', 'someone');
        await reopen();
        expect(await page.isVisible('#add-view')).toBe(true);
        expect(await page.inputValue('#add-name')).toBe('New');
        expect(await page.evaluate(() => document.activeElement.id)).toBe('add-username');
    });

    it('starts a new search when you type after reopening', async () => {
        const page = await startUnlocked();
        await page.keyboard.type('gmail');
        await page.waitForFunction(() => document.querySelectorAll('.result-item').length === 1);
        await reopen();
        await page.keyboard.type('github');
        expect(await page.inputValue('#search-input')).toBe('github');
        await page.waitForSelector('.result-name:text("GitHub")');
    });

    it('hides a revealed password when the window closes', async () => {
        const page = await startUnlocked();
        await page.keyboard.press('Enter');
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('Space');
        expect(await page.textContent('#detail-fields')).toContain('secret-1');
        await reopen();
        expect(await page.textContent('#detail-fields')).not.toContain('secret-1');
    });

    it('leaves nothing from the vault in the window after locking', async () => {
        const page = await startUnlocked({ settings: { lockOnClose: true } });
        await page.keyboard.type('gmail');
        await page.keyboard.press('Enter');
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('Space');
        await bitty.hide();
        await page.waitForSelector('#unlock-view:not(.hidden)', { state: 'attached' });

        // `items` and `currentItem` are globals of the page script.
        expect(await page.evaluate('({ items, currentItem })')).toEqual({ items: [], currentItem: null });
        expect(await page.textContent('#app')).not.toContain('secret-1');
        expect(await page.inputValue('#search-input')).toBe('');
        expect(await page.inputValue('#password-input')).toBe('');
    });

    it('starts with a shortcut that Electron does not know', async () => {
        const page = await startUnlocked({ settings: { globalShortcut: 'Control+ArrowUp' } });
        expect(await page.locator('.result-item').count()).toBe(2);
    });

    it('accepts an arrow key as shortcut and refuses an unknown key', async () => {
        const page = await startUnlocked();
        const saved = () => page.evaluate(async () => (await window.bitty.getSettings()).globalShortcut);

        await page.keyboard.press('Control+,');
        await page.focus('#setting-shortcut');
        await page.keyboard.press('Control+Alt+ArrowUp');
        await expect.poll(saved).toBe('Control+Alt+Up');

        await page.evaluate(async () => {
            const settings = await window.bitty.getSettings();
            await window.bitty.saveSettings({ ...settings, globalShortcut: 'Control+Nonsense' });
        });
        expect(await saved()).toBe('Control+Alt+Up');
    });
});
