# ExitZero

A local freeform building evacuation simulator for a four-person hackathon team. The Canvas editor, playback, analytics, and Rust API run real evacuation simulations, blocked-exit stress tests, and bounded opening-widening optimization. Results are exploratory, not certified building-safety predictions.

## Run locally

Install a current stable Rust toolchain with Cargo, rustfmt, and Clippy, plus **Node.js 24 LTS and npm**. Node 22.12+ or 26 also works. Docker, databases, authentication, and external APIs are not needed.

To start both servers from the repository root:

```sh
./dev.sh
```

The script installs frontend dependencies if `node_modules` is missing. Both servers choose available ports automatically. Wait for **ExitZero ready**, then open the printed **App** URL; **API** and **Proxy** show the health-check URLs. The frontend is connected to that run's backend automatically, so multiple copies can run together. Press Ctrl+C to stop both servers; if either server exits, the other stops too. The workspace development profile optimizes the web host and shared simulation crate while retaining debug symbols and incremental compilation; other dependencies keep their usual development settings.

Local Rust builds default to one compiler job to reduce peak RAM use. The checked-in VS Code settings also disable Rust Analyzer's startup cache priming, limit analysis to two worker threads and 64 cached syntax trees, and exclude generated directories from file watching. Reload the VS Code window after receiving these settings. On a machine with more available memory, `CARGO_BUILD_JOBS=2 ./dev.sh` allows two compiler jobs; build parallelism is independent of the simulator's runtime behavior.

To measure compute time independently of the live view's real-time pacing, run `cargo run --locked -p exitzero --example benchmark_simulation` from the repository root. This runs the checked-in example with 30 occupants three times. Pass an output JSON path after `--` to save the first result for before/after comparison.

You can also start the same pair of servers from `frontend/`:

```sh
cd frontend
npm ci
npm run dev
```

Open the printed **App** URL. Settings should show **Backend online**. To preview a production build locally, run `npm run build` followed by `npm run preview` in `frontend/`; preview also starts and connects a backend using available ports.

**Run simulation** opens a live first run at normal speed. The **Speed** button cycles through 1×, 2×, 4× and 8× while the backend continues running the same physics ticks. **Cancel run** stops the stream and keeps its last frame visible; cancelled runs do not produce a completed recording. The view shows elapsed simulation time and occupant counts without a predicted finish time. When the run ends, the recorded timeline opens at the end; rewind, step, or replay to review what happened.

Agents that make no meaningful progress for two simulated seconds actively
replan and try other known exits, bypassing the normal congestion commitment.
The run does not stop for inactivity while an exit route, local escape path, or
window approach remains available. Pending reaction timers and Curious discovery
also keep the run active; `max_steps` still bounds every run. Modified runs scale
progress thresholds to the occupant's effective speed so slow movement is not
mistaken for inactivity. Once no such option remains, 15 seconds without
meaningful movement (normally at least 0.1 m) or
successful arrival ends the incomplete run as `movement_stagnation`, with the
occupants still inside counted as `remaining` and no full-clearance time.

Under **Settings → Agent awareness**, enable **Vision — unlimited line of sight** and adjust communication/yelling range (default 3 m). Vision casts in every direction without a distance cap; walls, closed doors, opaque glazing, and furniture hide what is behind them. Agents start knowing only the exterior wall outline and exit locations, and assume exits are open until their state is seen or reported. Interior walls, blocked passages, obstructions, hazards, and windows enter each person's private map through observation or nearby reports. Existing JSON stays compatible: `sight_range_metres: 0` disables vision; every positive legacy value now enables unlimited sight. Communication still has a distance limit, and 0 disables sharing.

Click an occupant during a live run or playback to inspect their position, injury, last reported destination, and recent activity. Injury labels match the occupant colors: **Healthy** up to 0.01, **Injured** above 0.01 and below 0.5, and **Severely Injured** from 0.5. Missing injury on a present occupant means zero, matching the engine's compact frames. **Inspect agent** also selects occupants by number, including those who have left a recording. The canvas draws sampled travelled movement in dashed blue and the engine's current desired route in solid green. Travelled paths run through the playhead; live trails begin at selection and keep up to 2,000 samples. Gaps and travelled joins crossing barriers are omitted. Desired paths reflect the agent's knowledge at that sample and may change when hazards or blockages are discovered. Snapshots carry at most 16 remaining waypoints and flag any continuation to bound recording size. Older recordings show desired routes as unavailable; rerun to capture them. Completed recordings additionally show full-run distance, collision waiting, exposure, evacuation, and shelter statistics when recorded. Press Escape or close the inspector to dismiss it.

Exterior knowledge is derived from the enclosing wall outlines, including angled and concave shapes; internal partitions are not included. Interior wall perception records only visible portions and shares those fragments. Occluded portions stay unknown; remembered corners supply tentative exploration waypoints. Actual collision checks always enforce the physical layout.

Rectangular obstructions and circular emergency zones also enter each person's route map only after discovery. Visibility uses the nearest surface of an obstruction or hazard, so a large hazard can be noticed without seeing its centre. Yelling requires both range and a clear path: walls, closed doors, and obstructions block reports. Reports travel one hop per physics tick, and newer opening-state reports supersede stale ones. Dijkstra searches each person's belief map again when new information changes it. Actual collision checks always enforce the real world, even for an unseen blockage.

A visible portion of a door or exit is enough to learn its open/closed state;
its midpoint need not be visible. Fire/gas reports include
the observed footprint and its revision. Recipients rule out exits covered by
that known danger and immediately replan an affected route, even before seeing
the opening themselves. Unknown hazards and unseen growth remain unknown.
An unsafe destination does not create a solid barrier inside an occupant;
physical closures still wait for people to clear the doorway.

Simulation mode offers **Show Agent Numbers** and a bottom chat notification during live runs. Recorded playback also offers **Show Agent Chat**. Both overlays start closed. Numbers display stable agent IDs plus one. Recorded results optionally include `communication_events`: `{step, event_type, sender_id, recipient_ids, opening_id, blocked}`. A `discovery` records an observer learning a changed state, with no recipients; `shared` records successful new information accepted under the existing local sharing rules, grouped per sender/opening/tick. Missing types in earlier share-only recordings mean `shared`. Repeated states and routine initial open confirmations are omitted, so an ordinary run with no changed opening information has an empty opening-event list. Chat follows simulated time and rewinds with playback; older recordings (including the saved office demo) show an unavailable state. The optional `agent_events` list adds personal dialogue about learned hazards and growth, destinations and reroutes, waiting, window approaches and service, exposure, evacuation and shelter arrival. These comments record actual state changes without broadcasting extra knowledge. Growth alerts are limited to material changes at least five seconds apart. Both lists share the playback timeline. The live stream includes new chat observations, and the completed recording retains them for replay. Chat shows conversational callouts; similar observations within ten simulated seconds share a line with a count of others saying the same thing. Opening state reversals get a fresh line. The unread badge counts these grouped callouts, and the panel keeps the latest 80 visible.

