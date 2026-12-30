const State = {
    UNLOCK: 'unlock',
    LIST: 'list',
    DETAIL: 'detail',
    ADD: 'add',
    SETTINGS: 'settings',
};

const MONOGRAM_COLORS = [
    '#FF453A', '#FF6961', '#FF9F0A', '#FFD60A',
    '#30D158', '#34C759', '#63E6E2', '#64D2FF',
    '#0A84FF', '#5E5CE6', '#BF5AF2', '#FF2D55',
    '#AC8E68', '#8E8E93',
];

let currentState = State.UNLOCK;
let items = [];
let selectedIndex = 0;
let selectedFieldIndex = 0;
let currentItem = null;
// The key of the masked field that is readable now.
let revealedField = null;
let pendingEmail = '';
let pendingPassword = '';
// The login in the form with the values it started with, or null for a new one.
let editedLogin = null;
let isFormBusy = false;
// The next Enter on the delete row really deletes the open item.
let isDeleteArmed = false;
let isTransitioning = false;
let isLoginMode = false;
let isSigningIn = false;
// Typing right after Bitty opens starts a new search.
let selectQueryOnFocus = false;

const unlockView = document.getElementById('unlock-view');
const searchView = document.getElementById('search-view');
const addView = document.getElementById('add-view');
const emailInput = document.getElementById('email-input');
const passwordInput = document.getElementById('password-input');
const codeInput = document.getElementById('code-input');
const statusMessage = document.getElementById('status-message');
const spinner = document.getElementById('spinner');
const unlockHint = document.getElementById('unlock-hint');
const searchInput = document.getElementById('search-input');
const resultsList = document.getElementById('results-list');
const emptyState = document.getElementById('empty-state');
const listPanel = document.getElementById('list-panel');
const detailPanel = document.getElementById('detail-panel');
const detailTitle = document.getElementById('detail-title');
const detailFields = document.getElementById('detail-fields');
const statusIndicator = document.getElementById('status-indicator');
const addStatus = document.getElementById('add-status');
const addName = document.getElementById('add-name');
const addUsername = document.getElementById('add-username');
const addPassword = document.getElementById('add-password');
const addUri = document.getElementById('add-uri');
const addNotes = document.getElementById('add-notes');
const addTitle = document.getElementById('add-title');
const addTotpValue = document.getElementById('add-totp-value');
const addTotpAction = document.getElementById('add-totp-action');
const detailEdit = document.getElementById('detail-edit');
const addFormInputs = () => [addName, addUsername, addPassword, addUri, addNotes];

const settingsView = document.getElementById('settings-view');
const settingAutolock = document.getElementById('setting-autolock');
const settingClipboard = document.getElementById('setting-clipboard');
const settingLockOnClose = document.getElementById('setting-lockonclose');
const settingLockScreen = document.getElementById('setting-lockscreen');
const settingShortcut = document.getElementById('setting-shortcut');
const settingLaunch = document.getElementById('setting-launch');
const settingDock = document.getElementById('setting-dock');
const settingTheme = document.getElementById('setting-theme');
const settingPosition = document.getElementById('setting-position');
const settingResults = document.getElementById('setting-results');
const settingPwLength = document.getElementById('setting-pwlength');
const settingPwUpper = document.getElementById('setting-pwupper');
const settingPwLower = document.getElementById('setting-pwlower');
const settingPwNumbers = document.getElementById('setting-pwnumbers');
const settingPwSpecial = document.getElementById('setting-pwspecial');
const settingBwPath = document.getElementById('setting-bwpath');
const settingServer = document.getElementById('setting-server');
const settingServerHint = document.getElementById('setting-server-hint');
const SERVER_HINT = 'Press Enter to apply. Changing the server signs you out.';

let previousState = State.LIST;
let selectedSettingIndex = 0;

const FIELDS = [
    { key: 'username', label: 'Username' },
    { key: 'password', label: 'Password', masked: true },
    { key: 'totp', label: '2FA code' },
    { key: 'uri', label: 'URL' },
    { key: 'number', label: 'Card number', masked: true },
    { key: 'expiry', label: 'Expires' },
    { key: 'code', label: 'Security code', masked: true },
    { key: 'cardholder', label: 'Cardholder' },
    { key: 'notes', label: 'Notes' },
];

// Stands in for the id of the login that the form is about to create.
const NEW_ITEM_ID = 'new';

const COPY_MESSAGES = {
    totp: 'Copied 2FA code',
    number: 'Copied card number',
    expiry: 'Copied expiry date',
    code: 'Copied security code',
};

function getMonogramColor(name) {
    let hash = 0;
    for (let i = 0; i < name.length; i++) {
        hash = name.charCodeAt(i) + ((hash << 5) - hash);
    }
    return MONOGRAM_COLORS[Math.abs(hash) % MONOGRAM_COLORS.length];
}

function getMonogramLetter(name) {
    if (!name) return '?';
    const cleaned = name.replace(/^(https?:\/\/)?(www\.)?/i, '').trim();
    return (cleaned[0] || '?').toUpperCase();
}

function focusSearch() {
    searchInput.focus();
    if (selectQueryOnFocus) searchInput.select();
    selectQueryOnFocus = false;
}

// Leaves nothing from the vault behind in the window.
function clearVaultData() {
    items = [];
    renderedItemIds = [];
    selectedIndex = 0;
    currentItem = null;
    revealedField = null;
    shownTotp = null;
    searchInput.value = '';
    resultsList.innerHTML = '';
    detailTitle.textContent = '';
    detailFields.innerHTML = '';
    addFormInputs().forEach((input) => { input.value = ''; });
    editedLogin = null;
}

function isWaitingForCode() {
    return currentState === State.UNLOCK && pendingPassword !== '';
}

// Asking the CLI for its status takes a moment, and the user may have started
// signing in, or be done, before the answer is there.
function isSignInUntouched() {
    return currentState === State.UNLOCK && !isSigningIn && !isWaitingForCode();
}

