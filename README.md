# SC MFD

Touchscreen MFD for Star Citizen: live ship and character telemetry, action buttons and 3D ship holograms, in the browser or as a desktop app.

**Best on a small external touchscreen (around 10")**, placed next to your main monitor. It also adapts to any other screen size.

**[Try the live demo](https://mfd.sb-pro.fr)**: no installation, no game needed.

**Question or problem?** [Open an issue](https://github.com/Syno0/SC-MFD/issues/new).

![Flight page](docs/images/flight.webp)

> Unofficial fan project, not affiliated with Cloud Imperium Games. The interface is in English by default, using the game's own terms, and also available in [French](#language).
> The MFD screenshots below come from the built-in demo mode.

## Contents

- [Install](#install): [installer](#option-1-the-installer) or [from source](#option-2-from-source)
- [Privacy](#privacy)
- [How it works](#how-it-works)
- [Features](#features)
- [Running from source](#running-from-source)
- [Connecting to the game](#connecting-to-the-game)
- [Options](#options)
- [Building your own page](#building-your-own-page)
- [Troubleshooting](#troubleshooting)
- [License](#license)

## Install

**If you trust me, use the exe. If you don't, check the source code and install it manually.** Both give you the same app.

You need Windows, on the same PC as the game. Star Citizen 5.0 or later gives you every feature; 4.10 works in read-only mode, with less data.

### Option 1: the installer

1. Download `SC-MFD-Setup-x.y.z.exe` from the [latest release](https://github.com/Syno0/SC-MFD/releases/latest).
2. Run it. Nothing else to install, and no administrator rights needed.
3. [Turn on telemetry in the game](#connecting-to-the-game).

Windows may show **"Windows protected your PC"** because the exe is not signed (certificates are expensive). Click **More info**, then **Run anyway**.

Each exe is built by [GitHub Actions](.github/workflows/release.yml) from the public source code, not on my PC. To check that your download is the published file, compare its fingerprint with `SHA256SUMS.txt` in the release:

```powershell
Get-FileHash .\SC-MFD-Setup-0.4.0.exe
```

When a new version is out, an **Update** button appears at the top of the MFD and opens its download page. Run the new installer: your settings are kept. To remove the app, use Windows Settings > Apps. Downloaded models and settings stay in `%APPDATA%\sc-mfd`, which you can delete.

### Option 2: from source

Read the code first if you like: the parts that touch your files and the network are all in [`server/`](server) and [`desktop/`](desktop). You need [Node.js](https://nodejs.org) 22.12 or later.

```bash
git clone https://github.com/Syno0/SC-MFD.git
cd SC-MFD
npm install
npm run app
```

You can also build the installer yourself with `npm run dist`; it ends up in `dist/`.

## Privacy

**Your data stays on your PC.** SC MFD has no account, no analytics, no tracking and no server of its own. Nothing in the code analyzes your data or sends your telemetry or `Game.log` anywhere.

| What it reads | Why |
|---|---|
| The telemetry service provided by CIG in the game | Everything shown about your character and ship |
| `Game.log` | What telemetry does not provide: server, purchases, combat log, contract objective positions… |
| The game's old logs (`logbackups`), first and last lines only | Your total play time. Start and end times are kept in `playtime.json`, in `%APPDATA%\sc-mfd` on your PC |
| The game's 10 most recent old logs, up to 14 days old, in full | Injuries your character still has from earlier sessions. The time they were last cleared is kept in `injuries.json`, in the same folder |
| `USER.cfg` and the game profile (`attributes.xml`) | Only to find the telemetry passphrase, which is only sent to the game on your PC |

The map's place names and positions come with the app; it does not read your game files for them. Your last known position and latest jumps stay in the MFD's local storage.

It does not read the game's memory or modify its files. Buttons go through the game's official telemetry actions.

**It only goes on the internet for two things**, and never sends player data. As with any website, the service contacted sees your IP address.

- **3D models:** the app asks the public [FleetYards](https://fleetyards.net) API for its ship list and for the model of the ship you are in. FleetYards sees which model is requested. Models are then cached on your PC. The code is in [`server/holo.js`](server/holo.js).
- **New versions:** at startup, then every hour, the app asks GitHub for the number of the latest release. If it is newer than yours, an **Update** button appears at the top of the MFD and opens the release page in your browser. Nothing is downloaded or installed automatically. To turn this off, use [`--no-update-check`](#options). The code is in [`server/update.js`](server/update.js).

By default, the pages can only be opened from your own PC, and other websites are blocked from connecting to them. They are only reachable from your network if you [ask for it](#web-mode).

## How it works

```mermaid
flowchart LR
  subgraph PC["Your PC"]
    subgraph SC["Star Citizen"]
      T["Telemetry service<br/>(by CIG)"]
      L["Game.log"]
    end
    B["Bridge<br/>(local server)"]
    A["Desktop app<br/>(touchscreen)"]
    W["Web browser"]
  end
  F["FleetYards<br/>(internet)"]
  G["GitHub<br/>(internet)"]

  T -- "live data" --> B
  B -- "button actions" --> T
  L -- "read only" --> B
  B <--> A
  B <--> W
  F -. "3D ship models only" .-> B
  G -. "latest version number" .-> B
```

- **Star Citizen** shares live data through its telemetry service, and writes events to `Game.log`.
- **The bridge** is a small local program that reads both and passes them to the pages. Browsers cannot talk to the game directly.
- **The desktop app** shows the pages full screen on your touchscreen. It starts the bridge for you.
- **A web browser** can show the same pages at <http://localhost:8742/mfd.html>, including while the desktop app is running.

## Features

### Flight

Speed, heading, altitude, fuel, boost, G-force, landing gear, doors and quantum navigation, around a 3D hologram of the ship you are flying. Tap the door, landing gear and VTOL states to change them. The hologram follows the landing gear and changes color with hull damage. Each shield face is drawn around the ship and shrinks as it loses strength. Let the hologram spin, or pick a fixed view. Models are downloaded on first use, then kept in a local cache and updated automatically.

In ground vehicles, for which the game sends very little telemetry, the page switches to a panel with the vehicle's hologram and its main controls.

### Character

Health, heart rate, temperature, oxygen, hunger, thirst, radiation and surrounding atmosphere. Injured body parts light up on the skeleton according to their severity.

![Character page](docs/images/character.webp)

### Systems

Flight assists, power, hull, shields and warning lights. Widgets marked **Soon™** are limited by what the game currently exposes: for example, it does not send the power distribution.

![Systems page](docs/images/systems.webp)

### Combat

The ship hologram with its shield faces, weapon status, countermeasures, targeting settings, shields, hull and missile alerts, with a log of combat events only: hits, hull and shield damage, systems going offline or faulty, weapons lost, countermeasures and ships destroyed nearby. The game reports the state of each system, not the damage of each component. The gear at the top right of this log, and of the event log, lets you choose which kinds of events to show.

![Combat page](docs/images/combat.webp)

On every page, an orange warning appears when your hull or your health drops below 50%. Below 25%, it turns red and flashes.

![Low hull warning](docs/images/warning.webp)

### Map

A 3D map of Stanton, Pyro and Nyx, from the whole system down to each planet, moon and outpost. Drag to turn, pinch to zoom, tap a place for its details. It shows where you are, draws your quantum route in green during a jump and lists the latest ones. Contract objectives appear when the game gives their coordinates.

The game sends the name of the place you are at, not your coordinates. In open space, the map therefore shows your last known position, and near a planet it does not know the exact spot. It cannot set a quantum route either: the game offers no action for that.

![Map page, around microTech](docs/images/map.webp)

![Map page during a quantum jump](docs/images/map-jump.webp)

When you go through a jump point, the edges of the screen turn into a tunnel. It starts in the color of the system you leave and slowly takes the color of the one you enter, with a countdown to the exit.

![Going through a jump point from Stanton to Pyro](docs/images/jump-point.gif)

### Session

Server and shard, current location and jurisdiction, tracked contract, purchases, combat log, event journal and total play time, which is kept across app and game updates. Telemetry comes first; `Game.log` is only read for what telemetry does not provide.

![Session page](docs/images/session.webp)

### Customizable layout

Tap the pencil to move, resize, hide or add widgets on any page. Any telemetry variable can be added as a tile, and layouts are saved automatically.

![Customize mode](docs/images/customize.webp)

### Language

English is the default. For French, tap the pencil, then **Settings**, and choose **Français** under **Language**. Each browser or app remembers its own choice.

### Settings

Tap the pencil, then **Settings**.

![Settings page](docs/images/settings.webp)

- **Automatic tabs:** the MFD changes page when you sit down or stand up, goes to Combat when you fire or your ship is hit, to Flight when you switch to NAV mode, and to the Map during a quantum jump, then back to Flight. You can turn each one off, and choose the page for all but the last.
- **Potato mode:** the MFD already limits itself to 30 frames per second. This mode cuts CPU and GPU use further: five updates per second, no animations, still hologram.

### And also

- Red screen edges when you or your ship take damage, and a quantum travel effect with the time remaining
- A green popup when you complete a contract
- Screen picker and windowed mode in the desktop app, which remembers your choice

![Screen picker](docs/images/screens.webp)

## Running from source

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

The app starts the bridge if it is not already running. Use the screen button at the top right to move the MFD to another display, or to switch to a movable, resizable window (optionally always on top), and the red button next to it to quit. The tray icon lets you reload, restart or quit.

When you start the installed app, it asks whether you want the **MFD window** or the **browser only**. In browser mode there is no window: the app starts the bridge, opens the MFD in your browser and stays in the tray, where you can reopen the page, switch modes, change the startup choice or quit. A shortcut can skip the question with `--window` or `--web`.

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

### Online demo (Docker)

A server cannot reach the game, which only answers on the PC it runs on. `docker-compose.yml` therefore publishes the **demo mode** only, behind Traefik, at <https://mfd.sb-pro.fr>:

```bash
docker compose up -d --build
```

Visitors share the same simulated ship. It repeats a cycle of about two and a half minutes: a fight, NAV mode, a quantum jump, then heavy hull damage and repairs. The switch to the Combat page is turned off there, because the ship fires all the time. To use the MFD with the game, install it on the gaming PC.

## Connecting to the game

**Telemetry must be turned on in the game's settings, otherwise the MFD receives no data.**

1. In the game, open the **Options Menu**, go to the **Comms, FOIP, VR & Head Tracking** tab and scroll down to the bottom.
2. Set these options:

   | Option | Value | Purpose |
   |---|---|---|
   | **Local Services Access** | Local Only | Only your own PC can connect to the game |
   | **Game Telemetry** | **Yes** (required) | Sends live data to the MFD |
   | **Game Telemetry Actions** | Yes | Makes the MFD buttons work |
   | **Game Telemetry Debug Info** | Yes (optional) | Shows FPS and ping |

   ![Telemetry settings in the game's options menu](docs/images/game-options.webp)

3. Start the MFD and enter the game world. Data starts flowing once your character has spawned.

The game protects telemetry with a passphrase, which the bridge normally reads from your game profile. If that fails, copy it from **Game Telemetry Passphrase** in the game options, then in the MFD tap the pencil, **Settings** and **Paste**.

## Options

Add options after `--`, for example `npm start -- --port 9000`.

| Option | Environment variable | Default | Purpose |
|---|---|---|---|
| `--port <n>` | `MFD_PORT` | `8742` | Port used by the pages |
| `--host <address>` | `MFD_HOST` | `127.0.0.1` | `0.0.0.0` opens the pages to your local network |
| `--no-trigger` | `MFD_NO_TRIGGER=1` | off | Read-only: refuses every action |
| `--public` | `MFD_PUBLIC=1` | off | Online demo: forces the demo mode, refuses restarts and passphrases, limits visitors |
| `--game <host:port>` | `SC_GAME_ADDR` | `127.0.0.1:2942` | Address of the game's telemetry service |
| `--game-dir <path>` | `SC_GAME_DIR` | auto | `StarCitizen` folder, if the game is installed in an unusual place |
| `--no-gamelog` | | off | Never reads `Game.log` |
| `--no-update-check` | `MFD_NO_UPDATE_CHECK=1` | off | Never asks GitHub if a new version is available |
| `--passphrase <text>` | `SC_TELEMETRY_PASSPHRASE` | auto | Telemetry passphrase |

For the desktop app, installed or not, use the environment variables. `MFD_DISPLAY=<n>` also forces a display, counting from 0.

Other commands:

| Command | Purpose |
|---|---|
| `npm run list-actions` | Lists the actions the game accepts |
| `npm run diag` | Tests the connection to the game |
| `npm run starmap` | Rebuilds the map data from the game files. Close the game first |
| `npm run mock -- --mock-jump` | Demo that goes through one jump point after another |
| `npm run holo -- --all` | Downloads every hologram in advance (about 1.4 GB) |

## Building your own page

The bridge (`server/bridge.js`) converts the game's gRPC stream into WebSocket messages that the pages in `public/` can read.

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

Texts written by the bridge (events, errors) are in English. Add `?lang=fr` to any of these addresses to get them in French.

The variables are described in [docs/variables.md](docs/variables.md).

## Troubleshooting

If nothing here helps, [open an issue](https://github.com/Syno0/SC-MFD/issues/new).

- **The MFD stays disconnected:** check that [Game Telemetry is on](#connecting-to-the-game) and that you have spawned, then run `npm run diag` (from source).
- **No session data, or the passphrase is not found:** the game may be in an unusual folder. Run `setx SC_GAME_DIR "D:\path\to\StarCitizen"`, then restart the MFD.
- **"The bridge is already running":** just open the address shown.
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
