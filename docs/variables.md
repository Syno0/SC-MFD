# Référence des variables (5.0 PTU)

Source : `proto/sc_telemetry_v1.proto` + observations de la référence SpartanWolf723. À compléter avec nos propres
observations sur le PTU (colonne « Notes »). L'explorateur (`/explorer.html`) affiche la même arborescence en direct.

**Règles de décodage**
- proto3 : une valeur par défaut (0, false, "") n'est pas transmise ; le bridge la remet, donc ces champs sont toujours présents.
- Les champs `optional` (marqués `?`) restent **absents** s'ils ne sont pas envoyés, et l'absence a un sens (ex. pas de `gear` = véhicule sans train).
- `vehicle` est `null` hors siège ; il apparaît d'un bloc avec l'événement `ACTOR_ENTER_SEAT`.
- Enums en nom complet (`VEHICLE_MASTER_MODE_SCM`) ; `SCTelemetry.short()` → `SCM`.
- ~20 frames/s, uniquement une fois spawné.

## vehicle.state — véhicule occupé

| Chemin | Type | Notes |
|---|---|---|
| `name` | string | nom + id d'entité (ex. `ANVL_Arrow_1234…`) |
| `class_name`, `manufacturer` | string | |
| `type` | enum | SPACESHIP, GROUND, GRAVLEV, BOAT |
| `lights_enabled` | bool | |
| `health` | float 0–1 | **5.0** ; 1 = intact |
| `doors?` | `open_state` OPENED/CLOSED, `lock_state` UNLOCKED/LOCKED | |
| `shields?` | `level` float 0–1, `faces[]` float | **5.0** ; valeurs par face |
| `master_mode?` | `mode` NAVIGATION/SCM/STEALTH, `spooled` bool | **5.0** |
| `power?` | bool : `powerplants engines weapons coolers life_support gravity_generators sensors shield_generators shield_emitters` | |

### vehicle.state.annunciators? — voyants d'alerte

`pwr wpn thr shld cool qdrv radr prox hit misl`, chacun : `NOMINAL`, `OFF`, `MINOR_ON`, `MINOR_FLASHING`, `MAJOR_ON`, `MAJOR_FLASHING`.
Idéal pour une rangée de voyants / LEDs.

### vehicle.state.flight?

| Chemin | Type | Notes |
|---|---|---|
| `state.is_landed` | bool | |
| `state.gear?` `state.vtol?` `state.transformation?` | enum | RETRACTED, DEPLOYING, DEPLOYED, RETRACTING ; absent = n'existe pas sur ce véhicule |
| `instruments.speed` | float | m/s |
| `instruments.hydrogen_fuel`, `quantum_fuel` | float | fraction 0–1 (à confirmer) |
| `instruments.g_meter?` | `current`, `max` | |
| `instruments.boost` | `engaged` bool, `output`, `reserves` float, `critical` bool | |
| `instruments.altitude`, `radar_altitude` | float | `3.4028235e38` = pas de lecture |
| `instruments.vertical_speed_indicator` | float | |
| `instruments.atmospheric_density` | float | |
| `instruments.heading` | float | degrés |

### vehicle.state.flight.settings — IFCS

Paires `{enabled, active}` (*enabled* = disponible, *active* = engagé) :
`ifcs_coupled ifcs_esp ifcs_gravity_compensation ifcs_g_safe ifcs_cruise_mode ifcs_speed_limiter ifcs_proximity_assist
ifcs_proximity_assist_landing ifcs_stability ifcs_core ifcs_wind_compensation ifcs_command_behaviour`

Booléens simples : `ifcs_spacebreak_enables_boost ifcs_g_safe_disabled_by_boost advanced_hud_enabled_scm
advanced_hud_enabled_nav advanced_hud_labels course_prediction flight_light_amplification`

## weapons

| Chemin | Type | Notes |
|---|---|---|
| `settings.*` | bool : `fallback_convergence_distance magnified_ui precision_lines staggered_fire use_lag_pips use_single_pips use_fading_pips gimbals_locked` | |
| `preset_index`, `preset_name` | uint32, string | |
| `weapons[]` | `name`, `is_powered`, `ready_to_fire`, `contained_in_preset` | |
| `countermeasures[]` | `type` DECOY/NOISE, `amount` | |

## events.events[]

`type` : `ACTOR_SPAWN`, `ACTOR_DEAD`, `ACTOR_ENTER_SEAT`, `ACTOR_LEAVE_SEAT`, `ACTOR_RESPAWN`, `ACTOR_DOWNED`.
Ponctuels : présents dans une seule frame → utiliser `sc.on('event', …)`.

## actor — le personnage

| Chemin | Type | Notes |
|---|---|---|
| `vitals.health` `oxygen` `hunger` `thirst` `body_temperature` | `{current, max}` | |
| `vitals.heart_rate` | float | bpm |
| `vitals.gravity`, `pressure` | float | gravity varie au 7ᵉ chiffre : prévoir une `deadband` |
| `vitals.intoxication_level` | int32 | |
| `state.locomotion` | enum | ON_FOOT, EVA, SEATED |
| `state.crew_role` | enum | PILOT, GUNNER, CREW |
| `state.seat_name` | string | |
| `state.uec_balance` | int64 | solde aUEC (attention avant de partager des captures) |
| `environment.external_temperature` | float °C | −273.15 hors atmosphère (et brièvement au spawn) |
| `environment.ambient_radiation_rate` | float | |
| `environment.breathable_atmosphere` | bool | |

## force_feedback

`angular.{x,y,z}` et `linear.{x,y,z}` : `{resistance, damping}` ; `gunfire`, `stick_shaker` (float). Jamais observé en 4.10.

## turret

`light_amplification` (bool).

## Actions (5.0)

`ListTriggerableActions` → `{action_name, category, holdable}`. Sur la 5.0.202.10025 : 112 actions, 11 catégories
(`player_emotes` 34, `spaceship_movement` 27, `seat_general` 17, `spaceship_power` 12, `spaceship_general` 11,
`player` 4, `lights_controller` 3, `spaceship_docking`, `spaceship_quantum`, `spaceship_radar`, `spaceship_target_hailing`).
Seule `v_invoke_ping` est *holdable*. Noms = noms des actionmaps (comme dans le profil de keybinds), sensibles à la casse,
boutons uniquement (pas d'axes).

`TriggerGameAction({action_name, hold_ms?})` → `status` :
`OK`, `UNKNOWN_ACTION`, `MAP_INACTIVE` (actionmap inactive, ex. pas assis), `RATE_LIMITED`, `FAILED`,
`HOLD_NOT_ALLOWED`, `FILTERED`. Le bridge ajoute `BRIDGE_*` pour ses propres erreurs (hors ligne, `--no-trigger`…).

> Liste réelle à capturer : `npm run list-actions > docs/actions-5.0-ptu.txt` avec le PTU lancé.
