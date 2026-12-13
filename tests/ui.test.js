const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, existsSync } = require('node:fs');
const { resolve, dirname } = require('node:path');
const vm = require('node:vm');
const root = resolve(__dirname, '..');
const read = file => readFileSync(resolve(root, file), 'utf8');

test('manifest, HTML, and CSS assets exist', () => {
    const m = JSON.parse(read('manifest.json'));
    for (const [size, file] of Object.entries(m.icons)) {
        const png = readFileSync(resolve(root, file));
        assert.equal(png.readUInt32BE(16), Number(size));
        assert.equal(png.readUInt32BE(20), Number(size));
    }
    for (const file of [m.background.service_worker, ...m.content_scripts.flatMap(s => s.js), ...Object.values(m.action.default_icon)]) {
        assert.ok(existsSync(resolve(root, file)), file);
    }
    for (const [, path] of read(m.background.service_worker).split(');')[0].matchAll(/'([^']+)'/g)) {
        assert.ok(existsSync(resolve(root, dirname(m.background.service_worker), path)), path);
    }
    for (const file of [m.options_page, m.action.default_popup, 'src/shared/ui.css']) {
        for (const [, path] of read(file).matchAll(/(?:src="|href="|url\(')(?!https:)([^"']+)/g)) {
            assert.ok(existsSync(resolve(root, dirname(file), path)), path);
        }
    }
});

function control() {
    const classes = new Set();
    return {
        style: {}, classList: {
            contains: key => classes.has(key),
            toggle(key, on = !classes.has(key)) {
                if (on) classes.add(key); else classes.delete(key);
                return on;
            }
        },
        get valueAsNumber() { return Number(this.value); },
        checkValidity() { return !!this.value; },
        addEventListener(event, fn) { this[event] = fn; },
        setAttribute() {}
    };
}

