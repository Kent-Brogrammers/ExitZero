import type { BuildingScenario, SimulationResult } from "../types/simulation";
import { buildingError } from "../editor/geometry";
import { validateSimulationRecording } from "../services/api";
import { totalPopulation } from "../utils/population";
import {
  canonicalSimulationInput,
  simulationInputFingerprint,
} from "./inputIdentity";

/** Frontend project-file envelope; it is never sent to the simulation API. */
export interface SavedRun {
  format: "exitzero-run";
  version: 1;
  id: string;
  captured_at: string;
  source: "computed" | "saved_demo";
  input: BuildingScenario;
  input_fingerprint: string;
  result: SimulationResult;
}

function checkResult(
  value: unknown,
  input: BuildingScenario,
): SimulationResult {
  const result = validateSimulationRecording(value, input);
  if (
    result.width !== input.width ||
    result.height !== input.height ||
    result.time_step_seconds !== input.time_step_seconds ||
    result.total_population !== totalPopulation(input) ||
    !result.frames.length ||
    result.frames.at(-1)!.step > input.max_steps
  )
    throw new Error(
      "The saved recording does not match its own input layout, population, or timing.",
    );
  return result;
}

/** Call with the request captured before dispatch, after accepting its finished response. */
export async function createSavedRun(
  input: BuildingScenario,
  result: SimulationResult,
  source: SavedRun["source"] = "computed",
  id = crypto.randomUUID(),
): Promise<SavedRun> {
  const snapshot = structuredClone(input);
  const error = buildingError(snapshot);
  if (error) throw new Error(error);
  checkResult(result, snapshot);
  return {
    format: "exitzero-run",
    version: 1,
    id,
    captured_at: new Date().toISOString(),
    source,
    input: snapshot,
    input_fingerprint: await simulationInputFingerprint(snapshot),
    result,
  };
}

/** Check the entire envelope before the editor adopts any part of an imported project. */
export async function parseSavedRun(value: unknown): Promise<SavedRun> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("The project has an invalid saved recording.");
  const r = value as Record<string, unknown>;
  if (r.format !== "exitzero-run" || r.version !== 1)
    throw new Error("This saved recording version is not supported.");
  if (
    Object.keys(r).some(
      (key) =>
        ![
          "format",
          "version",
          "id",
          "captured_at",
          "source",
          "input",
          "input_fingerprint",
          "result",
        ].includes(key),
    )
  )
    throw new Error("This saved recording contains unsupported fields.");
  if (
    typeof r.id !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      r.id,
    ) ||
    typeof r.captured_at !== "string" ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(r.captured_at) ||
    !Number.isFinite(Date.parse(r.captured_at)) ||
    !["computed", "saved_demo"].includes(r.source as string) ||
    typeof r.input_fingerprint !== "string"
  )
    throw new Error(
      "The saved recording is missing valid identity information.",
    );
  const error = buildingError(r.input);
  if (error)
    throw new Error(`The recording's original input is invalid: ${error}`);
  const input = r.input as BuildingScenario;
  const result = checkResult(r.result, input);
  if (r.input_fingerprint !== (await simulationInputFingerprint(input)))
    throw new Error(
      "The saved recording's input fingerprint does not match its original request.",
    );
  return { ...r, input, result } as SavedRun;
}

export function savedRunMatches(
  run: SavedRun,
  building: BuildingScenario,
): boolean {
  return (
    canonicalSimulationInput(run.input) === canonicalSimulationInput(building)
  );
}
