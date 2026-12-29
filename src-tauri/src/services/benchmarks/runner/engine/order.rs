//! The order a run's ready turns go out in.
use super::*;
use std::cmp::Reverse;
use std::collections::{HashMap, HashSet};

/// How long a case's turn lasts beside the run's repository turns, in
/// thousandths of their mean, by case.
pub(in super::super) type Lengths = HashMap<String, u64>;

/// The length of a repository case no earlier run timed: it may be the
/// longest, so it goes out before all others.
const UNTIMED: u64 = u64::MAX;

/// The ready attempts in dispatch order. A case's repetitions go out
/// together and a case already begun goes first, so a run stopped early
/// leaves whole cases rather than one or two repetitions of many. Then come
/// repository cases, the longest first, and text cases last: a repository
/// turn needs a share of the machine and can take an hour, so one started
/// late keeps the run open by itself, while short text turns fill whatever
/// room is left. Cases alike in this keep the plan's order.
pub(in super::super) fn grouped_by_cell<V>(
    run: &BenchmarkRun,
    ready: Vec<(Attempt, V)>,
    lengths: &Lengths,
) -> Vec<(Attempt, V)> {
    let cell = |a: &Attempt| {
        (
            a.version_id.clone(),
            crate::services::benchmarks::analysis::leaderboard_key(&a.configuration),
        )
    };
    let begun: HashSet<_> = run
        .attempts
        .iter()
        .filter(|a| {
            a.started_at.is_some() && !crate::services::benchmarks::analysis::is_superseded(a)
        })
        .map(cell)
        .collect();
    let mut first: HashMap<_, usize> = HashMap::new();
    for (index, (a, _)) in ready.iter().enumerate() {
        first.entry(cell(a)).or_insert(index);
    }
    let mut ready = ready;
    ready.sort_by_cached_key(|(a, _)| {
        let key = cell(a);
        let length = in_repository(a).then(|| *lengths.get(&a.version_id).unwrap_or(&UNTIMED));
        (
            !begun.contains(&key),
            Reverse(length),
            first[&key],
            a.repetition,
        )
    });
    ready
}

fn in_repository(attempt: &Attempt) -> bool {
    attempt.configuration.execution_profile == "protected_repository"
}

/// How long each case's turn lasts beside the repository ones, from the mean
/// time of its turns in each earlier run (`(case, run, milliseconds)`). Runs
/// measure models of very different speeds, so each run's times count against
/// that run's own mean, over the repository cases it timed, and a run says the
/// more the more of them it timed. A run that timed none says nothing.
fn relative(times: &[(String, String, f64)], in_repository: &HashSet<String>) -> Lengths {
    let mut runs: HashMap<&str, (f64, f64)> = HashMap::new();
    for (_, run, ms) in times.iter().filter(|(id, ..)| in_repository.contains(id)) {
        let (sum, count) = runs.entry(run).or_default();
        *sum += ms;
        *count += 1.0;
    }
    let mut cases: HashMap<&str, (f64, f64)> = HashMap::new();
    for (case, run, ms) in times {
        let Some((sum, count)) = runs.get(run.as_str()) else {
            continue;
        };
        let (total, weight) = cases.entry(case).or_default();
        *total += count * ms / (sum / count);
        *weight += count;
    }
    cases
        .into_iter()
        .map(|(case, (total, weight))| (case.to_owned(), (1000.0 * total / weight) as u64))
        .collect()
}

