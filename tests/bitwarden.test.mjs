import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'module';
import { EventEmitter } from 'events';

// The sources are CommonJS, so their require() calls bypass vi.mock().
// Replace the modules in Node's own cache instead.
const require = createRequire(import.meta.url);
const clipboard = { writeText: vi.fn(), readText: vi.fn() };
const electronPath = require.resolve('electron');
require.cache[electronPath] = { id: electronPath, filename: electronPath, loaded: true, exports: { clipboard } };

const childProcess = require('child_process');
childProcess.spawn = vi.fn();
childProcess.execFile = vi.fn();

const settings = require('../src/settings.js');
const bitwarden = require('../src/bitwarden.js');

function mockBw(responses = {}) {
    childProcess.execFile.mockReset().mockImplementation((_path, args, _options, callback) => {
        callback(null, responses[args[0]] ?? '', '');
    });
}

const SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

// Answers `bw` calls and records what was written to stdin.
function mockVault(rawItem) {
    const calls = [];
    childProcess.execFile.mockReset().mockImplementation((_path, args, _options, callback) => {
        const call = { args, input: undefined };
        calls.push(call);
        const responses = { unlock: 'KEY', list: JSON.stringify([rawItem]) };
        // Like the real CLI, `edit` and `create` print the saved item.
        const printSaved = () => JSON.stringify({ id: 'new-1', ...JSON.parse(Buffer.from(call.input, 'base64').toString()) });
        queueMicrotask(() => callback(null, call.input ? printSaved() : responses[args[0]] ?? '', ''));
        return { stdin: { on: () => { }, end: (input) => { call.input = input; } } };
    });
    return calls;
}

function mockSettings(values) {
    const defaults = settings.getDefaults();
    vi.spyOn(settings, 'get').mockImplementation((key) => values[key] ?? defaults[key]);
}

