import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const totp = require('../src/totp.js');

// RFC 6238, appendix B.
const base32 = (text) => {
    const bits = [...Buffer.from(text)].map((b) => b.toString(2).padStart(8, '0')).join('');
    return bits.match(/.{1,5}/g).map((b) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'[parseInt(b.padEnd(5, '0'), 2)]).join('');
};
const SHA1 = base32('12345678901234567890');
const SHA256 = base32('12345678901234567890123456789012');
const SHA512 = base32('1234567890123456789012345678901234567890123456789012345678901234');

describe('totp', () => {
    it.each([
        [59, 'SHA1', SHA1, '94287082'],
        [59, 'SHA256', SHA256, '46119246'],
        [59, 'SHA512', SHA512, '90693936'],
        [1111111109, 'SHA1', SHA1, '07081804'],
        [20000000000, 'SHA1', SHA1, '65353130'],
        [20000000000, 'SHA256', SHA256, '77737706'],
        [20000000000, 'SHA512', SHA512, '47863826'],
    ])('matches the RFC 6238 vector at %i with %s', (seconds, algorithm, secret, code) => {
        const uri = `otpauth://totp/Test?secret=${secret}&digits=8&algorithm=${algorithm}`;
        expect(totp.generate(uri, seconds * 1000).code).toBe(code);
    });

    it('accepts a bare key with spaces and lowercase letters', () => {
        const spaced = SHA1.toLowerCase().match(/.{1,4}/g).join(' ');
        expect(totp.generate(spaced, 59000)).toEqual({ code: '287082', period: 30, expiresAt: 60000 });
    });

    it('honours the period', () => {
        expect(totp.generate(`otpauth://totp/x?secret=${SHA1}&period=60`, 59000).expiresAt).toBe(60000);
        expect(totp.generate(`otpauth://totp/x?secret=${SHA1}&period=60`, 61000).expiresAt).toBe(120000);
    });

    it('makes five-character Steam codes', () => {
        expect(totp.generate(`steam://${SHA1}`, 59000).code).toMatch(/^[23456789BCDFGHJKMNPQRTVWXY]{5}$/);
    });

    it.each([
        '', 'not base32!', 'otpauth://hotp/x?secret=ABCDEFGH&counter=1', 'otpauth://totp/x',
        `otpauth://totp/x?secret=${SHA1}&period=0`, `otpauth://totp/x?secret=${SHA1}&algorithm=MD5`, null,
    ])('rejects %s', (value) => {
        expect(totp.generate(value)).toBeNull();
    });

    it('tells keys apart from other clipboard text', () => {
        expect(totp.looksLikeKey(SHA1)).toBe(true);
        expect(totp.looksLikeKey('abcd efgh 2345 ijkl')).toBe(true);
        expect(totp.looksLikeKey(`otpauth://totp/x?secret=${SHA1}`)).toBe(true);
        expect(totp.looksLikeKey('correct horse battery staple')).toBe(false);
        expect(totp.looksLikeKey('123456')).toBe(false);
        expect(totp.looksLikeKey('https://example.com')).toBe(false);
    });
});