impl BenchmarkService {
    /// How long the cases of `run` last (see [`relative`]): none in a run
    /// without repository cases, whose order needs no lengths. The history is
    /// read once for the run, and again when it owes a repository case that
    /// read did not cover.
    pub(super) async fn case_lengths(&self, run: &BenchmarkRun) -> Result<Arc<Lengths>> {
        let owed: HashSet<String> = run
            .attempts
            .iter()
            .filter(|a| in_repository(a))
            .map(|a| a.version_id.clone())
            .collect();
        if owed.is_empty() {
            return Ok(Default::default());
        }
        let known = learned::of(&run.id, |learned| learned.lengths.clone());
        if let Some(known) = known.filter(|known| owed.iter().all(|id| known.contains_key(id))) {
            return Ok(known);
        }
        let mut cases: Vec<String> = run.attempts.iter().map(|a| a.version_id.clone()).collect();
        cases.sort();
        cases.dedup();
        let mut lengths = relative(&self.store.turn_times(&cases).await?, &owed);
        // A text case no run timed lasts as long as those of its kind that
        // were: for the time the run has left, its place in the order is last
        // anyway.
        let texts: Vec<u64> = lengths
            .iter()
            .filter(|(id, _)| !owed.contains(*id))
            .map(|(_, length)| *length)
            .collect();
        if !texts.is_empty() {
            let typical = texts.iter().sum::<u64>() / texts.len() as u64;
            for id in cases.into_iter().filter(|id| !owed.contains(id)) {
                lengths.entry(id).or_insert(typical);
            }
        }
        for id in owed {
            lengths.entry(id).or_insert(UNTIMED);
        }
        let lengths = Arc::new(lengths);
        learned::of(&run.id, |learned| learned.lengths = Some(lengths.clone()));
        Ok(lengths)
    }

