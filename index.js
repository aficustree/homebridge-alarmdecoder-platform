var Accessory, Service, Characteristic, UUIDGen;
var debug = require('debug')('alarmdecoder');
var alarms = require('./alarmsystems');

module.exports = function(homebridge){
    Accessory = homebridge.platformAccessory;
    Service = homebridge.hap.Service;
    Characteristic = homebridge.hap.Characteristic;
    UUIDGen = homebridge.hap.uuid;
    homebridge.registerPlatform('homebridge-alarmdecoder-platform', 'alarmdecoder-platform', AlarmdecoderPlatform, true);
};

const builtins = ['away', 'stay', 'night', 'panic', 'chime'];

class AlarmdecoderPlatform {
    constructor (log, config, api) {
        this.log = log;
        this.port = config.port;
        this.name = config.name;
        this.switchAccessories = []; //used to hold the state dummy switches
        this.alarmSystem = null; // set of the right class during initPlatform

        this.zoneAccessories = [];  // holds accessories pulled from cache before attachment
        config.DSCorHoneywell ? this.platformType = config.DSCorHoneywell : this.platformType = config.platformType;  // back compatibility

        // setting alarm class type
        let rePlatformType = new RegExp('dsc|honeywell','i');
        if(rePlatformType.exec(this.platformType))
            this.alarmSystem = new alarms.HoneywellDSC(log, config);
        rePlatformType = new RegExp('interlogix|ge|caddx','i');
        if(rePlatformType.exec(this.platformType))
            this.alarmSystem = new alarms.Interlogix(log, config);
        if(!this.alarmSystem) {
            this.log('no system specified, assuming Honeywell, please add platformType variable to your config.json');
            this.alarmSystem = new alarms.HoneywellDSC(log, config);
        }
        const requested = Array.isArray(config.useSwitches) ? config.useSwitches : [];
        this.createSwitch = new Set(requested.filter(name => builtins.includes(name)));
        this.customButtons = new Map();
        if (this.alarmSystem.sendKeys && Array.isArray(config.customButtons)) {
            for (const button of config.customButtons) {
                if (!button || typeof button.name !== 'string' || typeof button.keys !== 'string') continue;
                const name = button.name.trim();
                if (!name || !button.keys.trim() || builtins.includes(name.toLowerCase()) ||
                    this.customButtons.has(name) || name === this.name) continue;
                this.customButtons.set(name, button.keys);
                this.createSwitch.add(name);
            }
        }
        debug('platform class in use: '+this.alarmSystem.constructor.name);

        if(api) {
            this.api = api;
            this.api.on('didFinishLaunching', ()=>{
                this.log('Cached Accessories Loaded');
                this.initPlatform();
                this.listener = require('http').createServer((req, res)=>this.httpListener(req, res));
                this.listener.listen(this.port);
                this.log('listening on port '+this.port);
            });
        }
    }

    // homebridge will restore cached accessories
    configureAccessory(accessory){
        this.log(accessory.displayName, 'Configuring Accessory from Cache');
        accessory.reachable = false; // will turn to true after validated
        this.addAccessory(accessory, false);
    }

