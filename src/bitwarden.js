const { spawn, execFile } = require('child_process');
const { clipboard } = require('electron');
const settings = require('./settings');
const vaultCache = require('./vaultCache');
const totp = require('./totp');

const MAX_BW_OUTPUT = 64 * 1024 * 1024;
// The kinds of items Bitty shows, by the number Bitwarden gives them.
const ITEM_TYPES = { 1: 'login', 2: 'note', 3: 'card' };
// Stands in for the id of a login that is not saved yet.
const NEW_ITEM_ID = 'new';
const ATTACHMENT_TIMEOUT = 10 * 60 * 1000;

class VaultLockedError extends Error {
  constructor() {
    super('The vault was locked in the meantime');
  }
}

class ItemChangedError extends Error { }

function getBwPath() {
  return settings.get('bwPath');
}

function getClipboardClearMs() {
  return settings.get('clipboardClearSeconds') * 1000;
}

let sessionKey = null;
// The items came from the cache; the CLI is still unlocking in the background.
let openFromCache = false;
// Goes up with every lock, so work that started earlier can tell it is too late.
let lockCount = 0;
let cachedItems = [];
// The same items as `bw` gave them, by id. An edit needs the fields Bitty does
// not show as well.
let rawItems = new Map();
let pendingLoginProcess = null;
let clipboardTimer = null;
let pendingTotp = null;

function runBw(args, options = {}) {
  return new Promise((resolve, reject) => {
    const env = { ...(options.env || process.env) };

    if (sessionKey) {
      env.BW_SESSION = sessionKey;
    }

    const { env: _discardedEnv, input, ...restOptions } = options;

    const child = execFile(getBwPath(), args, { env, timeout: 30000, maxBuffer: MAX_BW_OUTPUT, ...restOptions }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(stderr || error.message));
        return;
      }
      resolve(stdout.trim());
    });

    // Secrets go through stdin: arguments are visible to every process.
    if (input !== undefined) {
      child.stdin.on('error', () => { });
      child.stdin.end(input);
    }
  });
}

function runBwInteractive(args, envOverride = null) {
  return new Promise((resolve, reject) => {
    const env = envOverride || { ...process.env };

    if (sessionKey) {
      env.BW_SESSION = sessionKey;
    }

    const child = spawn(getBwPath(), args, {
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill('SIGKILL');
        reject(new Error('Command timed out. Check your credentials.'));
      }
    }, 30000);

    child.stdout.on('data', (data) => {
      stdout += data.toString();
    });

    child.stderr.on('data', (data) => {
      stderr += data.toString();
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      if (settled) return;
      settled = true;

      if (code !== 0) {
        const errorMsg = stderr.trim() || stdout.trim() || `bw exited with code ${code}`;
        reject(new Error(errorMsg));
        return;
      }
      resolve(stdout.trim());
    });

    child.on('error', (error) => {
      clearTimeout(timer);
      if (settled) return;
      settled = true;
      reject(error);
    });

    child.stdin.end();
  });
}

// Forgets everything that is in memory. Works without the CLI.
function closeVault() {
  lockCount++;
  sessionKey = null;
  openFromCache = false;
  cachedItems = [];
  rawItems.clear();
  pendingTotp = null;
  vaultCache.clearEncryptionKey();
}

function openVault(key, lockCountAtStart) {
  if (lockCount !== lockCountAtStart) throw new VaultLockedError();
  sessionKey = key;
  openFromCache = false;
}

async function logout() {
  try {
    await runBw(['logout']);
  } catch (_) { }
  closeVault();
  vaultCache.clear();
  vaultCache.clearPasswordHash();
}

async function getStatus() {
  try {
    const output = await runBw(['status']);
    return JSON.parse(output);
  } catch (error) {
    // Logging out also wipes the cache, so only do it when the CLI data is broken.
    if (/not the expected type|corrupt/i.test(error.message)) {
      console.log('[Bitty] Corrupted CLI state detected, resetting with logout...');
      await logout();
      return { status: 'unauthenticated' };
    }

    throw error;
  }
}

async function setServer(url) {
  await runBw(['config', 'server', url || 'https://bitwarden.com']);
}

async function changeServer(url) {
  killPendingLogin();
  await logout();
  await setServer(url);
}

