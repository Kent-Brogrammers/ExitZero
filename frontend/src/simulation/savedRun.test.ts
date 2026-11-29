import { expect, it } from "vitest";
import example from "../../../shared/examples/building.json";
import type { BuildingScenario, SimulationResult } from "../types/simulation";
import { parseProject, serializeProject } from "../editor/projectFile";
import { createSavedRun, parseSavedRun, savedRunMatches } from "./savedRun";

// Synthetic data used only to test recording persistence and validation.
function fixture(): { input: BuildingScenario; result: SimulationResult } {
  const input: BuildingScenario = {
    ...structuredClone(example),
    spawn_zones: [{ ...structuredClone(example.spawn_zones[0]!), count: 2 }],
  };
  const result: SimulationResult = {
    width: input.width,
    height: input.height,
    time_step_seconds: input.time_step_seconds,
    total_population: 2,
    evacuated: 2,
    remaining: 0,
    trapped: 0,
    clearance_steps: 20,
    status: "completed",
    frames: [
      {
        step: 0,
        agents: [
          { id: 0, x: 6, y: 6 },
          { id: 1, x: 7, y: 6 },
        ],
      },
      {
        step: 10,
        agents: [
          { id: 0, x: 5, y: 7 },
          { id: 1, x: 6, y: 7 },
        ],
      },
      { step: 20, agents: [] },
    ],
    communication_events: [
      {
        step: 1,
        event_type: "discovery",
        sender_id: 0,
        recipient_ids: [],
        opening_id: "west",
        blocked: true,
      },
      {
        step: 2,
        event_type: "shared",
        sender_id: 0,
        recipient_ids: [1],
        opening_id: "west",
        blocked: true,
      },
    ],
    traffic_samples: [{ x: 6, y: 6, visits: 2 }],
  };
  return { input, result };
}
const file = (text: string) => ({
  size: new Blob([text]).size,
  text: async () => text,
});

it("captures an independent request and keeps the original recorded frames/events unchanged", async () => {
  const { input, result } = fixture();
  const before = JSON.stringify(result);
  const run = await createSavedRun(input, result);
  input.seed++;
  expect(run.input.seed).toBe(example.seed);
  expect(run.result).toBe(result);
  expect(JSON.stringify(run.result)).toBe(before);
  expect(await parseSavedRun(JSON.parse(JSON.stringify(run)))).toEqual(run);
  expect(run.result).not.toHaveProperty("recording_metadata");
});
it("restores a run with its own input even when the saved editable drawing has changed", async () => {
  const { input, result } = fixture();
  const run = await createSavedRun(input, result);
  const edited = { ...input, seed: input.seed + 1 };
  const text = await serializeProject(edited, null, new Map(), run);
  expect(JSON.parse(text).version).toBe(2);
  const restored = await parseProject(file(text));
  expect(restored.building).toEqual(edited);
  expect(restored.run).toEqual(run);
  expect(savedRunMatches(restored.run!, restored.building)).toBe(false);
  expect(savedRunMatches(run, input)).toBe(true);
  const renamed = structuredClone(input);
  renamed.walls[0]!.name = "North hallway";
  expect(savedRunMatches(run, renamed)).toBe(true);
});
it("retains the version 1 layout-only workflow when a recording is not selected", async () => {
  const { input } = fixture();
  const text = await serializeProject(input, null, new Map(), null);
  expect(JSON.parse(text).version).toBe(1);
  expect((await parseProject(file(text))).run).toBeUndefined();
});

it("preserves recorded engine identity through project export/import rather than substituting the current build", async () => {
  const { input, result } = fixture();
  result.recording_metadata = {
    version: 1,
    engine_package_version: "0.1.0",
    engine_revision: "a".repeat(40),
    model_version: "continuous-2d-v1",
    contract_version: 1,
    frame_stride_steps: 10,
  };
  const metadata = structuredClone(result.recording_metadata);
  const run = await createSavedRun(input, result);
  const text = await serializeProject(input, null, new Map(), run);
  result.recording_metadata.engine_revision = "b".repeat(40);
  const restored = await parseProject(file(text));
  expect(restored.run!.result.recording_metadata).toEqual(metadata);
  expect(restored.run!.result.frames).toEqual(result.frames);
  expect(restored.run!.result.communication_events).toEqual(
    result.communication_events,
  );
});

it.each([
  "version",
  "contract",
  "revision",
  "stride",
  "missing",
  "unknown",
  "null",
])(
  "rejects incompatible recording metadata %s before importing",
  async (kind) => {
    const { input, result } = fixture();
    const run = await createSavedRun(input, result);
    const value = JSON.parse(JSON.stringify(run));
    const metadata = {
      version: 1,
      engine_package_version: "0.1.0",
      engine_revision: null,
      model_version: "continuous-2d-v1",
      contract_version: 1,
      frame_stride_steps: 10,
    };
    value.result.recording_metadata = metadata;
    if (kind === "version") value.result.recording_metadata.version = 2;
    if (kind === "contract")
      value.result.recording_metadata.contract_version = 2;
    if (kind === "revision")
      value.result.recording_metadata.engine_revision = "short";
    if (kind === "stride")
      value.result.recording_metadata.frame_stride_steps = 0;
    if (kind === "missing")
      delete value.result.recording_metadata.model_version;
    if (kind === "unknown") value.result.recording_metadata.future = true;
    if (kind === "null") value.result.recording_metadata = null;
    await expect(parseSavedRun(value)).rejects.toThrow(/contract/);
  },
);
it("does not let a version 1 envelope smuggle an unsupported recording field", async () => {
  const { input, result } = fixture();
  const run = await createSavedRun(input, result);
  const value = JSON.parse(await serializeProject(input, null, new Map(), run));
  value.version = 1;
  await expect(parseProject(file(JSON.stringify(value)))).rejects.toThrow(
    /unsupported fields/,
  );
});
it("rejects altered input instead of associating a result by matching dimensions alone", async () => {
  const { input, result } = fixture();
  const run = await createSavedRun(input, result);
  run.input.walls[0]!.thickness += 0.02;
  await expect(parseSavedRun(run)).rejects.toThrow(/fingerprint/);
});
it.each(["population", "timing", "dimensions", "empty", "event", "order"])(
  "rejects incompatible recording %s",
  async (kind) => {
    const { input, result } = fixture();
    const run = await createSavedRun(input, result);
    if (kind === "population") {
      run.result.total_population = 1;
      run.result.evacuated = 1;
    }
    if (kind === "timing") run.result.time_step_seconds = 0.2;
    if (kind === "dimensions") run.result.width++;
    if (kind === "empty") run.result.frames = [];
    if (kind === "event")
      run.result.communication_events![1]!.recipient_ids = [999];
    if (kind === "order") run.result.frames.reverse();
    await expect(parseSavedRun(run)).rejects.toThrow();
  },
);
it.each(["version", "source", "timestamp", "extra"])(
  "rejects unsupported run %s",
  async (kind) => {
    const { input, result } = fixture();
    const value = JSON.parse(
      JSON.stringify(await createSavedRun(input, result)),
    );
    if (kind === "version") value.version = 2;
    if (kind === "source") value.source = "synthetic";
    if (kind === "timestamp") value.captured_at = "yesterday";
    if (kind === "extra") value.future = true;
    await expect(parseSavedRun(value)).rejects.toThrow();
  },
);
