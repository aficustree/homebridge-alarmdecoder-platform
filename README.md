# homebridge-alarmdecoder-platform

Homebridge dynamic platform plugin for the alarmdecoder (alarmdecoder.com) interface to Honeywell/DSC Systems & Interlogix (formerly GE Security, Caddx, NetworX) Systems.

> [!IMPORTANT]
> I no longer have the alarm hardware needed to test this plugin end to end. I use AI coding agents to help keep the plugin and its dependencies current. Automated tests cover simulated panel responses, but I can’t verify how updates work on a physical panel.
>
> If something doesn’t work on your system, please [open an issue](https://github.com/aficustree/homebridge-alarmdecoder-platform/issues/new). If you have a fix, [pull requests](https://github.com/aficustree/homebridge-alarmdecoder-platform/compare) are welcome.

* For Honeywell/DSC: You must have a functioning [alarmdecoder-webapp](https://www.alarmdecoder.com/wiki/index.php/AlarmDecoder_WebApp) for the homebridge plugin to contact (via the rest API). **Please make sure your webapp is updated** with the latest alarmdecoder python package. The alarmdecoder webui must be setup to push alarm events and zone status changes using the enclosed directions.
* For Interlogix/GE: You must have the Interlogix NX-584E board or a NX8E alarm system and an installed and a working installation of the [NX584 Interface Library](https://github.com/kk7ds/pynx584) built by [kk7ds](https://github.com/kk7ds).

This plugin exposes the security system and any configured contact sensors or motion sensors (i.e., the security system's zones) to HomeKit/Homebridge for use in further automations.

**IMPORTANT** For Honeywell/DSC systems, the name of the zone in the AlarmDecoder WebUI  or for Interlogix/GE systems, the name within `config.ini` must have the word 'motion', 'smoke' or 'carbon' in the name for the plugin to use the special motion, smoke or carbon monoxide services, otherwise all zones will load as contact sensors. You can name the zones in `settings->zones->zone name`. **Contact sensors are the default** so you don't have to put 'contact' in the name anywhere.

## Installation

Use Node.js 22.20+ (22.x), 24.x or 26.x and Homebridge 1.8+ or 2.x. See the sample configurations below for the correct API endpoints.

1. Install homebridge using: `npm install -g homebridge`
2. Install homebridge-alarmdecoder-platform using: `npm install -g git+https://github.com/aficustree/homebridge-alarmdecoder-platform#master`
3. Update your configuration file. The Homebridge UI also provides a configuration form.

## Configuration

This module requires that the URLs for getting and setting the security system's state are configured correctly. This has to be done in Homebridge's config.json.
You can find a sample configuration file in this repository.

The configuration options are the following:

Configuration examples can be as noted:

[DSC Example](./sample-dsc-config.json)

[Honeywell Example](./sample-honeywell-config.json)

[Interlogix/GE/NetworX/Caddx](./sample-interlogix-config.json)

* The **name** parameter determines the name of the security system you will see in HomeKit.
* the **key** parameter reflects the API key from the alarmdecoder GUI (honeywell/DSC only)
* The **port** parameter reflects the port the alarmdecoder-sensor will listen for updates from alarmdecoder GUI. This value should be found on the https://alarmdecoder.local/settings/notifications/1/edit page by clicking on the "Custom Settings" tab.
* The **stateURL**, **zoneURL** and **setURL** entries show the URL that the plugin will query for the list of zones, the state of the alarm system (and all faulted zones) and the URL to send virtual keypresses. Replace YOURIP and YOURPORT with the IP and port in the text box at the top of https://alarmdecoder.local/static/swagger/index.html on a standard install.
* The **setPIN** is your PIN that you use to arm/disarm the system. Only type the base pin, do not add the arm/disarm button press (i.e., if you arm the system by typing 12342, your pin is 1234)
* **useSwitches** accepts `away`, `stay`, `night`, `panic` and `chime`. Interlogix supports the first three. Turning **any built-in switch off sends a disarm command**, including panic and chime. Removing a name from the list removes its cached switch on restart.
* **Security** — HomeKit switches may be accessible through Siri or automations without the authentication required by the security system accessory. Leave switches and custom buttons disabled if that access is inappropriate.
* **Panic Key** is the key used to trigger the panic alarm (either silent or audible). By flipping this switch your alarm will go into panic mode (and your neighbors may be displeased).
* The **platformType** should be set to either "DSC", "Honeywell", or "Interlogix" (use Interlogix for GE/Caddx/NetworX panels) depending on the type of alarm panel
* Values for **DSCStay**, **DSCAway**, **DSCReset** and **DSCExit** are DSC specific
* Interlogix plugin does not support panic or chime buttons at this time

## Optional custom buttons (#21, #27)

On Honeywell/DSC with AlarmDecoder, add a `customButtons` array to the platform configuration. Each button sends its exact keypad sequence once when turned on and resets automatically. Switching a custom button off sends nothing. The plugin does not prepend the PIN or look up button names from the AlarmDecoder web UI.

```json
{
  "customButtons": [
    { "name": "Panel function", "keys": "REPLACE_WITH_PANEL_KEYS" }
  ]
}
```

Replace the placeholder before use. Choose unique names distinct from the built-in switches, system and zones. Keep credentials out of button names. Homebridge stores the configuration on disk, so protect it accordingly. Interlogix does not support custom buttons.

## Troubleshooting

- **HTTP 503 (#39)** — Check the AlarmDecoder web app and its connection to the panel. Restarting the web app helped the original reporter. The plugin retries zone discovery automatically with delays from 10 seconds to five minutes.
- **Expected HTTP/ (#31)** — Verify that each API URL uses the web app's API port and correct HTTP or HTTPS scheme, not the raw panel connection or Homebridge notification port. Check the API response from the Homebridge host. If the problem persists, include the plugin, Node, Homebridge and web app versions and a redacted error message. Do not post request headers, keys or PINs.
- **Interlogix (#32)** — A missing or unknown reading makes that sensor unavailable until a valid reading arrives. New named zones appear on the next successful refresh.

## Testing

Run `npm install`, `npm test` and `npm run test:http`. The first suite simulates Homebridge and panel responses. The second uses the installed HTTP client against a loopback server. Neither requires panel credentials.

## Configuration of AlarmDecoder GUI (Honeywell/DSC Only)

* Go to your installation of the Alarmdecoder GUI
* Go to settings
* Notifications
* New Notification
* Notification Type `Custom`
* Under Notification Events Tab
* Select / Tick the following:
  * Alarm system is triggered
  * Alarm system stops signaling
  * A panic has been detected
  * A fire is detected
  * Alarm system is armed
  * Alarm system is disarmed
  * A zone has faulted
  * A zone has been restored
* Under 'custom settings' Tab
* URL = the ip address of your homebridge including the Port i.e. 127.0.0.1:8888
* Path = /
* Method = Post

## Supporting Other Panels

* An [Abstract Base Class](./alarmsystems/base.js) is provided to guide development. All three functions must be overridden and appropriate logic added to the initPlatform function in index.js as to instantiate the right class for your panel (by using the PlatformType variable above).
* The system expect to receive a 'ping' (in the form of an HTTP GET) to the port specified in the config.json. That 'ping' informs the library to query the panel for a full status/zone report `getAlarmState`. This function should update the state variables of any zone and the system itself and return true/false depending on the success of the call.
* During startup, the system will call `initZones` to get a list of all zones. This will be compared with any cached zones and updated accordingly.
* The platform calls `setAlarmState` when HomeKit requests a mode change. Return a boolean indicating whether the command was sent. The platform reads the panel again to confirm the requested target.

## Donations

If you found this useful, free free to donate.

[![paypal](https://www.paypalobjects.com/en_US/i/btn/btn_donateCC_LG.gif)](https://www.paypal.com/cgi-bin/webscr?cmd=_donations&business=64GXC73EV4ANN&currency_code=USD&source=url)

## Reporting issues and contributing fixes

Please include your panel model, plugin version, Homebridge and Node.js versions, steps to reproduce the problem, and what you expected to happen. Remove PINs, API keys and other sensitive details from logs and configuration snippets before posting.

If you submit a pull request, describe how you tested the change and mention which hardware you used, if any.

## License

Copyright 2018, [aficustree](https://github.com/aficustree)

Licensed under the Apache License, Version 2.0 (the "License"); you may not use this file except in compliance with the [License](./LICENSE).
