const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { clipboard, nativeImage, systemPreferences } = require('electron');
const jsQR = require('jsqr');
const totp = require('./totp');

function decodeQr(imageBuffer) {
    const image = nativeImage.createFromBuffer(imageBuffer);
    if (image.isEmpty()) return null;

    const { width, height } = image.getSize();
    // toBitmap() is BGRA. jsQR reads RGBA, but it only looks at brightness.
    const pixels = new Uint8ClampedArray(image.toBitmap());
    if (pixels.length !== width * height * 4) return null;

    return jsQR(pixels, width, height)?.data || null;
}

function checkQrText(text) {
    if (/^otpauth-migration:/i.test(text)) {
        throw new Error('This is a Google Authenticator export. Scan the QR code of the website itself.');
    }
    if (!/^(otpauth|steam):\/\//i.test(text) || !totp.parse(text)) {
        throw new Error('This QR code is not a 2FA code');
    }
    return text;
}

async function readClipboard() {
    for (const item of await clipboard.read()) {
        const type = item.types.find((name) => name.startsWith('image/'));
        if (!type) continue;

        const blob = await item.getType(type);
        const text = decodeQr(Buffer.from(await blob.arrayBuffer()));
        if (text) return checkQrText(text);
    }

    const text = await clipboard.readText();
    return totp.looksLikeKey(text) ? text.trim() : null;
}

// Lets the user drag a rectangle around the QR code. Resolves with null when
// they press Escape.
async function readScreen() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bitty-'));
    const file = path.join(dir, 'qr.png');

    try {
        await new Promise((resolve) => {
            execFile('/usr/sbin/screencapture', ['-i', '-x', file], () => resolve());
        });

        const allowed = systemPreferences.getMediaAccessStatus?.('screen') === 'granted';
        const captured = fs.existsSync(file);
        const text = captured ? decodeQr(fs.readFileSync(file)) : null;

        if (text) return checkQrText(text);
        if (!allowed) {
            throw new Error('Allow Bitty under System Settings → Privacy & Security → Screen Recording, or copy the setup key and try again');
        }
        if (captured) throw new Error('No QR code found. Select the whole code.');
        return null;
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

module.exports = { readClipboard, readScreen, decodeQr, checkQrText };