// An empty setting leaves the CLI alone, so a server that was configured
// with `bw config server` outside Bitty keeps working.
async function ensureServer() {
  const wanted = settings.get('serverUrl');
  if (!wanted) return;

  const { serverUrl } = await getStatus();
  if (normalizeUrl(serverUrl) !== normalizeUrl(wanted)) {
    await setServer(wanted);
  }
}

function normalizeUrl(url) {
  return (url || 'https://bitwarden.com').replace(/\/+$/, '').toLowerCase();
}

async function login(email, password) {
  await ensureServer();
  return startLogin(email, password);
}

function startLogin(email, password) {
  return new Promise((resolve, reject) => {
    killPendingLogin();

    const lockCountAtStart = lockCount;
    const env = { ...process.env, BW_PASSWORD: password };
    const child = spawn(getBwPath(), ['login', email, '--passwordenv', 'BW_PASSWORD', '--raw'], {
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let settled = false;

    const settle = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };

    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      pendingLoginProcess = null;
      settle(resolve, { needsCode: true });
    }, 15000);

    child.stdout.on('data', (data) => {
      stdout += data.toString();
    });

    child.stderr.on('data', (data) => {
      const chunk = data.toString();
      stderr += chunk;
      const lower = (stderr).toLowerCase();

      if (lower.includes('otp') || lower.includes('two-step') || lower.includes('verification') || lower.includes('2fa') || lower.includes('code')) {
        pendingLoginProcess = { child, stdout: '', stderr: '' };

        child.stdout.removeAllListeners('data');
        child.stdout.on('data', (d) => {
          pendingLoginProcess.stdout += d.toString();
        });

        settle(resolve, { needsCode: true });
      }
    });

    child.on('close', (code) => {
      pendingLoginProcess = null;

      if (code === 0 && stdout.trim()) {
        try {
          openVault(stdout.trim(), lockCountAtStart);
          settle(resolve, { sessionKey });
        } catch (error) {
          settle(reject, error);
        }
        return;
      }

      const errorMsg = stderr.trim() || stdout.trim() || `Login failed (exit code ${code})`;
      settle(reject, new Error(errorMsg));
    });

    child.on('error', (error) => {
      pendingLoginProcess = null;
      settle(reject, error);
    });
  });
}

function submitCode(code) {
  return new Promise((resolve, reject) => {
    if (!pendingLoginProcess) {
      reject(new Error('No pending login process. Please try logging in again.'));
      return;
    }

    const { child } = pendingLoginProcess;
    const lockCountAtStart = lockCount;
    let settled = false;

    const settle = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      pendingLoginProcess = null;
      fn(value);
    };

    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      settle(reject, new Error('Verification timed out. Please try again.'));
    }, 30000);

    child.stdout.removeAllListeners('data');
    // The login listener treats any prompt text as a new code request, which
    // would swallow the session key when bw repeats its prompt.
    child.stderr.removeAllListeners('data');
    child.stderr.resume();
    let stdout = pendingLoginProcess.stdout || '';

    child.stdout.on('data', (data) => {
      stdout += data.toString();
    });

    child.on('close', (exitCode) => {
      console.log('[Bitty] bw login closed with code:', exitCode);

      if (exitCode === 0 && stdout.trim()) {
        try {
          openVault(stdout.trim(), lockCountAtStart);
          settle(resolve, sessionKey);
        } catch (error) {
          settle(reject, error);
        }
        return;
      }

      settle(reject, new Error('Verification failed. Please check the code and try again.'));
    });

    console.log('[Bitty] Writing OTP code to stdin...');
    child.stdin.write(code + '\n');
    child.stdin.end();
  });
}

function killPendingLogin() {
  if (pendingLoginProcess) {
    try {
      pendingLoginProcess.child.kill('SIGKILL');
    } catch (_) { }
    pendingLoginProcess = null;
  }
}

async function unlock(password) {
  const lockCountAtStart = lockCount;
  const output = await runBw(
    ['unlock', '--passwordenv', 'BW_PASSWORD', '--raw'],
    { env: { ...process.env, BW_PASSWORD: password } }
  );
  openVault(output, lockCountAtStart);
  return sessionKey;
}

