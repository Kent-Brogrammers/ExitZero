use crate::models::{
    OptimizationClearanceSavings, OptimizationTrialComparison, OptimizationTrialOutcomes,
    SimulationMetrics,
};
use std::cmp::Ordering;

pub(super) fn seeds(start: u64, count: usize) -> Vec<u64> {
    const SEED_MASK: u64 = (1 << 53) - 1;
    // An odd stride gives a full period in the JavaScript-safe seed space.
    const STRIDE: u64 = 0x9e37_79b9_7f4a_7c15;
    (0..count)
        .map(|index| start.wrapping_add((index as u64).wrapping_mul(STRIDE)) & SEED_MASK)
        .collect()
}

pub(super) fn outcomes<'a>(
    metrics: impl Iterator<Item = &'a SimulationMetrics>,
) -> OptimizationTrialOutcomes {
    let mut result = OptimizationTrialOutcomes::default();
    for run in metrics {
        result.completed += u32::from(run.clearance_steps.is_some());
        result.remaining_total += run.remaining;
        result.trapped_total += run.trapped;
    }
    result
}

pub(super) fn summarize<'a>(
    original: impl Iterator<Item = &'a SimulationMetrics> + Clone,
    candidate: &[SimulationMetrics],
) -> OptimizationTrialComparison {
    let mut result = OptimizationTrialComparison {
        original: outcomes(original.clone()),
        candidate: outcomes(candidate.iter()),
        improved: 0,
        tied: 0,
        worsened: 0,
        remaining_regressions: 0,
        trapped_regressions: 0,
        clearance_savings: None,
    };
    let mut savings = Vec::new();
    for (before, after) in original.zip(candidate) {
        match after.compare_severity(before) {
            Ordering::Less => result.improved += 1,
            Ordering::Equal => result.tied += 1,
            Ordering::Greater => result.worsened += 1,
        }
        result.remaining_regressions += u32::from(after.remaining > before.remaining);
        result.trapped_regressions += u32::from(after.trapped > before.trapped);
        if let (Some(before), Some(after)) = (before.clearance_steps, after.clearance_steps) {
            savings.push(before as i32 - after as i32);
        }
    }
    savings.sort_unstable();
    if let (Some(&min), Some(&max)) = (savings.first(), savings.last()) {
        let count = savings.len();
        result.clearance_savings = Some(OptimizationClearanceSavings {
            pairs: count as u32,
            faster: savings.iter().filter(|&&steps| steps > 0).count() as u32,
            min_steps: min,
            median_steps: f64::from(savings[(count - 1) / 2] + savings[count / 2]) / 2.0,
            max_steps: max,
        });
    }
    result
}

fn gains(comparison: &OptimizationTrialComparison) -> (i64, i64, f64) {
    let difference = |before: u32, after: u32| i64::from(before) - i64::from(after);
    (
        difference(
            comparison.original.remaining_total,
            comparison.candidate.remaining_total,
        ),
        difference(
            comparison.original.trapped_total,
            comparison.candidate.trapped_total,
        ),
        comparison
            .clearance_savings
            .as_ref()
            .map_or(0.0, |savings| savings.median_steps),
    )
}

pub(super) fn compare_gains(
    a: &OptimizationTrialComparison,
    b: &OptimizationTrialComparison,
) -> Ordering {
    let (remaining_a, trapped_a, clearance_a) = gains(a);
    let (remaining_b, trapped_b, clearance_b) = gains(b);
    remaining_a
        .cmp(&remaining_b)
        .then_with(|| trapped_a.cmp(&trapped_b))
        .then_with(|| clearance_a.total_cmp(&clearance_b))
}

pub(super) fn is_improvement(comparison: &OptimizationTrialComparison) -> bool {
    let (remaining, trapped, clearance) = gains(comparison);
    comparison.remaining_regressions == 0
        && comparison.trapped_regressions == 0
        && (remaining > 0 || trapped > 0 || clearance > 0.0)
}
