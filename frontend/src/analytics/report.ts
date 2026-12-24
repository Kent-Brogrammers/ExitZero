import type { SavedRun } from "../simulation/savedRun";
import { formatDimensions, formatLength, lengthUnitName } from "../utils/units";
import { outcomeExplanation } from "./presentation";
import { CONGESTION_RED_REFERENCE_SECONDS } from "./trafficField";
import reportStyles from "./reportDocument.css?inline";

const escape = (value: unknown) =>
  String(value).replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ]!,
  );
const seconds = (value: number | null | undefined) =>
  value == null ? "Unavailable" : `${value.toFixed(2)} s`;
const rows = (values: [string, unknown][]) =>
  values
    .map(
      ([key, value]) =>
        `<tr><th scope="row">${escape(key)}</th><td>${escape(value)}</td></tr>`,
    )
    .join("");

export function reportExportProblem(run: SavedRun | null): string | null {
  if (!run)
    return "Run a simulation or open a project with its saved recording first.";
  if (run.source !== "computed")
    return "Demo recordings cannot be exported as computed reports. Run the layout first.";
  if (!run.result.frames.length)
    return "A finished recording with frames is required.";
  return null;
}

/** Standalone, script-free report. All external text is escaped, including opening IDs. */
export function simulationReportDocument(
  run: SavedRun,
  image: string,
  heatmap: boolean,
): string {
  const problem = reportExportProblem(run);
  if (problem) throw new Error(problem);
  if (!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(image))
    throw new Error("The report needs a valid PNG floor plan.");
  const { input: building, result: r } = run;
  const last = r.frames.at(-1)!;
  const pursuit = !!building.pursuit;
  const scenario = pursuit
    ? "Halloween pursuit"
    : building.disaster
      ? {
          fire: "Fire evacuation",
          gas_leak: "Gas leak evacuation",
          tornado: "Tornado shelter response",
        }[building.disaster.kind]
      : "Evacuation";
  const status =
    r.status === "timeout"
      ? "Step limit reached"
      : r.status === "completed"
        ? "Completed"
        : "Incomplete";
  const runTime =
    r.analytics?.simulated_seconds ??
    (r.status === "completed" && r.clearance_steps !== null
      ? r.clearance_steps * r.time_step_seconds
      : null);
  const metrics: [string, unknown][] = [
    ["Status", status],
    [pursuit ? "Total survivors" : "Total occupants", r.total_population],
  ];
  if (pursuit)
    metrics.push(
      ["Escaped (reported total)", r.evacuated],
      [
        "Caught at last recorded sample",
        last.pursuit?.caught.length ?? "Unavailable",
      ],
      [
        "Active at last recorded sample",
        last.pursuit ? last.agents.length : "Unavailable",
      ],
      ["Non-escaped total (includes caught)", r.remaining],
    );
  else {
    metrics.push(["Evacuated", r.evacuated]);
    if (r.sheltered !== undefined || building.disaster?.kind === "tornado")
      metrics.push(["Sheltered", r.sheltered ?? "Unavailable"]);
    metrics.push(
      ["Remaining", r.remaining],
      ["Trapped (included in remaining)", r.trapped],
    );
    if (r.evacuated_by_route)
      metrics.push(
        ["Via normal exits", r.evacuated_by_route.normal_exit],
        ["Via emergency windows", r.evacuated_by_route.emergency_window],
      );
  }
  metrics.push(
    ["Full run time", seconds(runTime)],
    [
      pursuit
        ? "Complete survivor escape time"
        : building.disaster?.kind === "tornado"
          ? "Complete response time"
          : "Full evacuation clearance",
      r.status === "completed" && r.clearance_steps !== null
        ? `${seconds(r.clearance_steps * r.time_step_seconds)} · step ${r.clearance_steps}`
        : "No complete clearance measured",
    ],
  );
  const metadata = r.recording_metadata;
  const identity: [string, unknown][] = [
    ["Run ID", run.id],
    ["Recorded at (UTC)", run.captured_at],
    ["Input fingerprint", run.input_fingerprint],
    ["Engine version", metadata?.engine_package_version ?? "Unavailable"],
    [
      "Build revision",
      metadata?.engine_revision ?? "Unavailable — engine build unverified",
    ],
    ["Model version", metadata?.model_version ?? "Unavailable"],
    ["Contract version", metadata?.contract_version ?? "Unavailable"],
    [
      "Nominal frame sampling",
      metadata
        ? `Every ${metadata.frame_stride_steps} physics step(s)`
        : "Unavailable",
    ],
  ];
  const settings: [string, unknown][] = [
    ["Scenario", scenario],
    ["Drawing extents", formatDimensions(building.width, building.height)],
    ["Display lengths", lengthUnitName()],
    ["Seed", building.seed],
    ["Physics time step", `${building.time_step_seconds} s`],
    ["Step limit", building.max_steps],
    ["Agent radius", formatLength(building.agent_radius, 3)],
    [
      "Geometry",
      `${building.walls.length} walls · ${building.doors.length} doors · ${building.exits.length} exits · ${building.windows?.length ?? 0} windows · ${building.obstructions.length} obstructions`,
    ],
  ];
  // Keep optional values as actually recorded; do not reconstruct old engine defaults.
  const parameters: [string, unknown][] = [
    ["Hazard configuration", building.disaster],
    ["Pursuit configuration", building.pursuit],
    ["Agent awareness", building.awareness],
    ["Initially blocked exits", building.blocked_exit_ids],
    ["Scheduled opening changes", building.opening_events],
    ["Tornado shelter areas", building.tornado_zones],
    ["Window escape context", building.window_escape_context],
    ["Speed variation", building.agent_speed_variation],
    ["Personality assignment fraction", building.personality_fraction],
    ["Allowed modifier IDs", building.spawn_modifier_ids],
    ["Modifier definitions", building.agent_modifiers],
  ];
  const explanation = pursuit
    ? "Fictional Halloween game scenario. Caught survivors are not escaped survivors. Sampled pursuit counts are explicitly labeled and may precede the final outcome."
    : outcomeExplanation(r, r.termination_reason);
  const congestion = r.congestion_samples;
  const heatNote =
    congestion === undefined
      ? "Congestion data is unavailable for this recording; it is not assumed to be zero."
      : !heatmap
        ? "Congestion overlay omitted from this report."
        : !congestion.some((s) => s.crowd_delay_seconds > 0)
          ? "No crowd delay was recorded."
          : `Full-run accumulated crowd-delay overlay. Blue/cyan indicates less delay; green/yellow more; red reaches ${CONGESTION_RED_REFERENCE_SECONDS}+ crowd-delay person-seconds on the shared smoothed scale (smoothing radius ${formatLength(0.6)}). This is a slowdown indicator, not density or a safety threshold. Smoothing can extend color across walls.`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>ExitZero — ${escape(scenario)} report</title>
<style>${reportStyles}</style></head><body><main>
<header><p>EXITZERO STUDIO · COMPUTED SIMULATION REPORT</p><h1>${escape(scenario)}</h1><p>One recorded experiment · final reported outcome · exploratory model</p></header>
<h2>Outcome</h2><table aria-label="Final reported outcome"><tbody>${rows(metrics)}</tbody></table><p>${escape(explanation)}</p>
${!pursuit ? '<p class="note">Trapped is a subset of remaining. No complete clearance is inferred from a timeout or incomplete run.</p>' : ""}
<figure><img src="${image}" alt="Original simulation floor plan${heatmap && congestion !== undefined ? " with recorded full-run congestion overlay" : ""}"><figcaption>Original run geometry at the last recorded sample: step ${last.step}, ${seconds(last.step * r.time_step_seconds)}. Spawn regions remain visible; agent dots are omitted. Recorded samples may end before the full run time. The drawing extents do not prove an enclosed building boundary.</figcaption></figure>
<p class="note">${escape(heatNote)}</p>
<h2>Recorded setup</h2><table aria-label="Recorded simulation settings"><tbody>${rows(settings)}</tbody></table>
<p class="note">The report uses the run's immutable input, even if the editor has changed. Length labels use the selected display units; the exact parameters below retain metres and seconds. Omitted optional fields use that engine's defaults and are not reconstructed here.</p>
<h2>Scenario parameters</h2><table class="parameters" aria-label="Exact recorded scenario parameters"><tbody>${rows(parameters.filter(([, value]) => value !== undefined).map(([key, value]) => [key, JSON.stringify(value)]))}</tbody></table>
<section class="recording-identity"><h2>Recording identity</h2><table aria-label="Recording identity"><tbody>${rows(identity)}</tbody></table>
<p class="note">An identity links this report to its recording; it is not authentication of an edited external file. Matching engine identifiers do not guarantee identical outcomes across platforms. Extra event/final frames may occur between nominal samples.</p>
</section>
<footer><strong>Exploratory software — not certified emergency-safety analysis.</strong><p>Movement, route choice, hazard exposure/injury, window service, and optional personality behavior are simplified model assumptions, not validated predictions of human behavior, medical outcomes, fire or gas physics, or code compliance. This is one seeded run, not a statistical confidence estimate. No stress ranking, before/after comparison, or safety recommendation is inferred.</p><p>Keep the original .exitzero project with its recording for further review. This self-contained HTML file can be reopened and printed or saved as PDF using the browser's print dialog.</p></footer>
</main></body></html>`;
}
