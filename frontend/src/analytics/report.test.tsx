import { expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  syntheticBuilding,
  syntheticResult,
} from "../simulation/playback.fixture";
import { createSavedRun } from "../simulation/savedRun";
import { SimulationView } from "../simulation/SimulationView";
import { setDisplayUnits } from "../utils/units";
import { reportExportProblem, simulationReportDocument } from "./report";

// Scripted fixtures only: exercise report presentation, not physical predictions.
const png = "data:image/png;base64,AAAA";
const fixture = () =>
  createSavedRun(
    structuredClone(syntheticBuilding),
    structuredClone(syntheticResult),
  );

it("exports the saved run's actual metrics and identity without modifying its result or adopting editor changes", async () => {
  const run = await fixture();
  run.result.recording_metadata = {
    version: 1,
    engine_package_version: "0.1.0",
    engine_revision: "a".repeat(40),
    model_version: "continuous-2d-v1",
    contract_version: 1,
    frame_stride_steps: 20,
  };
  const before = JSON.stringify(run);
  const html = simulationReportDocument(run, png, false);
  for (const value of [
    run.id,
    run.input_fingerprint,
    run.captured_at,
    "continuous-2d-v1",
    "a".repeat(40),
    "8.00 s · step 80",
    "Full evacuation clearance",
    "not certified emergency-safety analysis",
  ])
    expect(html).toContain(value);
  expect(html).toMatch(/Total occupants<\/th><td>2<\/td>/);
  expect(html).toMatch(/Evacuated<\/th><td>2<\/td>/);
  expect(JSON.stringify(run)).toBe(before);
  expect(html).not.toContain("<script");
});

it.each(["timeout", "incomplete"] as const)(
  "never infers clearance or full run time from the last sample of a legacy %s result",
  async (status) => {
    const run = await fixture();
    Object.assign(run.result, {
      status,
      clearance_steps: null,
      evacuated: 1,
      remaining: 1,
      trapped: 1,
    });
    const html = simulationReportDocument(run, png, true);
    expect(html).toContain("No complete clearance measured");
    expect(html).toMatch(/Full run time<\/th><td>Unavailable/);
    expect(html).toContain("step 80, 8.00 s");
    expect(html).toContain("Congestion data is unavailable");
    expect(html).toContain("engine build unverified");
    expect(html).not.toContain("All occupants evacuated");
  },
);

it("uses full-run analytics time when sampling ends early and distinguishes zero, omitted and unavailable congestion", async () => {
  const run = await fixture();
  run.result.analytics = {
    agents: [],
    simulated_seconds: 9.2,
    median_evacuation_seconds: 8,
    total_distance_metres: 10,
    total_waiting_seconds: 0,
  };
  run.result.congestion_samples = [];
  let html = simulationReportDocument(run, png, true);
  expect(html).toMatch(/Full run time<\/th><td>9.20 s/);
  expect(html).toContain("step 80, 8.00 s");
  expect(html).toContain("No crowd delay was recorded");
  run.result.congestion_samples = [{ x: 1, y: 1, crowd_delay_seconds: 25 }];
  html = simulationReportDocument(run, png, true);
  expect(html).toContain("20+ crowd-delay person-seconds");
  expect(html).toContain("not density or a safety threshold");
  expect(simulationReportDocument(run, png, false)).toContain(
    "Congestion overlay omitted",
  );
});

it("labels tornado shelter outcomes and fictional pursuit catches without claiming everyone evacuated", async () => {
  const run = await fixture();
  run.input.disaster = { kind: "tornado", center: { x: 1, y: 1 }, radius: 0.2 };
  run.result.evacuated = 0;
  run.result.sheltered = 2;
  let html = simulationReportDocument(run, png, false);
  expect(html).toContain("Tornado shelter response");
  expect(html).toMatch(/Sheltered<\/th><td>2/);
  expect(html).toContain("Complete response time");
  expect(html).not.toContain("All occupants evacuated");
  run.input.pursuit = {
    stalker_start: { x: 1, y: 1 },
    stalker_speed: 1,
    survivor_speed: 1,
    capture_radius: 0.5,
    avoidance_radius: 2,
  };
  run.result.evacuated = 1;
  run.result.remaining = 1;
  run.result.status = "incomplete";
  run.result.clearance_steps = null;
  run.result.frames.at(-1)!.pursuit = {
    stalker: { x: 1, y: 1 },
    escaped: 1,
    caught: [{ agent_id: 0, step: 50 }],
  };
  html = simulationReportDocument(run, png, false);
  expect(html).toContain("Fictional Halloween game scenario");
  expect(html).toMatch(/Caught at last recorded sample<\/th><td>1/);
  expect(html).toMatch(/Non-escaped total \(includes caught\)<\/th><td>1/);
  expect(html).not.toContain("All occupants evacuated");
});

it("escapes untrusted opening IDs and parameter text, and disallows external image URLs", async () => {
  const run = await fixture();
  run.input.blocked_exit_ids = ['</pre><script>alert("bad")</script>'];
  const html = simulationReportDocument(run, png, false);
  expect(html).not.toContain("<script>");
  expect(html).toContain("&lt;script&gt;");
  expect(() =>
    simulationReportDocument(run, '" onerror="alert(1)', false),
  ).toThrow(/PNG/);
  expect(() =>
    simulationReportDocument(run, "https://example.com/a.png", false),
  ).toThrow(/PNG/);
});

it("captures display units without converting stored scenario coordinates", async () => {
  const run = await fixture();
  setDisplayUnits("metric");
  expect(simulationReportDocument(run, png, false)).toContain("4 × 3 m");
  setDisplayUnits("imperial");
  expect(simulationReportDocument(run, png, false)).toContain("13.1 × 9.8 ft");
  expect(run.input.width).toBe(4);
});

it("requires the exact active saved run and disables report export for demos, missing results or a different replay", async () => {
  const run = await fixture();
  expect(reportExportProblem(null)).toMatch(/Run a simulation/);
  expect(reportExportProblem({ ...run, source: "saved_demo" })).toMatch(
    /Demo recordings/,
  );
  expect(
    reportExportProblem({ ...run, result: { ...run.result, frames: [] } }),
  ).toMatch(/frames/);
  const html = (matching: boolean) =>
    renderToStaticMarkup(
      <SimulationView
        building={run.input}
        result={matching ? run.result : structuredClone(run.result)}
        reportRun={run}
      />,
    );
  expect(html(true)).toMatch(
    /<button[^>]*title="Export this recording[^>]*>Export Report<\/button>/,
  );
  expect(html(false)).toMatch(
    /<button[^>]*disabled=""[^>]*>Export Report<\/button>/,
  );
  expect(
    renderToStaticMarkup(
      <SimulationView
        building={run.input}
        result={null}
        live={{ frame: run.result.frames[0]! }}
        reportRun={run}
      />,
    ),
  ).not.toContain("Export Report");
});