Agents reassess routes every two simulated seconds, with checks staggered across the crowd. Each observer estimates nearby people's motion from consecutive visible positions, smoothing speed and direction over roughly 0.6 seconds. As confidence builds over the first second of observation, routing blends current congestion with one-, two-, and three-second motion forecasts. Traffic flowing along the route costs less than slow or stopped traffic; opposing traffic receives no flow discount. Forecasts stop at remembered obstacles and remove predicted arrivals through believed available exits. Losing sight discards the motion estimate, and forecasts never alter real movement or population counts.

A congestion detour must remain materially better across repeated assessments before an agent switches. The saving must exceed 12% of current estimated cost and at least one agent diameter; turning back adds a further 1.75 seconds of walking cost. After changing routes, the agent commits for three simulated seconds before considering another congestion detour. Newly learned blockages or other geometry that invalidates the current route bypass this delay immediately. Newly available alternatives follow the normal confirmation rule. Waypoint shortcuts use the same forecast cost so they preserve useful detours. These are short-term motion estimates, not exact queue waiting-time predictions.

Exit routes target the usable span of each opening, with agent-radius and wall-thickness clearance at the jambs. People can approach different positions across a wide exit and evacuate side by side. Arrival is counted when an agent's centre reaches that span; narrow exits still require people to yield through ordinary crowd avoidance and collision checks. The exit plane applies equally to openings in horizontal, vertical, and angled walls, approached from either side.

Open **Scenario** in the editor and choose baseline evacuation, fire, gas leak, or tornado. Choose **Place hazard on plan**, then click the plan to place it with default parameters. Double-click the placed hazard to edit its radius and spread or movement settings; **Edit parameters** in the scenario picker also opens these controls. The darker core and outer exposure ring are shown on the plan. Fire closes doors and exits only when the darker burning core touches their opening, including at the start of a run. The lighter exposure ring remains walkable: it adds routing cost and injury, but does not rule out an exit or turn a route into a dead end. Agents avoid the burning core with body clearance and can take a detour through the outer ring. Gas leaves passages open: agents compare safe exit routes with discovered escape windows, and can search for unknown windows when that appears quicker. They attempt a hazardous exit route if those options are unavailable. Exposure still accumulates injury and slows movement. Fire models a heat/smoke exposure area; gas uses a wider exposure footprint and a lower injury rate. Newly configured catastrophes enable spread or movement by default. Expand **Spread settings** or **Tornado movement settings** to tune the behavior or switch it off. Older layouts without dynamics retain their fixed footprints until enabled.

For a tornado, draw one or more **Tornado zones** outside the impact/exposure area. They are walkable shelter destinations, not obstacles. Select a zone and set **Maximum occupants** in Properties (1–10,000 people). Each zone's optional `max_occupants` defaults to 50, including in older layouts, and is preserved in saved JSON. The alarm directs people toward these zones rather than exits and announces when a shelter fills, triggering routes toward other available shelters. Admission follows deterministic agent order for simultaneous arrivals and never exceeds a shelter's maximum. As soon as every shelter reaches its maximum, the run stops with `all_shelters_full`, even if people are still moving. If everyone has reached shelter, completion takes precedence. Otherwise the run is incomplete, with unsheltered occupants counted as remaining and no full-clearance time. A shelter with unused capacity does not trigger this stop; ordinary termination conditions still apply if it cannot be reached. Arrival is recorded as sheltered, separately from evacuated; population totals include both. Admission abstracts entry into safety rather than simulating people's positions inside the shelter; the configured maximum is not a validated capacity derived from floor area.

The alarm sounds at the start of the run. Occupants know which response to take and know destination locations, but do not start with the hazard location. They discover danger through sight, physical exposure, or a nearby person's report, using the same visibility and one-hop communication rules as blocked openings. Discovered hazards add strong routing penalties and detour waypoints. Hazard footprints remain traversable so someone already inside can escape. Exposure is integrated over accepted movement and waiting time; injury accumulates gradually, lowers walking speed, and is displayed in orange/red. There are no deaths in this version. Injury levels and rates are illustrative simulation parameters, not medical or building-safety predictions.

The Rust `simulate_with_emergencies` entry point still supports its original static circular exclusion zones. The optional `disaster` and `tornado_zones` fields work through both normal and live simulation APIs, and are saved in layout JSON.

Fire ignites connected patches along the exposed edges of areas already burning. Each new patch overlaps existing fire but starts on fresh ground, rather than being hidden inside the source. Seeded branching and uneven patch growth make the fire spread outward from its reached areas. Controls set growth rate, ignition interval, maximum patch count, and maximum patch radius.

Gas stays a single cloud at its original position. Its radius grows at the configured metres per second until the maximum cloud radius; it never spawns extra patches. Older gas layouts with multi-patch settings remain readable, but those branching controls are ignored. Fire examines all current frontiers in all directions, favors nearby wall surfaces, and periodically fills inward. Reachable doors, exits, and windows provide explicit spread directions so narrow openings are not missed by angular sampling. Explicitly blocked doors/exits stop spread; window apertures allow fire regardless of occupant escape settings. This fire-specific rule does not open windows for occupant movement. Each pod respects Maximum patch radius; neighboring cores limit further growth to avoid piling up in the same area. New cores remain connected to existing fire, and their centres cannot jump across a solid wall. These are illustrative geometric rules, not fuel, airflow, or combustion physics. Both hazards are clipped to workspace extents for display. Overlapping fire patches contribute the strongest exposure rather than multiplying injury by patch count.

Tornado controls set travel speed, maximum turning speed, direction-change interval, and extra shelter clearance. A seeded wandering heading turns gradually; steering and braking avoid workspace edges and every tornado zone. Swept movement checks keep the full exposure radius, occupant body margin, and configured extra clearance outside shelters, including between physics ticks. The initial tornado location must also meet that clearance. The scenario random seed controls both repeatable hazards and occupant placement.

Hazard fills render above spawn regions; overlapping patches share a single fill per layer so their opacity does not accumulate. Every recorded frame includes the actual `disaster_state` footprints. Live viewing and rewind render those recorded states, with interpolation only between received samples. Agents remember individual sighted or reported patches and their revisions: unseen growth and tornado movement do not silently refresh their route maps. Danger updates can trigger a safety detour without waiting for the normal congestion commitment, while unchanged safe guidance is retained. Injury integrates relative person/hazard movement across each physics tick, and newly affected openings close once bodies clear them.

Building JSON can schedule runtime changes before the catastrophe system supplies them:

```json
{
  "awareness": { "sight_range_metres": 8, "communication_range_metres": 3 },
  "opening_events": [
    { "step": 100, "opening_id": "door_north", "blocked": true },
    { "step": 150, "opening_id": "door_north", "blocked": false }
  ]
}
```

