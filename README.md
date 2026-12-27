# SC MFD

Touchscreen MFD for Star Citizen: live ship and character telemetry, action buttons and 3D ship holograms, in the browser or as a desktop app.

![Flight page](docs/images/flight.webp)

> Unofficial fan project, not affiliated with Cloud Imperium Games. The interface is currently in French only.
> The screenshots below come from the built-in demo mode.

## Contents

- [Features](#features)
- [Requirements](#requirements)
- [Installation](#installation)
- [Running it](#running-it): [desktop app](#desktop-app-electron) or [web](#web-mode)
- [Connecting to the game](#connecting-to-the-game)
- [Options](#options)
- [Building your own page](#building-your-own-page)
- [Troubleshooting](#troubleshooting)
- [License](#license)

## Features

### Flight (*Pilotage*)

Speed, heading, altitude, fuel, boost, G-force, landing gear and quantum navigation, around a 3D hologram of the ship you are flying. The hologram follows the landing gear and changes color with hull damage. Models are downloaded on first use, then kept in a local cache and updated automatically.

In ground vehicles, for which the game sends very little telemetry, the page switches to a panel with the vehicle's hologram and its main controls.

### Character (*Personnage*)

Health, heart rate, temperature, oxygen, hunger, thirst, radiation and surrounding atmosphere. Injured body parts light up on the skeleton according to their severity.

![Character page](docs/images/character.webp)

### Systems (*Systèmes*)

Flight assists, power, doors, hull, shields and warning lights. Widgets marked **Soon™** are limited by what the game currently exposes: for example, it does not send the power distribution.

![Systems page](docs/images/systems.webp)

### Combat

Weapon status, countermeasures, targeting settings, shields, hull and missile alerts.

![Combat page](docs/images/combat.webp)

### Session

Server and shard, current location and jurisdiction, tracked contract, purchases, combat log and event journal. Telemetry comes first; `Game.log` is only read for what telemetry does not provide.

![Session page](docs/images/session.webp)

### Customizable layout

Tap the pencil to move, resize, hide or add widgets on any page. Any telemetry variable can be added as a tile, and layouts are saved automatically.

![Customize mode](docs/images/customize.webp)

### And also

- Automatic page switching when you sit down or stand up
- Red screen edges when you or your ship take damage, and a quantum travel effect with the time remaining
- Screen picker in the desktop app, which remembers your choice

![Screen picker](docs/images/screens.webp)

## Requirements

- Windows, on the same PC as the game
- [Node.js](https://nodejs.org) 22.12 or later
- Star Citizen 5.0 or later for all features. 4.10 works in read-only mode, with less data.

## Installation

```bash
git clone https://github.com/Syno0/SC-MFD.git
cd SC-MFD
npm install
```

## Running it

| | Desktop app (Electron) | Web |
|---|---|---|
| **With the game** | `npm run app` | `npm start` |
| **Demo, without the game** | `npm run app:mock` | `npm run mock` |
| **Best for** | a touchscreen connected to the gaming PC | a browser window, a tablet or a phone |

Both modes use the same local server, called the *bridge*, on port 8742.

### Desktop app (Electron)

```bash
npm run app
```

The MFD opens full screen on your touchscreen or secondary display. Touching it **does not take focus away from the game**, which a regular browser window cannot do.

The app starts the bridge if it is not already running. Use the screen button at the top right to move the MFD to another display. The tray icon lets you reload, restart or quit.

### Web mode

```bash
npm start
```

Then open <http://localhost:8742/mfd.html>.

To use a tablet or phone on the same network:

```bash
npm start -- --host 0.0.0.0
```

Then open `http://<your-pc-ip>:8742/mfd.html` on the device.

> **Warning:** the pages have no login. With `--host 0.0.0.0`, anyone on your network can read your telemetry and trigger in-game actions. Add `--no-trigger` to make it read-only.

## Connecting to the game

1. In the game options, turn on **Game Telemetry**. Also turn on **Game Telemetry Actions** to use the buttons, and **Debug Info** to show FPS and ping.
2. Start the MFD and enter the game world. Data starts flowing once your character has spawned.

The game protects telemetry with a passphrase, which the bridge normally reads from your game profile. If that fails, copy it from **Game Telemetry Passphrase** in the game options, then in the MFD tap the pencil, **Système** and **Coller** (paste).

## Options

Add options after `--`, for example `npm start -- --port 9000`.

| Option | Environment variable | Default | Purpose |
|---|---|---|---|
| `--port <n>` | `MFD_PORT` | `8742` | Port used by the pages |
| `--host <address>` | `MFD_HOST` | `127.0.0.1` | `0.0.0.0` opens the pages to your local network |
| `--no-trigger` | `MFD_NO_TRIGGER=1` | off | Read-only: refuses every action |
| `--game <host:port>` | `SC_GAME_ADDR` | `127.0.0.1:2942` | Address of the game's telemetry service |
| `--game-dir <path>` | `SC_GAME_DIR` | auto | `StarCitizen` folder, used to find `Game.log` |
| `--no-gamelog` | | off | Never reads `Game.log` |
| `--passphrase <text>` | `SC_TELEMETRY_PASSPHRASE` | auto | Telemetry passphrase |

For the desktop app, use the environment variables. `MFD_DISPLAY=<n>` also forces a display, counting from 0.

Other commands:

| Command | Purpose |
|---|---|
| `npm run list-actions` | Lists the actions the game accepts |
| `npm run diag` | Tests the connection to the game |
| `npm run holo -- --all` | Downloads every hologram in advance (about 1.4 GB) |

## Building your own page

The bridge converts the game's gRPC stream into WebSocket messages that a browser can read:

```
Star Citizen  ── gRPC ──►  server/bridge.js  ── WebSocket + HTTP ──►  public/*.html
```

The telemetry explorer at <http://localhost:8742/explorer.html> shows every variable live, logs what changes and lets you test actions.

![Telemetry explorer](docs/images/explorer.webp)

Add an HTML file to `public/` and use the client library:

```html
<script type="module">
  import { SCTelemetry } from './js/sc-telemetry.js';
  const sc = new SCTelemetry();

  sc.watch('vehicle.state.flight.instruments.speed', (v = 0) => {
    document.title = `${v.toFixed(0)} m/s`;
  });

  // Returns { ok, status, message }
  const toggleLights = () => sc.trigger('v_lights');
</script>
```

| Endpoint | Purpose |
|---|---|
| `GET /api/status` | State of the connection to the game |
| `GET /api/frame` | Latest full telemetry frame |
| `GET /api/schema` | All available fields |
| `GET /api/actions` | Actions the game accepts |
| `POST /api/actions/trigger` | Triggers an action: `{"action": "v_lights", "hold_ms": 500}` (`hold_ms` is optional) |
| `WS /ws` | Live stream |

The variables are described in [docs/variables.md](docs/variables.md) (in French).

## Troubleshooting

- **The MFD stays disconnected:** check that Game Telemetry is on and that you have spawned, then run `npm run diag`.
- **"Le pont tourne déjà":** the bridge is already running. Just open the address shown.
- **The port is used by another program:** choose another one with `npm start -- --port 8743`.
- **Everything stopped after a game patch:** the telemetry API can change between releases, so the MFD may need an update.

## Credits

- Star Citizen telemetry API by Cloud Imperium Games: [official SDK](https://github.com/cig-oss/starcitizen-sdk)
- Ship models served by the [FleetYards](https://fleetyards.net) API
- Early telemetry schema reference: [SpartanWolf723/sc-telemetry-api](https://github.com/SpartanWolf723/sc-telemetry-api)
- 3D rendering with [three.js](https://threejs.org)

Star Citizen®, its ships and related content are the property of Cloud Imperium Rights LLC and Cloud Imperium Rights Ltd.

## License

Released under the [Apache License 2.0](LICENSE). You are free to use, modify and fork it, including commercially. If you redistribute it or a fork, keep the license and the attribution in [NOTICE](NOTICE), and state which files you changed.

Material that comes from Star Citizen is not covered by this license; it is listed in [NOTICE](NOTICE).
