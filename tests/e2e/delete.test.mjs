import { describe, it, expect, afterEach } from 'vitest';
import { startBitty } from './harness.mjs';

const NOTE = { id: 'n', type: 2, name: 'Wifi', notes: 'text' };

describe('deleting', () => {
    let bitty;

    afterEach(() => bitty?.stop());

    const names = () => bitty.items().map(({ name }) => name);

    async function open(name) {
        bitty = await startBitty({ items: [NOTE] });
        await bitty.unlock();
        const { page } = bitty;
        await page.waitForSelector('.result-item');
        await page.click(`.result-name:text("${name}")`);
        await page.waitForSelector('#detail-panel:not(.hidden)');
        return page;
    }

    it('moves a login to the trash after you confirm', async () => {
        const page = await open('Gmail');
        await page.keyboard.press('Control+Backspace');
        await page.waitForSelector('text=Move “Gmail” to the trash?');
        expect(names()).toContain('Gmail');

        await page.keyboard.press('Enter');
        await page.waitForSelector('text=Moved to trash');
        expect(names()).toEqual(['GitHub', 'Wifi']);
        await page.waitForFunction(() => document.querySelectorAll('.result-item').length === 2);
        expect(await page.isVisible('#detail-panel')).toBe(false);
    });

    it('asks again after Escape, moving away or closing the item', async () => {
        const page = await open('Gmail');
        const isAsking = async () => (await page.textContent('#detail-fields')).includes('to the trash?');

        for (const keys of [['Escape'], ['ArrowUp', 'ArrowDown'], ['ArrowLeft', 'Enter']]) {
            await page.keyboard.press('Control+Backspace');
            expect(await isAsking()).toBe(true);
            for (const key of keys) await page.keyboard.press(key);
            expect(await isAsking()).toBe(false);
        }
        expect(bitty.calls()).not.toContain('delete');
    });

    it('does not delete on a double click or while Enter is held', async () => {
        const page = await open('Gmail');
        await page.dblclick('text=Move to trash…');
        await page.waitForSelector('text=Move “Gmail” to the trash?');
        await page.keyboard.press('Escape');

        // A second `down` without `up` is a key repeat.
        await page.keyboard.down('Enter');
        await page.keyboard.down('Enter');
        await page.keyboard.up('Enter');
        expect(bitty.calls()).not.toContain('delete');
        expect(await page.isVisible('text=Move “Gmail” to the trash?')).toBe(true);
    });

    it('deletes a note with the mouse', async () => {
        const page = await open('Wifi');
        await page.click('text=Move to trash…');
        await page.waitForTimeout(600);
        await page.click('text=Move “Wifi” to the trash?');
        await page.waitForSelector('text=Moved to trash');
        expect(names()).toEqual(['Gmail', 'GitHub']);
    });

    it('keeps the item and shows why when it cannot be deleted', async () => {
        const page = await open('Gmail');
        bitty.flag('delete-fails');
        await page.keyboard.press('Control+Backspace');
        await page.keyboard.press('Enter');
        await page.waitForSelector('text=do not have permission');
        expect(await page.isVisible('#detail-panel')).toBe(true);
        expect(await page.isVisible('text=Move to trash…')).toBe(true);
        expect(names()).toContain('Gmail');
    });
});