    /// The runs as the app lists them. The open cells of one under way say
    /// how long their cases last: the longest go out first and the short text
    /// cases last, so a count of cells says little about the time the run has
    /// left.
    pub async fn listed_runs(&self) -> Result<Vec<RunSummary>> {
        let mut runs = self.store.runs().await?;
        for run in runs.iter_mut().filter(|run| run.state == "running") {
            let Some(lengths) = learned::of(&run.id, |learned| learned.lengths.clone()) else {
                continue;
            };
            for cell in &mut run.open_cells {
                cell.length = lengths
                    .get(&cell.version_id)
                    .copied()
                    .filter(|length| *length != UNTIMED);
            }
        }
        Ok(runs)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn attempt(version: &str, repetition: u32, started: bool) -> Attempt {
        let profile = if version.starts_with("text") {
            "native_text"
        } else {
            "protected_repository"
        };
        Attempt {
            carried_from: None,
            motion_scoring: None,
            pre_answer_refusals: 0,
            infrastructure_retries: 0,
            id: format!("{version}-{repetition}"),
            run_id: "run".into(),
            version_id: version.into(),
            configuration: Configuration {
                id: "c".into(),
                provider_id: "fake".into(),
                account_id: None,
                model_id: "m".into(),
                effort: None,
                fast_mode: None,
                billing_mode: "simulated".into(),
                execution_profile: profile.into(),
                inventory_revision: None,
                model_name: None,
            },
            repetition,
            phase: if started { "terminal" } else { "pending" }.into(),
            outcome: started.then(|| "pass".into()),
            reason: None,
            wait_until: None,
            session_id: None,
            host_run_id: None,
            observed: None,
            started_at: started.then_some(1),
            finished_at: started.then_some(2),
            duration_ms: None,
            output: None,
            evidence_hash: None,
            usage: TokenUsage::default(),
            evaluations: vec![],
            event_cursor: 0,
            workflow_steps: vec![],
            native_execution_ms: None,
            resolved_model: None,
            repository_result: None,
            collection_context: None,
            sandbox_admission: None,
            account_load: None,
            phase_times: None,
            activity: None,
            credit_use: None,
        }
    }

    /// The ids of `plan`'s cells as they go out beside the finished ones.
    fn order(plan: &[(&str, u32)], finished: &[(&str, u32)], lengths: &Lengths) -> Vec<String> {
        let ready: Vec<_> = plan
            .iter()
            .map(|(version, repetition)| (attempt(version, *repetition, false), ()))
            .collect();
        let mut attempts: Vec<Attempt> = ready.iter().map(|(a, _)| a.clone()).collect();
        attempts.extend(finished.iter().map(|(v, r)| attempt(v, *r, true)));
        let run = BenchmarkRun {
            id: "run".into(),
            state: "running".into(),
            revision: 1,
            created_at: 0,
            updated_at: 0,
            baked_at: None,
            paused_ms: 0,
            paused_since: None,
            request: RunRequest {
                judge_policy: None,
                author_policy: None,
                request_key: "run".into(),
                version_ids: vec![],
                configurations: vec![attempts[0].configuration.clone()],
                repetitions: 3,
                timeout_seconds: 60,
                max_executions: 9,
                preview: false,
                parallelism: None,
                execution_limits: None,
                workflow_policy: None,
            },
            attempts,
        };
        grouped_by_cell(&run, ready, lengths)
            .into_iter()
            .map(|(a, _)| a.id)
            .collect()
    }

    #[test]
    fn a_case_goes_out_whole_and_a_begun_case_first() {
        // Planned shuffled: b0 a1 c0 b2 a0 a2 b1 c1 c2; c0 already ran.
        let plan = [
            ("text-b", 0),
            ("text-a", 1),
            ("text-b", 2),
            ("text-a", 0),
            ("text-a", 2),
            ("text-b", 1),
            ("text-c", 1),
            ("text-c", 2),
        ];
        assert_eq!(
            order(&plan, &[("text-c", 0)], &Lengths::new()),
            [
                "text-c-1", "text-c-2", "text-b-0", "text-b-1", "text-b-2", "text-a-0", "text-a-1",
                "text-a-2"
            ]
        );
    }

    #[test]
    fn repository_cases_go_before_text_ones_and_the_longest_first() {
        let plan = [
            ("text-a", 0),
            ("short", 1),
            ("even", 0),
            ("long", 0),
            ("text-b", 0),
            ("begun", 1),
            ("short", 0),
            ("untimed", 0),
            ("also-even", 0),
            ("long", 1),
        ];
        let lengths = Lengths::from([
            ("short".to_owned(), 200),
            ("long".to_owned(), 3000),
            ("even".to_owned(), 900),
            ("also-even".to_owned(), 900),
            ("begun".to_owned(), 100),
        ]);
        assert_eq!(
            order(&plan, &[("begun", 0)], &lengths),
            [
                "begun-1",
                "untimed-0",
                "long-0",
                "long-1",
                "even-0",
                "also-even-0",
                "short-0",
                "short-1",
                "text-a-0",
                "text-b-0"
            ]
        );
    }

    /// A run reads the history of its repository cases once, and again when
    /// a case joins it; text cases need none.
    #[tokio::test]
    async fn a_run_reads_how_long_its_repository_cases_last_once() {
        let (dir, s, _) = super::super::super::tests::setup().await;
        let earlier = s
            .start_run(super::super::super::tests::request(&s).await)
            .await
            .unwrap();
        for (a, ms) in earlier.attempts.iter().zip([30_000, 10_000]) {
            let mut timed = a.clone();
            timed.phase = "terminal".into();
            timed.outcome = Some("pass".into());
            timed.native_execution_ms = Some(ms);
            s.store.save_attempt(&timed).await.unwrap();
        }
        let known = earlier.attempts[0].version_id.clone();
        assert_eq!(
            s.store
                .turn_times(std::slice::from_ref(&known))
                .await
                .unwrap(),
            [(known.clone(), earlier.id.clone(), 20_000.0)]
        );
        let mut run = earlier.clone();
        run.id = "invented-later-run".into();
        run.attempts = vec![attempt("text-a", 0, false)];
        assert!(s.case_lengths(&run).await.unwrap().is_empty());
        let mut repository = attempt("repository", 0, false);
        repository.version_id = known.clone();
        run.attempts.push(repository);
        let first = s.case_lengths(&run).await.unwrap();
        assert_eq!(*first, Lengths::from([(known.clone(), 1000)]));
        assert!(Arc::ptr_eq(&first, &s.case_lengths(&run).await.unwrap()));
        run.attempts.push(attempt("untimed", 0, false));
        assert_eq!(
            *s.case_lengths(&run).await.unwrap(),
            Lengths::from([(known, 1000), ("untimed".to_owned(), UNTIMED)])
        );
        learned::forget(&run.id);
        // The app's list says it on the open cells of the run it is known for.
        s.store.set_run_state(&earlier.id, "running").await.unwrap();
        let mut open = earlier.attempts[0].clone();
        open.phase = "pending".into();
        s.store.save_attempt(&open).await.unwrap();
        let listed = || async { s.listed_runs().await.unwrap()[0].open_cells[0].length };
        assert_eq!(listed().await, None);
        for (length, shown) in [(UNTIMED, None), (1700, Some(1700))] {
            let lengths = Lengths::from([(open.version_id.clone(), length)]);
            learned::of(&earlier.id, |run| run.lengths = Some(Arc::new(lengths)));
            assert_eq!(listed().await, shown);
        }
        dir.close().await;
    }

    /// The text cases of a run that has repository ones are timed beside
    /// them, for the time the run has left: one no run timed lasts as long as
    /// the others of its kind. A turn that was cut off is no measure.
    #[tokio::test]
    async fn text_cases_are_as_long_as_they_last_beside_repository_ones() {
        use super::super::super::tests::{cell_of, request, second_case, settle, setup};
        let (dir, s, _) = setup().await;
        let mut plan = request(&s).await;
        let repository = plan.version_ids[0].clone();
        let text = second_case(&s).await;
        plan.version_ids.push(text.clone());
        plan.max_executions = 4;
        let earlier = s.start_run(plan).await.unwrap();
        for (version, turns) in [
            (&repository, [("pass", 30_000), ("fail", 10_000)]),
            (&text, [("pass", 2_000), ("cancelled", 900_000)]),
        ] {
            for (a, (outcome, ms)) in cell_of(&earlier, version).iter().zip(turns) {
                let mut timed = settle(a, outcome);
                timed.native_execution_ms = Some(ms);
                s.store.save_attempt(&timed).await.unwrap();
            }
        }
        let mut run = earlier.clone();
        run.id = "invented-mixed-run".into();
        run.attempts = vec![
            attempt("repository", 0, false),
            attempt("text-timed", 0, false),
            attempt("text-untimed", 0, false),
        ];
        run.attempts[0].version_id = repository.clone();
        run.attempts[1].version_id = text.clone();
        assert_eq!(
            *s.case_lengths(&run).await.unwrap(),
            Lengths::from([
                (repository, 1000),
                (text, 100),
                ("text-untimed".to_owned(), 100)
            ])
        );
        learned::forget(&run.id);
        dir.close().await;
    }

    #[test]
    fn a_case_is_as_long_as_its_turns_were_beside_the_repository_ones_of_their_run() {
        let time = |case: &str, run: &str, ms: f64| (case.to_owned(), run.to_owned(), ms);
        let repository = HashSet::from(["long".to_owned(), "short".to_owned()]);
        let lengths = relative(
            &[
                // A slow model and a fast one agree: "long" lasts three times
                // as long as "short", and "text" a tenth of their mean.
                time("long", "slow", 3_000_000.0),
                time("short", "slow", 1_000_000.0),
                time("text", "slow", 200_000.0),
                time("long", "fast", 30_000.0),
                time("short", "fast", 10_000.0),
                time("text", "fast", 2_000.0),
                // A run of one case says how fast its model is, not how long
                // the case lasts: it counts little.
                time("short", "alone", 9_000_000.0),
                // One without repository cases says nothing.
                time("text", "texts", 9_000_000.0),
            ],
            &repository,
        );
        assert_eq!(lengths["long"], 1500);
        assert_eq!(lengths["short"], 600);
        assert_eq!(lengths["text"], 100);
        assert_eq!(lengths.len(), 3);
    }
}