    // if cached, no publish, otherwise set publish to true
    addAccessory(accessory, publish) {
        this.log('adding accessory '+ accessory.displayName);
        // accessory.on('identify', (paired, callback) => {
        accessory.on('identify', (callback) => { // fix #16
            this.log(accessory.displayName, 'Identify!!!');
            callback();
        });
        if(accessory.getService(Service.ContactSensor)) {
            accessory.getService(Service.ContactSensor)
                .getCharacteristic(Characteristic.ContactSensorState)
                .on('get', (callback)=>{
                    this.getZoneState(accessory.displayName,callback);
                });
            this.zoneAccessories.push(accessory);
            accessory.getService(Service.AccessoryInformation)
                .setCharacteristic(Characteristic.Model, 'alarmdecoder contact sensor');
        }
        else if(accessory.getService(Service.MotionSensor)) {
            accessory.getService(Service.MotionSensor)
                .getCharacteristic(Characteristic.MotionDetected)
                .on('get', (callback)=>{
                    this.getZoneState(accessory.displayName,callback);
                });
            this.zoneAccessories.push(accessory);
            accessory.getService(Service.AccessoryInformation)
                .setCharacteristic(Characteristic.Model, 'alarmdecoder motion sensor');
        }
        else if(accessory.getService(Service.CarbonMonoxideSensor)) {
            accessory.getService(Service.CarbonMonoxideSensor)
                .getCharacteristic(Characteristic.CarbonMonoxideDetected)
                .on('get', (callback)=>{
                    this.getZoneState(accessory.displayName,callback);
                });
            this.zoneAccessories.push(accessory);
            accessory.getService(Service.AccessoryInformation)
                .setCharacteristic(Characteristic.Model, 'alarmdecoder carbon monoxide sensor');
        }
        else if(accessory.getService(Service.SmokeSensor)) {
            accessory.getService(Service.SmokeSensor)
                .getCharacteristic(Characteristic.SmokeDetected)
                .on('get', (callback)=>{
                    this.getZoneState(accessory.displayName,callback);
                });
            this.zoneAccessories.push(accessory);
            accessory.getService(Service.AccessoryInformation)
                .setCharacteristic(Characteristic.Model, 'alarmdecoder smoke sensor');
        }
        else if(accessory.getService(Service.SecuritySystem)) {
            accessory.getService(Service.SecuritySystem)
                .getCharacteristic(Characteristic.SecuritySystemCurrentState)
                .on('get', (callback)=>this.getAlarmState(callback));
            accessory.getService(Service.SecuritySystem)
                .getCharacteristic(Characteristic.SecuritySystemTargetState)
                .on('get', (callback)=>this.getAlarmState(callback, true))
                .on('set', (state, callback) => this._setTarget(state, callback));
            accessory.getService(Service.AccessoryInformation)
                .setCharacteristic(Characteristic.Model, 'alarmdecoder alarm system');
            this.alarmSystem.accessory = accessory;
        }
        else if(accessory.getService(Service.Switch)){
            accessory.getService(Service.Switch)
                .getCharacteristic(Characteristic.On)
                .on('get',(callback)=>this.getSwitchState(accessory.displayName, callback))
                .on('set',(state,callback)=>{
                    this.setSwitchState(state, accessory.displayName, callback);
                });
            accessory.getService(Service.AccessoryInformation)
                .setCharacteristic(Characteristic.Model, 'alarmdecoder state switch');
            this.switchAccessories.push(accessory);
        }

        accessory.getService(Service.AccessoryInformation)
            .setCharacteristic(Characteristic.Name, accessory.displayName)
            .setCharacteristic(Characteristic.Manufacturer, 'honeywell/dsc/interlogix');

        if (publish) {
            this.log('publishing platform accessory '+accessory.displayName);
            this.api.registerPlatformAccessories('homebridge-alarmdecoder-platform', 'alarmdecoder-platform', [accessory]);
        }
        return accessory;
    }

    async initPlatform() {

        this.log('initalizing platform');

        // if security system wasn't pulled from cache, add
        if(!this.alarmSystem.accessory) {
            this.log('adding security system accessory');
            let uuid = UUIDGen.generate(this.name);
            let newAccessory = new Accessory(this.name, uuid);
            newAccessory.addService(Service.SecuritySystem,this.name);
            newAccessory.reachable=true;
            this.addAccessory(newAccessory,true);
        }
        else
            this.log('found security system from cache, skipping');

        await this._initZonesRetry();
        this._zonesReady = true;
        this._lastOK = 0;
        this._attachZones();
        this._syncSwitches();
        await this._getStateFromAlarm(true);
    }

    _attachZones() {
        for (const zone of this.alarmSystem.alarmZones) {
            if (zone.accessory) continue;
            const name = zone.zoneID + ' ' + zone.name;
            const cached = this.zoneAccessories.find(a => a.displayName === name);
            if (cached) {
                zone.accessory = cached;
                continue;
            }
            const accessory = new Accessory(name, UUIDGen.generate(name));
            const type = /motion/i.test(name) ? Service.MotionSensor :
                /smoke/i.test(name) ? Service.SmokeSensor :
                /carbon/i.test(name) ? Service.CarbonMonoxideSensor : Service.ContactSensor;
            accessory.addService(type, name);
            accessory.reachable = true;
            zone.accessory = accessory;
            this.addAccessory(accessory, true);
        }
    }

    _syncSwitches() {
        const removed = this.switchAccessories.filter(a => !this.createSwitch.has(a.displayName));
        if (removed.length) {
            this.api.unregisterPlatformAccessories('homebridge-alarmdecoder-platform', 'alarmdecoder-platform', removed);
            this.switchAccessories = this.switchAccessories.filter(a => this.createSwitch.has(a.displayName));
        }
        const existing = new Set(this.switchAccessories.map(a => a.displayName));
        for (const name of this.createSwitch) {
            if (existing.has(name)) continue;
            const uuid = UUIDGen.generate(this.customButtons.has(name) ? 'custom:' + name : name);
            if (this.zoneAccessories.some(a => a.UUID === uuid)) {
                this.log('Skipping switch with a duplicate zone name: ' + name);
                continue;
            }
            const accessory = new Accessory(name, uuid);
            accessory.addService(Service.Switch, name);
            accessory.reachable = true;
            this.addAccessory(accessory, true);
        }
    }