function lock() {
  closeVault();
  return runBw(['lock']);
}

async function sync() {
  await runBw(['sync']);
}

async function listItems() {
  if (cachedItems.length > 0) {
    return cachedItems;
  }

  return refreshItems();
}

function toItem(item) {
  return {
    id: item.id,
    type: ITEM_TYPES[item.type],
    name: item.name,
    username: item.login?.username || '',
    password: item.login?.password || '',
    uri: item.login?.uris?.[0]?.uri || '',
    notes: item.notes || '',
    folderId: item.folderId,
    totp: item.login?.totp || '',
    ...(item.card && toCardFields(item.card)),
    attachments: (item.attachments || []).map(({ id, fileName, sizeName }) => ({ id, fileName, sizeName })),
  };
}

function toCardFields({ brand, cardholderName, number, expMonth, expYear, code }) {
  const month = expMonth ? String(expMonth).padStart(2, '0') : '';
  const year = expYear ? String(expYear).slice(-2) : '';

  return {
    brand: brand || '',
    cardholder: cardholderName || '',
    number: number || '',
    expiry: [month, year].filter(Boolean).join('/'),
    code: code || '',
  };
}

// The second line in the list. Shows no more of a card than its last digits,
// and nothing of a note, because the whole note can be secret.
function getSubtitle(item) {
  if (item.type === 'note') return 'Note';
  if (item.type === 'card') {
    const lastDigits = item.number.replace(/\D/g, '').slice(-4);
    return [item.brand || 'Card', lastDigits && `•••• ${lastDigits}`].filter(Boolean).join(' ');
  }
  return item.username;
}

// Keeps the current items in place until the new list is there.
async function refreshItems() {
  const listSession = sessionKey;
  const output = await runBw(['list', 'items']);

  // Locking or changing the server meanwhile must not bring items back.
  if (sessionKey !== listSession) {
    throw new VaultLockedError();
  }

  const items = JSON.parse(output).filter((item) => ITEM_TYPES[item.type]);
  rawItems = new Map(items.map((item) => [item.id, item]));
  cachedItems = items.map(toItem);

  vaultCache.save(cachedItems);

  return cachedItems;
}

const nameCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

// Puts what `bw` printed after saving an item in the list. That saves loading
// the whole vault again, which takes seconds.
async function storeSavedItem(output, saveSession) {
  // Locking meanwhile already cleared the list.
  if (sessionKey !== saveSession) return;

  const raw = parseItem(output);
  if (!raw) {
    await refreshAfterSave();
    return;
  }

  const item = toItem(raw);
  rawItems.set(raw.id, raw);

  const index = cachedItems.findIndex(({ id }) => id === raw.id);
  if (cachedItems[index]?.name === item.name) {
    cachedItems = cachedItems.with(index, item);
  } else {
    const others = cachedItems.filter(({ id }) => id !== raw.id);
    const next = others.findIndex(({ name }) => nameCollator.compare(name, item.name) > 0);
    cachedItems = others.toSpliced(next < 0 ? others.length : next, 0, item);
  }
  vaultCache.save(cachedItems);
}

function parseItem(output) {
  try {
    const raw = JSON.parse(output);
    return raw?.id && ITEM_TYPES[raw.type] ? raw : null;
  } catch (_) {
    return null;
  }
}

function loadCachedItems(password) {
  const items = vaultCache.load(password);

  if (items.length === 0) {
    return false;
  }

  // Caches from before notes and cards hold logins without a type.
  cachedItems = items.map((item) => ({ type: 'login', ...item }));
  openFromCache = true;
  return true;
}

function searchItems(query) {
  const limit = settings.get('resultsPerPage');

  if (!query) {
    return cachedItems.slice(0, limit);
  }

  const terms = query.toLowerCase().split(/\s+/);

  return cachedItems
    .filter((item) => {
      const haystack = `${item.name} ${getSubtitle(item)} ${item.uri}`.toLowerCase();
      return terms.every((term) => haystack.includes(term));
    })
    .slice(0, limit);
}

function getItemById(id) {
  return cachedItems.find((item) => item.id === id) || null;
}

