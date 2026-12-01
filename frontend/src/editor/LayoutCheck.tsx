import type { BuildingScenario } from "../types/simulation";
import { StudioPopover } from "../ui/StudioPopover";
import { useDisplayUnits } from "../utils/useDisplayUnits";
import { type Selection } from "./geometry";
import { objectName } from "./names";
import { checkLayout } from "./layoutChecks";
import "./LayoutCheck.css";

export function LayoutCheck({
  building,
  disabled,
  onLocate,
}: {
  building: BuildingScenario;
  disabled: boolean;
  onLocate: (targets: Selection[]) => void;
}) {
  return (
    <StudioPopover
      label="Check Layout"
      className="layout-check"
      disabled={disabled}
    >
      {(close) => (
        <Results
          building={building}
          onLocate={(targets) => {
            close();
            onLocate(targets);
          }}
        />
      )}
    </StudioPopover>
  );
}

function Results({
  building,
  onLocate,
}: {
  building: BuildingScenario;
  onLocate: (targets: Selection[]) => void;
}) {
  useDisplayUnits();
  const findings = checkLayout(building);
  const blocked = findings.some((f) => f.severity === "error");
  return (
    <section aria-label="Layout check results">
      <div className="control-popover-heading">
        <h3>Check Layout</h3>
      </div>
      <p className="layout-check-summary" role="status">
        {blocked
          ? "First blocking error"
          : findings.length
            ? `${findings.length} advisory warning${findings.length === 1 ? "" : "s"}`
            : "No issues found by these checks"}
      </p>
      {blocked && (
        <p className="layout-check-note">
          Fix this error first. The existing validator stops at the first error;
          findings update when the layout changes.
        </p>
      )}
      <ul className="layout-check-findings">
        {findings.map((finding, index) => (
          <li key={index} data-severity={finding.severity}>
            <span className="layout-check-severity">
              {finding.severity === "error" ? "Blocks simulation" : "Advisory"}
            </span>
            <p>{finding.message}</p>
            {finding.targets.length > 0 && (
              <button
                type="button"
                className="studio-control"
                onClick={() => onLocate(finding.targets)}
              >
                Locate{" "}
                {finding.targets
                  .map(
                    (target) =>
                      objectName(building, target).trim() || target.id,
                  )
                  .join(", ")}
              </button>
            )}
          </li>
        ))}
      </ul>
      <p className="layout-check-note">
        Checks cover existing validation, nominal opening clearance and
        configured shelter capacity. They do not prove route reachability,
        outdoor access, successful placement or building safety. Run a
        simulation to evaluate movement.
      </p>
    </section>
  );
}
