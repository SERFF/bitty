import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const getMediaAccessStatus = vi.fn();
const getSources = vi.fn(() => Promise.resolve([]));
const electronPath = require.resolve('electron');
require.cache[electronPath] = {
    id: electronPath, filename: electronPath, loaded: true,
    exports: { systemPreferences: { getMediaAccessStatus }, desktopCapturer: { getSources } },
};
const { requireScreenAccess, checkQrText } = require('../src/totpScan.js');

describe('totpScan', () => {
    const { platform } = process;
    const setPlatform = (value) => Object.defineProperty(process, 'platform', { value });

    beforeEach(() => {
        getSources.mockClear();
        setPlatform('darwin');
    });
    afterEach(() => setPlatform(platform));

    it('asks macOS for screen access and explains it when it is missing', () => {
        getMediaAccessStatus.mockReturnValue('denied');
        expect(requireScreenAccess).toThrow('Screen Recording');
        expect(getSources).toHaveBeenCalledTimes(1);
    });

    it('does not ask when access is granted', () => {
        getMediaAccessStatus.mockReturnValue('granted');
        expect(requireScreenAccess).not.toThrow();
        expect(getSources).not.toHaveBeenCalled();
    });

    it('explains other QR codes', () => {
        expect(() => checkQrText('https://example.com')).toThrow('not a 2FA code');
        expect(() => checkQrText('otpauth-migration://offline?data=x')).toThrow('Google Authenticator');
    });
});