    httpListener(req, res) {
        var data = '';

        if (req.method == 'POST') {
            req.on('data', (chunk) => {
                data += chunk;
            });
            req.on('end', () => {
                debug('Received notification and body data:');
                if(this.debug)
                    debug(data.toString());
            });
        }
        res.writeHead(200, {'Content-Type': 'text/plain'});
        res.end();
        debug('Getting current state since ping received');
        this._getStateFromAlarm('notify');
    }

    async _setTarget(state, callback) {
        if (this._writing) return callback(new Error('Alarm command already in progress'));
        this._writing = true;
        let error;
        try {
            const sent = await this.alarmSystem.setAlarmState(state);
            if (sent) await new Promise(resolve => setTimeout(resolve, 2500));
            const refreshed = await this._getStateFromAlarm('notify');
            if (!sent || !refreshed || this.alarmSystem.state !== state)
                error = new Error('Alarm panel did not confirm the requested mode');
        } catch (e) {
            error = new Error('Unable to confirm alarm mode');
        }
        this._writing = false;
        callback(error || null);
    }

    // one API call at a time, shared by all callers; brief fail-fast after an error
    _fetch() {
        if (this._inflight) return this._inflight;
        if (Date.now() - (this._lastFail || 0) < 2000) return Promise.resolve(false);
        this._inflight = Promise.resolve()
            .then(() => this.alarmSystem.getAlarmState())
            .catch(e => { this.log(e && e.message ? e.message : e); return false; })
            .then(ok => {
                this._inflight = null;
                ok = ok && Number.isInteger(this.alarmSystem.state) && this.alarmSystem.state >= 0 && this.alarmSystem.state <= 4;
                if (ok) {
                    this._lastOK = Date.now();
                    if (this.alarmSystem.state !== 4) this._lastNon4 = this.alarmSystem.state;
                }
                else {
                    this._lastOK = 0;
                    this._lastFail = Date.now();
                }
                return !!ok;
            });
        return this._inflight;
    }

    // HomeKit reads. Fresh data (<30s): answer now, refresh in background if >2s old.
    // Older or none: fetch first; if AlarmDecoder unreachable -> error ("No Response"), never stale state.
    _read(callback, value) {
        const answer = ok => {
            const v = ok ? value() : undefined;
            if (v === undefined || v === null) callback(new Error('alarmdecoder: no current data'));
            else callback(null, v);
        };
        const age = Date.now() - (this._lastOK || 0);
        const busy = !!this._inflight; // a fetch is already running: share it, its owner pushes updates
        if (this.alarmSystem.state !== null && age < 30000) {
            answer(true);
            if (age > 2000 && !busy) this._getStateFromAlarm(true);
        }
        else (busy ? this._fetch() : this._getStateFromAlarm(true)).then(answer);
    }

    // keep retrying zone load (10s doubling to 5 min) instead of giving up at startup
    async _initZonesRetry() {
        for (let wait = 10; !(await this.alarmSystem.initZones()); wait = Math.min(wait * 2, 300)) {
            this.alarmSystem.alarmZones.length = 0;
            this.log('zone load failed, retrying in ' + wait + 's');
            await new Promise(r => setTimeout(r, wait * 1000));
        }
        return true;
    }

