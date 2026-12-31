var alarms = require('./base.js');
var axios = require('axios');

class Interlogix extends alarms.AlarmBase {
    constructor (log, config) {
        super(log);
        this.axiosConfig = {timeout:5000, headers:{
            'Content-Type':'application/json',
            'Accept':'application/json'
        }};
        this.stateURL = config.stateURL;
        this.zoneURL = config.zoneURL;
        this.setURL = config.setURL;
        this.setPIN = config.setPIN;
    }

    // Preserve accessory references across polls. Missing readings are unknown, not closed.
    _syncZones(rows) {
        const zones = new Map(this.alarmZones.map(zone => [String(zone.zoneID), zone]));
        for (const zone of this.alarmZones) zone.faulted = null;
        for (const row of rows) {
            if (!row || row.number == null || String(row.number).trim() === '') continue;
            const id = String(row.number);
            let zone = zones.get(id);
            if (!zone) {
                if (!row.name) continue;
                zone = new alarms.AlarmZone(row.number, row.name, JSON.stringify(row.type_flags));
                zones.set(id, zone);
                this.alarmZones.push(zone);
            }
            if (row.state === true || row.state === 1) zone.faulted = true;
            else if (row.state === false || row.state === 0) zone.faulted = false;
            else zone.faulted = null;
        }
    }

    async getAlarmState() {
        var response = null;
        try {
            // query zone status
            response = await axios.get(this.zoneURL,this.axiosConfig);
            const rows = response.data && response.data.zones;
            if (response.status !== 200 || !Array.isArray(rows) || !rows.length)
                throw new Error('Invalid Interlogix zone response');

            // query partition status
            response = await axios.get(this.stateURL,this.axiosConfig);
            if ((response.status==200 || response.status==204) && response.data) {
                let mainPartition = response.data['partitions'][0];
                let stayArmed = mainPartition.condition_flags.includes('Entryguard (stay mode)');
                if (!(mainPartition.armed || mainPartition.condition_flags.includes('Instant')))
                    this.state = 3; //disarmed
                else { // either alarmed or armed
                    var alarmingConditions = ['Siren on', 'Steady siren on', 'Fire'];
                    if (alarmingConditions.some(element => mainPartition.condition_flags.includes(element)))
                        this.state = 4; //alarming
                    else if(stayArmed)
                        this.state = 0; //stay|home
                    else if(mainPartition.condition_flags.includes('Instant'))
                        this.state = 2; //night|instant
                    else
                        this.state = 1; //away | exiting
                }
            }
            else
                throw 'getAlarmState failed at partition query with response status of '+response.status;

            this._syncZones(rows);
            return true;
        }
        catch (e) {
            this.log(e && e.message ? e.message : 'Interlogix request failed');
            return false;
        }
    }

    /* 0 = stay, 1 = away, 2 = night, 3 = disarmed, 4 = alarm */
    async setAlarmState(state) {
        try {
            let params;
            switch(state) {
            case 0: // stay | home
                params = {'cmd':'arm','type':'stay'};
                break;
            case 1: // away | exit
                params = {'cmd':'arm','type':'exit'};
                break;
            case 2: // night (use interlogix auto)
                params = {'cmd':'arm','type':'auto'};
                break;
            case 3: // disarmed
                params = {'cmd':'disarm','type':'stay','master_pin':this.setPIN};
                break;
            case 4: // alarming | panic
                throw 'panic button not supported';
            case 'chime':
                throw 'chime button not supported';
            }
            var response = await axios.get(this.setURL, Object.assign({}, this.axiosConfig, {params}));
            if(response.status==200 || response.status==204) //should be a 204
                return true;
            else
                throw 'setAlarmState failed with response status of '+response.status;
        } catch(e) {
            this.log(e && e.message ? e.message : 'Interlogix request failed');
            return false;
        }
    }

    async initZones() {
        try {
            var response = await axios.get(this.zoneURL,this.axiosConfig);
            if ((response.status==200 || response.status==204) && response.data && Array.isArray(response.data.zones) && response.data.zones.length > 0) {
                this._syncZones(response.data.zones);
            }
            else
                throw 'initZones failed or generated null data with response status of '+response.status+' with data of '+JSON.stringify(response.data);    
            return true;
        }
        catch(e) {
            this.log(e && e.message ? e.message : 'Interlogix request failed');
            return false;
        }
    }
}

module.exports.Interlogix = Interlogix;