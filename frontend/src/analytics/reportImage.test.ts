// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { drawLayout } from "../editor/draw";
import {
  syntheticBuilding,
  syntheticResult,
} from "../simulation/playback.fixture";
import { createSavedRun } from "../simulation/savedRun";
import { congestionBins } from "./traffic";
import { congestionPixels, trafficField } from "./trafficField";
import { reportFloorPlan } from "./reportImage";

vi.mock("../editor/draw", () => ({ drawLayout: vi.fn() }));
afterEach(() => vi.restoreAllMocks());
const fixture = () =>
  createSavedRun(
    structuredClone(syntheticBuilding),
    structuredClone(syntheticResult),
  );

function canvasMocks() {
  const context = {
    createImageData: vi.fn((w: number, h: number) => ({
      data: new Uint8ClampedArray(w * h * 4),
    })),
    putImageData: vi.fn(),
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    context as unknown as CanvasRenderingContext2D,
  );
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue(
    "data:image/png;base64,AAAA",
  );
  return context;
}
it("uses backend full-run congestion with the shared analytics scale and the last recorded physical opening state", async () => {
  const run = await fixture();
  run.result.congestion_samples = [{ x: 1, y: 1, crowd_delay_seconds: 25 }];
  run.result.frames.at(-1)!.blocked_opening_ids = ["door", "west"];
  const before = JSON.stringify(run),
    context = canvasMocks();
  reportFloorPlan(run, true);
  const field = trafficField(
    congestionBins(run.result.congestion_samples, 4, 3),
    4,
    3,
    0.6,
  );
  expect(context.putImageData.mock.lastCall![0].data).toEqual(
    congestionPixels(field, 8),
  );
  const layout = vi.mocked(drawLayout).mock.lastCall!;
  expect(layout[1]).toMatchObject({
    blocked_exit_ids: ["west"],
    closedDoorIds: ["door"],
  });
  expect(layout[6]).toMatchObject({
    showDimensions: false,
    showPlacedOccupants: false,
    underlay: expect.any(Function),
  });
  expect(document.querySelector("canvas")).toBeNull();
  expect(JSON.stringify(run)).toBe(before);
});
it("does not fabricate congestion from traffic or leave temporary canvases on an unsupported browser", async () => {
  const run = await fixture(),
    context = canvasMocks();
  reportFloorPlan(run, true);
  expect(context.putImageData).not.toHaveBeenCalled();
  expect(vi.mocked(drawLayout).mock.lastCall![6]?.underlay).toBeUndefined();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  expect(() => reportFloorPlan(run, true)).toThrow(/Canvas is unavailable/);
  expect(document.querySelector("canvas")).toBeNull();
});
