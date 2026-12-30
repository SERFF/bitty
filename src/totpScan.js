const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { clipboard, desktopCapturer, nativeImage, systemPreferences } = require('electron');
const jsQR = require('jsqr');
const totp = require('./totp');

// Small codes on a screen without Retina read better when enlarged, and big or
// coloured ones when reduced.
const QR_SCALES = [1, 2, 3, 0.5, 0.25];
const MAX_ENLARGED_WIDTH = 2000;

function decodeImage(image) {
    const { width, height } = image.getSize();
    // toBitmap() is BGRA. jsQR reads RGBA, but it only looks at brightness.
    const pixels = new Uint8ClampedArray(image.toBitmap());
    if (pixels.length !== width * height * 4) return null;

    return jsQR(pixels, width, height)?.data || null;
}

function decodeQr(imageBuffer) {
    const image = nativeImage.createFromBuffer(imageBuffer);
    if (image.isEmpty()) return null;

    const { width } = image.getSize();
    for (const scale of QR_SCALES) {
        if (scale > 1 && width * scale > MAX_ENLARGED_WIDTH) continue;

        const scaled = scale === 1 ? image : image.resize({ width: Math.max(1, Math.round(width * scale)), quality: 'best' });
        const text = decodeImage(scaled);
        if (text) return text;
    }
    return null;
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

// Anything unusable on the clipboard is ignored: it is only a shortcut, and the
// user can still select the code on the screen.
async function readClipboard() {
    try {
        return await findOnClipboard();
    } catch (error) {
        console.log('[Bitty] Nothing usable on the clipboard:', error.message);
        return null;
    }
}

async function findOnClipboard() {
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

// macOS only lists Bitty under Screen Recording after it asks for a picture
// itself; the screencapture tool does not make that happen.
function requireScreenAccess() {
    if (process.platform !== 'darwin' || systemPreferences.getMediaAccessStatus('screen') === 'granted') return;

    // Not awaited: this can stay pending until the user answers macOS.
    desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 1, height: 1 } })
        .catch((error) => console.log('[Bitty] No screen access yet:', error.message));

    throw new Error('Allow Bitty under System Settings → Privacy & Security → Screen Recording and reopen Bitty. Or copy the setup key of the website and press ⌃T.');
}

// Lets the user drag a rectangle around the QR code.
async function readScreen() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bitty-'));
    const file = path.join(dir, 'qr.png');

    try {
        await new Promise((resolve) => {
            execFile('/usr/sbin/screencapture', ['-i', '-x', file], () => resolve());
        });

        const captured = fs.existsSync(file);
        const text = captured ? decodeQr(fs.readFileSync(file)) : null;

        console.log(`[Bitty] QR scan: captured=${captured} found=${Boolean(text)}`);

        if (text) return checkQrText(text);
        if (captured) throw new Error('No QR code found. Select the whole code.');
        throw new Error('Nothing selected. Open the 2FA setup page of the website, press ⌃T and drag a box around the QR code. You can also copy the setup key first.');
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

module.exports = { readClipboard, requireScreenAccess, readScreen, decodeQr, checkQrText };
