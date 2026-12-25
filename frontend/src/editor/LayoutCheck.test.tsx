// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import example from "../../../shared/examples/building.json";
import type { BuildingScenario } from "../types/simulation";
import { BuildingEditor } from "./BuildingEditor";
import { drawLayout } from "./draw";
import { setDisplayUnits } from "../utils/units";

vi.mock("./draw", () => ({ drawLayout: vi.fn() }));
let host: HTMLDivElement, root: Root;
const onChange = vi.fn();
const fixture = () => {
  const b: BuildingScenario = structuredClone(example);
  b.agent_radius = 0.25;
  b.exits[0]!.width = 0.3;
  b.exits[0]!.name = "Rear passage";
  return b;
};
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  onChange.mockClear();
  vi.mocked(drawLayout).mockClear();
  localStorage.clear();
  setDisplayUnits("imperial");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
async function click(name: string) {
  const b = [...host.querySelectorAll("button")].find(
    (b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name,
  )!;
  expect(b).toBeTruthy();
  await act(async () => b.click());
}
it("locates and focuses an opening without editing geometry, adding history or opening Properties", async () => {
  const b = fixture(),
    before = JSON.stringify(b);
  await act(async () =>
    root.render(<BuildingEditor building={b} onChange={onChange} />),
  );
  const canvas = host.querySelector("canvas")!;
  canvas.getBoundingClientRect = () => ({
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: 800,
    bottom: 600,
    width: 800,
    height: 600,
    toJSON: () => ({}),
  });
  await click("Check Layout");
  expect(
    host.querySelector('[aria-label="Layout check results"]')!.textContent,
  ).toContain("advisory warning");
  await click("Locate Rear passage");
  expect(canvas.dataset.selectedCount).toBe("1");
  expect(canvas.getAttribute("aria-label")).toContain("Selected: Rear passage");
  expect(document.activeElement).toBe(canvas);
  expect(vi.mocked(drawLayout).mock.lastCall![6]!.camera!.zoom).toBeGreaterThan(
    1,
  );
  expect(
    host
      .querySelector<HTMLButtonElement>('[aria-label="Properties"]')!
      .getAttribute("aria-expanded"),
  ).toBe("false");
  expect(
    host.querySelector<HTMLButtonElement>('[aria-label="Undo"]')!.disabled,
  ).toBe(true);
  expect(onChange).not.toHaveBeenCalled();
  expect(JSON.stringify(b)).toBe(before);
});
it("shows the first blocking error, updates after it is fixed and dismisses with Escape", async () => {
  const b = fixture();
  b.exits = [];
  await act(async () =>
    root.render(<BuildingEditor building={b} onChange={onChange} />),
  );
  await click("Check Layout");
  expect(host.querySelector('[data-severity="error"]')).not.toBeNull();
  expect(
    host.querySelector('[aria-label="Layout check results"]')!.textContent,
  ).toContain("first error");
  expect(
    [...host.querySelectorAll("button")].some((b) =>
      b.textContent?.startsWith("Locate "),
    ),
  ).toBe(false);
  await act(async () =>
    root.render(<BuildingEditor building={fixture()} onChange={onChange} />),
  );
  expect(host.querySelector('[data-severity="error"]')).toBeNull();
  expect(host.querySelector('[data-severity="warning"]')).not.toBeNull();
  expect(
    host.querySelector('[aria-label="Layout check results"]')!.textContent,
  ).toContain("ft");
  await act(async () => setDisplayUnits("metric"));
  expect(
    host.querySelector('[aria-label="Layout check results"]')!.textContent,
  ).toContain("0.3 m");
  await act(async () =>
    document.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      }),
    ),
  );
  expect(host.querySelector('[aria-label="Layout check results"]')).toBeNull();
  expect(document.activeElement?.getAttribute("aria-label")).toBe(
    "Check Layout",
  );
  expect(onChange).not.toHaveBeenCalled();
});