These are optional fields on the existing `BuildingScenario`, not a separate request. Events reference door or exit IDs, are ordered by step, and occur before `max_steps`. Changes take effect at tick boundaries; a closure waits until occupants clear the opening rather than creating a wall inside them. Actual states are recorded in each frame's `blocked_opening_ids`, so live viewing and rewind display closures and reopenings at the corresponding time. Older recordings without this field retain their original layout behavior.

The Rust server binds to an OS-assigned port when `PORT` is unset or `0`. Vite prefers `5173` for dev and `4173` for preview, then automatically tries another available port if occupied. These preferences preserve existing browser-local layouts when possible; layouts and preferences belong to their browser origin, including the port. The launcher connects `/api` to the backend it actually started, without a shared port file or preselected-port race. Set `PORT` for an explicitly fixed backend port, or `FRONTEND_PORT` for a different frontend preference. `FRONTEND_PORT=0 ./dev.sh` requests an OS-assigned frontend port too.

To reuse a separately running backend, start it with `cargo run --locked -p exitzero --bin exitzero`, then copy its printed port into the frontend command:

```sh
EXITZERO_BACKEND_URL='http://127.0.0.1:<backend-port>' npm run dev
```

`EXITZERO_BACKEND_URL` is a launcher/proxy setting and does not enter the browser bundle. The frontend uses relative `/api` URLs by default. For a deliberately separate public API, set `VITE_API_BASE_URL` when running dev or building; Vite embeds that override into the bundle. Direct backend CORS allows HTTP loopback origins (`localhost`, `127.0.0.1`, and `[::1]`) on any valid port. Production hosting continues to honor its supplied `PORT` and serve the frontend and API together.

## Agent personalities and walking speed

Open **Edit → Agent personalities…** to choose which personalities can appear
in the next evacuation. All six presets are allowed by default. Set
**Occupants with a personality (%)** to control their frequency: the default
is a **30% chance per occupant**, with everyone else neutral. Small populations
may differ from exactly 30%. Selected occupants receive one allowed personality
with equal chance. **Allow all** and **Clear all** change the allow list;
clearing it makes everyone neutral. Click **Save changes** to apply the settings
to future runs; individual occupants and spawn zones need no manual setup.

| Personality      | Default behavior                                                                                                                                          |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Older            | Slower walking speed and acceleration.                                                                                                                    |
| Scared           | Waits four seconds before moving, walks slowly, and more strongly avoids known hazards.                                                                   |
| Aggressive       | Walks faster and gives other moving occupants more responsibility for yielding. Body separation and obstacle checks still apply.                          |
| Calm             | Prefers less crowded routes and more strongly avoids known hazards.                                                                                       |
| Limited mobility | Reduced walking speed and acceleration, independent of acquired hazard injury.                                                                            |
| Curious          | Explores until personally seeing the emergency, then evacuates. Reports alone do not satisfy curiosity. With no emergency configured, evacuates normally. |

Curious agents discover danger through their own sight rather than receiving
its hidden location. They may remain until the step limit when vision is disabled
or no useful exploration route is available. They still accumulate exposure,
respect collisions, and cannot use a window to bypass the discovery requirement.
An exit closure alone does not activate curiosity.

**Walking speed variation (%)** adds a fixed, seeded difference to each person's
walking pace; new evacuation layouts normally use **±5%**. The base pace is
1.3 m/s, scaled by the personality, individual variation, and any acquired injury.
Crowding can make actual movement slower. **Adjust effects** exposes the preset's
numeric movement and routing parameters. Labels are illustrative experiment
settings, not calibrated demographic or psychological predictions. Pursuit keeps
its separate survivor movement settings.

Click an occupant in a live run or recording to see their **personality badge**
and **walking speed**, displayed in the selected units. **Movement details**
contains variation, acceleration, reaction delay, and routing preferences. Live
streams send the actual spawn assignments before movement begins; recordings
retain those same assignments. Old recordings without modifier metadata display
“Modifier information unavailable” rather than inferring traits from the current
layout.

The editor saves full modifier definitions in `agent_modifiers`, the allowed IDs
in `spawn_modifier_ids`, the selection chance in `personality_fraction` (0–1),
and the fractional speed spread in `agent_speed_variation` (0–0.2). An empty allow
list disables automatic personalities. Raw API requests that omit the allow list
retain legacy or explicit occupant/group assignments; automatic and explicit
assignments cannot be combined. A separate seeded random stream preserves initial
positions when personality settings change, and equivalent stress-test and
optimization scenarios reuse the same assignments.

Canvas cues identify personalities during live runs, replay, and exports: Curious
occupants have a gold question mark, Scared occupants a purple tint, and Aggressive
occupants orange chevrons. Recorded yielding interactions flash orange between
the people involved, labeled **Priority** and **Yield**. These show actual avoidance,
not knockdowns or injury; injury body colors remain visible. Calm occupants have
teal rings and mobility presets muted rings. Reduced-motion preferences suppress
the spawn bounce and expanding pulses.

See [the personality guide](docs/personalities.md) for exact preset values and
[the shared example](shared/examples/agent-modifiers.json) for explicit group
assignments supported by the JSON contract.

## Exact occupant placement

Use **People → Place occupant** to set exact starting centres. Select a marker
to move, rename, delete, duplicate, or edit its coordinates in feet. Draw Zone and
Fill Room remain available. All placements participate in undo/redo, local saving,
templates, and JSON export/import.

Building JSON optionally stores `placed_occupants: [{"id":"occupant-a","name":"Reception","x":3.125,"y":4.625}]`
in metres. IDs remain stable editor references. Each recording assigns numeric
agent IDs to these entries in saved array order starting at zero, then assigns IDs
to seeded area occupants. Editing or removing entries can change numbering in a
later run; an existing recording retains its own IDs. No result fields change.

Rust reserves exact bodies first and samples area occupants around them. Exact
positions are never randomized or silently moved. Bodies must fit inside the
workspace, clear real walls/closed openings/windows/furniture, and not overlap
each other. Area sampling can still fail if too little clear space remains. The
combined population limit is 10,000 (64 in Halloween pursuit). Layouts without
placed occupants retain the existing seeded behavior. Seating/activity states are
a separate future feature.

## Desktop app (proof of concept)

`desktop/` opens the same React interface in a [Tauri](https://v2.tauri.app/) window and runs the same Rust API inside the app, on a random port only this computer can reach. It works offline and has its own Cargo workspace, so the web server and Docker image are unaffected.

Install the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) once:

- **Debian:** `sudo apt install libwebkit2gtk-4.1-dev librsvg2-dev build-essential gstreamer1.0-plugins-good gstreamer1.0-plugins-bad`
- **Arch:** `sudo pacman -S --needed webkit2gtk-4.1 librsvg base-devel gst-plugins-good gst-plugins-bad`
- **Windows:** Microsoft C++ Build Tools with "Desktop development with C++" (Windows 11 includes WebView2)
- **macOS:** `xcode-select --install`

Then, on any of them:

```sh
cd frontend
npm ci
npm run desktop
```

