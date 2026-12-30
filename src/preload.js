const { contextBridge, ipcRenderer } = require('electron');

function onChannel(channel, callback) {
    ipcRenderer.removeAllListeners(channel);
    ipcRenderer.on(channel, callback);
}

contextBridge.exposeInMainWorld('bitty', {
    searchVault: (query) => ipcRenderer.invoke('vault:search', query),
    getItemDetails: (id) => ipcRenderer.invoke('vault:item', id),
    copyField: (id, field) => ipcRenderer.invoke('vault:copy', id, field),
    getTotp: (id) => ipcRenderer.invoke('vault:totp', id),
    scanTotp: (id, skipClipboard) => ipcRenderer.invoke('vault:scanTotp', id, skipClipboard),
    saveTotp: (id, clearClipboard) => ipcRenderer.invoke('vault:saveTotp', id, clearClipboard),
    cancelTotp: () => ipcRenderer.invoke('vault:cancelTotp'),
    downloadAttachment: (id, attachmentId) => ipcRenderer.invoke('vault:downloadAttachment', id, attachmentId),
    addAttachment: (id) => ipcRenderer.invoke('vault:addAttachment', id),
    isUnlocked: () => ipcRenderer.invoke('vault:isUnlocked'),
    getStatus: () => ipcRenderer.invoke('vault:status'),
    unlock: (password) => ipcRenderer.invoke('vault:unlock', password),
    login: (email, password) => ipcRenderer.invoke('vault:login', email, password),
    submitCode: (code, password) => ipcRenderer.invoke('vault:submitCode', code, password),
    lock: () => ipcRenderer.invoke('vault:lock'),
    syncVault: () => ipcRenderer.invoke('vault:sync'),
    createItem: (data) => ipcRenderer.invoke('vault:create', data),
    updateItem: (id, changes, totpOptions) => ipcRenderer.invoke('vault:update', id, changes, totpOptions),
    deleteItem: (id) => ipcRenderer.invoke('vault:delete', id),
    generatePassword: (options) => ipcRenderer.invoke('vault:generatePassword', options),
    openUrl: (url) => ipcRenderer.invoke('shell:openUrl', url),
    dismiss: () => ipcRenderer.invoke('window:dismiss'),
    getSettings: () => ipcRenderer.invoke('settings:get'),
    saveSettings: (settings) => ipcRenderer.invoke('settings:save', settings),
    onShow: (callback) => onChannel('window:show', callback),
    onHide: (callback) => onChannel('window:hide', callback),
    onLocked: (callback) => onChannel('vault:locked', callback),
    onOpenSettings: (callback) => onChannel('window:openSettings', callback),
    onSyncComplete: (callback) => onChannel('vault:syncComplete', callback),
    onSyncFailed: (callback) => onChannel('vault:syncFailed', callback),
    onUnlockFailed: (callback) => onChannel('vault:unlockFailed', callback),
});
