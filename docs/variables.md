# Variable reference (5.0)

Source: `proto/sc_telemetry_v1.proto`, plus observations in game. The explorer (`/explorer.html`) shows the same tree live.

**Decoding rules**
- proto3: a default value (0, false, "") is not transmitted; the bridge puts it back, so these fields are always present.
- `optional` fields (marked `?`) stay **absent** when they are not sent, and absence has a meaning (e.g. no `gear` = vehicle without landing gear).
- `vehicle` is `null` when not seated; it appears as a whole with the `ACTOR_ENTER_SEAT` event.
- Enums use their full name (`VEHICLE_MASTER_MODE_SCM`); `SCTelemetry.short()` → `SCM`.
- About 20 frames/s, only once spawned.

## vehicle.state: occupied vehicle

| Path | Type | Notes |
|---|---|---|
| `name` | string | name + entity id (e.g. `ANVL_Arrow_1234…`) |
| `class_name`, `manufacturer` | string | |
| `type` | enum | SPACESHIP, GROUND, GRAVLEV, BOAT |
| `lights_enabled` | bool | |
| `health` | float 0–1 | **5.0**; 1 = intact |
| `doors?` | `open_state` OPENED/CLOSED, `lock_state` UNLOCKED/LOCKED | |
| `shields?` | `level` float 0–1, `faces[]` float | **5.0**; 1, 2 or 4 values, in order: front, back, left, right |
| `master_mode?` | `mode` NAVIGATION/SCM/STEALTH, `spooled` bool | **5.0** |
| `power?` | bool: `powerplants engines weapons coolers life_support gravity_generators sensors shield_generators shield_emitters` | |

### vehicle.state.annunciators?: warning lights

`pwr wpn thr shld cool qdrv radr prox hit misl`, each one: `NOMINAL`, `OFF`, `MINOR_ON`, `MINOR_FLASHING`, `MAJOR_ON`, `MAJOR_FLASHING`.
Ideal for a row of lamps or LEDs.

### vehicle.state.flight?

| Path | Type | Notes |
|---|---|---|
| `state.is_landed` | bool | |
| `state.gear?` `state.vtol?` `state.transformation?` | enum | RETRACTED, DEPLOYING, DEPLOYED, RETRACTING; absent = does not exist on this vehicle |
| `instruments.speed` | float | m/s |
| `instruments.hydrogen_fuel`, `quantum_fuel` | float | fraction 0–1 (to be confirmed) |
| `instruments.g_meter?` | `current`, `max` | |
| `instruments.boost` | `engaged` bool, `output`, `reserves` float, `critical` bool | |
| `instruments.altitude`, `radar_altitude` | float | `3.4028235e38` = no reading |
| `instruments.vertical_speed_indicator` | float | |
| `instruments.atmospheric_density` | float | |
| `instruments.heading` | float | degrees |

### vehicle.state.flight.settings: IFCS

`{enabled, active}` pairs (*enabled* = available, *active* = engaged):
`ifcs_coupled ifcs_esp ifcs_gravity_compensation ifcs_g_safe ifcs_cruise_mode ifcs_speed_limiter ifcs_proximity_assist
ifcs_proximity_assist_landing ifcs_stability ifcs_core ifcs_wind_compensation ifcs_command_behaviour`

Plain booleans: `ifcs_spacebreak_enables_boost ifcs_g_safe_disabled_by_boost advanced_hud_enabled_scm
advanced_hud_enabled_nav advanced_hud_labels course_prediction flight_light_amplification`

## weapons

| Path | Type | Notes |
|---|---|---|
| `settings.*` | bool: `fallback_convergence_distance magnified_ui precision_lines staggered_fire use_lag_pips use_single_pips use_fading_pips gimbals_locked` | |
| `preset_index`, `preset_name` | uint32, string | |
| `weapons[]` | `name`, `is_powered`, `ready_to_fire`, `contained_in_preset` | |
| `countermeasures[]` | `type` DECOY/NOISE, `amount` | |

## events.events[]

`type`: `ACTOR_SPAWN`, `ACTOR_DEAD`, `ACTOR_ENTER_SEAT`, `ACTOR_LEAVE_SEAT`, `ACTOR_RESPAWN`, `ACTOR_DOWNED`.
One-shot: present in a single frame → use `sc.on('event', …)`.

## actor: the character

| Path | Type | Notes |
|---|---|---|
| `vitals.health` `oxygen` `hunger` `thirst` `body_temperature` | `{current, max}` | |
| `vitals.heart_rate` | float | bpm |
| `vitals.gravity`, `pressure` | float | gravity changes at the 7th digit: use a `deadband` |
| `vitals.intoxication_level` | int32 | |
| `state.locomotion` | enum | ON_FOOT, EVA, SEATED |
| `state.crew_role` | enum | PILOT, GUNNER, CREW |
| `state.seat_name` | string | |
| `state.uec_balance` | int64 | aUEC balance (careful before sharing captures) |
| `environment.external_temperature` | float °C | −273.15 outside an atmosphere (and briefly on spawn) |
| `environment.ambient_radiation_rate` | float | |
| `environment.breathable_atmosphere` | bool | |

## force_feedback

`angular.{x,y,z}` and `linear.{x,y,z}`: `{resistance, damping}`; `gunfire`, `stick_shaker` (float). Never observed in 4.10.

## turret

`light_amplification` (bool).

## Actions (5.0)

`ListTriggerableActions` → `{action_name, category, holdable}`. The current list has 191 actions: see `server/actions-5.0.json` or run
`npm run list-actions`. Names are the actionmap names (as in the keybinding profile), case sensitive, buttons only (no axes).

`TriggerGameAction({action_name, hold_ms?})` → `status`:
`OK`, `UNKNOWN_ACTION`, `MAP_INACTIVE` (inactive actionmap, e.g. not seated), `RATE_LIMITED`, `FAILED`,
`HOLD_NOT_ALLOWED`, `FILTERED`. The bridge adds `BRIDGE_*` for its own errors (offline, `--no-trigger`…).
