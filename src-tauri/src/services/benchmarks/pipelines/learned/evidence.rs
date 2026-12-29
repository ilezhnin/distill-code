//! Check the ledger's selected cell in place. Filtering attempts upstream
//! would let an older run replace a newer, incompatible measurement.
use super::*;
use crate::services::benchmarks::judge_panel;
use serde_json::Value;
use std::collections::BTreeMap;

pub(super) fn reward(
    version: &BenchmarkVersion,
    cell: &Value,
    attempts: &BTreeMap<&str, &Attempt>,
    cutoff: i64,
) -> Result<Option<f64>> {
    if cell["observationStatus"] != "observed" {
        return Ok(None);
    }
    let reward = cell["reward"]
        .as_f64()
        .filter(|r| (0.0..=1.0).contains(r))
        .ok_or_else(|| invalid("An observed reward must be between zero and one"))?;
    let outcomes = cell["outcomes"]
        .as_array()
        .filter(|rows| !rows.is_empty() && cell["requiredRepetitions"] == rows.len())
        .ok_or_else(|| invalid("Observed cell lacks its required repetitions"))?;
    let mut compatible = true;
    for (index, outcome) in outcomes.iter().enumerate() {
        let attempt = outcome["attemptId"]
            .as_str()
            .and_then(|id| attempts.get(id))
            .filter(|a| {
                a.version_id == version.id
                    && cell["runId"] == a.run_id
                    && a.repetition as usize == index
                    && outcome["repetition"] == index
            })
            .ok_or_else(|| invalid("Observed repetition does not match its ledger attempt"))?;
        // A settled score alone cannot prove the judge runtime or motion
        // identity. The native reader also recognizes zeros without votes.
        if let Err(error) = judge_panel::validate_evidence(&version.manifest, attempt, cutoff) {
            if error.code != "invalid_judge_panel" {
                return Err(error);
            }
            // A malformed published panel is a contract error. Only an
            // incompatible measurement of a valid task is missing evidence.
            judge_panel::frozen(&version.manifest, &[])?;
            compatible = false;
        }
    }
    Ok(compatible.then_some(reward))
}
