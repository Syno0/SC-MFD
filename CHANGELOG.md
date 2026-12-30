# Changelog

**English** · [Français](CHANGELOG.fr.md)

Changes since version 0.4.0. Installers are on the [releases page](https://github.com/Syno0/SC-MFD/releases).

## 0.6.0 (2026-12-30)

### Added
- **Map** tab: a 3D map of Stanton, Pyro and Nyx, down to each planet, moon and outpost. It shows where you are, follows your Quantum Travel live and places contract objectives when the game gives their coordinates. It zooms in on you when you enter the game.
- **Jump points:** a tunnel effect with glowing openings around the screen while you travel between systems, in the color of the system you leave, slowly changing halfway to the color of the one you enter. It shows the route, a countdown to the exit and the quantum fuel used. The map shows you moving from one system to the other.
- **Position** and **Quantum Jumps** tiles: your current place, and your latest jumps with distance and duration.

### Changed
- Starting a quantum jump now opens the **Map** tab instead of Flight, with your route in green, then returns to Flight when the jump ends. You can turn this off in Settings.
- The **Quantum Navigation** tile now has the same design and information as the Quantum Travel popup. The popup only appears on tabs without this tile.
- The Quantum Travel popup now uses the same colors and style as the tiles.

## 0.5.5 (2026-12-29)

### Added
- **Quantum Travel popup:** drag any corner to resize it. Its size is saved with its position.

### Changed
- New design for the Quantum Travel popup, with a route line showing your ship's progress, speed and remaining distance. Text scales with the popup, and the layout adapts to wide, tall and small shapes.

### Fixed
- Hydration and nutrition now match the percentage shown in game. They could read 1% too high.

## 0.5.4 (2026-12-29)

### Added
- **Quantum Travel popup:** drag it anywhere on the screen. Its position is saved.

## 0.5.3 (2026-12-29)

### Fixed
- Taking a seat shows the manufacturer's real name, such as "Drake Vulture" instead of "DRAK Vulture". This applies to every manufacturer.
- The full variant or edition name is now recognized for every manufacturer, such as "Drake Cutlass Red". It only worked for RSI ships.

## 0.5.2 (2026-12-29)

### Changed
- The update button is now orange instead of green, so it stands out in the header.

## 0.5.1 (2026-12-29)

### Added
- The installed version is shown in Settings. If the app and the bridge it is connected to have different versions, both are shown in orange.

### Changed
- SC MFD checks GitHub for a new version every hour instead of once a day.

### Fixed
- The update button now compares the app's own version. It could stay hidden when the app was connected to a newer bridge started from the source code.

## 0.5.0 (2026-12-29)

### Added
- **Log filters:** a gear button on the event log and the combat events log lets you choose which kinds of events to show. Each log keeps its own settings, and recent hidden events come back when you show them again.
- **Landing:** tap Gear or VTOL to change them.
- **Doors:** tap to open or close, lock or unlock all doors.

### Changed
- Landing cells are larger and side by side, so they are easier to tap.
- CrimeStat replaces Crew Role on the Character page, with the same place and size. Saved layouts are updated once and otherwise kept.

### Fixed
- Taking a seat shows the full ship name and your seat, such as "RSI Constellation Andromeda / Pilot" instead of "RSI Constellation GS Pilot".
- The wrong "Mining mode" no longer appears while a ship is loading.

### Known issues
- Doors did not respond when tested in game on a Constellation Andromeda, even with the game's own key binding. This looks like a game bug.
