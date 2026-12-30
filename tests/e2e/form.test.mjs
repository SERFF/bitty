import { describe, it, expect, afterEach } from 'vitest';
import { startBitty } from './harness.mjs';

const KEY = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
const SHOP = {
    id: 's', type: 1, name: 'Shop', notes: 'first line\nsecond line',
    login: { username: 'user', password: 'old-password', totp: KEY, uris: [{ match: null, uri: 'https://shop.test' }] },
};

describe('login form', () => {
    let bitty;

    afterEach(() => bitty?.stop());

    const saved = (name) => bitty.items().find((item) => item.name === name);
    const setClipboard = (text) => bitty.app.evaluate(({ clipboard }, value) => clipboard.writeText(value), text);

    async function start() {
        bitty = await startBitty({ items: [SHOP] });
        await bitty.unlock();
        await bitty.page.waitForSelector('.result-item');
        return bitty.page;
    }

    async function editShop() {
        const page = await start();
        await page.keyboard.type('shop');
        await page.waitForFunction(() => document.querySelectorAll('.result-item').length === 1);
        await page.keyboard.press('Control+e');
        await page.waitForSelector('#add-view:not(.hidden)');
        return page;
    }

    it('changes a password and nothing else', async () => {
        const page = await editShop();
        expect(await page.textContent('#add-title')).toBe('Edit Login');
        await page.fill('#add-password', 'new-password');
        await page.keyboard.press('Control+s');
        await page.waitForSelector('text=Changes saved');

        expect(saved('Shop')).toEqual({ ...SHOP, revisionDate: expect.any(String), login: { ...SHOP.login, password: 'new-password' } });
        await page.waitForSelector('#detail-panel:not(.hidden)');
        await page.waitForFunction(() => currentItem.password === 'new-password');
    });

    it('keeps the line breaks of a note', async () => {
        const page = await editShop();
        expect(await page.inputValue('#add-notes')).toBe(SHOP.notes);
        await page.fill('#add-notes', 'one\ntwo');
        await page.keyboard.press('Control+s');
        await page.waitForSelector('text=Changes saved');
        expect(saved('Shop').notes).toBe('one\ntwo');
    });

    it('shows the saved password only while you edit it', async () => {
        const page = await editShop();
        const type = () => page.getAttribute('#add-password', 'type');
        expect(await type()).toBe('password');
        await page.focus('#add-password');
        expect(await type()).toBe('text');
        await page.focus('#add-uri');
        expect(await type()).toBe('password');
    });

    it('saves nothing when nothing changed or when you cancel', async () => {
        const page = await editShop();
        await page.keyboard.press('Control+s');
        await page.waitForSelector('#detail-panel:not(.hidden)');
        await page.keyboard.press('Control+e');
        await page.fill('#add-name', 'Other');
        await page.keyboard.press('Escape');
        await page.waitForSelector('#detail-panel:not(.hidden)');
        expect(bitty.calls()).not.toContain('edit');
    });

    it('does not overwrite a change from another device', async () => {
        const page = await editShop();
        await page.fill('#add-password', 'mine');
        bitty.setItems([{ ...SHOP, revisionDate: 'later', login: { ...SHOP.login, password: 'theirs' } }]);
        await page.keyboard.press('Control+s');
        await page.waitForSelector('text=changed on another device');
        expect(saved('Shop').login.password).toBe('theirs');
        expect(await page.inputValue('#add-password')).toBe('mine');
    });

    it('keeps a change another device made to another field', async () => {
        const page = await editShop();
        await page.fill('#add-password', 'mine');
        bitty.setItems([{ ...SHOP, revisionDate: 'later', notes: 'theirs' }]);
        await page.keyboard.press('Control+s');
        await page.waitForSelector('text=Changes saved');
        expect(saved('Shop')).toMatchObject({ notes: 'theirs', login: { password: 'mine' } });
    });

    it('creates a login with the 2FA key that was copied', async () => {
        const page = await start();
        await setClipboard(KEY);
        await page.keyboard.press('Control+n');
        await page.fill('#add-name', 'Fresh');
        await page.keyboard.press('Control+t');
        await page.waitForSelector('#add-totp .totp.live');
        expect(await page.textContent('#add-totp .totp-code')).toMatch(/^\d{3} \d{3}$/);
        expect(await page.inputValue('#add-name')).toBe('Fresh');

        await page.keyboard.press('Control+s');
        await page.waitForSelector('text=Item created');
        expect(saved('Fresh').login.totp).toBe(KEY);
        expect(await bitty.app.evaluate(({ clipboard }) => clipboard.readText())).toBe('');
    });

    it('does not save a 2FA code from a form you cancelled', async () => {
        const page = await start();
        await setClipboard(KEY);
        await page.keyboard.press('Control+n');
        await page.keyboard.press('Control+t');
        await page.waitForSelector('#add-totp .totp.live');
        await page.keyboard.press('Escape');

        await page.keyboard.press('Control+n');
        expect(await page.textContent('#add-totp-value')).toBe('None');
        await page.fill('#add-name', 'Plain');
        await page.keyboard.press('Control+s');
        await page.waitForSelector('text=Item created');
        expect(saved('Plain').login.totp).toBe(null);
    });

    it('replaces the 2FA code of a login after saving', async () => {
        const page = await editShop();
        const NEW_KEY = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
        await page.waitForSelector('#add-totp .totp.live');
        await setClipboard(NEW_KEY);
        await page.keyboard.press('Control+t');
        await page.waitForSelector('text=replaces the old one when you save');
        expect(saved('Shop').login.totp).toBe(KEY);

        await page.keyboard.press('Control+s');
        await page.waitForSelector('text=Changes saved');
        expect(saved('Shop')).toEqual({ ...SHOP, revisionDate: expect.any(String), login: { ...SHOP.login, totp: NEW_KEY } });
    });

    it('keeps the 2FA code when you cancel', async () => {
        const page = await editShop();
        await setClipboard('JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP');
        await page.keyboard.press('Control+t');
        await page.waitForSelector('text=replaces the old one when you save');
        await page.keyboard.press('Escape');
        await page.keyboard.press('Control+e');
        await page.keyboard.press('Control+s');
        await page.waitForSelector('#detail-panel:not(.hidden)');
        expect(bitty.calls()).not.toContain('edit');
    });
});
