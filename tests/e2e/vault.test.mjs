import { describe, it, expect, afterEach, vi } from 'vitest';
import { startBitty } from './harness.mjs';

describe('vault', () => {
    let bitty;

    afterEach(() => bitty?.stop());

    it('stays locked when it is locked while the CLI is still unlocking', async () => {
        bitty = await startBitty({ settings: { lockOnClose: true } });
        await bitty.fillCache();
        const unlocksBefore = bitty.calls().filter((call) => call === 'unlock').length;

        bitty.flag('hold-unlock');
        await bitty.unlock();
        await vi.waitFor(() => expect(bitty.calls().filter((call) => call === 'unlock').length).toBe(unlocksBefore + 1), 5000);
        await bitty.hide();
        await vi.waitFor(async () => expect(await bitty.isUnlocked()).toBe(false), 5000);

        bitty.unflag('hold-unlock');
        await new Promise((resolve) => setTimeout(resolve, 1000));
        expect(await bitty.isUnlocked()).toBe(false);
        expect(await bitty.page.evaluate(async () => (await window.bitty.searchVault('')).items)).toEqual([]);
    });

    it('does not ask for the password again while the CLI is still unlocking', async () => {
        bitty = await startBitty();
        await bitty.fillCache();

        bitty.flag('hold-unlock');
        await bitty.unlock();
        await bitty.hide();
        await bitty.show();
        await new Promise((resolve) => setTimeout(resolve, 300));
        expect(await bitty.page.isVisible('#search-view')).toBe(true);
    });

    it('keeps working without a connection, every time', async () => {
        bitty = await startBitty();
        await bitty.fillCache();
        bitty.flag('offline');

        for (let i = 0; i < 2; i++) {
            await bitty.unlock();
            await bitty.waitForStatus('Not synced');
            expect(await bitty.page.locator('.result-item').count()).toBe(2);
            await bitty.lock();
            await bitty.show();
            await bitty.page.waitForSelector('#unlock-view:not(.hidden)');
        }
    });

    it('asks for the password again when the CLI refuses it', async () => {
        bitty = await startBitty();
        await bitty.fillCache();
        await bitty.page.evaluate(() => window.bitty.unlock('wrong'));
        expect(await bitty.isUnlocked()).toBe(false);
    });

    it('does not report an error for a login that was saved', async () => {
        bitty = await startBitty();
        await bitty.unlock();
        await bitty.page.waitForSelector('.result-item');
        bitty.flag('offline');
        bitty.flag('list-fails');

        await bitty.page.keyboard.press('Control+n');
        await bitty.page.fill('#add-name', 'Once');
        await bitty.page.keyboard.press('Control+s');
        await bitty.page.waitForSelector('#search-view:not(.hidden)');

        expect(bitty.items().filter(({ name }) => name === 'Once')).toHaveLength(1);
        expect(await bitty.page.locator('.result-item').count()).toBe(2);
    });
});
