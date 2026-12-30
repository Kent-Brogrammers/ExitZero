import { useState } from "react";
import type {
  OptimizationCandidate,
  OptimizationTrialComparison,
  SimulationResult,
} from "../types/simulation";
import { LayoutCanvas } from "./LayoutCanvas";
import {
  clearanceLabel,
  clearanceSavingsLabel,
  openingChanges,
  improvementLabel,
  trialOutcomeLabel,
  type OptimizationEvaluation,
} from "./optimization";

export function OptimizationComparison({
  evaluation,
  onApply,
  disabled = false,
  rerun,
}: {
  evaluation: OptimizationEvaluation | null;
  onApply: (candidate: OptimizationCandidate) => void;
  disabled?: boolean;
  rerun: SimulationResult | null;
}) {
  const [selection, setSelection] = useState<{
    source: OptimizationEvaluation["result"];
    candidate: OptimizationCandidate;
  } | null>(null);
  if (!evaluation) return null;
  const { result, source, applied } = evaluation;
  const { search, validation } = result;
  const timeStep = source.time_step_seconds;
  const candidates = [...result.candidates].sort((a, b) => a.rank - b.rank);
  const selected =
    selection?.source === result && candidates.includes(selection.candidate)
      ? selection.candidate
      : candidates[0];
  return (
    <section
      className="panel optimization-panel"
      aria-label="Layout optimization"
    >
      <p className="eyebrow">05 / Optimization</p>
      <h2>Layout improvements</h2>
      <p className="note">
        {search
          ? "Each candidate and the original use the same starting occupants for each seed. Ranking prioritizes fewer occupants remaining, then fewer trapped, then faster median clearance."
          : "Measured against the layout used for this optimization. Rank 1 is best and ties may share a rank."}
      </p>
      {search ? (
        <div className="optimization-baseline">
          <span>Candidate search</span>
          <strong>{search.seeds.length} matched trials per layout</strong>
          <span>
            {search.candidates_tested} layouts tested · Original cleared{" "}
            {search.original.completed} / {search.seeds.length}
          </span>
        </div>
      ) : (
        <div className="optimization-baseline">
          <span>Original baseline</span>
          <strong>
            {clearanceLabel(result.baseline.clearance_steps)}
            {result.baseline.clearance_steps !== null &&
              ` / ${(result.baseline.clearance_steps * source.time_step_seconds).toFixed(2)} s`}
          </strong>
          <span>
            {result.baseline.status} · {result.baseline.evacuated} /{" "}
            {result.baseline.total_population} evacuated ·{" "}
            {result.baseline.remaining} remaining · {result.baseline.trapped}{" "}
            trapped
          </span>
        </div>
      )}
      {validation && candidates[0] && (
        <div className="optimization-validation">
          <h3>Fresh-seed check</h3>
          <p>
            <strong>
              {validation.confirmed
                ? "Improvement held up"
                : "Improvement did not hold up"}
            </strong>{" "}
            across {validation.seeds.length} fresh trials for{" "}
            {openingChanges(source, candidates[0].building).join("; ")}.
          </p>
          <TrialComparison
            comparison={validation.comparison}
            count={validation.seeds.length}
            timeStep={timeStep}
            caption="Original and top candidate on fresh seeds"
          />
        </div>
      )}
      {!candidates.length ? (
        <p className="note optimization-empty">
          {search
            ? "No candidate met the search criteria. A candidate must improve the outcome and avoid increases in remaining or trapped occupants across the trials."
            : "No strict improvement was found within the evaluation budget."}
        </p>
      ) : (
        <div className="optimization-split">
          <div className="optimization-recommendations">
            <h3>
              {search ? "Ranked search results" : "Ranked recommendations"}{" "}
              <span>{candidates.length}</span>
            </h3>
            <p className="note">
              Select a layout to inspect its geometry. Arrow keys move through
              the list.
            </p>
            <div
              className="optimization-candidates"
              role="listbox"
              aria-label="Optimization recommendations"
              onKeyDown={(event) => {
                if (
                  !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)
                )
                  return;
                event.preventDefault();
                const current = Math.max(0, candidates.indexOf(selected!));
                const index =
                  event.key === "Home"
                    ? 0
                    : event.key === "End"
                      ? candidates.length - 1
                      : Math.max(
                          0,
                          Math.min(
                            candidates.length - 1,
                            current + (event.key === "ArrowDown" ? 1 : -1),
                          ),
                        );
                setSelection({ source: result, candidate: candidates[index]! });
                const option =
                  event.currentTarget.querySelectorAll<HTMLButtonElement>(
                    '[role="option"]',
                  )[index];
                option?.focus({ preventScroll: true });
                option?.scrollIntoView?.({ block: "nearest" });
              }}
            >
              {candidates.map((candidate, index) => (
                <button
                  key={index}
                  type="button"
                  role="option"
                  aria-selected={selected === candidate}
                  aria-label={`Recommendation ${index + 1}, rank ${candidate.rank}: ${openingChanges(source, candidate.building).join("; ") || "Modified layout"}`}
                  tabIndex={selected === candidate ? 0 : -1}
                  className="optimization-candidate"
                  onClick={() => setSelection({ source: result, candidate })}
                >
                  <span className="optimization-candidate-heading">
                    <span className="optimization-rank">
                      Rank {candidate.rank}
                    </span>
                    <strong>
                      {candidate.search && search
                        ? `${candidate.search.candidate.completed} / ${search.seeds.length} cleared`
                        : clearanceLabel(candidate.metrics.clearance_steps)}
                    </strong>
                  </span>
                  <span className="optimization-change">
                    {openingChanges(source, candidate.building).join("; ") ||
                      "Modified layout"}
                  </span>
                  <span className="optimization-improvement">
                    {candidate.search
                      ? trialOutcomeLabel(candidate.search)
                      : improvementLabel(
                          result.baseline,
                          candidate.metrics,
                          source.time_step_seconds,
                        )}
                  </span>
                  {!candidate.search && (
                    <span className="optimization-candidate-outcome">
                      {candidate.metrics.status} · {candidate.metrics.evacuated}{" "}
                      / {candidate.metrics.total_population} evacuated ·{" "}
                      {candidate.metrics.remaining} remaining ·{" "}
                      {candidate.metrics.trapped} trapped
                    </span>
                  )}
                </button>
              ))}
            </div>
          </div>
          {selected && (
            <div
              className="optimization-preview"
              aria-label="Selected recommendation"
            >
              <div className="optimization-preview-heading">
                <div>
                  <p className="eyebrow">
                    {search ? "SELECTED CANDIDATE" : "SELECTED RECOMMENDATION"}
                  </p>
                  <h3>Candidate preview · rank {selected.rank}</h3>
                </div>
                <span className="badge">Editor unchanged</span>
              </div>
              <p className="note">
                {openingChanges(source, selected.building).join("; ")}
              </p>
              <div className="optimization-geometry-legend">
                <span className="proposed-opening">
                  Solid: proposed opening
                </span>
                <span className="original-opening">
                  Dashed: original opening
                </span>
              </div>
              <LayoutCanvas
                building={selected.building}
                comparisonBuilding={source}
                label={`Candidate layout preview, rank ${selected.rank}`}
              />
              {selected.search && search ? (
                <TrialComparison
                  comparison={selected.search}
                  count={search.seeds.length}
                  timeStep={timeStep}
                  caption="Original and selected candidate on search seeds"
                />
              ) : (
                <>
                  <p className="optimization-preview-improvement">
                    {improvementLabel(
                      result.baseline,
                      selected.metrics,
                      source.time_step_seconds,
                    )}
                  </p>
                  <div className="scenario-scroll optimization-metrics">
                    <table className="scenario-table">
                      <caption>
                        Original and selected candidate outcomes
                      </caption>
                      <thead>
                        <tr>
                          <th>Outcome</th>
                          <th>Baseline</th>
                          <th>Selected</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr>
                          <th>Status</th>
                          <td>{result.baseline.status}</td>
                          <td>{selected.metrics.status}</td>
                        </tr>
                        <tr>
                          <th>Evacuated</th>
                          <td>{result.baseline.evacuated}</td>
                          <td>{selected.metrics.evacuated}</td>
                        </tr>
                        <tr>
                          <th>Remaining / trapped</th>
                          <td>
                            {result.baseline.remaining} /{" "}
                            {result.baseline.trapped}
                          </td>
                          <td>
                            {selected.metrics.remaining} /{" "}
                            {selected.metrics.trapped}
                          </td>
                        </tr>
                        {((result.baseline.sheltered ?? 0) > 0 ||
                          (selected.metrics.sheltered ?? 0) > 0) && (
                          <tr>
                            <th>Sheltered</th>
                            <td>{result.baseline.sheltered ?? 0}</td>
                            <td>{selected.metrics.sheltered ?? 0}</td>
                          </tr>
                        )}
                        <tr>
                          <th>Clearance</th>
                          <td>
                            {clearanceLabel(result.baseline.clearance_steps)}
                          </td>
                          <td>
                            {clearanceLabel(selected.metrics.clearance_steps)}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </>
              )}
              <button
                type="button"
                className="studio-control optimization-apply"
                disabled={disabled || applied === selected}
                onClick={() => onApply(selected)}
              >
                {applied === selected ? "Candidate applied" : "Apply candidate"}
              </button>
              <p className="note">
                {search
                  ? "Apply loads this geometry into the editor. These trials use the scenario settings at the time of optimization."
                  : "Apply loads this geometry into the editor. Rerun the applied layout to measure it."}
              </p>
            </div>
          )}
        </div>
      )}
      {search && (
        <details className="optimization-seeds">
          <summary>Trial seeds</summary>
          <p>
            Manually placed occupants keep their starting positions across
            seeds.
          </p>
          <p>Search seeds · {search.seeds.join(", ")}</p>
          {validation && <p>Fresh seeds · {validation.seeds.join(", ")}</p>}
        </details>
      )}
      {applied && (
        <p role="status">
          {rerun
            ? `Applied layout rerun: ${rerun.evacuated} / ${rerun.total_population} evacuated, ${rerun.remaining} remaining. ${clearanceLabel(rerun.clearance_steps)}.${search ? "" : ` Original baseline: ${clearanceLabel(result.baseline.clearance_steps)}.`}`
            : "Candidate applied. Run simulation to verify the new layout."}
        </p>
      )}
    </section>
  );
}