function switchState(newState, options = {}) {
    const stateChanged = currentState !== newState;
    currentState = newState;

    unlockView.classList.toggle('hidden', newState !== State.UNLOCK);
    searchView.classList.toggle('hidden', newState !== State.LIST && newState !== State.DETAIL);
    addView.classList.toggle('hidden', newState !== State.ADD);
    settingsView.classList.toggle('hidden', newState !== State.SETTINGS);

    if (newState === State.LIST) {
        detailPanel.classList.add('hidden');
        listPanel.style.flex = '1';
        if (stateChanged) {
            focusSearch();
        }
    }

    if (newState === State.DETAIL) {
        detailPanel.classList.remove('hidden');
        listPanel.style.flex = '1';
    }

    if (newState === State.ADD) {
        openForm(options.edit || null);
    }

    if (newState === State.UNLOCK) {
        pendingTotp = null;
        clearVaultData();
        if (stateChanged) {
            passwordInput.value = '';
            codeInput.value = '';
        }
        statusMessage.textContent = '';
        passwordInput.disabled = false;
        emailInput.disabled = false;
        codeInput.disabled = false;
        codeInput.style.display = 'none';
        pendingEmail = '';
        pendingPassword = '';

        if (options.loading) {
            spinner.classList.add('visible');
            emailInput.style.display = 'none';
            passwordInput.style.display = 'none';
            unlockHint.style.display = 'none';
            statusMessage.textContent = 'Connecting to vault…';
            statusMessage.style.color = '';
        } else if (options.needsLogin) {
            isLoginMode = true;
            spinner.classList.remove('visible');
            emailInput.style.display = '';
            passwordInput.style.display = '';
            unlockHint.style.display = '';
            if (stateChanged) {
                emailInput.value = '';
            }
            statusMessage.textContent = 'Sign in to Bitwarden';
            statusMessage.style.color = '';
            emailInput.focus();
        } else {
            isLoginMode = false;
            spinner.classList.remove('visible');
            emailInput.style.display = 'none';
            passwordInput.style.display = '';
            unlockHint.style.display = '';
            statusMessage.textContent = 'Enter your master password';
            statusMessage.style.color = '';
            passwordInput.focus();
        }
    }
}

let renderedItemIds = [];

function updateSelection() {
    const children = resultsList.children;
    for (let i = 0; i < children.length; i++) {
        children[i].classList.toggle('selected', i === selectedIndex);
    }
    scrollToSelected();
    refreshTotp();
}

// The code on screen: of the selected row in the list, or of the open item.
let shownTotp = null;
let totpRequest = 0;
let pendingTotp = null;
let skipClipboard = false;
let busy = null;

function getTotpItem() {
    if (currentState === State.DETAIL) return currentItem;
    if (currentState === State.LIST) return items[selectedIndex] || null;
    if (currentState === State.ADD) return editedLogin?.item || { id: NEW_ITEM_ID };
    return null;
}

function formatCode(code) {
    const half = Math.ceil(code.length / 2);
    return `${code.slice(0, half)} ${code.slice(half)}`;
}

async function refreshTotp() {
    const request = ++totpRequest;
    const item = getTotpItem();

    if (!item || !(item.hasTotp || pendingTotp?.id === item.id)) {
        shownTotp = null;
        paintTotp();
        return;
    }

    if (shownTotp?.id !== item.id) {
        shownTotp = null;
        paintTotp();
    }

    const result = await window.bitty.getTotp(item.id);
    if (request !== totpRequest) return;

    shownTotp = result.success ? { id: item.id, ...result } : null;
    paintTotp();
}

function createTotpElement(id) {
    const el = document.createElement('span');
    el.className = 'totp';
    el.dataset.itemId = id;

    const code = document.createElement('span');
    code.className = 'totp-code';
    const ring = document.createElement('span');
    ring.className = 'totp-ring';
    const seconds = document.createElement('span');
    seconds.className = 'totp-seconds';

    el.append(code, ring, seconds);
    return el;
}

function paintTotp() {
    document.querySelectorAll('.totp').forEach((el) => {
        const visible = shownTotp !== null && el.dataset.itemId === shownTotp.id;
        el.classList.toggle('live', visible);
        if (!visible) return;

        const left = Math.max(0, shownTotp.expiresAt - Date.now()) / 1000;
        el.querySelector('.totp-code').textContent = formatCode(shownTotp.code);
        el.querySelector('.totp-seconds').textContent = `${Math.ceil(left)}s`;
        el.querySelector('.totp-ring').style.setProperty('--left', left / shownTotp.period);
        el.classList.toggle('expiring', left <= 5);
    });
}

setInterval(() => {
    if (document.hidden || !shownTotp) return;
    if (Date.now() >= shownTotp.expiresAt) {
        refreshTotp();
    } else {
        paintTotp();
    }
}, 1000);

document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refreshTotp();
});

function renderResults(selectionOnly = false) {
    const currentIds = items.map((item) => JSON.stringify([item.id, item.name, item.subtitle, item.hasTotp]));
    const isSameList = selectionOnly ||
        (currentIds.length === renderedItemIds.length &&
            currentIds.every((key, i) => key === renderedItemIds[i]));

    if (isSameList && resultsList.children.length > 0) {
        updateSelection();
        return;
    }

    renderedItemIds = currentIds;
    resultsList.innerHTML = '';

    if (items.length === 0) {
        emptyState.classList.remove('hidden');
        return;
    }

    emptyState.classList.add('hidden');

    items.forEach((item, index) => {
        const el = document.createElement('div');
        el.className = `result-item${index === selectedIndex ? ' selected' : ''}`;

        const color = getMonogramColor(item.name);
        const letter = getMonogramLetter(item.name);

        const monogram = document.createElement('div');
        monogram.className = 'monogram';
        monogram.style.background = color;
        monogram.textContent = letter;

        const textWrap = document.createElement('div');
        textWrap.className = 'result-item-text';

        const nameSpan = document.createElement('span');
        nameSpan.className = 'result-name';
        nameSpan.textContent = item.name;

        const userSpan = document.createElement('span');
        userSpan.className = 'result-username';
        userSpan.textContent = item.subtitle || '\u2014';

        textWrap.appendChild(nameSpan);
        textWrap.appendChild(userSpan);

        const chevron = document.createElement('span');
        chevron.className = 'result-chevron';
        chevron.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 6 15 12 9 18"/></svg>';

        el.appendChild(monogram);
        el.appendChild(textWrap);

        if (item.hasTotp) {
            const badge = document.createElement('span');
            badge.className = 'totp-badge';
            badge.textContent = '2FA';

            const totp = createTotpElement(item.id);
            totp.title = 'Copy 2FA code';
            totp.addEventListener('click', (e) => {
                e.stopPropagation();
                copyField(item.id, 'totp');
            });
            el.append(badge, totp);
        }

        el.appendChild(chevron);

        el.addEventListener('click', () => {
            selectedIndex = index;
            updateSelection();
            // The list is not rebuilt after a sync, so `item` can be outdated.
            openDetail(items[index]);
        });
        resultsList.appendChild(el);
    });

    scrollToSelected();
    refreshTotp();
}