Projects and exports save to the Downloads folder. Video export on Linux needs the GStreamer packages above. Layouts saved inside the desktop app are separate from those in a browser; use **File → Save Project** and **Open Project** to move work between them. To build an installer for the current system, run `npx @tauri-apps/cli@2 build` in `desktop/` after `npm run build` in `frontend/`. Installers are not signed by a registered developer, so Windows and macOS will warn about them.

The **ExitZero Desktop** GitHub workflow builds installers for Linux (`.deb`, `.AppImage`), Windows (`.exe`), and macOS (`.dmg`, Apple silicon and Intel). Sign in to GitHub, open a finished run under **Actions**, and download one from **Artifacts**; they are kept for 14 days. On macOS, allow the first launch under **System Settings → Privacy & Security → Open Anyway**.

## Deploy on Render (one Docker web service)

Create a [Render Web Service](https://render.com/docs/docker) from this repository.
Select **Docker**, use the repository root as the build context, and `./Dockerfile`
as the Dockerfile path. Choose the Free instance and set the health check path to
`/api/health`. Leave the Docker command override empty; no separate build/start
commands or frontend service are needed.

The image builds both apps, then runs only a stripped release Rust binary and the
static frontend as a non-root user. Axum serves the site, assets, navigation
fallback, API, and live NDJSON streams on the same origin. It binds to `0.0.0.0`
using Render's `PORT` (image default `10000`; an unset local port is automatic). Keep
`VITE_API_BASE_URL=/api`, which is set during the image build. The image sets
`EXITZERO_FRONTEND_DIR=/app/frontend` and one compute worker to limit concurrent
simulation memory use on a 512 MB instance. Large populations, long recordings,
and stress batches can still exceed that budget; use modest demo runs.

The Docker build stamps Rust recordings with Render's `RENDER_GIT_COMMIT`, using
Render's documented [environment-to-build-argument translation](https://render.com/docs/docker#environment-variable-translation).
Other builders can pass `--build-arg EXITZERO_BUILD_REVISION=<full-source-revision>`
for the clean source being built. Without a valid stamp, the engine still records
its package/model versions and marks the build revision unavailable.

To try the production service locally with Docker:

```sh
docker build -t exitzero .
docker run --rm -p 10000:10000 --memory=512m exitzero
```

Open `http://localhost:10000`; `/api/health` should return the usual health JSON.
For a different port, set `-e PORT=8080 -p 8080:8080` instead. `./dev.sh` and the
Vite proxy remain unchanged. Outside Docker, setting `EXITZERO_FRONTEND_DIR` to
the absolute path of `frontend/dist` enables the same frontend serving; omit it
for the existing API-only development server.

Layouts/templates remain browser-local; server job history is in memory and is
lost on restart. Free services can sleep when idle, so the first visit may take
longer. See [Render's free-service limits](https://render.com/docs/free).

## Structure and ownership

```text
frontend/src/
  editor/              Developer 1: freeform floor-plan editor
  simulation/          Developer 1: Canvas playback
  analytics/           Developer 4: charts and scenario comparison
  services/            Developer 4: typed API client and integration tests
  types/               Shared TypeScript contracts and schema tests
  App.tsx              Shared dashboard integration
crates/exitzero-core/src/
  models/              Shared Rust contracts and validation
  simulation/          Connor: simulation engine
  stress_testing/      Nick: scenario generation and evaluation
  optimization/        Nick: candidate layout comparison
backend/src/
  api/                 Shared Axum routes and error mapping
  lib.rs               Core compatibility re-exports and API module
  main.rs              Web server executable
backend/tests/         API and contract integration tests
shared/
  schemas/             JSON Schema definitions for requests and responses
  examples/            Valid 30×20 m building and explicitly synthetic fixture
```

Keep implementation changes inside your workstream. Review changes to `models/`, `types/`, schemas, examples, dependencies, and `App.tsx` together. Use branches such as `[name]/building-editor`, `[name]/simulation-engine`, `[name]/stress-testing`, and `[name]/analytics-integration`.

Rust packages share the root Cargo workspace, `Cargo.lock`, and `target/` directory. `exitzero-core` contains the reusable computation and canonical Rust models; the `exitzero` package in `backend/` hosts the existing web API. Its compatibility re-exports preserve existing `exitzero::models` and `exitzero::simulation` imports. New Rust hosts can depend directly on `exitzero-core` and import `exitzero_core`.

The dependency direction is `web API → core feature modules → core models`. Stress testing and optimization call `simulation::simulate(&BuildingScenario) -> Result<SimulationResult, SimulationError>` directly. The simulation module does not depend on either feature module. Core simulation functions run synchronously without an HTTP server; live pacing and worker admission remain in the web host.

The extraction preserves the existing simulation loop and contracts. The proposed stateful `step()` API, navigation-library evaluation, and future desktop integration are documented in [the shared simulation library guide](docs/shared-simulation-library.md).

The [agent modifiers blueprint](docs/agent-modifiers-blueprint.md) proposes composable movement and decision-making modifiers, including scared and limited-mobility presets, for later implementation.

## API

All bodies and property names use JSON and snake_case. Computation requests require `Content-Type: application/json`.

| Method | Endpoint           | Request                                                                        | Current response                                               |
| ------ | ------------------ | ------------------------------------------------------------------------------ | -------------------------------------------------------------- |
| GET    | `/api/health`      | None                                                                           | `200 {"status":"ok","service":"exitzero"}`                     |
| POST   | `/api/simulate`    | `BuildingScenario`                                                             | `200 SimulationResult` with actual frames and traffic          |
| POST   | `/api/stress-test` | `{building, config: {max_scenarios, block_each_exit, obstruction_candidates}}` | `200 StressTestResult` with baseline and ranked scenarios      |
| POST   | `/api/optimize`    | `{building, max_candidates}`                                                   | `200 OptimizationResult` with matched trials and a fresh check |

Errors have the shape `{"error":{"code":"validation_error","message":"..."}}`. Invalid scenario semantics and failed occupant placement return `422`; JSON syntax, shape, and content-type errors preserve Axum's relevant `4xx` status with code `invalid_json`. The frontend validates successful response shapes against the shared schemas and exposes `ApiError` with `status`, `code`, and `message`; network errors use status `0`.

The studio uses `POST /api/simulate/live` with a `BuildingScenario` body. Its `application/x-ndjson` response emits `SimulationStreamEvent` objects, one per line: ordinary evacuation streams first send `{type: "initialized", agent_modifiers}` with the actual spawn assignments, then `{type: "frame", frame}` during computation, followed by `{type: "complete", result}` containing the ordinary `SimulationResult` and recording. Errors after streaming starts use `{type: "error", error: {code, message}}`. New dialogue is streamed as `{type: "chat", communication_events, agent_events}` after its corresponding frame. Frames are paced by their simulated timestamps; disconnecting cancels the worker. Clients can supply an optional `?run_id=<unique ID>` (1–64 letters, digits, hyphens or underscores). During that run, `POST /api/simulate/live/{run_id}/speed` accepts and returns `LiveSpeedControl`: `{speed: 1 | 2 | 4 | 8}`. Speed changes affect wall-clock pacing, preserving physics time steps and simulated metrics; completed or disconnected runs release their controls. The batch `/api/simulate` endpoint remains available to integrations.

From the repository root, with both servers running, substitute the printed App URL:

```sh
app_url='http://127.0.0.1:<app-port>'
curl "$app_url/api/health"
curl -i "$app_url/api/simulate" \
  -H 'Content-Type: application/json' \
  --data-binary @shared/examples/building.json
```

The health check returns the service's health JSON; simulation returns `200` with computed metrics, animation frames, weighted traffic samples, and per-agent analytics.

## Contracts

`shared/schemas/contracts.schema.json` uses JSON Schema draft 7. Its root validates a building; `$defs` contains every named API contract. Rust types live in `crates/exitzero-core/src/models/`; matching TypeScript interfaces live in `frontend/src/types/simulation.ts`. Shared fixture tests exercise the same JSON on both sides. Keep all three contract representations in sync.

- Geometry uses finite, continuous metre coordinates: origin at the top left, x right, y down. Workspace extents are in `(0, 1000]` metres. There is no navigation grid or cell snapping. Element IDs are globally unique, nonblank strings of at most 64 characters.
- Walls have `id`, `start: {x, y}`, `end: {x, y}`, and `thickness`. They can run at any angle, must be at least 0.1 m long, and have thickness in `(0, 2]` m. Endpoints lie within the workspace; the visible wall stroke extends half its thickness on each side of the centreline.
- Doors and exits are openings `{id, wall_id, offset, width}`. Offset is the distance in metres from the wall's start to the beginning of the opening. The opening must fit along its wall; openings on the same wall cannot overlap. Solid wall sections include their physical half-thickness and rounded end caps; discs must clear the full wall and jamb shapes. The editor renders the same solid sections, including disabled exits.
- Exits are attached to walls, including walls drawn inside the workspace extent. The workspace rectangle is a drawing extent, not the building boundary. Validation does not yet infer enclosed rooms or prove that an exit connects to outdoors; those topology checks belong to the simulation workstream.
- Spawn zones retain `{id, x, y, width, height, count}` and may add `polygon: [{x,y}, ...]` plus `holes: [[{x,y}, ...], ...]`. Rectangle fields are the exact polygon bounding box; omitted polygons preserve older rectangular layouts. Boundaries must be simple, with 3-512 vertices and at most 32 nonoverlapping interior holes. Region interiors cannot overlap, although bounding boxes may. Rust deterministically samples only whole occupant discs inside the actual region, outside holes, and clear of physical obstacles. Disc area is a preliminary capacity check; impossible placement returns a meaningful error. Total population remains at most 10,000.
- `obstructions` contains physical rectangles `{id, x, y, width, height}`. `blocked_exit_ids` references existing exits without duplicates. Stress configuration uses `obstruction_candidates`; each candidate is an additional rectangle evaluated against an unchanged baseline. Candidates must have unique IDs and individually pass building validation. Stress-result modifications use `added_obstructions` and additional `blocked_exit_ids`.
- `seed` is a nonnegative JavaScript-safe integer (at most `9007199254740991`); `max_steps` is 1–100,000. `time_step_seconds` is in `(0, 1]` and gives simulated time per frame step. Stress tests and optimization accept budgets of 1–100 scenarios/candidates. Limits are 500 walls, 1,000 doors, 1,000 exits, 100 spawn zones, and 100 obstructions.
- JSON Schema validates shapes and numeric ranges, including draft layouts with no exits or occupants. The editor also checks geometric relationships. Rust computation validation requires at least one exit and one spawn zone and checks bounds, references, opening overlap, spawn areas, and obstruction geometry. The schema alone is insufficient for running a layout.
- `evacuated + remaining = total_population`; `trapped` is a subset of `remaining`. `completed` requires zero remaining and non-null `clearance_steps`. `incomplete` and `timeout` require positive remaining and null clearance. Never interpret missing clearance as zero.
- Frames contain `step` and `agents: [{id, x, y}]`, with continuous agent positions. Steps strictly increase and agent IDs are unique per frame. Playback can interpolate positions between frames using `time_step_seconds`. Result dimensions are metre extents. `traffic_samples: [{x, y, visits}]` retains legacy accumulated traffic counts.
- Congestion heatmaps use optional `congestion_samples: [{x, y, crowd_delay_seconds}]`. Rust integrates every physics tick: an active occupant and at least one visible active neighbor within `max(1 metre, 4 * agent_radius)` must each lose at least 20% of walking speed before their actual `tick_seconds * clamp(1 - accepted_speed / walking_speed, 0, 1)` deficits contribute. Contributions sum across people and time, in crowd-delay person-seconds: larger simultaneous backlogs and longer waits add more heat. A lone stalled occupant beside freely moving traffic produces none. Analytics, live viewing, playback, and export display accumulated crowd delay on a fixed scale from 0 to 20 crowd-delay person-seconds (red at 20 or more), without rescaling to each recording’s peak or dividing by the run duration. Two stopped occupants waiting ten seconds contribute twenty person-seconds; two occupants moving at half walking speed over the same interval contribute ten. Larger queues and longer waits add more heat, and subsequent quiet time preserves recorded delay. Playback uses only the samples through the displayed recorded frame; pauses, playback speed, and seeking never add delay. This color reference is an illustrative display choice, not a safety threshold. Smoothing does not change raw totals; initial acceleration, injury, and other factors can still cause coincident slowdown, so this is an exploratory delay indicator rather than validated density or a measured cause of delay. Earlier recordings retain their original recorded measurements.
- A result's congestion samples cover the whole run. Each saved/live frame carries only increments since the previous frame in its own stream, starting empty at step zero. Playback and exports accumulate those increments, including the intervals between sampled frames. Live viewing accumulates every delivered increment before UI rendering. Older recordings without this field show congestion as unavailable; visits are never substituted for delay.
- Stress results contain baseline metrics and scenario IDs, descriptions, additional blocker modifications, metrics, rank, and severity. Rank 1 is worst; ties may share a rank. Compare remaining occupants first, trapped occupants second, then clearance steps (null sorts worse than measured clearance). The shared `compare_severity` helper encodes that order. Severity labels are exploratory heuristics; incomplete runs remain distinct from measured full clearances.

## Halloween — The Pursuit

The Templates gallery includes an editable single-floor suburban house for a fictional Halloween game. Run Simulation uses Rust navigation, swept wall/furniture collision checks and survivor collision resolution. The red mask pursues reachable survivors; survivors penalize routes near a visible stalker. A fixed seed reproduces spawn positions and outcomes. The optional `pursuit` building setting contains `stalker_start`, `stalker_speed`, `survivor_speed`, `capture_radius` and `avoidance_radius`, in metres and seconds. The start must be physically clear. This mode supports up to 64 survivors, without simultaneous fire/gas/tornado hazards.

Recorded/live frames add optional `pursuit: {stalker, escaped, caught: [{agent_id, step}]}`. The stalker is a separate actor, excluded from survivor population. Caught survivors leave `agents`; capture requires actual swept proximity through clear geometry. Timeline counts distinguish **Escaped / Caught / Remaining active**. For compatibility, ordinary result `remaining` still counts everyone who did not evacuate, including caught survivors; a pursuit with captures is not a completed evacuation. Standard safety stress/optimization controls are disabled for this game, with a dedicated read-only outcome in the Analytics view.

Caught records optionally include their exact `position`; playback keeps a stationary red × there, separate from the red masked stalker and active population. Older recordings without positions retain their counts without invented markers. Optional cumulative `pursuit.events` record first line-of-sight sightings and successful first warnings, with steps, stable sender/recipient IDs, and the observed location. The Agent Chat panel shows these during live pursuit and follows recorded time on rewind. Reports use the ordinary communication range and physical line-of-sight rule, travel one hop per tick, and guide routing using the last known location rather than hidden stalker updates. Repeated sightings and location refreshes do not spam the log.

Halloween accents are inherited only while the pursuit configuration is active; ordinary Studio/blueprint appearance returns when it is removed or another template is loaded. No appearance preferences are overwritten. Catches occur on first swept body contact (two agent radii, capped by the legacy `capture_radius` setting), through clear geometry, without an attack delay. The survivor freezes at the contact position; the next tick immediately retargets the stalker.

The house starts with the west bedroom door and garage access blocked, plus a blocked garage side exit. Occupants without a normal route reuse the existing emergency-window preparation, FIFO queue and timed collision-checked traversal. The bedroom sash opens; the garage window requires breaking. Other windows remain solid glazing. Window states and escape-route totals are recorded for playback. Limited map discovery, opening chat, injury and calibrated crowd behavior remain in ordinary evacuation modes. This is a playful simulation, not a safety assessment.

## Edit a layout

The example is a 30×20 m workspace with angled and straight walls, two exits, two doorways, and two spawn zones containing 34 occupants.

- Use the top menu row for **File**, **Edit**, **Insert**, **View**, and **Scenario**. The drawing row groups **Walls**, **Openings**, **People**, and **Objects**; **Properties** opens the contextual inspector.
- Choose **Walls → Straight wall** and drag at any angle. Rectangle and ellipse perimeters are alongside it; freehand is under **Advanced**. Configure independent endpoint and grid snapping in **View**.
- Choose **Openings → Door** or **Window** and click near a wall. A door with an enclosed room on one side and exterior space on the other automatically becomes an exit. Close the wall perimeter first; the workspace edge does not define the exterior. Interior doors remain doors, and wall/opening edits refresh classifications while preserving IDs and blocked states. Adjust width and offset in Properties.
- Under **People**, choose **Draw Polygon** and click corners, then click the first corner or press Enter to finish. Escape cancels. **Draw Zone** draws rectangles; **Fill Room** creates one polygon matching the room boundary, with holes for enclosed inner rooms. **Place occupant** sets an exact position. Select a region to edit its count, move it, or scale its bounds. Furniture and walls remain excluded by Rust placement checks.
- Editing, deleting, or adding walls that affect an automatic room fill removes that fill. Use **Fill Room** again for the updated room, or Undo to restore the original walls and fill together. Manual spawn zones and unaffected room fills remain in place.
- **Objects** contains rectangular blockers and furniture styles. All furniture, including chairs, blocks its full rectangle. Save Project preserves the symbols; building-only JSON and browser layout saves retain the blocking geometry.
- **Insert → Stair area** draws a walkable single-floor marker. **Tornado shelter zone** is available there when the selected scenario is Tornado; existing zones remain editable in other modes.
- **View** groups grid visibility/spacing, snapping, measurement labels, drawing-area size, and fullscreen.
- Use **Select / move** to drag elements. Drag a selected wall's endpoint to reshape it. Moving a wall carries its openings with it; deleting a wall removes its openings and stale blocked-exit references.
- Use the element dropdown and numeric inspector for precise coordinates and dimensions. Select an exit to toggle whether it is blocked. Invalid edits are rejected with an explanation.
- **Undo/Redo** restores up to 50 edits. Canvas keyboard shortcuts: Delete/Backspace removes the selection, Escape cancels a gesture/selection, and Ctrl/Cmd+Z undoes (Shift redoes).
- **File → New Layout** creates an empty draft. File also provides named browser saves, saved layouts, template saving, JSON import/export, and DXF import. **Load example building** remains on the welcome screen. JSON imports must be under 2 MB; export keeps a portable backup. Draft layouts can be saved before exits and occupants are added.

**File → Import image…** puts a PNG/JPEG floor plan straight onto the drawing
area as a locked background. The first image starts a fresh drawing; the usual
unsaved-work confirmation and Undo protect the previous layout. The image is
fitted to the drawing area, with its proportions preserved. Trace it using the
existing wall, opening, people, and object tools. No setup points are required.
**Tracing image** provides visibility, opacity, size, position, replacement,
and removal controls. The fitted size is approximate; optionally enter the
image's actual width for accurate measurements. Changing image settings does
not rescale existing drawn geometry. Clearing the plan keeps the reference.
The image and settings are stored separately in this browser and restored
when the matching layout is reopened. They are not included in building JSON,
simulation requests, or exported floor-plan images. **Save Project** includes
the image for use in another browser. Use flat, undistorted plans: image sizing preserves
the original proportions, without perspective correction, rotation, automatic recognition,
or PDF support. Images must be at most 10 MB, 20 megapixels, and 8,192 pixels
per side.

**File → Save Project** downloads a portable `.exitzero` file containing the
building, its emergency/occupant settings, furniture drawing styles, and the
optional tracing image with its visibility, size, position, and opacity. Image
sizing retains its fitted/custom distinction; a fitted image is still approximate.
**Open Project…** validates the entire file and decodes its image before asking
to replace the current workspace. Cancellation or an invalid file leaves the
current project intact. Opening starts a fresh Undo history, replaces the previous
recording, and clears old comparisons; existing browser saves remain available.
Save Project first to keep a copy of the current workspace.

Project files are limited to 20 MB, including a building of at most
2 MB and an optional PNG/JPEG of at most 10 MB. Version 1 contains the layout
and reference assets. Version 2 can also include one finished simulation recording
and its exact original request. When a recording is available, **File → Include
simulation recording** controls whether **Save Project** includes it. Leaving it
out creates a version 1 layout-only file. An oversized recording produces an
error with that option; it is never silently omitted.

Opening a version 2 file restores its playback, Agent Chat, and recorded analytics
without running the engine again. Playback uses the recording's original floor
plan even if the editable drawing has since changed, and labels that difference.
Finished incomplete/timeout outcomes can be saved; cancelled live streams are not
finished recordings. New finished API runs replace the one stored run; editor
changes retain its independent input. Unsaved recordings trigger a warning before
replacing the project or leaving the page. **Simulation → Details → Engine identity**
shows the recorded Rust version, full build revision when available, model and
contract versions, and nominal sampling stride. The project retains these values
from the recorded result, even when reopened on a newer server. Older recordings
remain engine-unverified; locally modified builds without a revision stamp also
remain unverified. Recorded-run comparisons disclose unknown or different engines alongside
existing fairness checks. Matching identities do not guarantee identical outcomes
across platforms. See the [recording format and stamping rules](docs/run-recordings.md).

Neither version includes Undo history, curve-editing groups, or global preferences
such as units and grid settings. Building JSON import/export and named local saves remain separate
options. Only the unchanged building contract is sent to Rust; the image and
furniture symbols do not change simulation behavior. No account or cloud storage
is involved.

API requests use the current edited layout. Computation buttons remain disabled until it has exits, occupants, and valid geometry. Run Simulation records actual movement; Analytics shows its metrics and a world-coordinate heatmap of accumulated crowd delay. Stress Test compares independently modified layouts against its own baseline.

Optimize evaluates valid door and exit widenings on 20 matched seeds per layout. It checks starting positions by occupant ID and reuses the original layout's runs across all candidates. The ranking rewards fewer occupants remaining, then fewer trapped, then a faster median clearance over pairs where both layouts cleared. A candidate must avoid increases in remaining or trapped occupants on every search trial. The top search candidate is compared with the original on 20 fresh seeds, and the dashboard reports both batches separately. Applying a candidate loads its geometry into the editor for further simulation.

`simulation.mock.json` is a synthetic contract-test fixture. The optional synthetic playback preview is explicitly labeled and is separate from API computations.

## Export simulation reports

After a finished computation, use **Simulation → Export Report** beside the playback
controls. Preview a self-contained HTML report, optionally include the recorded
congestion overlay, then **Download HTML** or **Print / Save PDF** using the browser's
print dialog. The HTML embeds its floor-plan image and styles and needs no server
to reopen. Printing exports the report, not the Studio interface.

Reports use the recording's original input and final outcome, regardless of editor
changes or timeline position. They include seed/timing, recorded scenario parameters,
input fingerprint, and available engine identity. Incomplete runs do not acquire a
clearance time; missing legacy fields remain unavailable. Tornado shelter counts and
fictional pursuit catches are labeled separately. Congestion reuses the Analytics
scale and is not a density or safety threshold. Reports retain the exploratory-model
limitations and do not certify building safety.

This first version exports one computed recording. Live/cancelled runs, synthetic
previews, bundled demos, stress summaries, and before/after comparisons are not report
sources. Reopen a `.exitzero` project with its computed recording to export without
rerunning. Keep that project separately: the report is a readable summary, not a
replacement for its full input and frames. No PDF dependency or backend change is used.

## Verify

```sh
cargo fmt --all --check
cargo clippy --workspace --locked --all-targets -- -D warnings
cargo test --workspace --locked
cargo build --release --locked -p exitzero --bin exitzero
```

In `frontend/`:

```sh
npm run verify
```

With Rust installed and the frontend built, `npm run test:startup` also checks automatic ports, simultaneous instances, API/streaming proxies, preview, and process cleanup.

This checks formatting, ESLint, mocked API/schema tests, strict TypeScript, and the production build. `npm run typecheck`, `npm test`, and `npm run lint` also run separately. Format changes with `cargo fmt --all` and `npm run format`. Commit the root `Cargo.lock` and frontend `package-lock.json` for reproducible installs. Build outputs and installed dependencies are ignored. Rust verification must include `--workspace` so that core unit tests run alongside the web host's integration tests; `cargo test --locked -p exitzero-core` can also test the core directly without a server.

## Simulation analytics handoff

Real simulation responses include optional `analytics` (older saved results and synthetic fixtures may omit it). The matching interfaces are `AgentStatistics` and `SimulationAnalytics` in `frontend/src/types/simulation.ts`.

- `analytics.agents` includes every initial occupant, joined to animation frames by `id`. `distance_metres` sums actual accepted movement at every physics tick, including detours, independently of sampled playback frames.
- `evacuation_step`, `evacuation_seconds`, and successful `exit_id` are null for occupants that did not evacuate. `elapsed_seconds` stops at evacuation or at the end of the run. Simulated seconds use `step * time_step_seconds`, not server runtime.
- `waiting_steps` counts ticks where collision checks rejected the proposed movement; `waiting_seconds` converts those ticks to seconds. Waiting can be caused by another agent or static geometry. An occupant with no route does not accumulate collision waiting. `route_found` reflects the most recent route search using that agent's opening knowledge; false describes failure of the sampled navigation graph, not proof of entrapment.
- `median_evacuation_seconds` summarizes **evacuated occupants only**, including on incomplete runs; it is null if nobody evacuated. Display it alongside evacuated/remaining counts. `simulated_seconds`, `total_distance_metres`, and `total_waiting_seconds` provide run totals. These counters are not inferred from animation frames or traffic samples.
- Optional `analytics.window_decisions` records each actual window commitment: agent/window IDs, step, the estimated remaining window time (including existing reservations and service), the estimated normal-exit time, and `estimated_faster` or `no_known_safe_exit`. A null exit estimate means no usable safe exit estimate was found in the current plan. These are personal estimates at choice time, not measured outcomes. Recording retains up to 20,000 choices and sets `truncated` if later choices were omitted; older recordings can omit the field.

**Why people gathered at windows** shows up to six largest recorded window queues, including queues near spawn positions that ordinary crowding filters would miss. It explains faster-window preferences separately from the absence of a usable exit plan, identifies preparation or serial traversal, and offers exit-access, sightline, furniture, and holding-area experiments. The same explanations appear on relevant peak-crowding snapshots. Association uses recorded queue/approach membership, never proximity to a window. Mixed areas identify window users sharing space with other occupants. Comparisons come from the latest recorded choice at or before the snapshot; missing or truncated comparisons remain unknown. Peak crowding still ranks occupant counts, with confirmed queues preferred for equal counts, and includes confirmed window queues after warmup even if they moved less than 2 m. Queue snapshots and accumulated heatmap delay remain distinct measures.

The analytics team can use these fields for distance/wait distributions and evacuation-time charts without changing simulation logic. Stress-test responses currently retain their existing aggregate metric contract; adding per-scenario analytics requires coordination with that workstream.

## Ongoing ownership

### Emergency windows (Issue #43)

Use **Window** beside Door to place solid glazing on any wall angle. Select,
move, rename, delete and edit width/offset with the existing Properties workflow.
Creation and single selection keep Properties closed. Windows remain separate
stable records even when touching; doors, exits and windows cannot overlap.
JSON without windows remains compatible.

Newly placed windows and older windows without escape settings default to enabled emergency escape, break preparation,
an available exterior landing, and ground-floor traversal assumptions. The
exterior direction points away from occupants, or away from the rest of the plan
when no occupants are placed yet. Missing escape settings are also defaulted by the Rust simulator for direct API requests. Explicitly disabled windows and explicit capability/landing overrides remain unchanged. Existing saved settings remain editable;
switching an older window's escape checkbox on supplies the other required
checkbox settings in the same action.

The optional `windows[].emergency_escape` config explicitly specifies enabled,
open/break preparation, clear width/height, preparation/traversal seconds, exterior
side and exterior availability. A missing `window_escape_context` defaults to
zero floor elevation, all occupants able to traverse, and 1 m required clear
height. Explicit context settings override these defaults. The inspector's initial 5 s / 3 s timings and 1.2 m / 1 m height inputs
are editable modeling examples, **not validated safety estimates**. Glazing is
opaque; ordinary/disabled windows remain solid.

Agents know exterior wall outlines and exit locations initially. Interior walls,
doors, obstructions, hazards, and windows must be discovered. They compare expected exit travel time with the
approach and service time of discovered usable windows. Seeing any visible part of a window reveals it; nearby people can share that discovery one hop per tick under
the ordinary communication rules. Unseen windows never become escape targets.
Window approach paths use the same learned obstacle map as normal navigation;
physical collision checks still enforce unseen objects.

Expected travel follows the selected personal graph route, including its turns
and learned detours, divided by the occupant's current walking-speed cap.
Hazard, congestion, and uncertainty penalties influence route selection; they
are not counted as extra travel seconds in the exit-versus-window comparison.
While someone approaches or searches for a window, the simulator refreshes a
safe normal-exit alternative from their current position every half simulated
second (rounded up to a physics tick). It does not require them to retrace stale
exit waypoints from before their window approach. These estimates use personal
knowledge and do not reveal hidden geometry or invent actual movement.

In ground-floor escape scenarios (including the default assumptions), occupants may search for unknown
windows if a viewing detour plus an uncertain preparation/traversal allowance
appears at least 15% quicker than their current exit plan. Search goals come
from occluded interior corners and tentative floor inside the enclosing wall
outline, never hidden window coordinates or counts. Already visible floor and
blank exterior walls are not search goals. Searches cannot cut across outdoor
space between concave wings. An open sketch with no enclosed outline does not
invent a building boundary from the workspace edges. Searching consumes simulated time, is limited to 12 s
per occupant, and returns to normal navigation if unsuccessful. A material time
saving is also required to choose a discovered window; queued occupants keep
some commitment to avoid oscillating. These are illustrative behavior assumptions,
not calibrated human decision or timing models.

Among discovered usable windows, occupants compare estimated finish times,
including the approach, remaining preparation, active traversal, and each person
already queued or assigned and approaching. Earlier assignments reserve expected
service before their occupants physically arrive, so a nearby busy window can
lose to a farther free one. Timing accounts for each occupant's injury speed cap.
The growing queue can also make a normal exit preferable: occupants stop joining
an uncompetitive window queue, and existing occupants can leave it when their
exit alternative becomes materially faster. An active crossing finishes rather
than jumping back indoors.
These estimates simplify future arrivals and delays; they are not validated queue
predictions. Failed sampled navigation justifies another escape option, not
classifying people as trapped.

Exterior side is the sign of `(-dy/L, dx/L)` from the parent wall's start/end.
The user must identify the exterior; workspace boundaries do not establish it.
Properties labels each direction as left/right/up/down and warns if the arrow
points toward every occupied spawn rectangle. The suggested direction is a setup
hint, not a topology check; it leaves existing selections unchanged until chosen.
Both approach and landing discs must fit inside the drawing workspace, and Rust
checks the entire crossing against walls, obstructions and hazards. Leave drawing
space outside exterior walls. Usable width creates a centered aperture with jamb
clearance; no intact wall can be bypassed.

Agents join a holding lane with collision-checked staging positions extending
inward along the wall normal. Service takes the queued person closest to the
approach, with stable ID for ties, so a person farther back cannot block the front. Tight layouts without staging space can still
stall or time out; the engine never moves occupants through barriers to clear a
queue. Preparation runs once per window:
intact → opening → open, or intact → breaking → broken. Preparation takes
`ceil(preparation_seconds / time_step_seconds)` ticks (zero allowed). One agent
traverses at a time, for at least `ceil(traversal_seconds / time_step_seconds)` ticks,
also respecting the walking speed cap, whole-body movement checks and occupant
collisions. Actual delays can therefore be longer. Service time is not counted
as collision waiting. A reopened normal exit releases queued/approaching agents
when a safe normal route is known again; an active crossing finishes rather than jumping back. Started preparation is
shared and continues while the run is active.

The prepared aperture is reserved for its authorized traverser. General walking
and perception retain the opaque wall model at windows, including prepared ones;
glass transparency remains future modeling work. At least
one normal exit remains required by building validation.

Fire or gas closing the last normal exit also activates fallback. Window service
rechecks the current hazard footprints before starting a crossing. If a growing
hazard covers the service lane or landing, approaching and queued occupants are
released to choose another eligible window. An occupant already crossing
continues without teleporting; exposure and injury still accumulate. Injury
speed limits apply while approaching and traversing windows. Tornado response
uses shelter zones and never activates emergency window escape.

`window_states` records physical phases, FIFO IDs and active traversal/deadlines
in live and saved frames. Playback uses these states, never a frontend escape
animation. Amber rings indicate queue members; green rings indicate a traverser.
The readout also counts assigned people still approaching and displays backend
rejection reasons: disabled escape, missing capability assumptions, blocked or
out-of-bounds landings, hazards, and unreachable indoor approaches. Older
recordings omit these optional diagnostics. A corrected two-room layout with
outward-facing windows is available in `shared/examples/window-escape.json`;
import it and block the normal exit or add a hazard to test window fallback.
Per-agent `escape_route` and optional `evacuated_by_route` distinguish normal exits
from windows; `exit_id` retains its normal-exit meaning. Legacy recordings have no
invented route breakdown. Remaining/trapped accounting and severity order are
preserved; eligible-but-unreached windows do not prove occupants trapped. Stress
and optimization calls clone configuration and create fresh service state per run.

| Developer | First feature                                                   | Following feature                                     |
| --------- | --------------------------------------------------------------- | ----------------------------------------------------- |
| Chris     | Freeform layout editing                                         | Real-frame playback controls                          |
| Connor    | Deterministic spawning, continuous navigation, and collisions   | Evacuation ticks, stopping rules, frames, and metrics |
| Nick      | Blocked-exit/obstruction scenarios and real simulation rankings | Bounded layout improvement candidates                 |
| Layth     | Result metrics and world-space traffic heatmaps                 | Scenario/optimization comparison and API integration  |

Use the checked-in example for real end-to-end verification and the labeled synthetic fixtures for focused contract/UI tests. Keep changes within the assigned workstream and test shared-contract integration before merging.

Library references: [Axum](https://docs.rs/axum/latest/axum/), [Vite](https://vite.dev/guide/), [Vitest](https://vitest.dev/guide/), and [Recharts](https://recharts.github.io/en-US/api/).