function TrialComparison({
  comparison,
  count,
  timeStep,
  caption,
}: {
  comparison: OptimizationTrialComparison;
  count: number;
  timeStep: number;
  caption: string;
}) {
  const { original, candidate, clearance_savings: savings } = comparison;
  const average = (total: number) => (total / count).toFixed(2);
  return (
    <>
      <p className="optimization-preview-improvement">
        {trialOutcomeLabel(comparison)}
      </p>
      <div className="scenario-scroll optimization-metrics">
        <table className="scenario-table">
          <caption>{caption}</caption>
          <thead>
            <tr>
              <th scope="col">Outcome</th>
              <th scope="col">Original</th>
              <th scope="col">Candidate</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">Completed trials</th>
              <td>
                {original.completed} / {count}
              </td>
              <td>
                {candidate.completed} / {count}
              </td>
            </tr>
            <tr>
              <th scope="row">Average occupants remaining</th>
              <td>{average(original.remaining_total)}</td>
              <td>{average(candidate.remaining_total)}</td>
            </tr>
            <tr>
              <th scope="row">Average occupants trapped</th>
              <td>{average(original.trapped_total)}</td>
              <td>{average(candidate.trapped_total)}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className="note">
        More occupants remaining in {comparison.remaining_regressions} / {count}{" "}
        trials and more trapped in {comparison.trapped_regressions} / {count}.
      </p>
      <p className="note">
        {savings ? (
          <>
            Both cleared in {savings.pairs} / {count} trials. Candidate cleared
            faster in {savings.faster} of those. Median clearance change ·{" "}
            {clearanceSavingsLabel(savings.median_steps, timeStep)}. Range ·{" "}
            {clearanceSavingsLabel(savings.min_steps, timeStep)} to{" "}
            {clearanceSavingsLabel(savings.max_steps, timeStep)}.
          </>
        ) : (
          <>Both layouts cleared in 0 / {count} paired trials.</>
        )}
      </p>
    </>
  );
}