function scrollToSelected() {
    const selected = resultsList.querySelector('.selected');
    if (selected) {
        selected.scrollIntoView({ block: 'nearest' });
    }
}

function showDetail(item) {
    if (currentItem?.id !== item.id) isDeleteArmed = false;
    currentItem = item;
    detailTitle.textContent = item.name;
    detailEdit.classList.toggle('hidden', item.type !== 'login');
    switchState(State.DETAIL);
    renderDetailFields(item);
}

function openDetail(item) {
    discardPendingTotp();
    currentItem = item;
    selectedFieldIndex = 0;
    revealedField = null;
    isDeleteArmed = false;
    showDetail(item);
}

// Every row of the detail panel, in the order the arrow keys walk them.
function getDetailRows(item) {
    if (!item) return [];

    const rows = FIELDS
        .filter((field) => (field.key === 'totp' ? item.hasTotp : item[field.key]))
        .map((field) => ({ ...field, type: 'field' }));

    if (pendingTotp?.id === item.id) {
        rows.push({ type: 'pendingTotp', label: 'New 2FA code' });
    } else if (item.type === 'login' && !item.hasTotp) {
        rows.push({ type: 'addTotp', label: '2FA', text: 'Add 2FA code…' });
    }

    (item.attachments || []).forEach((attachment) => {
        rows.push({ type: 'attachment', label: 'Attachment', attachment });
    });
    rows.push({ type: 'addAttachment', label: 'Attachment', text: 'Add attachment…' });
    rows.push({
        type: 'delete',
        label: 'Delete',
        text: isDeleteArmed ? `Move “${item.name}” to the trash?` : 'Move to trash…',
    });

    return rows;
}

function getRowHint(row, item) {
    if (row.type !== 'field' && busy?.id === item.id) return busy.message;
    if (row.type === 'delete') return isDeleteArmed ? '↵ confirm · esc cancel' : '⌘⌫';
    if (row.masked) return revealedField === row.key ? '␣ hide' : '␣ reveal';
    if (row.type === 'pendingTotp') return '↵ save · esc cancel';
    if (row.type === 'addTotp') return '↵ scan QR code';
    if (row.type === 'attachment') return '↵ save to Downloads';
    if (row.type === 'addAttachment') return '↵ choose file';
    if (row.key === 'totp') return '⌃T copy';
    return '';
}

function createRowValue(item, row) {
    const valueDiv = document.createElement('div');
    valueDiv.className = 'field-value';

    if (row.key === 'totp' || row.type === 'pendingTotp') {
        valueDiv.appendChild(createTotpElement(item.id));
    } else if (row.type === 'attachment') {
        const { fileName, sizeName } = row.attachment;
        valueDiv.textContent = sizeName ? `${fileName} (${sizeName})` : fileName;
        valueDiv.title = fileName;
    } else if (row.text) {
        valueDiv.classList.add(row.type === 'delete' ? 'danger' : 'action');
        valueDiv.textContent = row.text;
    } else if (row.masked && revealedField !== row.key) {
        valueDiv.classList.add('masked');
        valueDiv.textContent = '\u2022'.repeat(8);
    } else {
        valueDiv.classList.toggle('multiline', row.key === 'notes');
        valueDiv.textContent = item[row.key];
    }

    return valueDiv;
}

function renderDetailFields(item) {
    let rows = getDetailRows(item);
    selectedFieldIndex = Math.min(selectedFieldIndex, rows.length - 1);
    if (isDeleteArmed && rows[selectedFieldIndex].type !== 'delete') {
        isDeleteArmed = false;
        rows = getDetailRows(item);
    }
    detailFields.innerHTML = '';

    rows.forEach((row, index) => {
        const selected = index === selectedFieldIndex;
        const el = document.createElement('div');
        el.className = `detail-field${selected ? ' selected' : ''}`;

        const labelDiv = document.createElement('div');
        labelDiv.className = 'field-label';
        labelDiv.textContent = row.label;

        const hintText = selected ? getRowHint(row, item) : '';
        if (hintText) {
            const hint = document.createElement('span');
            hint.className = 'reveal-hint';
            hint.textContent = hintText;
            labelDiv.appendChild(hint);
        }

        el.append(labelDiv, createRowValue(item, row));
        el.addEventListener('click', (e) => {
            // A double click must not confirm its own question.
            if (row.type === 'delete' && e.detail > 1) return;
            selectedFieldIndex = index;
            renderDetailFields(item);
            activateRow(row);
        });

        detailFields.appendChild(el);
    });

    detailFields.children[selectedFieldIndex]?.scrollIntoView({ block: 'nearest' });
    refreshTotp();
}

function selectRow(predicate) {
    const index = getDetailRows(currentItem).findIndex(predicate);
    if (index >= 0) selectedFieldIndex = index;
    renderDetailFields(currentItem);
}

function activateRow(row) {
    if (!currentItem || (busy && row.type !== 'field')) return;

    if (row.type === 'addTotp') return scanTotp();
    if (row.type === 'pendingTotp') return savePendingTotp();
    if (row.type === 'attachment') return downloadAttachment(row.attachment);
    if (row.type === 'addAttachment') return addAttachment();
    if (row.type === 'delete') return isDeleteArmed ? deleteItem() : askToDelete();
    if (row.key === 'uri') return openUrl(currentItem.uri);
    return copyField(currentItem.id, row.key);
}

