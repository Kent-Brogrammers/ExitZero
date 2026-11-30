import { drawLayout } from "../editor/draw";
import { floorPlanImageSize } from "../editor/floorPlanImage";
import { frameLayout } from "../simulation/frameLayout";
import type { SavedRun } from "../simulation/savedRun";
import { canvasPalette } from "../styles/canvasPalette";
import { congestionBins } from "./traffic";
import { congestionPixels, trafficField } from "./trafficField";

/** Fresh full-world render; never copy the editor/playback canvas or its current playhead. */
export function reportFloorPlan(
  run: SavedRun,
  includeHeatmap: boolean,
): string {
  const { input: building, result } = run;
  const size = floorPlanImageSize(building);
  const canvas = document.createElement("canvas");
  const layer = document.createElement("canvas");
  const width = Math.max(200, size.width / 4),
    height = Math.max(200, size.height / 4);
  Object.assign(canvas.style, {
    position: "fixed",
    left: "-10000px",
    top: "0",
    visibility: "hidden",
    width: `${width}px`,
    height: `${height}px`,
  });
  document.body.append(canvas);
  try {
    if (!canvas.getContext("2d"))
      throw new Error("The report Canvas is unavailable in this browser.");
    if (includeHeatmap && result.congestion_samples !== undefined) {
      const field = trafficField(
        congestionBins(result.congestion_samples, result.width, result.height),
        result.width,
        result.height,
        0.6,
      );
      layer.width = field.columns;
      layer.height = field.rows;
      const context = layer.getContext("2d");
      if (!context)
        throw new Error(
          "The congestion Canvas is unavailable in this browser.",
        );
      const pixels = context.createImageData(field.columns, field.rows);
      pixels.data.set(
        congestionPixels(
          field,
          result.analytics?.simulated_seconds ??
            result.frames.at(-1)!.step * result.time_step_seconds,
        ),
      );
      context.putImageData(pixels, 0, 0);
    }
    const thickness = Math.max(0, ...building.walls.map((w) => w.thickness));
    const fit = Math.min(
      (width - 48) / (building.width + thickness),
      (height - 48) / (building.height + thickness),
    );
    const last = result.frames.at(-1)!;
    drawLayout(
      canvas,
      frameLayout(building, last),
      null,
      undefined,
      2,
      canvasPalette(canvas),
      {
        camera: {
          zoom:
            fit / Math.min(width / building.width, height / building.height),
          pan: { x: 0, y: 0 },
        },
        showDimensions: false,
        showBlockedLabels: false,
        showPursuitStart: false,
        showPlacedOccupants: false,
        measurements: {
          walls: false,
          doors: false,
          windows: false,
          exits: false,
        },
        windowStates: last.window_states,
        disasterState: last.disaster_state,
        hazardMode: "outline",
        underlay:
          includeHeatmap && result.congestion_samples !== undefined
            ? (context) => {
                context.save();
                context.beginPath();
                context.rect(0, 0, building.width, building.height);
                context.clip();
                context.imageSmoothingEnabled = true;
                context.drawImage(layer, 0, 0, building.width, building.height);
                context.restore();
              }
            : undefined,
      },
    );
    const image = canvas.toDataURL("image/png");
    if (!image.startsWith("data:image/png;base64,"))
      throw new Error("The browser could not create the report image.");
    return image;
  } finally {
    canvas.remove();
    canvas.width = canvas.height = layer.width = layer.height = 0;
  }
}
