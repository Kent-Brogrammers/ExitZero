import { useEffect, useId, useRef, useState } from "react";
import { parseSavedRun, type SavedRun } from "../simulation/savedRun";
import { reportExportProblem, simulationReportDocument } from "./report";
import { reportFloorPlan } from "./reportImage";
import "./reportExport.css";

export function ReportExport({
  run,
  active,
  onOpen,
}: {
  run: SavedRun | null;
  active: boolean;
  onOpen: () => void;
}) {
  const [source, setSource] = useState<SavedRun | null>(null);
  const problem = reportExportProblem(run);
  useEffect(() => setSource(null), [run, active]);
  return (
    <>
      <button
        type="button"
        className="studio-control"
        disabled={!active || !!problem}
        title={
          problem ?? "Export this recording's original input and final outcome."
        }
        onClick={() => {
          if (run && !problem) {
            onOpen();
            setSource(run);
          }
        }}
      >
        Export Report
      </button>
      {source && source === run && active && (
        <ReportDialog run={source} onClose={() => setSource(null)} />
      )}
    </>
  );
}

function ReportDialog({
  run,
  onClose,
}: {
  run: SavedRun;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const preview = useRef<HTMLIFrameElement>(null);
  const title = useId();
  const [heatmap, setHeatmap] = useState(
    run.result.congestion_samples !== undefined,
  );
  const [html, setHtml] = useState("");
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const target = dialog.current,
      previous = document.activeElement;
    target?.showModal();
    return () => {
      target?.close();
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus();
    };
  }, []);
  useEffect(() => {
    let cancelled = false;
    setHtml("");
    setReady(false);
    setError("");
    void (async () => {
      try {
        const recording = await parseSavedRun(run);
        if (cancelled) return;
        const image = reportFloorPlan(recording, heatmap);
        const document = simulationReportDocument(recording, image, heatmap);
        if (!cancelled) setHtml(document);
      } catch (error) {
        if (!cancelled)
          setError(
            error instanceof Error
              ? error.message
              : "The report could not be created.",
          );
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [run, heatmap]);
  function download() {
    if (!html) return;
    const link = document.createElement("a");
    let url: string | undefined;
    try {
      url = URL.createObjectURL(
        new Blob([html], { type: "text/html;charset=utf-8" }),
      );
      link.href = url;
      link.download = `exitzero-report-${run.id}.html`;
      document.body.append(link);
      link.click();
    } catch {
      setError(
        "The report could not be downloaded. Try Print / Save PDF instead.",
      );
    } finally {
      link.remove();
      if (url) {
        const objectUrl = url;
        setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      }
    }
  }
  function print() {
    try {
      const target = preview.current?.contentWindow;
      if (!target || !ready)
        throw new Error("Wait for the report preview to load.");
      target.focus();
      target.print();
    } catch {
      setError(
        "Printing is unavailable here. Download HTML, open it in a browser, then use Print / Save as PDF.",
      );
    }
  }
  return (
    <dialog
      ref={dialog}
      className="report-export-dialog"
      aria-labelledby={title}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        const r = event.currentTarget.getBoundingClientRect();
        if (
          event.target === event.currentTarget &&
          (event.clientX < r.left ||
            event.clientX > r.right ||
            event.clientY < r.top ||
            event.clientY > r.bottom)
        )
          onClose();
      }}
    >
      <div className="report-export-heading">
        <div>
          <h2 id={title}>Export simulation report</h2>
          <p>Original recorded layout · final outcome · no recomputation</p>
        </div>
        <button
          type="button"
          className="studio-control studio-control--icon"
          aria-label="Close report export"
          onClick={onClose}
        >
          ×
        </button>
      </div>
      <label className="report-heatmap-toggle">
        <input
          type="checkbox"
          checked={heatmap}
          disabled={run.result.congestion_samples === undefined}
          onChange={(event) => setHeatmap(event.target.checked)}
        />{" "}
        Include congestion heatmap
      </label>
      {run.result.congestion_samples === undefined && (
        <p className="note">
          This recording has no congestion data. It will be marked unavailable.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {html ? (
        <iframe
          ref={preview}
          title="Simulation report preview"
          srcDoc={html}
          sandbox="allow-same-origin allow-modals"
          onLoad={() => setReady(true)}
        />
      ) : (
        !error && <p role="status">Preparing report…</p>
      )}
      <div className="report-export-actions">
        <button type="button" className="studio-control" onClick={onClose}>
          Close
        </button>
        <button
          type="button"
          className="studio-control"
          disabled={!html}
          onClick={download}
        >
          Download HTML
        </button>
        <button
          type="button"
          className="studio-control report-print"
          disabled={!ready}
          onClick={print}
        >
          Print / Save PDF
        </button>
      </div>
      <p className="note">
        HTML includes the image and needs no server to reopen. PDF uses your
        browser's print dialog. Save the .exitzero project separately to keep
        the original input and recording.
      </p>
    </dialog>
  );
}
