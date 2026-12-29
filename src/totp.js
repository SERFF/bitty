const crypto = require('crypto');

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const STEAM_ALPHABET = '23456789BCDFGHJKMNPQRTVWXY';
const ALGORITHMS = { SHA1: 'sha1', SHA256: 'sha256', SHA512: 'sha512' };
const MIN_PLAIN_KEY_LENGTH = 16;

function cleanSecret(secret) {
    return (secret || '').replace(/[\s-]/g, '').replace(/=+$/, '').toUpperCase();
}

function decodeBase32(secret) {
    const cleaned = cleanSecret(secret);
    if (!/^[A-Z2-7]+$/.test(cleaned)) return null;

    const bytes = [];
    let buffer = 0;
    let bits = 0;

    for (const char of cleaned) {
        buffer = ((buffer << 5) | BASE32_ALPHABET.indexOf(char)) & 0xfff;
        bits += 5;
        if (bits >= 8) {
            bits -= 8;
            bytes.push((buffer >> bits) & 0xff);
        }
    }

    return bytes.length > 0 ? Buffer.from(bytes) : null;
}

function withKey(secret, options) {
    const key = decodeBase32(secret);
    return key ? { key, digits: 6, period: 30, algorithm: 'sha1', steam: false, ...options } : null;
}

function parseOtpauth(value) {
    let url;
    try {
        url = new URL(value);
    } catch {
        return null;
    }

    if (url.hostname.toLowerCase() !== 'totp') return null;

    const digits = Number(url.searchParams.get('digits') || 6);
    const period = Number(url.searchParams.get('period') || 30);
    const algorithm = ALGORITHMS[(url.searchParams.get('algorithm') || 'SHA1').toUpperCase().replace('-', '')];

    if (!Number.isInteger(digits) || digits < 5 || digits > 10) return null;
    if (!Number.isInteger(period) || period < 1 || period > 3600) return null;
    if (!algorithm) return null;

    return withKey(url.searchParams.get('secret'), { digits, period, algorithm });
}

// Accepts what Bitwarden stores: an otpauth:// or steam:// address, or a bare key.
function parse(value) {
    if (typeof value !== 'string') return null;

    const trimmed = value.trim();
    if (/^otpauth:\/\//i.test(trimmed)) return parseOtpauth(trimmed);
    if (/^steam:\/\//i.test(trimmed)) return withKey(trimmed.slice('steam://'.length), { digits: 5, steam: true });
    return withKey(trimmed);
}

function generate(value, now = Date.now()) {
    const config = parse(value);
    if (!config) return null;

    const seconds = Math.floor(now / 1000);
    const step = Math.floor(seconds / config.period);
    const counter = Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(step));

    const hmac = crypto.createHmac(config.algorithm, config.key).update(counter).digest();
    const offset = hmac[hmac.length - 1] & 0xf;
    let number = hmac.readUInt32BE(offset) & 0x7fffffff;

    let code = '';
    if (config.steam) {
        for (let i = 0; i < config.digits; i++) {
            code += STEAM_ALPHABET[number % STEAM_ALPHABET.length];
            number = Math.floor(number / STEAM_ALPHABET.length);
        }
    } else {
        code = String(number % 10 ** config.digits).padStart(config.digits, '0');
    }

    return { code, period: config.period, expiresAt: (step + 1) * config.period * 1000 };
}

// Stricter than parse(): any lowercase word is valid base32, and clipboard text
// may be a password that has nothing to do with 2FA.
function looksLikeKey(text) {
    if (typeof text !== 'string') return false;

    const trimmed = text.trim();
    if (/^(otpauth|steam):\/\//i.test(trimmed)) return parse(trimmed) !== null;

    const joined = trimmed.replace(/[\s-]/g, '').replace(/=+$/, '');
    if (joined.length < MIN_PLAIN_KEY_LENGTH) return false;
    return /^[A-Z2-7]+$/.test(joined) || (/^[a-z2-7]+$/.test(joined) && /[2-7]/.test(joined));
}

module.exports = { parse, generate, looksLikeKey };
