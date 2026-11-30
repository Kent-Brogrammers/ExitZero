import type { ReplayTarget } from "../simulation/replayTarget";
import type { LayoutSaveActions } from "../templates/layouts";
import { useEffect, useState, type Ref } from "react";
import type {
  BuildingScenario,
  LiveSimulation,
  LiveSpeedControl,
  SimulationResult,
  ScenarioReplay,
} from "../types/simulation";
import { SimulationView } from "../simulation/SimulationView";
import { savedRunMatches, type SavedRun } from "../simulation/savedRun";
import { recordingIdentitySummary } from "../simulation/recordingIdentity";
import { BuildingEditor, type BuildingEditorHandle } from "./BuildingEditor";
import "./BuildingWorkspace.css";

type Mode = "edit" | "simulation";

interface BuildingWorkspaceProps {
  building: BuildingScenario;
  onChange: (building: BuildingScenario) => void;
  onOpenProject?: (building: BuildingScenario, run: SavedRun | null) => void;
  projectRun?: SavedRun | null;
  onProjectSaved?: (run: SavedRun | null) => void;
  result: SimulationResult | null;
  live?: LiveSimulation | null;
  replayTarget?: ReplayTarget | null;
  disabled?: boolean;
  savedLayoutJson?: string;
  onSaved?: (building: BuildingScenario, reason?: "export" | "replace") => void;
  saveActions?: LayoutSaveActions;
  mode?: Mode;
  active?: boolean;
  allowSyntheticPreview?: boolean;
  onOpenAnalytics?: () => void;
  onLiveSpeedChange?: (speed: LiveSpeedControl["speed"]) => void;
  onCancelLive?: () => void;
  editorRef?: Ref<BuildingEditorHandle>;
  scenarioReplay?: ScenarioReplay | null;
  onReturnFromScenario?: () => void;
  comparisonReplay?: {
    building: BuildingScenario;
    result: SimulationResult;
  } | null;
}

export function BuildingWorkspace({
  building,
  onChange,
  onOpenProject,
  projectRun,
  onProjectSaved,
  result,
  live,
  disabled,
  savedLayoutJson,
  onSaved,
  mode: controlledMode,
  active = true,
  allowSyntheticPreview = true,
  onOpenAnalytics,
  replayTarget,
  onLiveSpeedChange,
  onCancelLive,
  saveActions,
  editorRef,
  scenarioReplay,
  onReturnFromScenario,
  comparisonReplay,
}: BuildingWorkspaceProps) {
  const [localMode, setMode] = useState<Mode>(() =>
    typeof window !== "undefined" && window.location.hash === "#simulation"
      ? "simulation"
      : "edit",
  );
  const mode = controlledMode ?? localMode;
  useEffect(() => {
    if (controlledMode !== undefined) return;
    const followHash = () => {
      if (window.location.hash === "#building") setMode("edit");
      if (window.location.hash === "#simulation") setMode("simulation");
    };
    window.addEventListener("hashchange", followHash);
    return () => window.removeEventListener("hashchange", followHash);
  }, [controlledMode]);
  useEffect(() => {
    if (result && controlledMode === undefined) setMode("simulation");
  }, [result, controlledMode]);
  const activeProjectRun =
    !live &&
    !scenarioReplay &&
    !comparisonReplay &&
    projectRun?.result === result
      ? projectRun
      : null;

  return (
    <section
      className="workspace-shell"
      id="workspace"
      aria-label="Building workspace"
    >
      <div
        className="workspace-view"
        id="workspace-edit-panel"
        role="tabpanel"
        aria-labelledby="studio-edit-tab"
        hidden={mode !== "edit"}
      >
        <BuildingEditor
          editorRef={editorRef}
          building={building}
          onChange={onChange}
          onOpenProject={onOpenProject}
          projectRun={projectRun}
          onProjectSaved={onProjectSaved}
          disabled={disabled}
          savedLayoutJson={savedLayoutJson}
          onSaved={onSaved}
          saveActions={saveActions}
        />
      </div>
      <div
        className={`workspace-view${scenarioReplay || comparisonReplay || activeProjectRun ? " has-scenario-replay" : ""}`}
        id="workspace-simulation-panel"
        role="tabpanel"
        aria-labelledby="studio-simulation-tab"
        hidden={mode !== "simulation"}
      >
        {(scenarioReplay || comparisonReplay) && (
          <div className="scenario-replay-context">
            <span>
              {scenarioReplay
                ? `Tested scenario: ${scenarioReplay.scenario_id}`
                : "Original comparison recording"}{" "}
              · editable layout unchanged
            </span>
            <button className="studio-control" onClick={onReturnFromScenario}>
              Return to comparison / baseline
            </button>
          </div>
        )}
        {activeProjectRun && (
          <div className="scenario-replay-context" role="status">
            <span>
              {activeProjectRun.source === "saved_demo"
                ? "Saved demo recording"
                : "Recorded simulation"}
              {" · "}
              {savedRunMatches(activeProjectRun, building)
                ? "matches the editor layout"
                : "uses its original layout — the editor has changed"}
              {" · "}
              {recordingIdentitySummary(
                activeProjectRun.result.recording_metadata,
              )}
            </span>
          </div>
        )}
        <SimulationView
          reportRun={activeProjectRun}
          building={
            comparisonReplay?.building ??
            scenarioReplay?.building ??
            activeProjectRun?.input ??
            building
          }
          result={comparisonReplay?.result ?? scenarioReplay?.result ?? result}
          recordingLabel={
            activeProjectRun
              ? activeProjectRun.source === "saved_demo"
                ? "Saved demo recording"
                : "Recorded simulation"
              : undefined
          }
          live={live}
          onLiveSpeedChange={onLiveSpeedChange}
          onCancelLive={onCancelLive}
          replayTarget={replayTarget}
          allowSyntheticPreview={
            allowSyntheticPreview &&
            !scenarioReplay &&
            !comparisonReplay &&
            !activeProjectRun
          }
          active={active && mode === "simulation"}
          onOpenAnalytics={onOpenAnalytics}
        />
      </div>
    </section>
  );
}
