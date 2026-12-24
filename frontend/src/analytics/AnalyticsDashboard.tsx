import { useRef } from "react";
import type {
  BuildingScenario,
  OptimizationCandidate,
  SimulationResult,
  StressTestResult,
} from "../types/simulation";

import { PopulationChart } from "./PopulationChart";
import { OptimizationComparison } from "./OptimizationComparison";
import type { OptimizationEvaluation } from "./optimization";

import ScenarioComparison from "./ScenarioComparison";
import TrafficHeatmap from "./TrafficHeatmap";
import CrowdingRanking from "./CrowdingRanking";
import WindowHotspots from "./WindowHotspots";
import {
  outcomeExplanation,
  scenarioTitle,
  clearanceChange,
} from "./presentation";
import { openingChanges, trialOutcomeLabel } from "./optimization";
import { LayoutComparison } from "./LayoutComparison";
import type { BaselineRecording } from "./comparison";

interface AnalyticsDashboardProps {
  onViewInSimulation?: (step: number) => void;
  result: SimulationResult | null;
  stressResult: StressTestResult | null;
  building?: BuildingScenario;
  optimization?: OptimizationEvaluation | null;
  onApply?: (candidate: OptimizationCandidate) => void;
  disabled?: boolean;
  onStress?: () => void;
  onOptimize?: () => void;
  onWatchScenario?: (id: string) => void;
  baseline?: BaselineRecording | null;
  onWatchOriginal?: () => void;
}

