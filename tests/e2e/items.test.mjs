import fs from 'fs';
import path from 'path';
import { describe, it, expect, afterEach } from 'vitest';
import { startBitty } from './harness.mjs';

const NOTE = {
    id: 'n', type: 2, name: 'Wifi', notes: Array.from({ length: 60 }, (_, i) => `line ${i + 1}`).join('\n'),
    attachments: [{ id: 'att-1', fileName: 'router.pdf', sizeName: '2 KB' }],
};
const CARD = {
    id: 'c', type: 3, name: 'Bank', notes: null,
    card: { brand: 'Visa', cardholderName: 'A. Tester', number: '4111111111111234', expMonth: '3', expYear: '2029', code: '987' },
};

describe('notes and cards', () => {
    let bitty;

    afterEach(() => bitty?.stop());

    async function open(name) {
        bitty = await startBitty({ items: [NOTE, CARD] });
        const { app, page, profile } = bitty;
        await app.evaluate(({ app: electronApp, dialog, shell }, dir) => {
            electronApp.setPath('downloads', dir);
            shell.showItemInFolder = () => { };
            dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [`${dir}/settings.json`] });
        }, profile);

        await bitty.unlock();
        await page.waitForSelector('.result-item');
        await page.keyboard.type(name);
        await page.waitForFunction(() => document.querySelectorAll('.result-item').length === 1);
        await page.keyboard.press('Enter');
        return page;
    }

    const labels = (page) => page.locator('.field-label').evaluateAll((els) => els.map((el) => el.firstChild.textContent));
    const selected = async (page) => (await page.textContent('.detail-field.selected .field-label'));
    const clipboard = () => bitty.app.evaluate(({ clipboard: board }) => board.readText());

    it('shows a card with its number and code masked', async () => {
        const page = await open('bank');
        expect(await labels(page)).toEqual(['Card number', 'Expires', 'Security code', 'Cardholder', 'Attachment', 'Delete']);
        expect(await page.textContent('#detail-fields')).not.toMatch(/4111|987/);

        await page.keyboard.press('Space');
        expect(await page.textContent('#detail-fields')).toContain('4111111111111234');
        expect(await page.textContent('#detail-fields')).not.toContain('987');
    });

    it('walks through the card fields while you copy them', async () => {
        const page = await open('bank');

        for (const [value, next] of [['4111111111111234', 'Expires'], ['03/29', 'Security code'], ['987', 'Security code']]) {
            await page.keyboard.press('Enter');
            await expect.poll(clipboard).toBe(value);
            await expect.poll(() => selected(page)).toContain(next);
            await bitty.show();
        }
    });

    it('shows a whole note and scrolls through it with the arrow keys', async () => {
        const page = await open('wifi');
        expect(await labels(page)).toEqual(['Notes', 'Attachment', 'Attachment', 'Delete']);

        const top = () => page.evaluate(() => document.getElementById('detail-panel').scrollTop);
        await page.keyboard.press('ArrowDown');
        expect(await top()).toBeGreaterThan(0);
        expect(await selected(page)).toContain('Notes');

        for (let i = 0; i < 40 && (await selected(page)).includes('Notes'); i++) await page.keyboard.press('ArrowDown');
        expect(await selected(page)).toContain('Attachment');
    });

    it('does not offer 2FA for a note', async () => {
        const page = await open('wifi');
        await page.keyboard.press('Control+t');
        expect(await labels(page)).not.toContain('2FA');
        expect(await page.locator('.copied-toast').count()).toBe(0);
    });

    it('saves an attachment of a note', async () => {
        const page = await open('wifi');
        await page.click('text=router.pdf');
        await page.waitForSelector('text=Saved router.pdf');
        expect(fs.readFileSync(path.join(bitty.profile, 'router.pdf'), 'utf-8')).toBe('content of att-1');
    });

    it('adds an attachment to a card', async () => {
        const page = await open('bank');
        await page.click('text=Add attachment…');
        await page.waitForSelector('.field-value:text("settings.json")');
    });
});
