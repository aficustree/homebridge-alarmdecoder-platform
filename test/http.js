'use strict';
// Exercise the installed HTTP client using only loopback and synthetic credentials.
const assert = require('node:assert/strict');
const http = require('node:http');
const {once} = require('node:events');
const {HoneywellDSC, Interlogix} = require('../alarmsystems');
const requests = [];
const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const url = new URL(req.url, 'http://localhost');
    requests.push({path:url.pathname, params:url.searchParams, auth:req.headers.authorization, body});
    res.setHeader('Content-Type', 'application/json');
    switch (url.pathname) {
    case '/panel': return res.end(JSON.stringify({panel_armed:true, panel_zones_faulted:[1]}));
    case '/zones': return res.end(JSON.stringify({zones:[{zone_id:1, number:1, name:'Door', state:true}]}));
    case '/partitions': return res.end(JSON.stringify({partitions:[{armed:false, condition_flags:[]}]}));
    case '/command': res.writeHead(204); return res.end();
    default: res.writeHead(503); res.end();
    }
});

async function run() {
    process.env.NO_PROXY = process.env.no_proxy = '127.0.0.1,localhost';
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const root = 'http://127.0.0.1:' + server.address().port;
    const config = {key:'dummy-key', setPIN:'dummy-pin', zoneURL:root+'/zones',
        stateURL:root+'/panel', setURL:root+'/command'};
    const logs = [];
    const log = msg => logs.push(msg);
    const h = new HoneywellDSC(log, config);
    assert(await h.initZones());
    assert(await h.getAlarmState());
    assert.equal(h.state, 1);
    assert.equal(h.alarmZones[0].faulted, true);
    assert(await h.setAlarmState(3));
    assert.equal(requests.at(-1).auth, config.key);
    assert.deepEqual(JSON.parse(requests.at(-1).body), {keys:'dummy-pin1'});
    h.stateURL = root+'/unavailable';
    assert.equal(await h.getAlarmState(), false);
    const nx = new Interlogix(log, {...config, stateURL:root+'/partitions'});
    assert(await nx.initZones());
    assert(await nx.setAlarmState(3));
    assert.equal(requests.at(-1).params.get('master_pin'), config.setPIN);
    assert(await nx.getAlarmState());
    assert.equal(nx.state, 3);
    for (const req of requests.filter(r => r.path !== '/command')) assert.equal(req.params.size, 0);
    assert(!/dummy-key|dummy-pin/.test(JSON.stringify(logs)));
    console.log('PASS Axios reads, command bodies, 503 and request isolation');
}
run().catch(err => { console.error(err); process.exitCode = 1; }).finally(() => server.close());