async function copyField(id, fieldKey) {
    const result = await window.bitty.copyField(id, fieldKey);
    if (!result.success) return;

    showToast(COPY_MESSAGES[fieldKey] || `Copied ${fieldKey}`);
    const isOpen = currentState === State.DETAIL && currentItem?.id === id;

    // A login form asks for the 2FA code right after the password, so have it
    // selected when Bitty opens again.
    if (fieldKey === 'password' && isOpen && currentItem.hasTotp) {
        revealedField = null;
        selectRow((row) => row.key === 'totp');
    }

    // The same for a payment form: number, expiry date, security code.
    const nextCardField = { number: 'expiry', expiry: 'code' }[fieldKey];
    if (nextCardField && isOpen) {
        revealedField = null;
        selectRow((row) => row.key === nextCardField);
    }
}

function handleTotpShortcut() {
    const item = getTotpItem();
    if (item?.type !== 'login') return;

    if (item.hasTotp) {
        copyField(item.id, 'totp');
        return;
    }

    if (currentState === State.LIST) openDetail(item);
    if (pendingTotp || busy) return;
    selectRow((row) => row.type === 'addTotp');
    scanTotp();
}

// Runs one slow action for the open item and shows its progress in the row.
async function runBusy(message, action) {
    const { id } = currentItem;
    busy = { id, message };
    document.querySelector('.copied-toast')?.remove();
    renderDetailFields(currentItem);

    let result;
    try {
        result = await action(id);
    } catch (error) {
        result = { success: false, error: error.message };
    }

    busy = null;
    if (!result.success && !result.cancelled) showToast(result.error || 'Something went wrong', true);
    if (currentState === State.DETAIL && currentItem) renderDetailFields(currentItem);

    // Locked, or moved on to something else, while this was running.
    return { ...result, current: currentState === State.DETAIL && currentItem?.id === id };
}

async function scanTotp() {
    const result = await runBusy('looking…', (id) => window.bitty.scanTotp(id, skipClipboard));
    skipClipboard = false;
    if (!result.success) return;

    if (!result.current) {
        window.bitty.cancelTotp();
        return;
    }

    pendingTotp = { id: currentItem.id, fromClipboard: result.fromClipboard };
    selectRow((row) => row.type === 'pendingTotp');
}

async function savePendingTotp() {
    const { fromClipboard } = pendingTotp;
    const result = await runBusy('saving…', (id) => window.bitty.saveTotp(id, fromClipboard));
    if (!result.success) return;

    pendingTotp = null;
    showToast('2FA code saved');
    await reloadItems();
    if (result.current) selectRow((row) => row.key === 'totp');
}

function discardPendingTotp() {
    if (!pendingTotp) return;
    // The clipboard held something else, so go to the screen next time.
    skipClipboard = pendingTotp.fromClipboard;
    pendingTotp = null;
    window.bitty.cancelTotp();
}

async function downloadAttachment(attachment) {
    const result = await runBusy('downloading…', (id) => window.bitty.downloadAttachment(id, attachment.id));
    if (result.success) showToast(`Saved ${result.fileName}`);
}

async function addAttachment() {
    const result = await runBusy('uploading…', (id) => window.bitty.addAttachment(id));
    if (!result.success) return;

    showToast(`Added ${result.fileName}`);
    await reloadItems();
}

function askToDelete() {
    if (busy || !currentItem) return;
    discardPendingTotp();
    isDeleteArmed = true;
    selectRow((row) => row.type === 'delete');
}

async function deleteItem() {
    const result = await runBusy('moving…', (id) => window.bitty.deleteItem(id));
    isDeleteArmed = false;

    if (!result.success) {
        if (result.current) renderDetailFields(currentItem);
        return;
    }
    if (currentState === State.UNLOCK) return;

    if (result.current) switchState(State.LIST);
    showToast('Moved to trash');
    await reloadItems();
}

// Fetches the list again without moving the selection or closing the open item.
async function reloadItems() {
    const selectedId = items[selectedIndex]?.id;
    await performSearch(searchInput.value);

    const index = items.findIndex((item) => item.id === selectedId);
    if (index > 0) {
        selectedIndex = index;
        updateSelection();
    }

    if (currentState !== State.DETAIL || !currentItem) return;

    const { item } = await window.bitty.getItemDetails(currentItem.id);
    if (currentState !== State.DETAIL) return;

    if (item) {
        showDetail(item);
    } else {
        switchState(State.LIST);
        renderResults();
    }
}

async function openUrl(url) {
    if (!url) return;
    await window.bitty.openUrl(url);
}

function showToast(message, isError = false) {
    const existing = document.querySelector('.copied-toast');
    if (existing) existing.remove();

    const toast = document.createElement('div');
    toast.className = `copied-toast${isError ? ' error' : ''}`;

    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2.5');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    const polyline = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
    polyline.setAttribute('points', '20 6 9 17 4 12');
    svg.appendChild(polyline);

    if (!isError) toast.appendChild(svg);
    toast.appendChild(document.createTextNode(message));
    document.body.appendChild(toast);

    // An error stays until the user does something else, so it can be read.
    if (!isError) setTimeout(() => toast.remove(), 1200);
}

function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

let searchTimeout = null;

async function performSearch(query) {
    const result = await window.bitty.searchVault(query);

    if (result.success) {
        items = result.items;
        selectedIndex = 0;
        renderResults();
    }
}

searchInput.addEventListener('input', () => {
    clearTimeout(searchTimeout);
    searchTimeout = setTimeout(() => {
        performSearch(searchInput.value);
    }, 100);
});