export default function AnalyticsDashboard({
  onViewInSimulation,
  result,
  stressResult,
  building,
  optimization = null,
  onApply,
  disabled,
  onStress,
  onOptimize,
  onWatchScenario,
  baseline,
  onWatchOriginal,
}: AnalyticsDashboardProps) {
  const vulnerabilitySection = useRef<HTMLDivElement>(null);
  const optimizationSection = useRef<HTMLDivElement>(null);
  const metrics = result ?? stressResult?.baseline ?? null;
  const worst = stressResult?.scenarios.toSorted((a, b) => a.rank - b.rank)[0];
  const best = optimization?.result.candidates.toSorted(
    (a, b) => a.rank - b.rank,
  )[0];
  const optimizationValidation = optimization?.result.validation;
  const timeStep = result?.time_step_seconds ?? building?.time_step_seconds;
  return (
    <section id="analytics" aria-label="Analytics">
      <div className="analytics-grid analytics-summary">
        <section className="panel" aria-label="Outcome overview">
          <h2>What happened?</h2>
          <span className="badge">
            {result
              ? "Computed simulation"
              : stressResult
                ? "Computed stress-test baseline"
                : "Awaiting results"}
          </span>
          {metrics ? (
            <>
              <p>{outcomeExplanation(metrics, result?.termination_reason)}</p>
              <div className="metrics">
                <div>
                  <span>Status</span>
                  <strong>
                    {metrics.status === "completed"
                      ? "Completed"
                      : metrics.status === "timeout"
                        ? "Step limit reached"
                        : "Incomplete"}
                  </strong>
                </div>
                <div>
                  <span>Evacuated</span>
                  <strong>
                    {metrics.evacuated} / {metrics.total_population}
                  </strong>
                </div>
                <div>
                  <span>Sheltered</span>
                  <strong>{metrics.sheltered ?? 0}</strong>
                </div>
                <div title="Still inside when the run ended; not a death count.">
                  <span>Remaining</span>
                  <strong>{metrics.remaining}</strong>
                </div>
                <div title="Remaining occupants when all exits are explicitly blocked and no eligible window or tornado shelter applies.">
                  <span>Trapped</span>
                  <strong>{metrics.trapped}</strong>
                </div>
                <div title="Full clearance requires everyone to evacuate or reach a designated tornado shelter.">
                  <span>
                    {metrics.clearance_steps === null
                      ? "Elapsed simulated time"
                      : "Measured clearance"}
                  </span>
                  <strong>
                    {metrics.clearance_steps !== null
                      ? `${metrics.clearance_steps} steps${timeStep ? ` / ${(metrics.clearance_steps * timeStep).toFixed(2)} s` : ""}`
                      : result?.analytics
                        ? `${result.analytics.simulated_seconds.toFixed(2)} s`
                        : "Unavailable"}
                  </strong>
                </div>
              </div>
              <div className="note outcome-evidence">
                {result?.analytics && building?.disaster && (
                  <p title="Occupants with any recorded injury during the run; this count can include evacuated occupants.">
                    Injured during run:{" "}
                    {
                      result.analytics.agents.filter((a) => (a.injury ?? 0) > 0)
                        .length
                    }
                    . Injury and hazard exposure are distinct from remaining or
                    trapped status. Deaths are not modeled.
                  </p>
                )}
                {!!result?.frames.at(-1)?.blocked_opening_ids?.length && (
                  <p>
                    Blocked openings in the final recorded state:{" "}
                    {result.frames.at(-1)!.blocked_opening_ids!.join(", ")}.
                    Inspect playback for the timing; this list alone does not
                    establish why each occupant remained.
                  </p>
                )}
                <p className="note">
                  Remaining means still inside when the run ended, including
                  trapped occupants. Deaths are not modeled. Trapped is a
                  narrower engine classification; zero trapped does not prove an
                  available escape route.
                </p>
              </div>
            </>
          ) : (
            <p>
              Run a live simulation or Calculate Results to measure this layout.
            </p>
          )}
        </section>
        <section className="panel" aria-label="Vulnerability overview">
          <h2>What if an exit fails?</h2>
          {worst && stressResult ? (
            <>
              <h3>{scenarioTitle(worst)}</h3>
              <p>
                Most disruptive tested scenario · {worst.severity} severity ·{" "}
                {worst.metrics.remaining} remaining (
                {worst.metrics.remaining - stressResult.baseline.remaining >= 0
                  ? "+"
                  : ""}
                {worst.metrics.remaining - stressResult.baseline.remaining}{" "}
                versus baseline).
              </p>
              <p>
                Clearance change:{" "}
                {clearanceChange(
                  stressResult.baseline.clearance_steps,
                  worst.metrics.clearance_steps,
                  timeStep,
                )}
              </p>
              <button
                onClick={() =>
                  vulnerabilitySection.current?.scrollIntoView({
                    behavior: "smooth",
                  })
                }
              >
                Inspect scenario evidence
              </button>
            </>
          ) : stressResult ? (
            <p>The requested test returned no modified scenarios.</p>
          ) : (
            <>
              <p>
                Stress testing has not been run for this layout. Test exit
                closures to find vulnerabilities.
              </p>
              {onStress && (
                <button disabled={disabled} onClick={onStress}>
                  Run stress test
                </button>
              )}
            </>
          )}
        </section>
        <section className="panel" aria-label="Improvement overview">
          <h2>What can we improve?</h2>
          {best && optimization ? (
            <>
              <p>
                {openingChanges(optimization.source, best.building).join("; ")}
              </p>
              {optimizationValidation ? (
                <p>
                  {optimizationValidation.confirmed
                    ? "Improvement held up"
                    : "Improvement did not hold up"}{" "}
                  on fresh seeds ·{" "}
                  {trialOutcomeLabel(optimizationValidation.comparison)}
                </p>
              ) : (
                <p>
                  Clearance change ·{" "}
                  {clearanceChange(
                    optimization.result.baseline.clearance_steps,
                    best.metrics.clearance_steps,
                    timeStep,
                  )}
                </p>
              )}
              <button
                onClick={() =>
                  optimizationSection.current?.scrollIntoView({
                    behavior: "smooth",
                  })
                }
              >
                {optimizationValidation
                  ? "Review trial results"
                  : "Review recommendation"}
              </button>
            </>
          ) : optimization ? (
            <p>No strict improvement was found within this candidate budget.</p>
          ) : (
            <>
              <p>
                Optimization has not been run. Evaluate permitted opening
                widenings against the baseline.
              </p>
              {onOptimize && (
                <button disabled={disabled} onClick={onOptimize}>
                  Find improvements
                </button>
              )}
            </>
          )}
        </section>
      </div>
      <div
        className="analytics-grid analytics-advanced"
        aria-label="Detailed analytics"
      >
        <section className="panel" aria-label="Population breakdown">
          <h2>Population breakdown</h2>
          {metrics ? (
            <>
              <PopulationChart metrics={metrics} />
              {result && stressResult && (
                <p className="note">
                  Population and congestion use the simulation run; comparisons
                  use the computed stress-test baseline.
                </p>
              )}
            </>
          ) : (
            <p className="note">
              Run a simulation to see the population breakdown.
            </p>
          )}
        </section>
        <TrafficHeatmap building={building} result={result} />
        <WindowHotspots
          building={building}
          result={result}
          onViewInSimulation={onViewInSimulation}
        />
        <CrowdingRanking
          building={building}
          result={result}
          onViewInSimulation={onViewInSimulation}
        />
        <div
          ref={vulnerabilitySection}
          id="analytics-vulnerabilities"
          className="panel comparison-panel"
        >
          <h2>Vulnerability comparison</h2>
          <ScenarioComparison
            result={stressResult}
            onWatch={onWatchScenario}
            disabled={disabled}
            timeStep={timeStep}
          />
        </div>
        {onApply && (
          <div
            ref={optimizationSection}
            id="analytics-optimization"
            className="optimization-panel"
          >
            <OptimizationComparison
              evaluation={optimization}
              onApply={onApply}
              disabled={disabled}
              rerun={result}
            />
          </div>
        )}
      </div>
      {baseline && building && (
        <LayoutComparison
          before={baseline}
          building={building}
          result={result}
          onWatchOriginal={onWatchOriginal}
          showLayouts
        />
      )}
    </section>
  );
}
