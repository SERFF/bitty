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

const bitwarden = require('../src/bitwarden.js');

describe('bitwarden', () => {
    beforeEach(() => {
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
});