    async _getStateFromAlarm(report=false) {
        if (report === 'notify' && this._inflight) await this._inflight; // need data newer than the event
        if (!(await this._fetch())) return false;
        /* 0 = stay, 1 = away, 2 = night, 3 = disarmed, 4 = alarm */
        if (this._zonesReady) this._attachZones();
        if(report && this.alarmSystem.accessory) {
            //update alarm
            this.alarmSystem.accessory.getService(Service.SecuritySystem)
                .updateCharacteristic(Characteristic.SecuritySystemCurrentState, this.alarmSystem.state);
            if (this.alarmSystem.state !== 4)
                this.alarmSystem.accessory.getService(Service.SecuritySystem)
                    .updateCharacteristic(Characteristic.SecuritySystemTargetState, this.alarmSystem.state);

            //update switches
            var switchToSet=null;
            switch (this.alarmSystem.state) {
            case 0:
                switchToSet='stay';
                break;
            case 1:
                switchToSet='away';
                break;
            case 2:
                switchToSet='night';
                break;
            case 4:
                switchToSet='panic';
                break;
            default:
                break;
            }
            for(let toggle in this.switchAccessories)
                if (this.switchAccessories[toggle].displayName == switchToSet)
                    this.switchAccessories[toggle].getService(Service.Switch)
                        .updateCharacteristic(Characteristic.On,true);
                else
                    this.switchAccessories[toggle].getService(Service.Switch)
                        .updateCharacteristic(Characteristic.On,false);

            // Push errors for unavailable zones, including motion, smoke and CO.
            for (const zone of this.alarmSystem.alarmZones) {
                if (!zone.accessory) continue;
                const types = [
                    [Service.MotionSensor, Characteristic.MotionDetected],
                    [Service.ContactSensor, Characteristic.ContactSensorState],
                    [Service.CarbonMonoxideSensor, Characteristic.CarbonMonoxideDetected],
                    [Service.SmokeSensor, Characteristic.SmokeDetected]
                ];
                for (const [type, characteristic] of types) {
                    const service = zone.accessory.getService(type);
                    if (!service) continue;
                    const value = this._zoneValue(zone);
                    service.updateCharacteristic(characteristic,
                        value == null ? new Error('Zone state unavailable') : value);
                    break;
                }
            }
        }

        return true;
    }

    _zoneValue(zone) {
        if (!zone || !zone.accessory || typeof zone.faulted !== 'boolean') return undefined;
        return zone.accessory.getService(Service.MotionSensor) ? zone.faulted : Number(zone.faulted);
    }

    getZoneState(displayName, callback) {
        debug('getting state for Zone: '+displayName);
        this._read(callback, () => {
            const z = this.alarmSystem.alarmZones.find(z => (z.zoneID+' '+z.name) == displayName);
            return this._zoneValue(z);
        });
    }

    // target=true for SecuritySystemTargetState (valid 0-3 only)
    getAlarmState(callback, target=false) {
        debug('getting state for Alarm: '+this.name);
        this._read(callback, () => {
            if (!target) return this.alarmSystem.state;
            return this.alarmSystem.state === 4 ? this._lastNon4 : this.alarmSystem.state;
        });
    }

    getSwitchState(switchType, callback) {
        if (this.customButtons.has(switchType)) return callback(null, false);
        debug('getting state for Switch: '+ switchType);
        this._read(callback, () => {
            const st = this.alarmSystem.state;
            return (switchType=='panic' && st==4) || (switchType=='stay' && st==0) ||
                   (switchType=='away' && st==1) || (switchType=='night' && st==2);
        });
    }

    async setSwitchState(state, switchType, callback) {
        debug('setting switch '+switchType+' to '+state);
        if (this.customButtons.has(switchType)) {
            if (!state) return callback(null);
            const sent = await this.alarmSystem.sendKeys(this.customButtons.get(switchType));
            if (!sent) return callback(new Error('Custom command failed'));
            callback(null);
            setTimeout(() => {
                const button = this.switchAccessories.find(a => a.displayName === switchType);
                if (button) button.getService(Service.Switch).updateCharacteristic(Characteristic.On, false);
            }, 250);
            return;
        }
        if (!builtins.includes(switchType)) return callback(new Error('Unknown switch'));
        // All built-in switches, including panic and chime, require disarm on off.
        if (!state)
            await this.setAlarmtoState(Characteristic.SecuritySystemTargetState.DISARM, callback);
        else {
            if (switchType == 'panic')
                this.setAlarmtoState(4, callback);
            else if (switchType == 'away')
                this.setAlarmtoState(Characteristic.SecuritySystemTargetState.AWAY_ARM, callback);
            else if (switchType == 'night')
                this.setAlarmtoState(Characteristic.SecuritySystemTargetState.NIGHT_ARM, callback);
            else if (switchType == 'stay')
                this.setAlarmtoState(Characteristic.SecuritySystemTargetState.STAY_ARM, callback);
            else if (switchType == 'chime')
                this.setAlarmtoState('chime',callback);
            else
                callback('invalid switch type',null);
        }
    }

    async setAlarmtoState(state, callback) {
        debug('setting alarm state to '+state);
        if(await this.alarmSystem.setAlarmState(state))
            callback(null,state);
        else
            callback('set failed',null);
    }
}