async function handleUnlock() {
    const email = emailInput.value.trim();
    const password = passwordInput.value;

    if (!password || isSigningIn) return;

    isSigningIn = true;
    emailInput.disabled = true;
    passwordInput.disabled = true;
    codeInput.disabled = true;
    spinner.classList.add('visible');
    unlockHint.style.display = 'none';
    statusMessage.textContent = 'Unlocking…';

    try {
        if (isLoginMode) {
            if (!email) {
                spinner.classList.remove('visible');
                statusMessage.textContent = 'Email address required for login';
                emailInput.disabled = false;
                passwordInput.disabled = false;
                emailInput.focus();
                return;
            }

            const loginResult = await window.bitty.login(email, password);

            if (loginResult.needsCode) {
                pendingEmail = email;
                pendingPassword = password;
                passwordInput.value = '';
                askForCode('Enter your verification code');
                return;
            }

            if (!loginResult.success) {
                spinner.classList.remove('visible');
                statusMessage.textContent = loginResult.error || 'Login failed';
                passwordInput.value = '';
                emailInput.disabled = false;
                passwordInput.disabled = false;
                passwordInput.focus();
                return;
            }

            showVaultList(loginResult.fromCache);
        } else {
            const unlockResult = await window.bitty.unlock(password);
            if (!unlockResult.success) {
                spinner.classList.remove('visible');
                statusMessage.textContent = unlockResult.error || 'Wrong password';
                passwordInput.value = '';
                emailInput.disabled = false;
                passwordInput.disabled = false;
                passwordInput.focus();
                return;
            }

            showVaultList(unlockResult.fromCache);
        }
    } catch (err) {
        spinner.classList.remove('visible');
        statusMessage.textContent = err.message || 'Something went wrong';
        passwordInput.value = '';
        emailInput.disabled = false;
        passwordInput.disabled = false;
        codeInput.disabled = false;
        passwordInput.focus();
    } finally {
        isSigningIn = false;
    }
}

function askForCode(message) {
    spinner.classList.remove('visible');
    statusMessage.textContent = message;
    emailInput.style.display = 'none';
    passwordInput.style.display = 'none';
    codeInput.style.display = '';
    codeInput.disabled = false;
    codeInput.value = '';
    codeInput.focus();
}

// The CLI stops after a wrong code, so sign in again to let the user retry.
async function retryCode() {
    const result = await window.bitty.login(pendingEmail, pendingPassword);

    if (result.needsCode) {
        askForCode('That code did not work. Enter a new one.');
    } else if (result.success) {
        showVaultList(result.fromCache);
    } else {
        switchState(State.UNLOCK, { needsLogin: true });
        statusMessage.textContent = result.error || 'Login failed';
    }
}

function showVaultList(fromCache) {
    passwordInput.value = '';
    codeInput.value = '';
    pendingEmail = '';
    pendingPassword = '';
    switchState(State.LIST);

    if (fromCache) {
        statusIndicator.innerHTML = '<span class="status-dot syncing"></span> Syncing…';
    } else {
        statusIndicator.innerHTML = '<span class="status-dot"></span> Unlocked';
    }

    performSearch('');
}

async function handleCodeSubmit() {
    const code = codeInput.value.trim();
    if (!code || isSigningIn) return;

    isSigningIn = true;
    codeInput.disabled = true;
    statusMessage.textContent = 'Verifying…';

    try {
        const result = await window.bitty.submitCode(code, pendingPassword);

        if (!result.success) {
            await retryCode();
            return;
        }

        showVaultList(result.fromCache);
    } catch (err) {
        askForCode(err.message || 'Verification failed');
    } finally {
        isSigningIn = false;
    }
}

emailInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
        e.preventDefault();
        passwordInput.focus();
    } else if (e.key === 'Escape') {
        window.bitty.dismiss();
    }
});

passwordInput.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        window.bitty.dismiss();
    } else if (e.key === 'Enter') {
        e.preventDefault();
        handleUnlock();
    }
});

codeInput.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        if (!isSigningIn) switchState(State.UNLOCK, { needsLogin: true });
    } else if (e.key === 'Enter') {
        e.preventDefault();
        handleCodeSubmit();
    }
});

function dismissError() {
    document.querySelector('.copied-toast.error')?.remove();
}

document.addEventListener('mousedown', dismissError);

document.addEventListener('keydown', (e) => {
    if (!['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) dismissError();
    if (currentState === State.UNLOCK) return;

    if (currentState === State.ADD) {
        handleAddKeyboard(e);
        return;
    }

    if (e.key === 'Escape') {
        if (currentState === State.DETAIL) {
            if (isDeleteArmed && !busy) {
                isDeleteArmed = false;
                renderDetailFields(currentItem);
                return;
            }
            if (pendingTotp) {
                discardPendingTotp();
                selectRow((row) => row.type === 'addTotp');
                return;
            }
            switchState(State.LIST);
            renderResults();
            return;
        }
        if (currentState === State.SETTINGS) {
            switchState(previousState);
            if (previousState === State.LIST) {
                performSearch(searchInput.value);
            }
            return;
        }
        window.bitty.dismiss();
        return;
    }

    if ((e.metaKey || e.ctrlKey) && e.key === ',') {
        e.preventDefault();
        openSettingsView();
        return;
    }

    if (e.ctrlKey && e.key === 'n') {
        e.preventDefault();
        discardPendingTotp();
        switchState(State.ADD);
        return;
    }

    if (currentState === State.SETTINGS) {
        handleSettingsKeyboard(e);
        return;
    }

    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 't') {
        e.preventDefault();
        handleTotpShortcut();
        return;
    }

    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'e') {
        e.preventDefault();
        editLogin(currentState === State.LIST ? items[selectedIndex] : currentItem);
        return;
    }

    if (currentState === State.LIST) {
        handleListKeyboard(e);
    } else if (currentState === State.DETAIL) {
        handleDetailKeyboard(e);
    }
});

function handleAddKeyboard(e) {
    if (e.key === 'Escape') {
        e.preventDefault();
        if (!isFormBusy) closeForm();
        return;
    }

    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 't') {
        e.preventDefault();
        scanFormTotp();
        return;
    }

    if (e.ctrlKey && e.key === 's') {
        e.preventDefault();
        handleSaveItem();
        return;
    }

    if (e.ctrlKey && e.key === 'g') {
        e.preventDefault();
        handleGeneratePassword();
        return;
    }
}


function editLogin(item) {
    if (item?.type !== 'login' || busy) return;
    if (currentState === State.LIST) openDetail(item);
    discardPendingTotp();
    switchState(State.ADD, { edit: item });
}

detailEdit.addEventListener('click', () => editLogin(currentItem));

const FORM_FIELDS = { name: addName, username: addUsername, password: addPassword, uri: addUri, notes: addNotes };

function openForm(item) {
    Object.entries(FORM_FIELDS).forEach(([field, input]) => {
        input.value = item?.[field] || '';
        input.disabled = false;
    });
    // An input can change a value, for example its line breaks. Compare with
    // what it shows, or an untouched field would count as changed.
    editedLogin = item && { item, shown: readForm() };

    addTitle.textContent = item ? 'Edit Login' : 'New Login';
    addPassword.type = item ? 'password' : 'text';
    showFormStatus('');
    renderFormTotp();
    addName.focus();
}

