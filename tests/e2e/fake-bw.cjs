#!/usr/bin/env node
// Stands in for the Bitwarden CLI. Its vault is a folder: `items.json`, plus an
// empty file for each condition a test wants, such as `offline`.
const fs = require('fs');
const path = require('path');

const dir = process.env.FAKE_BW_DIR;
const file = (name) => path.join(dir, name);
const has = (name) => fs.existsSync(file(name));
const readItems = () => JSON.parse(fs.readFileSync(file('items.json'), 'utf-8'));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function fail(message) {
    process.stderr.write(message);
    process.exit(1);
}

async function readStdin() {
    let text = '';
    for await (const chunk of process.stdin) text += chunk;
    return text;
}

async function main() {
    const [command, object, objectId] = process.argv.slice(2);
    const option = (name) => process.argv[process.argv.indexOf(name) + 1];
    fs.appendFileSync(file('calls.log'), `${command}\n`);

    switch (command) {
        case 'status':
            console.log(JSON.stringify({ status: has('logged-out') ? 'unauthenticated' : 'locked' }));
            return;
        case 'lock':
        case 'logout':
            return;
        case 'login':
            if (has('needs-code')) {
                process.stderr.write('? Two-step login code:');
                if ((await readStdin()).trim() !== '123456') fail('Two-step token is invalid. Try again.');
            }
            fs.rmSync(file('logged-out'), { force: true });
            process.stdout.write('SESSION');
            return;
        case 'unlock':
            while (has('hold-unlock')) await sleep(20);
            if (process.env.BW_PASSWORD !== 'pw') fail('Invalid master password.');
            process.stdout.write('SESSION');
            return;
    }

    if (!process.env.BW_SESSION) fail('Vault is locked.');

    switch (command) {
        case 'sync':
            if (has('offline')) fail('request failed, reason: getaddrinfo ENOTFOUND');
            return;
        case 'list':
            if (has('list-fails')) fail('request failed');
            console.log(JSON.stringify(readItems()));
            return;
        case 'get':
            if (object === 'item') {
                console.log(JSON.stringify(readItems().find(({ id }) => id === objectId)));
                return;
            }
            fs.writeFileSync(option('--output'), `content of ${objectId}`);
            return;
        case 'delete':
            if (has('delete-fails')) fail('You do not have permission to delete this item.');
            fs.writeFileSync(file('items.json'), JSON.stringify(readItems().filter(({ id }) => id !== objectId)));
            return;
        case 'edit': {
            const item = JSON.parse(Buffer.from(await readStdin(), 'base64').toString());
            const items = readItems();
            const index = items.findIndex(({ id }) => id === item.id);
            if (items[index].revisionDate !== item.revisionDate) {
                fail('The client copy of this cipher is out of date. Resync the client and try again.');
            }
            items[index] = { ...item, revisionDate: new Date().toISOString() };
            fs.writeFileSync(file('items.json'), JSON.stringify(items));
            console.log(JSON.stringify(items[index]));
            return;
        }
        case 'create': {
            if (object === 'attachment') {
                const items = readItems();
                const item = items.find(({ id }) => id === option('--itemid'));
                const fileName = path.basename(option('--file'));
                item.attachments = [...(item.attachments || []), { id: `att-${fileName}`, fileName, sizeName: '1 KB' }];
                fs.writeFileSync(file('items.json'), JSON.stringify(items));
                console.log(JSON.stringify(item));
                return;
            }
            const item = JSON.parse(Buffer.from(await readStdin(), 'base64').toString());
            const items = readItems();
            items.push({ ...item, id: `new-${items.length}` });
            fs.writeFileSync(file('items.json'), JSON.stringify(items));
            console.log(JSON.stringify(items.at(-1)));
            return;
        }
    }
}

main();