// What the window gets to see: the 2FA secret itself stays in the main process.
function toPublicItem(item) {
  if (!item) return null;

  const { totp: secret, ...rest } = item;
  return { ...rest, subtitle: getSubtitle(item), hasTotp: Boolean(secret && totp.parse(secret)), attachments: item.attachments || [] };
}

function getTotp(id) {
  const secret = getItemById(id)?.totp;
  return secret ? totp.generate(secret) : null;
}

function requireSession() {
  if (!sessionKey) throw new Error('Vault is locked');
}

function requireItem(id) {
  const item = getItemById(id);
  if (!item) throw new Error('Item not found');
  return item;
}

function previewTotp(id, secret) {
  if (id === NEW_ITEM_ID) {
    if (!isUnlocked()) throw new VaultLockedError();
  } else if (requireItem(id).type !== 'login') throw new Error('Only a login can have a 2FA code');

  const generated = totp.generate(secret);
  if (!generated) throw new Error('This is not a valid 2FA key');

  // Remembers what it would replace, to notice a change from another device.
  pendingTotp = { id, secret, replaces: getItemById(id)?.totp || '' };
  return generated;
}

function getPendingTotp(id) {
  return pendingTotp?.id === id ? totp.generate(pendingTotp.secret) : null;
}

function cancelTotp() {
  pendingTotp = null;
}

async function savePendingTotp(id) {
  requireSession();
  if (pendingTotp?.id !== id) throw new Error('Scan the QR code again');

  const { secret } = pendingTotp;
  await editItem(id, (item) => {
    if (item.login?.totp) throw new ItemChangedError('This item already has a 2FA code');
    item.login = { ...item.login, totp: secret };
  });
  pendingTotp = null;
}

// Changes only what `change` touches, so fields Bitty does not show are kept.
async function editItem(id, change) {
  requireSession();
  if (!rawItems.has(id)) await refreshItems();

  try {
    await sendEdit(id, change);
  } catch (error) {
    // The item carries its revision date, so the server refuses the edit when
    // another device changed the item since the last sync.
    if (!/out of date/i.test(error.message)) throw error;

    console.log('[Bitty] The item changed on another device, syncing first...');
    await sync();
    await refreshItems();
    await sendEdit(id, change);
  }
}

async function sendEdit(id, change) {
  const raw = rawItems.get(id);
  if (!raw) throw new Error('Item not found');

  const item = structuredClone(raw);
  change(item);

  const saveSession = sessionKey;
  const output = await runBw(['edit', 'item', id], { input: encodeItem(item) });
  await storeSavedItem(output, saveSession);
}

// The change is on the server by now. Reporting an error here would make the
// user save it a second time.
async function refreshAfterSave() {
  try {
    await refreshItems();
  } catch (error) {
    console.error('[Bitty] Loading the list after saving failed:', error.message);
  }
}

const EDITABLE_FIELDS = {
  name: { read: (item) => item.name, write: (item, value) => { item.name = value; } },
  notes: { read: (item) => item.notes, write: (item, value) => { item.notes = value || null; } },
  username: { read: (item) => item.login?.username, write: (item, value) => { item.login.username = value || null; } },
  password: { read: (item) => item.login?.password, write: (item, value) => { item.login.password = value || null; } },
  uri: { read: (item) => item.login?.uris?.[0]?.uri, write: writeFirstUri },
};

function writeFirstUri(item, uri) {
  const [first, ...others] = item.login.uris || [];
  item.login.uris = uri ? [{ match: null, ...first, uri }, ...others] : others;
}

// `changes` holds { from, to } for each field the user changed. `withTotp` also
// saves the scanned 2FA key, in place of the one that is there.
async function updateLogin(id, changes, withTotp = false) {
  if (requireItem(id).type !== 'login') throw new Error('Only a login can be edited');
  if (withTotp && pendingTotp?.id !== id) throw new Error('Scan the QR code again');
  const newTotp = withTotp ? pendingTotp : null;

  const entries = Object.entries(changes);
  for (const [field, { to }] of entries) {
    if (!Object.hasOwn(EDITABLE_FIELDS, field) || typeof to !== 'string') throw new Error('Invalid field');
  }

  await editItem(id, (item) => {
    item.login = item.login || {};
    for (const [field, { from, to }] of entries) {
      const { read, write } = EDITABLE_FIELDS[field];
      if ((read(item) || '') !== from) {
        throw new ItemChangedError(`The ${field === 'uri' ? 'URL' : field} was changed on another device. Press Esc and try again.`);
      }
      write(item, to);
    }
    if (newTotp) {
      if ((item.login.totp || '') !== newTotp.replaces) {
        throw new ItemChangedError('The 2FA code was changed on another device. Press Esc and try again.');
      }
      item.login.totp = newTotp.secret;
    }
  });
  if (newTotp) pendingTotp = null;
}