function readForm() {
    return Object.fromEntries(Object.entries(FORM_FIELDS).map(([field, input]) => [field, input.value]));
}

function cleanValue(field, value) {
    return field === 'password' ? value : value.trim();
}

function closeForm() {
    const item = editedLogin?.item;
    discardPendingTotp();
    skipClipboard = false;
    editedLogin = null;

    if (item) {
        showDetail(item);
        reloadItems();
    } else {
        switchState(State.LIST);
        performSearch(searchInput.value);
    }
}

function showFormStatus(message, isError = false) {
    addStatus.textContent = message;
    addStatus.className = `add-status${isError ? ' error' : ''}`;
}

// The saved password of an existing login is readable only while you edit it.
addPassword.addEventListener('focus', () => { addPassword.type = 'text'; });
addPassword.addEventListener('blur', () => {
    if (editedLogin) addPassword.type = 'password';
});

function getFormItemId() {
    return editedLogin?.item.id || NEW_ITEM_ID;
}

function renderFormTotp() {
    const id = getFormItemId();
    const isPending = pendingTotp?.id === id;
    const hasCode = isPending || editedLogin?.item.hasTotp;

    addTotpValue.replaceChildren(hasCode ? createTotpElement(id) : 'None');
    if (isPending) {
        addTotpAction.textContent = 'scan again';
    } else {
        addTotpAction.textContent = hasCode ? 'replace with QR code or copied key' : 'scan QR code or use copied key';
    }
    refreshTotp();
}

async function scanFormTotp() {
    if (isFormBusy) return;
    isFormBusy = true;

    const focused = document.activeElement;
    // Scanning again means the first result was not the right one.
    discardPendingTotp();
    renderFormTotp();
    showFormStatus('Looking for a 2FA code…');

    const id = getFormItemId();
    const result = await window.bitty.scanTotp(id, skipClipboard)
        .catch((error) => ({ success: false, error: error.message }));
    isFormBusy = false;
    skipClipboard = false;

    // Locked in the meantime.
    if (currentState !== State.ADD) {
        window.bitty.cancelTotp();
        return;
    }

    if (result.success) pendingTotp = { id, fromClipboard: result.fromClipboard };
    const message = editedLogin?.item.hasTotp ? 'This new code replaces the old one when you save' : '';
    showFormStatus(result.success ? message : result.error, !result.success);
    renderFormTotp();
    if (addView.contains(focused)) focused.focus();
}

document.getElementById('add-totp-hint').addEventListener('click', scanFormTotp);

function getChanges() {
    const { item, shown } = editedLogin;
    const changes = {};

    for (const [field, value] of Object.entries(readForm())) {
        if (value !== shown[field]) changes[field] = { from: item[field], to: cleanValue(field, value) };
    }
    return changes;
}

function getTotpOptions() {
    const withTotp = pendingTotp?.id === getFormItemId();
    return { withTotp, clearClipboard: withTotp && pendingTotp.fromClipboard };
}

function createLogin() {
    const values = Object.entries(readForm()).map(([field, value]) => [field, cleanValue(field, value)]);
    return window.bitty.createItem({ ...Object.fromEntries(values), ...getTotpOptions() });
}

async function handleSaveItem() {
    if (isFormBusy) return;

    if (!addName.value.trim()) {
        showFormStatus('Name is required', true);
        addName.focus();
        return;
    }

    const item = editedLogin?.item;
    const changes = item && getChanges();
    if (item && Object.keys(changes).length === 0 && !getTotpOptions().withTotp) {
        closeForm();
        return;
    }

    isFormBusy = true;
    addFormInputs().forEach((input) => { input.disabled = true; });
    showFormStatus('Saving…');

    const result = await (item ? window.bitty.updateItem(item.id, changes, getTotpOptions()) : createLogin())
        .catch((error) => ({ success: false, error: error.message }));
    isFormBusy = false;

    // Locked in the meantime.
    if (currentState !== State.ADD) return;

    if (!result.success) {
        showFormStatus(result.error || 'Failed to save', true);
        addFormInputs().forEach((input) => { input.disabled = false; });
        addName.focus();
        return;
    }

    pendingTotp = null;
    if (!item) searchInput.value = '';
    closeForm();
    showToast(item ? 'Changes saved' : 'Item created');
}
let generatingPassword = false;

async function handleGeneratePassword() {
    if (generatingPassword) return;
    generatingPassword = true;

    addStatus.textContent = 'Generating password…';
    addStatus.className = 'add-status';

    try {
        const settings = await window.bitty.getSettings();
        const result = await window.bitty.generatePassword({
            length: settings.passwordLength,
            uppercase: settings.passwordUppercase,
            lowercase: settings.passwordLowercase,
            numbers: settings.passwordNumbers,
            special: settings.passwordSpecial,
        });

        if (result.success) {
            addPassword.value = result.password;
            addPassword.focus();
            addStatus.textContent = '';
        }
    } catch (_) {
        addStatus.textContent = '';
    } finally {
        generatingPassword = false;
    }
}

function handleListKeyboard(e) {
    if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (selectedIndex < items.length - 1) {
            selectedIndex++;
            renderResults();
        }
        return;
    }

    if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (selectedIndex > 0) {
            selectedIndex--;
            renderResults();
        }
        return;
    }

    if (e.key === 'ArrowRight' || (e.key === 'Enter' && items.length > 0)) {
        e.preventDefault();
        if (items[selectedIndex]) {
            openDetail(items[selectedIndex]);
        }
        return;
    }

    if (!e.metaKey && !e.ctrlKey && !e.altKey && e.key.length === 1) {
        searchInput.focus();
    }
}

// A long note does not fit in the window: scroll to its end before moving on.
function scrollWithinRow(direction) {
    const row = detailFields.children[selectedFieldIndex]?.getBoundingClientRect();
    const panel = detailPanel.getBoundingClientRect();
    if (!row) return false;

    const hidden = direction > 0 ? row.bottom - panel.bottom : panel.top - row.top;
    if (hidden <= 1) return false;

    detailPanel.scrollBy({ top: direction * Math.min(hidden, 80) });
    return true;
}