async function page(name, data = {}) {
    const html = read(`src/${name}/${name}.html`);
    const ids = Object.fromEntries([...html.matchAll(/id="([^"]+)"/g)].map(([, id]) => [id, control()]));
    const days = Array.from({length: 7}, (_, day) => ({...control(), dataset: {day}}));
    if (ids['bonus-checkbox']) ids['bonus-checkbox'].parentElement = control();
    const main = control();
    const local = {
        get(defaults, callback) {
            const result = {...defaults, ...data};
            return callback ? callback(result) : Promise.resolve(result);
        },
        async set(change) { Object.assign(data, change); }
    };
    const chrome = {storage: {local, onChanged: control()}, tabs: {query: async () => []}, runtime: {sendMessage: async () => {}}};
    const document = {getElementById: id => ids[id], querySelector: () => main, querySelectorAll: () => days, documentElement: {dataset: {}, setAttribute() {}}};
    const ctx = vm.createContext({chrome, document, confirm: () => true, setTimeout() {}, clearTimeout() {}});
    chrome.storage.onChanged.addListener = fn => { ctx.changed = fn; };
    await vm.runInContext(read('src/shared/preferences.js') + read(`src/${name}/${name}.js`), ctx);
    return {ctx, ids, days, main, local, data};
}

test('invalid weekdays and times are rejected; unrelated settings do not reschedule', async () => {
    const {ctx, days, ids, main, data} = await page('settings', {scheduleDays: [2], autoScheduleEnabled: true});
    for (const value of [[], [9], [-1], ['2'], null]) assert.equal(ctx.validDays(value), false);
    assert.equal(ctx.validDays([0, 6]), true);
    for (const time of ['24:00', '10:60', '', null]) assert.equal(ctx.validTime(time), false);
    days[2].click();
    assert.ok(days[2].classList.contains('active'));
    let messages = 0;
    ctx.chrome.runtime.sendMessage = async () => messages++;
    ids['schedule-notifications'].checked = false;
    await main.change();
    assert.equal(messages, 0);
    ids['reset-settings'].click();
    assert.equal(data.autoScheduleEnabled, false);
});

test('failed writes restore saved preferences', async () => {
    const {ids, local, main} = await page('settings', {scheduleXP: 80});
    local.set = async () => { throw Error('write failed'); };
    ids['schedule-xp'].value = 20;
    await main.change();
    assert.equal(ids['schedule-xp'].value, 80);
    assert.match(ids['status-message'].textContent, /Could not save/);
});

test('invalid input blocks Start, completion renders once, unrelated tabs cannot reload', async () => {
    const {ctx, ids} = await page('popup', {defaultXP: 100});
    ids['xp-input'].reportValidity = () => false;
    ids['execute-button'].click();
    ctx.render('running', 64);
    assert.equal(ids['progress-text-span'].textContent, '64%');
    const change = {lastProgressUpdate: {newValue: {type: 'duolingo_completed', data: {totalXP: 104}}}};
    ctx.changed(change, 'local');
    ctx.changed(change, 'local');
    assert.equal(ids['exp-counter'].textContent, '104 XP earned');
    assert.equal(ids['execute-button'].textContent, 'Start');
    ctx.chrome.tabs.query = async query => { assert.equal(query.url, 'https://www.duolingo.com/*'); return []; };
    await ids['reload-button'].click();
    assert.ok(ids['reload-button'].disabled);
});

test('upgrade discards only the obsolete credential cache', async () => {
    const removed = [];
    let install;
    const chrome = {
        runtime: {onInstalled: {addListener(fn) { install = fn; }}, onMessage: {addListener() {}}},
        storage: {local: {remove(key) { removed.push(key); }}}
    };
    vm.runInNewContext(read('src/shared/preferences.js') + read('src/background/worker.js'), { chrome, importScripts() {} });
    await install({ reason: 'update' });
    assert.deepEqual(removed, ['storedJWT']);
});

test('popup uses fresh defaults and respects a saved dark theme', async () => {
    const fresh = await page('popup');
    assert.equal(fresh.ids['xp-input'].value, 10);
    assert.equal(fresh.ids['bonus-checkbox'].checked, false);
    assert.equal(fresh.ctx.document.documentElement.dataset.theme, 'light');
    const saved = await page('popup', {theme: 'dark', defaultXP: 35, defaultBonus: true});
    assert.equal(saved.ctx.document.documentElement.dataset.theme, 'dark');
    assert.equal(saved.ids['xp-input'].value, 35);
    assert.equal(saved.ids['bonus-checkbox'].checked, true);
});

test('recent completion is restored but stale results do not replace the idle screen', async () => {
    const lastProgressUpdate = {type: 'duolingo_completed', timestamp: Date.now(), data: {totalXP: 13}};
    const recent = await page('popup', {lastProgressUpdate});
    assert.equal(recent.ids['exp-counter'].textContent, '13 XP earned');
    lastProgressUpdate.timestamp -= 31 * 60000;
    const stale = await page('popup', {lastProgressUpdate});
    assert.ok(!stale.ids['progress-section'].classList.contains('complete'));
});

test('Reload dismisses only the displayed completion after Chrome accepts the reload', async () => {
    const data = {lastProgressUpdate: {type: 'duolingo_completed', timestamp: Date.now(), data: {totalXP: 13}}};
    const {ctx, ids} = await page('popup', data);
    ctx.chrome.tabs.query = async () => [{id: 42}];
    ctx.window = {close() {}};
    ctx.alert = () => {};
    ctx.chrome.tabs.reload = async () => { throw Error('Tab closed'); };
    await ids['reload-button'].click();
    assert.equal(data.dismissedCompletion, undefined);
    ctx.chrome.tabs.reload = async id => assert.equal(id, 42);
    await ids['reload-button'].click();
    const reopened = await page('popup', data);
    assert.ok(!reopened.ids['progress-section'].classList.contains('complete'));
    data.lastProgressUpdate.timestamp++;
    const next = await page('popup', data);
    assert.equal(next.ids['exp-counter'].textContent, '13 XP earned');
});