// Moves the item to the trash of Bitwarden, where it can be restored.
async function deleteItem(id) {
  requireSession();
  requireItem(id);
  const deleteSession = sessionKey;
  await runBw(['delete', 'item', id]);

  // Locking meanwhile already cleared the list.
  if (sessionKey !== deleteSession) return;
  rawItems.delete(id);
  cachedItems = cachedItems.filter((item) => item.id !== id);
  vaultCache.save(cachedItems);
}

function encodeItem(item) {
  return Buffer.from(JSON.stringify(item)).toString('base64');
}

async function downloadAttachment(id, attachmentId, outputPath) {
  requireSession();
  await runBw(
    ['get', 'attachment', attachmentId, '--itemid', id, '--output', outputPath],
    { timeout: ATTACHMENT_TIMEOUT }
  );
}

async function addAttachment(id, filePath) {
  requireSession();
  requireItem(id);
  const saveSession = sessionKey;
  const output = await runBw(
    ['create', 'attachment', '--file', filePath, '--itemid', id],
    { timeout: ATTACHMENT_TIMEOUT }
  );
  await storeSavedItem(output, saveSession);
}

async function copyField(id, field) {
  const item = getItemById(id);
  if (!item) return false;

  const value = field === 'totp' ? getTotp(id)?.code : item[field];
  if (!value) return false;

  await clipboard.writeText(value);

  if (clipboardTimer) clearTimeout(clipboardTimer);

  const clearMs = getClipboardClearMs();
  if (clearMs > 0) {
    clipboardTimer = setTimeout(async () => {
      clipboardTimer = null;
      try {
        if (await clipboard.readText() === value) {
          await clipboard.writeText('');
        }
      } catch (error) {
        console.error('[Bitty] Clearing the clipboard failed:', error.message);
      }
    }, clearMs);
  }

  return true;
}

async function createItem({ name, username, password, uri, notes, withTotp }) {
  requireSession();
  if (withTotp && pendingTotp?.id !== NEW_ITEM_ID) throw new Error('Scan the QR code again');

  const itemJson = {
    type: 1,
    name,
    notes: notes || null,
    login: {
      username: username || null,
      password: password || null,
      uris: uri ? [{ uri, match: null }] : [],
      totp: withTotp ? pendingTotp.secret : null,
    },
  };

  const saveSession = sessionKey;
  const output = await runBw(['create', 'item'], { input: encodeItem(itemJson) });
  if (withTotp) pendingTotp = null;
  await storeSavedItem(output, saveSession);
}

async function generatePassword({ length = 20, uppercase = true, lowercase = true, numbers = true, special = true } = {}) {
  const args = ['generate'];

  if (uppercase) args.push('-u');
  if (lowercase) args.push('-l');
  if (numbers) args.push('-n');
  if (special) args.push('-s');
  args.push('--length', String(length));

  return runBw(args);
}

function clearCache() {
  cachedItems = [];
  rawItems.clear();
}

function isUnlocked() {
  return sessionKey !== null || openFromCache;
}

function setCachedItems(items) {
  cachedItems = items;
}

module.exports = {
  VaultLockedError,
  closeVault,
  refreshItems,
  getStatus,
  login,
  changeServer,
  submitCode,
  unlock,
  lock,
  sync,
  listItems,
  loadCachedItems,
  searchItems,
  getItemById,
  toPublicItem,
  getTotp,
  previewTotp,
  getPendingTotp,
  cancelTotp,
  savePendingTotp,
  downloadAttachment,
  addAttachment,
  copyField,
  createItem,
  updateLogin,
  deleteItem,
  generatePassword,
  clearCache,
  setCachedItems,
  isUnlocked,
};