function handleDetailKeyboard(e) {
    const fields = getDetailRows(currentItem);

    if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (scrollWithinRow(1)) return;
        if (selectedFieldIndex < fields.length - 1) {
            selectedFieldIndex++;
            renderDetailFields(currentItem);
        }
        return;
    }

    if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (scrollWithinRow(-1)) return;
        if (selectedFieldIndex > 0) {
            selectedFieldIndex--;
            renderDetailFields(currentItem);
        }
        return;
    }

    if (e.key === 'ArrowLeft') {
        e.preventDefault();
        discardPendingTotp();
        switchState(State.LIST);
        renderResults();
        return;
    }

    if ((e.metaKey || e.ctrlKey) && e.key === 'Backspace') {
        e.preventDefault();
        if (!isDeleteArmed) askToDelete();
        return;
    }

    if (e.key === 'Enter') {
        e.preventDefault();
        const field = fields[selectedFieldIndex];
        // Holding Enter must not confirm the question it just asked.
        if (field && !(field.type === 'delete' && e.repeat)) activateRow(field);
        return;
    }

    if (e.key === ' ') {
        e.preventDefault();
        const field = fields[selectedFieldIndex];
        if (field && field.masked) {
            revealedField = revealedField === field.key ? null : field.key;
            renderDetailFields(currentItem);
        }
        return;
    }
}

function focusActiveInput() {
    setTimeout(() => {
        if (currentState === State.UNLOCK) {
            if (codeInput.style.display !== 'none') {
                codeInput.focus();
            } else if (emailInput.style.display !== 'none') {
                emailInput.focus();
            } else if (passwordInput.style.display !== 'none') {
                passwordInput.focus();
            }
        } else if (currentState === State.LIST) {
            focusSearch();
        } else if (currentState === State.ADD && !addView.contains(document.activeElement)) {
            addName.focus();
        }
    }, 50);
}

window.bitty.onShow(async () => {
    if (isTransitioning) return;

    // The user went to look up the code, or the CLI is still working.
    if (isWaitingForCode() || isSigningIn) {
        focusActiveInput();
        return;
    }

    isTransitioning = true;

    try {
        const quickCheck = await window.bitty.isUnlocked();

        if (isSigningIn || isWaitingForCode()) return;

        if (!quickCheck.unlocked) {
            switchState(State.UNLOCK, { needsLogin: isLoginMode });
            focusActiveInput();

            const statusResult = await window.bitty.getStatus();
            if (!statusResult.success) return;
            const needsLogin = statusResult.status.status === 'unauthenticated';

            if (needsLogin !== isLoginMode && isSignInUntouched()) {
                switchState(State.UNLOCK, { needsLogin });
                focusActiveInput();
            }

            return;
        }

        if (currentState !== State.UNLOCK) {
            selectQueryOnFocus = true;
            if (currentState === State.LIST && items.length === 0) {
                await performSearch('');
            }
            focusActiveInput();
            return;
        }

        searchInput.value = '';
        switchState(State.LIST);
        statusIndicator.innerHTML = '<span class="status-dot"></span> Unlocked';
        await performSearch('');
        searchInput.focus();
    } finally {
        isTransitioning = false;
    }
});

async function init() {
    switchState(State.UNLOCK, { loading: true });

    const statusResult = await window.bitty.getStatus();
    if (!isSignInUntouched()) return;

    if (!statusResult.success) {
        switchState(State.UNLOCK, { needsLogin: false });
        statusMessage.textContent = statusResult.error;
    } else if (statusResult.status.status === 'unauthenticated') {
        switchState(State.UNLOCK, { needsLogin: true });
    } else if (!statusResult.unlocked) {
        switchState(State.UNLOCK, { needsLogin: false });
    } else {
        switchState(State.LIST);
        statusIndicator.innerHTML = '<span class="status-dot"></span> Unlocked';
        await performSearch('');
    }
}

init();

async function openSettingsView() {
    if (currentState === State.UNLOCK) return;

    const lockCheck = await window.bitty.isUnlocked();
    if (!lockCheck.unlocked) return;

    previousState = (currentState === State.SETTINGS) ? previousState : currentState;
    switchState(State.SETTINGS);
    selectedSettingIndex = 0;

    const settings = await window.bitty.getSettings();
    populateSettings(settings);
    updateSettingsSelection();
}

function getSettingsRows() {
    return Array.from(settingsView.querySelectorAll('.settings-row'));
}

function updateSettingsSelection() {
    const rows = getSettingsRows();
    rows.forEach((row, i) => {
        row.classList.toggle('focused', i === selectedSettingIndex);
    });

    const focused = rows[selectedSettingIndex];
    if (focused) {
        focused.scrollIntoView({ block: 'nearest' });
    }
}

function handleSettingsKeyboard(e) {
    const rows = getSettingsRows();
    if (rows.length === 0) return;

    const activeEl = document.activeElement;
    const isEditingText = activeEl && (activeEl.tagName === 'INPUT' && activeEl.type === 'text');
    const isEditingNumber = activeEl && (activeEl.tagName === 'INPUT' && activeEl.type === 'number');

    if (isEditingText || isEditingNumber) {
        if (e.key === 'Escape' || e.key === 'Enter') {
            e.preventDefault();
            activeEl.blur();
        }
        return;
    }

    if (e.key === 'ArrowDown' || (e.key === 'Tab' && !e.shiftKey)) {
        e.preventDefault();
        if (selectedSettingIndex < rows.length - 1) {
            selectedSettingIndex++;
        }
        updateSettingsSelection();
        return;
    }

    if (e.key === 'ArrowUp' || (e.key === 'Tab' && e.shiftKey)) {
        e.preventDefault();
        if (selectedSettingIndex > 0) {
            selectedSettingIndex--;
        }
        updateSettingsSelection();
        return;
    }

    if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        const row = rows[selectedSettingIndex];
        if (!row) return;

        const checkbox = row.querySelector('input[type="checkbox"]');
        if (checkbox) {
            checkbox.checked = !checkbox.checked;
            checkbox.dispatchEvent(new Event('change', { bubbles: true }));
            return;
        }

        const select = row.querySelector('select');
        if (select) {
            select.focus();
            select.showPicker?.();
            return;
        }

        const input = row.querySelector('input');
        if (input) {
            input.focus();
            return;
        }
    }
}

