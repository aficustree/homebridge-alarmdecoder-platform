'use strict';
const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const path = require('path');
function load(file, deps, timer) {
    const mod = { exports: {} };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), {
        module: mod, require(name) {
            assert(Object.prototype.hasOwnProperty.call(deps, name), name);
            return deps[name];
        }, setTimeout: timer, Error, Date
    }, {filename:file});
    return mod.exports;
}
const debug = () => () => {};
const base = load('alarmsystems/base.js', {});
const timers = [];
const tick = () => new Promise(resolve => setImmediate(resolve));
let Platform;
const Service = { SecuritySystem:'security', AccessoryInformation:'info', MotionSensor:'motion' };
const Characteristic = { SecuritySystemCurrentState:'current', SecuritySystemTargetState:'target' };
load('index.js', {debug, './alarmsystems':{}}, (fn, ms) => timers.push({fn, ms}))({
    hap:{Service, Characteristic}, registerPlatform(name, id, ctor) { Platform = ctor; }
});
function fixture() {
    const p = Object.create(Platform.prototype);
    const panel = {state:3, alarmZones:[], getAlarmState: async () => true, setAlarmState: async () => true};
    Object.assign(p, {alarmSystem:panel, log:debug(), switchAccessories:[]});
    const handlers = {}, updates = {};
    const service = {
        getCharacteristic(key) {
            return {on(event, fn) { handlers[key+event] = fn; return this; }};
        },
        updateCharacteristic(key, value) { updates[key] = value; },
        setCharacteristic() { return this; }
    };
    p.configureAccessory({on() {}, getService(type) {
        if (type === 'security' || type === 'info') return service;
    }});
    return {p, panel, handlers, updates};
}
function read(get) {
    return new Promise(resolve => get((error, value) => resolve({error, value})));
}
async function run() {
    const {p, panel, handlers, updates} = fixture();
    let calls = 0;
    panel.getAlarmState = async () => { calls++; return true; };
    const batch = await Promise.all(Array.from({length:20}, () => read(handlers.currentget)));
    assert(batch.every(r => r.value === 3));
    assert.strictEqual(calls, 1);
    const zone = name => read(cb => p.getZoneState(name, cb));
    assert((await zone('99 Missing')).error);
    panel.alarmZones = [
        {zoneID:1, name:'Door', faulted:false, accessory:{getService:() => null}},
        {zoneID:2, name:'Hall', faulted:true, accessory:{getService:t => t === 'motion'}}
    ];
    assert.strictEqual((await zone('1 Door')).value, 0);
    panel.alarmZones[0].faulted = true;
    assert.strictEqual((await zone('1 Door')).value, 1);
    assert.strictEqual((await zone('2 Hall')).value, true);
    assert.strictEqual((await read(cb => p.getSwitchState('away', cb))).value, false);
    assert.strictEqual(calls, 1);
    panel.alarmZones = [];
    console.log('PASS missing zone, contact, motion and cached switch reads');
    panel.state = 4;
    await p._getStateFromAlarm(true);
    assert.strictEqual(updates.current, 4);
    assert.strictEqual((await read(handlers.targetget)).value, 3);
    assert.notStrictEqual(updates.target, 4);
    p._lastOK = Date.now() - 31000;
    panel.getAlarmState = async () => false;
    assert((await read(handlers.currentget)).error);
    assert((await read(handlers.targetget)).error);
    console.log('PASS shared reads, stale errors and alarm target');
    const a = fixture();
    await a.p._getStateFromAlarm(true);
    let finish;
    a.panel.setAlarmState = () => new Promise(resolve => { finish = resolve; });
    const result = read(cb => a.handlers.targetset(1, cb));
    assert.strictEqual((await read(a.handlers.targetget)).value, 3, 'unconfirmed target exposed');
    finish(true);
    await tick();
    while (timers.length) { timers.shift().fn(); await tick(); }
    assert((await result).error, 'panel stayed disarmed');
    assert.strictEqual(a.updates.target, 3);
    console.log('PASS unconfirmed and rejected writes');
    const b = fixture();
    b.panel.getAlarmState = async () => { b.panel.state = 1; return true; };
    const success = read(cb => b.handlers.targetset(1, cb));
    await tick();
    timers.shift().fn();
    assert.strictEqual((await success).error, null);
    assert.strictEqual(b.updates.target, 1);
    b.panel.getAlarmState = async () => false;
    await b.p._getStateFromAlarm(true);
    assert((await read(b.handlers.currentget)).error);
    const c = fixture();
    c.panel.state = 4;
    assert((await read(c.handlers.targetget)).error);
    let attempts = 0;
    c.panel.initZones = async () => {
        assert.strictEqual(c.panel.alarmZones.length, 0);
        c.panel.alarmZones.push({});
        return ++attempts === 8;
    };
    const ready = c.p._initZonesRetry();
    for (const delay of [10,20,40,80,160,300,300]) {
        await tick();
        const timer = timers.shift();
        assert.strictEqual(timer.ms, delay * 1000);
        timer.fn();
    }
    assert(await ready);
    console.log('PASS confirmed writes, offline errors, cold alarm and zone retries');
    const logs = [];
    const fail = async (url, config) => {
        assert.strictEqual(config.timeout, 5000);
        throw {config};
    };
    const deps = {debug, './base.js':base, axios:{get:fail}};
    const Honeywell = load('alarmsystems/honeywell.js', deps).HoneywellDSC;
    const h = new Honeywell(m => logs.push(m), {key:'dummy-secret'});
    assert.strictEqual(h.axiosHeaderConfig.timeout, 5000);
    assert.strictEqual(await h.getAlarmState(), false);
    assert(!JSON.stringify(logs).includes('dummy-secret'));
    const Interlogix = load('alarmsystems/interlogix.js', deps).Interlogix;
    const i = new Interlogix(m => logs.push(m), {setPIN:'dummy-pin'});
    i.state = 1;
    assert.strictEqual(await i.setAlarmState(3), false);
    assert.strictEqual(i.state, 1);
    assert(!i.axiosConfig.params);
    assert(!JSON.stringify(logs).includes('dummy-pin'));
    console.log('PASS request timeout, error redaction and failed Interlogix command');
}
const watchdog = setTimeout(() => { throw new Error('Unresolved test callback'); }, 3000);
run().then(() => clearTimeout(watchdog), e => {
    clearTimeout(watchdog);
    console.error(e);
    process.exitCode = 1;
});