describe('bitwarden', () => {
    beforeEach(() => {
        vi.restoreAllMocks();
        bitwarden.clearCache();
    });

    describe('searchItems', () => {
        it('returns first 50 items when no query', () => {
            const items = Array.from({ length: 60 }, (_, i) => ({
                id: String(i),
                name: `Item ${i}`,
                username: `user${i}@test.com`,
                password: 'pass',
                uri: 'https://test.com',
                notes: '',
            }));

            bitwarden.setCachedItems(items);

            const results = bitwarden.searchItems('');
            expect(results.length).toBe(50);
        });

        it('limits results to the resultsPerPage setting', () => {
            mockSettings({ resultsPerPage: 25 });
            bitwarden.setCachedItems(Array.from({ length: 60 }, (_, i) => ({
                id: String(i), name: `Item ${i}`, username: '', password: '', uri: '', notes: '',
            })));

            expect(bitwarden.searchItems('').length).toBe(25);
            expect(bitwarden.searchItems('item').length).toBe(25);
        });

        it('filters items by search terms', () => {
            bitwarden.setCachedItems([
                { id: '1', name: 'GitHub', username: 'user@github.com', uri: 'https://github.com', password: 'p', notes: '' },
                { id: '2', name: 'GitLab', username: 'user@gitlab.com', uri: 'https://gitlab.com', password: 'p', notes: '' },
                { id: '3', name: 'Google', username: 'user@google.com', uri: 'https://google.com', password: 'p', notes: '' },
            ]);

            const results = bitwarden.searchItems('git');
            expect(results.length).toBe(2);
            expect(results.map((r) => r.name)).toEqual(['GitHub', 'GitLab']);
        });

        it('matches multiple terms with AND logic', () => {
            bitwarden.setCachedItems([
                { id: '1', name: 'GitHub', username: 'user@github.com', uri: '', password: 'p', notes: '' },
                { id: '2', name: 'GitLab', username: 'admin@gitlab.com', uri: '', password: 'p', notes: '' },
            ]);

            const results = bitwarden.searchItems('git user');
            expect(results.length).toBe(1);
            expect(results[0].name).toBe('GitHub');
        });

        it('is case insensitive', () => {
            bitwarden.setCachedItems([
                { id: '1', name: 'MyBank', username: 'User@Bank.com', uri: '', password: 'p', notes: '' },
            ]);

            expect(bitwarden.searchItems('mybank').length).toBe(1);
            expect(bitwarden.searchItems('MYBANK').length).toBe(1);
        });
    });

    describe('getItemById', () => {
        it('returns item when found', () => {
            bitwarden.setCachedItems([
                { id: 'abc', name: 'Test', username: 'u', password: 'p', uri: '', notes: '' },
            ]);

            const item = bitwarden.getItemById('abc');
            expect(item).toBeTruthy();
            expect(item.name).toBe('Test');
        });

        it('returns null when not found', () => {
            bitwarden.setCachedItems([]);

            expect(bitwarden.getItemById('nonexistent')).toBeNull();
        });
    });

    describe('copyField', () => {
        const item = { id: '1', name: 'Test', username: 'myuser', password: 'mypass', uri: '', notes: '' };

        beforeEach(() => {
            vi.useFakeTimers();
            clipboard.writeText.mockReset().mockResolvedValue();
            clipboard.readText.mockReset().mockResolvedValue('');
            bitwarden.setCachedItems([item]);
        });

        afterEach(() => {
            vi.useRealTimers();
        });

        it('copies the value to the clipboard', async () => {
            expect(await bitwarden.copyField('1', 'username')).toBe(true);
            expect(clipboard.writeText).toHaveBeenCalledWith('myuser');
        });

        it('clears the clipboard after the timeout', async () => {
            clipboard.readText.mockResolvedValue('mypass');

            await bitwarden.copyField('1', 'password');
            await vi.advanceTimersByTimeAsync(29000);
            expect(clipboard.writeText).toHaveBeenCalledTimes(1);

            await vi.advanceTimersByTimeAsync(1000);
            expect(clipboard.writeText).toHaveBeenLastCalledWith('');
        });

        it('leaves the clipboard alone when it holds something else', async () => {
            clipboard.readText.mockResolvedValue('copied elsewhere');

            await bitwarden.copyField('1', 'password');
            await vi.advanceTimersByTimeAsync(30000);
            expect(clipboard.writeText).toHaveBeenCalledTimes(1);
        });

        it('returns false for missing item', async () => {
            expect(await bitwarden.copyField('missing', 'username')).toBe(false);
        });

        it('returns false for empty field', async () => {
            bitwarden.setCachedItems([{ ...item, username: '' }]);

            expect(await bitwarden.copyField('1', 'username')).toBe(false);
        });
    });

    describe('2FA codes', () => {
        const rawItem = { id: '1', type: 1, name: 'Test', login: { username: 'u', password: 'p', totp: null } };

        async function unlockWith(item) {
            const calls = mockVault(item);
            await bitwarden.unlock('pass');
            await bitwarden.listItems();
            calls.length = 0;
            return calls;
        }

        afterEach(() => {
            mockBw();
            return bitwarden.lock();
        });

        it('keeps the secret out of the public item', () => {
            const item = bitwarden.toPublicItem({ id: '1', name: 'Test', totp: SECRET });
            expect(item.hasTotp).toBe(true);
            expect(JSON.stringify(item)).not.toContain(SECRET);
        });

        it('copies the current code instead of the secret', async () => {
            clipboard.writeText.mockReset().mockResolvedValue();
            mockSettings({ clipboardClearSeconds: 0 });
            bitwarden.setCachedItems([{ id: '1', name: 'Test', totp: SECRET }]);

            expect(await bitwarden.copyField('1', 'totp')).toBe(true);
            expect(clipboard.writeText.mock.calls[0][0]).toMatch(/^\d{6}$/);
        });

        it('saves a scanned secret through stdin and keeps the other fields', async () => {
            const calls = await unlockWith(rawItem);
            bitwarden.previewTotp('1', SECRET);
            await bitwarden.savePendingTotp('1');

            const edit = calls.find(({ args }) => args[0] === 'edit');
            expect(edit.args).toEqual(['edit', 'item', '1']);
            expect(JSON.parse(Buffer.from(edit.input, 'base64').toString())).toEqual({
                ...rawItem, login: { ...rawItem.login, totp: SECRET },
            });
        });

        it('never overwrites an existing secret', async () => {
            const calls = await unlockWith({ ...rawItem, login: { ...rawItem.login, totp: 'ABCDEFGHABCDEFGH' } });
            bitwarden.previewTotp('1', SECRET);

            await expect(bitwarden.savePendingTotp('1')).rejects.toThrow('already has');
            expect(calls.some(({ args }) => args[0] === 'edit')).toBe(false);
        });

        it('forgets a scanned secret when the vault locks', async () => {
            await unlockWith(rawItem);
            bitwarden.previewTotp('1', SECRET);
            await bitwarden.lock();
            expect(bitwarden.getPendingTotp('1')).toBeNull();
        });
    });

    describe('createItem', () => {
        it('does not put the password in the command arguments', async () => {
            const calls = mockVault({ id: '1', type: 1, name: 'New' });
            await bitwarden.unlock('pw');
            await bitwarden.createItem({ name: 'New', password: 'hunter2' });
            await bitwarden.lock();

            const create = calls.find(({ args }) => args[0] === 'create');
            expect(create.args).toEqual(['create', 'item']);
            expect(JSON.parse(Buffer.from(create.input, 'base64').toString()).login.password).toBe('hunter2');
        });
    });

    describe('getStatus', () => {
        function failStatus(message) {
            const calls = [];
            childProcess.execFile.mockReset().mockImplementation((_path, args, _options, callback) => {
                calls.push(args[0]);
                callback(args[0] === 'status' ? new Error('failed') : null, '', message);
            });
            return calls;
        }

        it('does not sign out on an error that only mentions a key', async () => {
            const calls = failStatus('Could not read the keychain');
            await expect(bitwarden.getStatus()).rejects.toThrow('keychain');
            expect(calls).toEqual(['status']);
        });

        it('signs out when the CLI data is broken', async () => {
            vi.spyOn(console, 'log').mockImplementation(() => { });
            const calls = failStatus('The provided key is not the expected type');
            expect(await bitwarden.getStatus()).toEqual({ status: 'unauthenticated' });
            expect(calls).toEqual(['status', 'logout']);
        });
    });

    describe('unlock', () => {
        it('stays locked when the vault is locked before the CLI is done', async () => {
            mockVault({ id: '1', type: 1, name: 'Item' });
            const unlocking = bitwarden.unlock('pw');
            const locking = bitwarden.lock();

            await expect(unlocking).rejects.toThrow(bitwarden.VaultLockedError);
            await locking;
            expect(bitwarden.isUnlocked()).toBe(false);
        });
    });

    describe('isUnlocked', () => {
        it('returns false by default', () => {
            expect(bitwarden.isUnlocked()).toBe(false);
        });
    });

    describe('submitCode', () => {
        it('never logs the session key or the code', async () => {
            const child = new EventEmitter();
            child.stdout = new EventEmitter();
            child.stderr = Object.assign(new EventEmitter(), { resume: vi.fn() });
            child.stdin = { write: vi.fn(), end: vi.fn() };
            child.kill = vi.fn();
            childProcess.spawn.mockReturnValue(child);
            const log = vi.spyOn(console, 'log').mockImplementation(() => { });

            const login = bitwarden.login('user@test.com', 'pass');
            await vi.waitFor(() => expect(childProcess.spawn).toHaveBeenCalled());
            child.stderr.emit('data', 'Two-step login code:');
            expect(await login).toEqual({ needsCode: true });

            const submit = bitwarden.submitCode('123456');
            child.stderr.emit('data', 'Two-step login code: 123456');
            child.stdout.emit('data', 'SESSION-KEY');
            child.emit('close', 0);
            expect(await submit).toBe('SESSION-KEY');

            const logged = log.mock.calls.flat().join(' ');
            log.mockRestore();
            expect(logged).not.toContain('SESSION-KEY');
            expect(logged).not.toContain('123456');
        });
    });

    describe('listItems', () => {
        it('drops the result when the vault is locked meanwhile', async () => {
            mockBw({ unlock: 'KEY' });
            await bitwarden.unlock('pass');

            let finishList;
            childProcess.execFile.mockImplementation((_path, args, _options, callback) => {
                if (args[0] === 'list') finishList = callback;
                else callback(null, '', '');
            });

            const listing = bitwarden.listItems();
            await bitwarden.lock();
            finishList(null, '[{"id":"1","name":"Old","type":1}]', '');

            await expect(listing).rejects.toThrow('locked');
            expect(bitwarden.searchItems('')).toEqual([]);
        });
    });

    describe('updateLogin', () => {
        const raw = {
            id: '1', type: 1, name: 'Site', notes: null, fields: [{ name: 'pin', value: '1' }],
            login: {
                username: 'user', password: 'old', totp: SECRET, fido2Credentials: [{ credentialId: 'x' }],
                uris: [{ match: 3, uri: 'https://a.test' }, { match: null, uri: 'https://b.test' }],
            },
        };

        async function update(changes, newKey) {
            const calls = mockVault(raw);
            await bitwarden.unlock('pw');
            await bitwarden.listItems();
            if (newKey) bitwarden.previewTotp('1', newKey);
            const error = await bitwarden.updateLogin('1', changes, Boolean(newKey)).then(() => null, (e) => e);
            await bitwarden.lock();
            const edit = calls.find(({ args }) => args[0] === 'edit');
            return { error, edit, saved: edit && JSON.parse(Buffer.from(edit.input, 'base64').toString()) };
        }

        it('changes only the given fields and keeps what Bitty does not show', async () => {
            const { error, edit, saved } = await update({ password: { from: 'old', to: 'new' }, uri: { from: 'https://a.test', to: 'https://c.test' } });
            expect(error).toBe(null);
            expect(edit.args).toEqual(['edit', 'item', '1']);
            expect(saved).toEqual({
                ...raw,
                login: { ...raw.login, password: 'new', uris: [{ match: 3, uri: 'https://c.test' }, raw.login.uris[1]] },
            });
        });

        it('removes only the first URL when it is emptied', async () => {
            const { saved } = await update({ uri: { from: 'https://a.test', to: '' } });
            expect(saved.login.uris).toEqual([raw.login.uris[1]]);
        });

        it('does not overwrite a change from another device', async () => {
            const { error, edit } = await update({ password: { from: 'older', to: 'new' } });
            expect(error.message).toContain('password was changed on another device');
            expect(edit).toBeUndefined();
        });

        it('replaces the 2FA key only when a new one was scanned', async () => {
            const newKey = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
            const { error, saved } = await update({}, newKey);
            expect(error).toBe(null);
            expect(saved).toEqual({ ...raw, login: { ...raw.login, totp: newKey } });
        });

        it('does not replace a 2FA key that another device changed', async () => {
            mockVault({ ...raw, login: { ...raw.login, totp: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP' } });
            await bitwarden.unlock('pw');
            await bitwarden.listItems();
            bitwarden.previewTotp('1', SECRET);
            const calls = mockVault(raw);
            await bitwarden.refreshItems();
            await expect(bitwarden.updateLogin('1', {}, true)).rejects.toThrow('2FA code was changed on another device');
            expect(calls.some(({ args }) => args[0] === 'edit')).toBe(false);
            await bitwarden.lock();
        });

        it('moves an item to the trash instead of deleting it for good', async () => {
            const calls = mockVault(raw);
            await bitwarden.unlock('pw');
            await bitwarden.listItems();
            await bitwarden.deleteItem('1');
            await bitwarden.lock();
            expect(calls.find(({ args }) => args[0] === 'delete').args).toEqual(['delete', 'item', '1']);
        });

        it('saves with one call and shows the result without loading the vault again', async () => {
            const calls = mockVault(raw);
            await bitwarden.unlock('pw');
            await bitwarden.listItems();
            calls.length = 0;

            await bitwarden.updateLogin('1', { password: { from: 'old', to: 'new' } });
            await bitwarden.updateLogin('1', { password: { from: 'new', to: 'newer' } });
            expect(calls.map(({ args }) => args[0])).toEqual(['edit', 'edit']);
            expect(bitwarden.getItemById('1').password).toBe('newer');

            await bitwarden.createItem({ name: 'Another' });
            expect(calls.map(({ args }) => args[0])).toEqual(['edit', 'edit', 'create']);
            expect(bitwarden.searchItems('').map(({ name }) => name)).toEqual(['Another', 'Site']);
            await bitwarden.lock();
        });

        it('loads the vault when the CLI does not print the saved item', async () => {
            const calls = [];
            childProcess.execFile.mockReset().mockImplementation((_path, args, _options, callback) => {
                calls.push(args[0]);
                queueMicrotask(() => callback(null, { unlock: 'KEY', list: JSON.stringify([raw]) }[args[0]] ?? 'Saved', ''));
                return { stdin: { on: () => { }, end: () => { } } };
            });
            await bitwarden.unlock('pw');
            await bitwarden.listItems();
            await bitwarden.updateLogin('1', { password: { from: 'old', to: 'new' } });
            expect(calls).toEqual(['unlock', 'list', 'edit', 'list']);
            await bitwarden.lock();
        });

        it('does not put a saved item back when the vault locked meanwhile', async () => {
            mockVault(raw);
            await bitwarden.unlock('pw');
            await bitwarden.listItems();
            const saving = bitwarden.updateLogin('1', { password: { from: 'old', to: 'new' } });
            bitwarden.closeVault();
            await saving;
            expect(bitwarden.searchItems('')).toEqual([]);
        });

        it('does not sync and retry after an ordinary error', async () => {
            const calls = [];
            childProcess.execFile.mockReset().mockImplementation((_path, args, _options, callback) => {
                calls.push(args[0]);
                queueMicrotask(() => callback(args[0] === 'edit' ? new Error('failed') : null, { unlock: 'KEY', list: JSON.stringify([raw]) }[args[0]] ?? '', 'request failed'));
                return { stdin: { on: () => { }, end: () => { } } };
            });
            await bitwarden.unlock('pw');
            await bitwarden.listItems();
            await expect(bitwarden.updateLogin('1', { password: { from: 'old', to: 'new' } })).rejects.toThrow('request failed');
            expect(calls).toEqual(['unlock', 'list', 'edit']);
            expect(bitwarden.getItemById('1').password).toBe('old');
            await bitwarden.lock();
        });

        it('refuses fields that are not editable', async () => {
            const { error, edit } = await update({ totp: { from: SECRET, to: '' } });
            expect(error.message).toBe('Invalid field');
            expect(edit).toBeUndefined();
        });
    });

    describe('notes and cards', () => {
        const card = {
            id: 'c', type: 3, name: 'Bank',
            card: { brand: 'Visa', cardholderName: 'A. Tester', number: '4111 1111 1111 1234', expMonth: '3', expYear: '2029', code: '987' },
        };

        async function load(...rawItems) {
            mockBw({ list: JSON.stringify(rawItems) });
            bitwarden.clearCache();
            return bitwarden.listItems();
        }

        it('loads logins, notes and cards, and skips other kinds', async () => {
            const items = await load(
                { id: 'l', type: 1, name: 'Login' },
                { id: 'n', type: 2, name: 'Note', notes: 'text' },
                card,
                { id: 'i', type: 4, name: 'Identity' },
                { id: 's', type: 5, name: 'SSH key' },
            );
            expect(items.map(({ id, type }) => [id, type])).toEqual([['l', 'login'], ['n', 'note'], ['c', 'card']]);
            expect(items[2]).toMatchObject({ number: '4111 1111 1111 1234', expiry: '03/29', code: '987', cardholder: 'A. Tester' });
        });

        it('copes with a card that is not filled in', async () => {
            const [item] = await load({ id: 'e', type: 3, name: 'Empty', card: { brand: null, number: null, expMonth: null, expYear: null } });
            expect(item.expiry).toBe('');
            expect(bitwarden.toPublicItem(item).subtitle).toBe('Card');
        });

        it('shows the last digits of a card and nothing of a note in the list', async () => {
            const [note, bank] = await load({ id: 'n', type: 2, name: 'Codes', notes: 'secret text' }, card);
            expect(bitwarden.toPublicItem(note).subtitle).toBe('Note');
            expect(bitwarden.toPublicItem(bank).subtitle).toBe('Visa •••• 1234');
        });

        it('finds a card by brand or last digits, not by its full number', async () => {
            await load(card);
            expect(bitwarden.searchItems('visa 1234')).toHaveLength(1);
            expect(bitwarden.searchItems('4111')).toHaveLength(0);
        });

        it('does not accept a 2FA code for a note', async () => {
            await load({ id: 'n', type: 2, name: 'Note' });
            expect(() => bitwarden.previewTotp('n', SECRET)).toThrow('Only a login');
        });
    });

    describe('server', () => {
        const bwCalls = () => childProcess.execFile.mock.calls.map(([, args]) => args.join(' '));

        function mockLogin() {
            const child = new EventEmitter();
            child.stdout = new EventEmitter();
            child.stderr = new EventEmitter();
            childProcess.spawn.mockReset().mockImplementation(() => {
                queueMicrotask(() => {
                    child.stdout.emit('data', 'KEY');
                    child.emit('close', 0);
                });
                return child;
            });
        }

        it('points the CLI at the configured server before login', async () => {
            mockSettings({ serverUrl: 'https://vault.example.com' });
            mockBw({ status: '{"serverUrl":null,"status":"unauthenticated"}' });
            mockLogin();

            await bitwarden.login('user@test.com', 'pass');
            expect(bwCalls()).toEqual(['status', 'config server https://vault.example.com']);
        });

        it('skips the config when the server already matches', async () => {
            mockSettings({ serverUrl: 'https://vault.example.com/' });
            mockBw({ status: '{"serverUrl":"https://vault.example.com","status":"unauthenticated"}' });
            mockLogin();

            await bitwarden.login('user@test.com', 'pass');
            expect(bwCalls()).toEqual(['status']);
        });

        it('leaves the CLI alone without a server setting', async () => {
            mockBw();
            mockLogin();

            await bitwarden.login('user@test.com', 'pass');
            expect(bwCalls()).toEqual([]);
        });

        it('does not send credentials when the server cannot be set', async () => {
            mockSettings({ serverUrl: 'https://vault.example.com' });
            childProcess.execFile.mockReset().mockImplementation((_path, args, _options, callback) => {
                if (args[0] === 'config') callback(new Error('failed'), '', 'config failed');
                else callback(null, '{"serverUrl":null}', '');
            });
            mockLogin();

            await expect(bitwarden.login('user@test.com', 'pass')).rejects.toThrow('config failed');
            expect(childProcess.spawn).not.toHaveBeenCalled();
        });

        it('logs out before changing the server and resets to the default', async () => {
            mockBw();
            await bitwarden.changeServer('');
            expect(bwCalls()).toEqual(['logout', 'config server https://bitwarden.com']);
        });
    });
});