function populateSettings(s) {
    settingAutolock.value = String(s.autoLockMinutes);
    settingClipboard.value = String(s.clipboardClearSeconds);
    settingLockOnClose.checked = s.lockOnClose;
    settingLockScreen.checked = s.lockOnScreenLock;
    settingShortcut.value = formatShortcut(s.globalShortcut);
    settingShortcut.dataset.raw = s.globalShortcut;
    settingLaunch.checked = s.launchAtLogin;
    settingDock.checked = s.showInDock;
    settingTheme.value = s.theme;
    settingPosition.value = s.windowPosition;
    settingResults.value = String(s.resultsPerPage);
    settingPwLength.value = String(s.passwordLength);
    settingPwUpper.checked = s.passwordUppercase;
    settingPwLower.checked = s.passwordLowercase;
    settingPwNumbers.checked = s.passwordNumbers;
    settingPwSpecial.checked = s.passwordSpecial;
    settingBwPath.value = s.bwPath;
    settingServer.value = s.serverUrl;
    savedServerUrl = s.serverUrl;
    showServerHint();
}

function collectSettings() {
    return {
        autoLockMinutes: parseInt(settingAutolock.value, 10),
        clipboardClearSeconds: parseInt(settingClipboard.value, 10),
        lockOnClose: settingLockOnClose.checked,
        lockOnScreenLock: settingLockScreen.checked,
        globalShortcut: settingShortcut.dataset.raw || 'Control+Space',
        launchAtLogin: settingLaunch.checked,
        showInDock: settingDock.checked,
        theme: settingTheme.value,
        windowPosition: settingPosition.value,
        resultsPerPage: parseInt(settingResults.value, 10),
        passwordLength: parseInt(settingPwLength.value, 10) || 20,
        passwordUppercase: settingPwUpper.checked,
        passwordLowercase: settingPwLower.checked,
        passwordNumbers: settingPwNumbers.checked,
        passwordSpecial: settingPwSpecial.checked,
        bwPath: settingBwPath.value.trim() || '/opt/homebrew/bin/bw',
        serverUrl: savedServerUrl,
    };
}

let savedServerUrl = '';

function showServerHint(error = '') {
    settingServerHint.textContent = error || SERVER_HINT;
    settingServerHint.classList.toggle('error', Boolean(error));
}

async function saveServerUrl() {
    const url = settingServer.value.trim();
    if (url === savedServerUrl) {
        showServerHint();
        return;
    }

    if (url && !(URL.canParse(url) && new URL(url).protocol === 'https:')) {
        showServerHint('Enter a full address that starts with https://');
        return;
    }

    settingServerHint.textContent = 'Signing out and changing the server…';
    settingServerHint.classList.remove('error');
    savedServerUrl = url;
    await saveSettings();
}

async function saveSettings() {
    const data = collectSettings();
    const saved = await window.bitty.saveSettings(data);

    if (saved.globalShortcut !== data.globalShortcut) {
        settingShortcut.dataset.raw = saved.globalShortcut;
        settingShortcut.value = formatShortcut(saved.globalShortcut);
        showToast('macOS does not accept this shortcut', true);
    }
}

function formatShortcut(raw) {
    if (!raw) return '';
    return raw
        .replace('Control', '⌃')
        .replace('Alt', '⌥')
        .replace('Shift', '⇧')
        .replace('Command', '⌘')
        .replace('Meta', '⌘')
        .replace('Super', '⌘')
        .replace(/\+/g, '')
        .replace('Space', '␣');
}

settingShortcut.addEventListener('keydown', (e) => {
    e.preventDefault();
    e.stopPropagation();

    if (e.key === 'Escape') {
        settingShortcut.blur();
        return;
    }

    if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) return;

    const parts = [];
    if (e.ctrlKey) parts.push('Control');
    if (e.altKey) parts.push('Alt');
    if (e.shiftKey) parts.push('Shift');
    if (e.metaKey) parts.push('Command');

    if (parts.length === 0) return;

    // Electron calls the arrow keys Up, Down, Left and Right.
    const name = e.key.replace(/^Arrow/, '');
    const key = name === ' ' ? 'Space' : name.length === 1 ? name.toUpperCase() : name;
    parts.push(key);

    const raw = parts.join('+');
    settingShortcut.dataset.raw = raw;
    settingShortcut.value = formatShortcut(raw);
    settingShortcut.blur();
    saveSettings();
});

[
    settingAutolock, settingClipboard, settingTheme, settingPosition, settingResults,
].forEach((el) => el.addEventListener('change', saveSettings));

[
    settingLockOnClose, settingLockScreen, settingLaunch, settingDock,
    settingPwUpper, settingPwLower, settingPwNumbers, settingPwSpecial,
].forEach((el) => el.addEventListener('change', saveSettings));

let settingsInputTimer = null;
// Only on Enter: blur also happens when the window hides, and applying a
// half-typed address would sign the user out.
settingServer.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') saveServerUrl();
});

[settingPwLength, settingBwPath].forEach((el) => {
    el.addEventListener('input', () => {
        clearTimeout(settingsInputTimer);
        settingsInputTimer = setTimeout(saveSettings, 500);
    });
});

window.bitty.onOpenSettings(() => {
    openSettingsView();
});

window.bitty.onSyncComplete(async () => {
    if (currentState === State.LIST || currentState === State.DETAIL) {
        await reloadItems();
        statusIndicator.innerHTML = '<span class="status-dot"></span> Unlocked';
        showToast('Vault synced');
    }
});

window.bitty.onHide(() => {
    if (!revealedField) return;
    revealedField = null;
    if (currentState === State.DETAIL && currentItem) renderDetailFields(currentItem);
});

window.bitty.onLocked(() => {
    if (currentState !== State.UNLOCK) switchState(State.UNLOCK, { needsLogin: false });
});

window.bitty.onSyncFailed(() => {
    statusIndicator.innerHTML = '<span class="status-dot offline"></span> Not synced';
});

window.bitty.onUnlockFailed(() => {
    switchState(State.UNLOCK, { needsLogin: false });
    statusMessage.textContent = 'Session expired. Please unlock again.';
    statusMessage.style.color = 'var(--danger)';
    passwordInput.focus();
});
