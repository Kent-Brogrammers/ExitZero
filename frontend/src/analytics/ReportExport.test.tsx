// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createSavedRun } from "../simulation/savedRun";
import {
  syntheticBuilding,
  syntheticResult,
} from "../simulation/playback.fixture";
import { ReportExport } from "./ReportExport";
import { reportFloorPlan } from "./reportImage";

vi.mock("./reportImage", () => ({
  reportFloorPlan: vi.fn(() => "data:image/png;base64,AAAA"),
}));
let element: HTMLDivElement, root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(
    function (this: HTMLDialogElement) {
      this.open = true;
    },
  );
  vi.spyOn(HTMLDialogElement.prototype, "close").mockImplementation(function (
    this: HTMLDialogElement,
  ) {
    this.open = false;
  });
  element = document.createElement("div");
  document.body.append(element);
  root = createRoot(element);
});
afterEach(async () => {
  await act(async () => root.unmount());
  element.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const fixture = () =>
  createSavedRun(
    structuredClone(syntheticBuilding),
    structuredClone(syntheticResult),
  );
const button = (text: string) =>
  [...element.querySelectorAll("button")].find((b) => b.textContent === text)!;
async function open() {
  await act(async () => {
    button("Export Report").click();
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

it("previews only validated input, supports HTML download and print, then restores focus on Escape", async () => {
  const run = await fixture(),
    onOpen = vi.fn();
  await act(async () =>
    root.render(<ReportExport run={run} active onOpen={onOpen} />),
  );
  button("Export Report").focus();
  await open();
  expect(onOpen).toHaveBeenCalledOnce();
  const frame = element.querySelector("iframe")!;
  expect(frame.srcdoc).toContain(run.input_fingerprint);
  const print = vi.fn();
  Object.defineProperty(frame.contentWindow, "print", {
    configurable: true,
    value: print,
  });
  await act(async () => frame.dispatchEvent(new Event("load")));
  await act(async () => button("Print / Save PDF").click());
  expect(print).toHaveBeenCalledOnce();
  const create = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:report"),
    click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {});
  await act(async () => button("Download HTML").click());
  expect(click).toHaveBeenCalledOnce();
  const blob = create.mock.calls[0]![0] as Blob;
  expect(await blob.text()).toBe(frame.srcdoc);
  await act(async () =>
    element
      .querySelector("dialog")!
      .dispatchEvent(new Event("cancel", { cancelable: true })),
  );
  expect(element.querySelector("dialog")).toBeNull();
  expect(document.activeElement).toBe(button("Export Report"));
});
it("rejects an invalid request/result pair without creating a report and closes when the active run changes", async () => {
  const run = await fixture();
  run.input.seed++;
  await act(async () =>
    root.render(<ReportExport run={run} active onOpen={() => {}} />),
  );
  await open();
  expect(element.querySelector('[role="alert"]')!.textContent).toContain(
    "fingerprint",
  );
  expect(element.querySelector("iframe")).toBeNull();
  expect(button("Download HTML").disabled).toBe(true);
  await act(async () =>
    root.render(<ReportExport run={null} active onOpen={() => {}} />),
  );
  expect(element.querySelector("dialog")).toBeNull();
});
it("reports Canvas failures without downloading or changing playback data", async () => {
  const run = await fixture(),
    before = JSON.stringify(run);
  vi.mocked(reportFloorPlan).mockImplementationOnce(() => {
    throw new Error("Canvas unavailable");
  });
  await act(async () =>
    root.render(<ReportExport run={run} active onOpen={() => {}} />),
  );
  await open();
  expect(element.querySelector('[role="alert"]')!.textContent).toContain(
    "Canvas unavailable",
  );
  expect(element.querySelector("iframe")).toBeNull();
  expect(JSON.stringify(run)).toBe(before);
});
