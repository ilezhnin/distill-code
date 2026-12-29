use super::super::tests::data;
use super::*;

/// The training fixture, a Z.ai vendor that solves every training case and
/// was never measured on held-out cases, and `held` held-out cases in their
/// own groups, copied from training cases of the same prompt kind with the
/// same measurements.
fn measured(held: usize) -> QueryData {
    let mut data = data();
    let mut vendor = data.runs[0].request.configurations[0].clone();
    vendor.id = "vendor".into();
    vendor.provider_id = "zai-acp".into();
    vendor.model_id = "vendor-model".into();
    let solved: Vec<_> = data
        .attempts
        .iter()
        .filter(|a| a.configuration.model_id == "parser")
        .cloned()
        .map(|mut a| {
            a.id = format!("{}-vendor", a.id);
            a.configuration = vendor.clone();
            a.observed = Some(vendor.clone());
            a.outcome = Some("pass".into());
            a
        })
        .collect();
    data.attempts.extend(solved);
    data.runs[0].request.configurations.push(vendor);
    let train = data.versions.clone();
    let attempts = data.attempts.clone();
    for (index, source) in train.iter().take(held).enumerate() {
        let mut version = source.clone();
        version.id = format!("held-{index:02}");
        version.definition_id = version.id.clone();
        version.content_hash = format!("held-hash-{index}");
        version.manifest.split = "held_out".into();
        version.manifest.task_family = format!("held-family-{index}");
        version.manifest.environment =
            serde_json::json!({"splitGroup": format!("held-group-{index}")});
        for attempt in attempts
            .iter()
            .filter(|a| a.version_id == source.id && a.configuration.model_id != "vendor-model")
        {
            let mut attempt = attempt.clone();
            attempt.id = format!("{}-{}", version.id, attempt.id);
            attempt.version_id = version.id.clone();
            data.attempts.push(attempt);
        }
        data.runs[0].request.version_ids.push(version.id.clone());
        data.versions.push(version);
    }
    data
}

fn matcher(word: &str) -> RankedMatcher {
    RankedMatcher {
        platform: None,
        needles: vec![vec![word.into()]],
        effort: None,
        fast_mode: None,
    }
}

fn request() -> EvaluationRequest {
    EvaluationRequest {
        work_class_id: "debug".into(),
        // The user leaves the vendor out, so the pool is the two fixture
        // candidates (`a_vendor_that_may_train_joins_the_pool` shows it would
        // join otherwise).
        excluded_providers: vec!["zai-acp".into()],
        // The manual order prefers the painter everywhere.
        persona_order: vec![matcher("painter")],
    }
}

/// Every held-out version counts, with a current non-renderer qualification.
fn countable(data: &QueryData) -> BTreeMap<String, Countable> {
    data.versions
        .iter()
        .filter(|v| v.manifest.split == "held_out")
        .map(|v| {
            (
                v.id.clone(),
                Countable {
                    binding: qualification::Binding {
                        id: format!("qualification-{}", v.id),
                        version_id: v.id.clone(),
                        content_hash: v.content_hash.clone(),
                        manifest_hash: "manifest".into(),
                        evaluator_revision: v.manifest.evaluator.revision.clone(),
                        created_at: 1,
                        record_hash: "record".into(),
                        evaluator_runtime_revision: None,
                        status: "controls_verified_review_attested".into(),
                        revoked_at: None,
                        revocation_reason: None,
                    },
                    worker: None,
                },
            )
        })
        .collect()
}

#[test]
fn a_vendor_that_may_train_joins_the_pool() {
    // Every provider runs every split (owner, 2026-10-19): one that may train
    // on submitted data is a candidate like any other.
    let data = measured(8);
    let mut everyone = request();
    everyone.excluded_providers.clear();
    let models: BTreeSet<_> = training_request(&data, &everyone, 10)
        .unwrap()
        .configurations
        .into_iter()
        .map(|c| c.model_id)
        .collect();
    assert!(models.contains("vendor-model"), "{models:?}");
}

#[test]
fn candidates_come_from_training_cells_and_skip_excluded_providers() {
    let data = measured(8);
    let fit_request = training_request(&data, &request(), 10).unwrap();
    let models: BTreeSet<_> = fit_request
        .configurations
        .iter()
        .map(|c| c.model_id.as_str())
        .collect();
    assert_eq!(models, BTreeSet::from(["painter", "parser"]));
    assert_eq!(fit_request.version_ids.len(), 16);
    assert!(fit_request.version_ids.iter().all(|id| data
        .versions
        .iter()
        .any(|v| &v.id == id && v.manifest.split == "train")));
    assert_eq!(fit_request.runtime_match, Some(RuntimeMatch::ModelIdentity));
    // Another exclusion applies on top; with no pair left there is no fit.
    let mut excluded = request();
    excluded.excluded_providers.push(" claude ".into());
    assert_eq!(
        training_request(&data, &excluded, 10).unwrap_err().code,
        "insufficient_training_evidence"
    );
    // An evaluation needs a known class and the class's manual order.
    let mut unknown = request();
    unknown.work_class_id = "invented-class".into();
    assert!(training_request(&data, &unknown, 10).is_err());
    let mut unordered = request();
    unordered.persona_order.clear();
    assert!(training_request(&data, &unordered, 10).is_err());
}

#[test]
fn a_fit_never_reads_held_out_cases() {
    let data = measured(8);
    let mut fit_request = training_request(&data, &request(), 10).unwrap();
    fit_request.version_ids.pop();
    fit_request.version_ids.push("held-00".into());
    let refused = fit(&data, fit_request).unwrap_err();
    assert!(
        refused.message.contains("never reads held-out")
            || refused.message.contains("not in the training pool"),
        "{refused:?}"
    );
}

#[test]
fn candidates_need_not_share_training_cases() {
    let mut data = measured(0);
    // The vendor here may see held-out tasks, so it joins the pool; the
    // painter never measured four training cases.
    for a in &mut data.attempts {
        if a.configuration.model_id == "vendor-model" {
            a.configuration.provider_id = "invented-acp".into();
            a.observed = Some(a.configuration.clone());
        }
    }
    for c in &mut data.runs[0].request.configurations {
        if c.model_id == "vendor-model" {
            c.provider_id = "invented-acp".into();
        }
    }
    data.attempts.retain(|a| {
        !(a.configuration.model_id == "painter"
            && ["v00", "v01", "v02", "v03"].contains(&a.version_id.as_str()))
    });
    let fit_request = training_request(&data, &request(), 10).unwrap();
    assert_eq!(fit_request.configurations.len(), 3);
    assert_eq!(fit_request.version_ids.len(), 16);
    let artifact = fit(&data, fit_request).unwrap();
    assert_eq!(artifact.model.recipe, RECIPE_PATH_V2);
    assert!(artifact.model.common_cases < artifact.model.training_cases);
    let painter = artifact
        .model
        .candidates
        .iter()
        .find(|c| c.configuration.model_id == "painter")
        .unwrap();
    assert_eq!(painter.cases, 12);
    // The recipe is deterministic: the same cells fit the same model.
    let again = fit(&data, training_request(&data, &request(), 10).unwrap()).unwrap();
    assert_eq!(again.model.id, artifact.model.id);
}

const RECIPE_PATH_V2: &str = "family-weighted-softmax-kl-v2-random-subsets";

#[test]
fn random_subsets_are_seeded_renormalized_and_keep_the_full_set_first() {
    let mut data = measured(0);
    let mut example = fit(&data, training_request(&data, &request(), 10).unwrap())
        .unwrap()
        .snapshot
        .examples
        .remove(0);
    let full = vec![(0, 0.4), (1, 0.3), (2, 0.2), (3, 0.1)];
    let draws = fit::subset_targets(&example, &full).unwrap();
    assert_eq!(draws.len(), 8);
    assert_eq!(draws[0], full);
    for draw in &draws {
        assert!(draw.len() >= 2);
        assert!((draw.iter().map(|(_, p)| p).sum::<f64>() - 1.0).abs() < 1e-12);
        assert!(draw.windows(2).all(|w| w[0].0 < w[1].0));
    }
    assert_eq!(fit::subset_targets(&example, &full).unwrap(), draws);
    // The recipe's parameters are pinned, and so is the stream: SplitMix64's
    // reference vector and the draws of one named case.
    assert_eq!(
        super::super::RECIPE_PARAMETERS,
        super::super::RecipeParameters {
            subset_draws: 8,
            subset_inclusion: 0.5,
            subset_seed: 0x5355_4253_4554_0002,
            min_candidate_cases: 8,
        }
    );
    let mut state = 0;
    assert_eq!(fit::split_mix(&mut state), 0xE220_A839_7B1D_CDAF);
    let mut golden = example.clone();
    golden.version_id = "golden-case".into();
    let indices: Vec<Vec<usize>> = fit::subset_targets(&golden, &full)
        .unwrap()
        .iter()
        .map(|draw| draw.iter().map(|(i, _)| *i).collect())
        .collect();
    assert_eq!(
        indices,
        vec![
            vec![0, 1, 2, 3],
            vec![0, 2, 3],
            vec![1, 2],
            vec![0, 2, 3],
            vec![0, 1, 2],
            vec![0, 1, 3],
            vec![0, 2],
            vec![1, 2],
        ]
    );
    // Another case draws another stream.
    example.version_id.push_str("-other");
    assert_ne!(fit::subset_targets(&example, &full).unwrap(), draws);
    // Two candidates leave nothing to draw.
    assert_eq!(fit::subset_targets(&example, &full[..2]).unwrap().len(), 1);
    data.versions.clear();
}

#[test]
fn the_fallback_order_maps_to_the_candidates_it_names_only() {
    let data = measured(0);
    let artifact = fit(&data, training_request(&data, &request(), 10).unwrap()).unwrap();
    let key = |model: &str| {
        artifact
            .model
            .candidates
            .iter()
            .find(|c| c.configuration.model_id == model)
            .unwrap()
            .candidate_key
            .clone()
    };
    assert!(artifact.model.recipe_parameters.is_some());
    // A chat falls back only to what its order names, never to the rest.
    assert_eq!(
        persona_keys(&artifact.model, &[matcher("PAINTER")]),
        vec![key("painter")]
    );
    assert_eq!(
        persona_keys(&artifact.model, &[matcher("parser"), matcher("painter")]),
        vec![key("parser"), key("painter")]
    );
    // Another platform, effort or fast mode names nothing.
    let elsewhere = RankedMatcher {
        platform: Some("invented-platform".into()),
        ..matcher("painter")
    };
    assert!(persona_keys(&artifact.model, &[elsewhere]).is_empty());
    let painter = artifact
        .model
        .candidates
        .iter()
        .find(|c| c.configuration.model_id == "painter")
        .unwrap()
        .configuration
        .clone();
    let other_effort = RankedMatcher {
        effort: Some(format!(
            "{}-other",
            painter.effort.clone().unwrap_or_default()
        )),
        ..matcher("painter")
    };
    assert!(persona_keys(&artifact.model, &[other_effort]).is_empty());
    let fast = RankedMatcher {
        fast_mode: Some(!painter.fast_mode.unwrap_or(false)),
        ..matcher("painter")
    };
    assert!(persona_keys(&artifact.model, &[fast]).is_empty());
    let exact = RankedMatcher {
        effort: painter.effort.clone(),
        fast_mode: Some(painter.fast_mode.unwrap_or(false)),
        ..matcher("painter")
    };
    assert_eq!(
        persona_keys(&artifact.model, &[exact]),
        vec![key("painter")]
    );
}

#[test]
fn held_out_cases_count_present_candidates_only_and_certify_on_enough_groups() {
    let mut data = measured(16);
    // The parser's held-out cell of one case is incomplete: that case still
    // counts the two arms it has only if two candidates remain, so it drops.
    data.attempts.retain(|a| {
        !(a.version_id == "held-15" && a.configuration.model_id == "parser" && a.repetition == 2)
    });
    let artifact = fit(&data, training_request(&data, &request(), 10).unwrap()).unwrap();
    let persona = persona_keys(&artifact.model, &request().persona_order);
    let mut eligible = countable(&data);
    eligible.remove("held-14");
    let held = held_out_cases(&data, &artifact, &persona, &eligible, 10).unwrap();
    let cases = held.cases;
    assert_eq!(held.unqualified, 1);
    assert_eq!(held.ungraded, 0);
    assert_eq!(cases.len(), 14);
    for case in &cases {
        let names: BTreeSet<_> = case
            .cells
            .iter()
            .map(|c| c.candidate_key.as_str())
            .collect();
        assert!(names.contains("learned") && names.contains("persona"));
        // The learned choice transfers to each prompt kind.
        let index: usize = case.version_id["held-".len()..].parse().unwrap();
        let model = artifact
            .model
            .candidates
            .iter()
            .find(|c| c.candidate_key == case.learned_key)
            .unwrap()
            .configuration
            .model_id
            .clone();
        assert_eq!(
            model,
            if index.is_multiple_of(2) {
                "parser"
            } else {
                "painter"
            }
        );
    }
    let keys: Vec<_> = artifact
        .model
        .candidates
        .iter()
        .map(|c| c.candidate_key.clone())
        .collect();
    assert_eq!(held.pool, keys);
    let assessment = acceptance::assess_available(&rule(), &cases, &held.pool).unwrap();
    assert!(assessment.passed, "{:?}", assessment.reasons);
    assert_eq!(assessment.groups, 14);
    // A worker measured on fewer than eight groups cannot be compared.
    let thin: Vec<_> = cases
        .iter()
        .cloned()
        .enumerate()
        .map(|(index, mut case)| {
            if index >= 7 {
                case.cells.retain(|c| {
                    !c.candidate_key.starts_with("worker:") || c.candidate_key.ends_with(&keys[0])
                });
            }
            case
        })
        .collect();
    let thin = acceptance::assess_available(&rule(), &thin, &keys).unwrap();
    assert!(!thin.passed);
    assert!(thin
        .reasons
        .contains(&"fewer_than_eight_independent_groups".to_owned()));
}

fn frozen_case(data: &mut QueryData, id: &str) -> (BenchmarkDraft, Vec<Configuration>) {
    use crate::services::benchmarks::{judge_panel, runner};
    use serde_json::json;

    let mut judge = data.runs[0].request.configurations[0].clone();
    judge.provider_id = "claude-acp".into();
    judge.account_id = Some("invented-account".into());
    judge.fast_mode = Some(false);
    let panel: Vec<_> = ["invented-judge-a", "invented-judge-b"]
        .into_iter()
        .map(|id| Configuration {
            id: id.into(),
            model_id: id.into(),
            ..judge.clone()
        })
        .collect();
    let version = data.versions.iter_mut().find(|v| v.id == id).unwrap();
    version.manifest.evaluator.kind = "rubric".into();
    version.manifest.environment["judgeInput"] = json!("text");
    version.manifest.environment["rubricCriteria"] = json!([{"id":"correctness","weight":1}]);
    version.manifest.environment["judgePanel"] =
        json!({"recipe":judge_panel::RECIPE,"judges":panel});
    let draft = version.manifest.clone();
    judge_panel::frozen(&draft, &[]).unwrap();
    for attempt in data.attempts.iter_mut().filter(|a| a.version_id == id) {
        let marker = Evaluation {
            id: format!("{}-marker", attempt.id),
            evaluator_revision: draft.evaluator.revision.clone(),
            provenance: "render".into(),
            verdict: "rendered".into(),
            score: None,
            reason: "Invented rubric evidence".into(),
            created_at: 2,
            artifacts: vec![],
            judge: None,
            usage: None,
            details: Some(
                json!({"judgeBatchId":attempt.id,"expectedJudges":panel.len(),
                "protocol":runner::judge_protocol(&draft, &panel)}),
            ),
        };
        attempt.evaluations = vec![marker.clone()];
        for (seat, judge) in panel.iter().enumerate() {
            let mut vote = marker.clone();
            vote.id = format!("{}-vote-{seat}", attempt.id);
            vote.provenance = "judge".into();
            vote.verdict = "judged".into();
            vote.score = Some(0.8);
            vote.judge = Some(judge.clone());
            vote.details = Some(
                json!({"judgeBatchId":attempt.id,"sessionId":format!("{}-{seat}", attempt.id),
                    "usageComplete":true,"runtimeRevision":judge.inventory_revision}),
            );
            attempt.evaluations.push(vote);
        }
        attempt.outcome = Some("judged".into());
        judge_panel::validate_evidence(&draft, attempt, 10).unwrap();
    }
    (draft, panel)
}

fn ordinary_votes(attempt: &mut Attempt) {
    use crate::services::benchmarks::{analysis, judge_pool};
    let protocol = attempt.evaluations[0].details.as_mut().unwrap()["protocol"]
        .as_object_mut()
        .unwrap();
    protocol.remove("panelRecipe");
    protocol.remove("panelBinding");
    protocol.insert(
        "ordinaryPanelRecipe".into(),
        judge_pool::PANEL_RECIPE.into(),
    );
    protocol.insert("calibrationRecipe".into(), judge_pool::RECIPE.into());
    assert_eq!(analysis::score_as_of(attempt, Some(10)), Some(0.8));
}

#[test]
fn ordinary_votes_on_one_repeat_mask_only_that_candidate_and_supply_no_support() {
    let mut data = measured(0);
    let mut everyone = request();
    everyone.excluded_providers.clear();
    frozen_case(&mut data, "v00");
    let explicit = training_request(&data, &everyone, 10).unwrap();
    let bad = data
        .attempts
        .iter_mut()
        .find(|a| a.id == "v00-parser-2")
        .unwrap();
    ordinary_votes(bad);
    for e in &mut bad.evaluations {
        e.created_at = 9;
    }
    // There was no prior score. This cell cannot move the cutoff.
    assert_eq!(automatic_cutoff(&data, &everyone, 10).unwrap(), 2);
    let artifact = fit(&data, explicit.clone()).unwrap();
    let first = &artifact.snapshot.examples[0];
    assert_eq!(artifact.model.common_cases, 15);
    let parser = artifact
        .model
        .candidates
        .iter()
        .find(|c| c.configuration.model_id == "parser")
        .unwrap();
    assert_eq!(parser.cases, 15);
    for target in &first.targets {
        if target.candidate_key == parser.candidate_key {
            assert_eq!(target.status, "absent");
            assert_eq!((target.reward, target.utility), (None, None));
            assert!(target.evidence.is_null());
        } else {
            assert!((target.reward.unwrap() - 0.8).abs() < 1e-9);
        }
    }

    // Seven real cells and an ordinary pool score cannot make eight.
    data.attempts
        .retain(|a| a.configuration.model_id != "parser" || a.version_id.as_str() < "v08");
    let chosen = training_request(&data, &everyone, 10).unwrap();
    assert_eq!(chosen.configurations.len(), 2);
    assert!(chosen.configurations.iter().all(|c| c.model_id != "parser"));
    assert_eq!(fit(&data, chosen).unwrap().model.training_cases, 16);
    let refusal = fit(&data, explicit).unwrap_err();
    assert_eq!(refusal.code, "insufficient_training_evidence");
    assert!(refusal.message.contains("7 measured training cases"));
}

#[test]
fn a_later_ordinary_or_partial_run_never_restores_old_frozen_scores() {
    let mut data = measured(0);
    frozen_case(&mut data, "v00");
    let earlier = training_request(&data, &request(), 2).unwrap();
    let mut run = data.runs[0].clone();
    run.id = "later".into();
    run.created_at = 6;
    run.request.version_ids = vec!["v00".into()];
    let mut later: Vec<_> = data
        .attempts
        .iter()
        .filter(|a| a.version_id == "v00" && a.configuration.model_id == "parser")
        .cloned()
        .collect();
    for a in &mut later {
        a.id.push_str("-later");
        a.run_id.clone_from(&run.id);
        a.started_at = Some(6);
        a.finished_at = Some(7);
        ordinary_votes(a);
        for e in &mut a.evaluations {
            e.created_at = 8;
        }
    }
    data.runs.push(run);
    for a in later {
        data.attempts.push(a);
        let cutoff = automatic_cutoff(&data, &request(), 10).unwrap();
        assert_eq!(cutoff, 8);
        let chosen = training_request(&data, &request(), cutoff).unwrap();
        assert!(!chosen.version_ids.iter().any(|id| id == "v00"));
        assert_eq!(chosen.version_ids.len(), 15);
    }
    assert_eq!(fit(&data, earlier.clone()).unwrap().model.common_cases, 16);
    let mut named = earlier;
    named.cutoff_at = 10;
    let error = fit(&data, named).unwrap_err();
    assert_eq!(error.code, "insufficient_training_evidence");
    assert!(error.message.contains("v00 needs at least two"));
}

#[test]
fn frozen_training_keeps_native_zeros_and_rejects_overrides_as_of_the_cutoff() {
    let mut data = measured(0);
    frozen_case(&mut data, "v00");
    for a in data.attempts.iter_mut().filter(|a| a.version_id == "v00") {
        if a.configuration.model_id == "parser" {
            a.evaluations.truncate(1);
            let objective = &mut a.evaluations[0];
            objective.provenance = "objective".into();
            objective.verdict = "fail".into();
            objective.score = Some(0.0);
            objective.details = None;
            a.outcome = Some("fail".into());
        } else {
            a.evaluations.clear();
            a.outcome = Some("budget_timeout".into());
        }
    }
    let artifact = fit(&data, training_request(&data, &request(), 10).unwrap()).unwrap();
    assert!(artifact.snapshot.examples[0]
        .targets
        .iter()
        .all(|t| t.reward == Some(0.0)));
    let a = data
        .attempts
        .iter_mut()
        .find(|a| a.id == "v00-parser-1")
        .unwrap();
    let mut human = a.evaluations[0].clone();
    human.id = "override".into();
    human.provenance = "human".into();
    human.created_at = 9;
    a.evaluations.push(human);
    assert_eq!(automatic_cutoff(&data, &request(), 8).unwrap(), 2);
    assert_eq!(
        training_request(&data, &request(), 8)
            .unwrap()
            .version_ids
            .len(),
        16
    );
    assert_eq!(automatic_cutoff(&data, &request(), 10).unwrap(), 9);
    assert_eq!(
        training_request(&data, &request(), 10)
            .unwrap()
            .version_ids
            .len(),
        15
    );
}

#[test]
fn a_budget_zero_still_needs_the_published_motion_identity() {
    let mut data = measured(0);
    frozen_case(&mut data, "v00");
    let a = data
        .attempts
        .iter_mut()
        .find(|a| a.id == "v00-parser-2")
        .unwrap();
    a.evaluations.clear();
    a.outcome = Some("budget_reached".into());
    a.motion_scoring = Some("unrelated-motion-identity".into());
    let chosen = training_request(&data, &request(), 10).unwrap();
    assert!(!chosen.version_ids.iter().any(|id| id == "v00"));
    assert_eq!(chosen.version_ids.len(), 15);
}

#[test]
fn a_malformed_frozen_contract_is_still_an_error() {
    let mut data = measured(0);
    frozen_case(&mut data, "v00");
    let explicit = training_request(&data, &request(), 10).unwrap();
    data.versions[0].manifest.environment["judgePanel"]["judges"] = serde_json::json!([]);
    assert_eq!(
        training_request(&data, &request(), 10).unwrap_err().code,
        "invalid_judge_panel"
    );
    assert_eq!(
        fit(&data, explicit).unwrap_err().code,
        "invalid_judge_panel"
    );
}

#[test]
fn conflicting_text_judge_runtime_excludes_the_cell_from_fit_and_certification() {
    let mut data = measured(16);
    for id in ["v00", "held-00"] {
        frozen_case(&mut data, id);
        let attempt = data
            .attempts
            .iter_mut()
            .find(|a| {
                a.version_id == id && a.configuration.model_id == "parser" && a.repetition == 1
            })
            .unwrap();
        attempt.evaluations[1].details.as_mut().unwrap()["runtimeRevision"] =
            "wrong-runtime".into();
    }
    let artifact = fit(&data, training_request(&data, &request(), 10).unwrap()).unwrap();
    let persona = persona_keys(&artifact.model, &request().persona_order);
    let held = held_out_cases(&data, &artifact, &persona, &countable(&data), 10).unwrap();
    assert_eq!((artifact.model.training_cases, held.cases.len()), (15, 15));
    assert!(artifact
        .snapshot
        .examples
        .iter()
        .all(|e| e.version_id != "v00"));
    assert!(held.cases.iter().all(|case| case.version_id != "held-00"));
    assert_eq!(held.ungraded, 1);
}

#[test]
fn held_out_certification_rejects_votes_outside_the_qualified_rubric_protocol() {
    use crate::services::benchmarks::{judge_panel, runner};

    let mut data = measured(16);
    let artifact = fit(&data, training_request(&data, &request(), 10).unwrap()).unwrap();
    let persona = persona_keys(&artifact.model, &request().persona_order);
    let (draft, panel) = frozen_case(&mut data, "held-00");
    let eligible = countable(&data);
    assert_eq!(
        held_out_cases(&data, &artifact, &persona, &eligible, 10)
            .unwrap()
            .cases
            .len(),
        16
    );
    for violation in ["ordinary", "human", "foreign_panel", "evaluator_revision"] {
        let mut invalid = data.clone();
        let attempt = invalid
            .attempts
            .iter_mut()
            .find(|a| a.version_id == "held-00" && a.configuration.model_id == "parser")
            .unwrap();
        match violation {
            "ordinary" => ordinary_votes(attempt),
            "human" => {
                let mut human = attempt.evaluations[1].clone();
                human.id = "invented-override".into();
                human.provenance = "human".into();
                human.verdict = "pass".into();
                human.score = Some(1.0);
                attempt.evaluations.push(human);
            }
            "foreign_panel" => {
                let mut other = draft.clone();
                other
                    .evaluator
                    .rubric
                    .push_str(" Different grading instruction.");
                attempt.evaluations[0].details.as_mut().unwrap()["protocol"] =
                    runner::judge_protocol(&other, &panel);
            }
            _ => {
                for evaluation in &mut attempt.evaluations {
                    evaluation.evaluator_revision.push_str("-other");
                }
            }
        }
        assert!(
            judge_panel::validate_evidence(&draft, attempt, 10).is_err(),
            "{violation}"
        );
        let held = held_out_cases(&invalid, &artifact, &persona, &eligible, 10).unwrap();
        assert_eq!(held.ungraded, 1, "{violation}");
        assert_eq!(held.cases.len(), 15, "{violation}");
        assert!(held.cases.iter().all(|case| case.version_id != "held-00"));
    }
}

#[test]
fn held_out_renderer_and_evaluation_hashes_only_use_visible_evidence() {
    let mut data = measured(9);
    let artifact = fit(&data, training_request(&data, &request(), 10).unwrap()).unwrap();
    frozen_case(&mut data, "held-00");
    let mut eligible = countable(&data);
    eligible
        .get_mut("held-00")
        .unwrap()
        .binding
        .evaluator_runtime_revision = Some("qualified".into());
    for a in data
        .attempts
        .iter_mut()
        .filter(|a| a.version_id == "held-00")
    {
        a.evaluations[0].details.as_mut().unwrap()["installedRevision"] = "qualified".into();
    }
    let evaluate =
        |data: &QueryData, cutoff| held_out_cases(data, &artifact, &[], &eligible, cutoff).unwrap();
    let before = evaluate(&data, 8);
    assert_eq!(before.cases.len(), 9);
    let a = data
        .attempts
        .iter_mut()
        .find(|a| a.version_id == "held-00")
        .unwrap();
    let mut later = a.evaluations[0].clone();
    later.id.push_str("-later");
    later.created_at = 9;
    later.details.as_mut().unwrap()["installedRevision"] = "other".into();
    later.details.as_mut().unwrap()["judgeBatchId"] = "new-batch".into();
    a.evaluations.push(later);
    assert_eq!(
        hash(&evaluate(&data, 8).cases).unwrap(),
        hash(&before.cases).unwrap()
    );
    let after = evaluate(&data, 10);
    assert_eq!(after.ungraded, 1);
    assert_eq!(after.cases.len(), 8);
}

#[test]
fn a_class_without_measured_held_out_cases_has_no_cases() {
    let data = measured(0);
    let artifact = fit(&data, training_request(&data, &request(), 10).unwrap()).unwrap();
    let persona = persona_keys(&artifact.model, &request().persona_order);
    let held = held_out_cases(&data, &artifact, &persona, &BTreeMap::new(), 10).unwrap();
    assert!(held.cases.is_empty());
    assert!(held.pool.is_empty());
    assert_eq!(held.unqualified, 0);
}

#[test]
fn a_candidate_on_fewer_than_eight_held_out_groups_leaves_the_certified_pool() {
    let mut data = measured(16);
    // The vendor may see held-out tasks here, so it trains and is measured on
    // every held-out case; the parser only on five held-out groups.
    for c in &mut data.runs[0].request.configurations {
        if c.model_id == "vendor-model" {
            c.provider_id = "invented-acp".into();
        }
    }
    let vendor = data.runs[0]
        .request
        .configurations
        .iter()
        .find(|c| c.model_id == "vendor-model")
        .unwrap()
        .clone();
    for a in &mut data.attempts {
        if a.configuration.model_id == "vendor-model" {
            a.configuration = vendor.clone();
            a.observed = Some(vendor.clone());
        }
    }
    let held_parser: Vec<_> = data
        .attempts
        .iter()
        .filter(|a| a.version_id.starts_with("held-") && a.configuration.model_id == "parser")
        .cloned()
        .collect();
    for mut a in held_parser {
        a.id = format!("{}-vendor", a.id);
        a.configuration = vendor.clone();
        a.observed = Some(vendor.clone());
        data.attempts.push(a);
    }
    data.attempts.retain(|a| {
        !(a.configuration.model_id == "parser"
            && a.version_id.starts_with("held-")
            && a.version_id["held-".len()..].parse::<usize>().unwrap() >= 5)
    });
    let artifact = fit(&data, training_request(&data, &request(), 10).unwrap()).unwrap();
    assert_eq!(artifact.model.candidates.len(), 3);
    let key = |model: &str| {
        artifact
            .model
            .candidates
            .iter()
            .find(|c| c.configuration.model_id == model)
            .unwrap()
            .candidate_key
            .clone()
    };
    let persona = persona_keys(&artifact.model, &request().persona_order);
    let held = held_out_cases(&data, &artifact, &persona, &countable(&data), 10).unwrap();
    let mut pool = vec![key("painter"), key("vendor-model")];
    pool.sort_by_key(|k| {
        artifact
            .model
            .candidates
            .iter()
            .position(|c| &c.candidate_key == k)
    });
    assert_eq!(held.pool, pool);
    // Every case still compares the two pool candidates; the parser is never
    // a worker, an arm or a learned choice until a later look measures it.
    assert_eq!(held.cases.len(), 16);
    let parser = key("parser");
    for case in &held.cases {
        assert!(case
            .cells
            .iter()
            .all(|c| !c.candidate_key.ends_with(&parser)));
        assert_ne!(case.learned_key, parser);
        assert_ne!(case.aggregate_key, parser);
    }
    let assessment = acceptance::assess_available(&rule(), &held.cases, &held.pool).unwrap();
    assert_eq!(assessment.groups, 16);
    assert!(assessment
        .comparisons
        .iter()
        .all(|c| !c.baseline.ends_with(&parser)));
}

fn release(created_at: i64, version_ids: Vec<String>) -> PoolRelease {
    PoolRelease {
        id: format!("release-{created_at}"),
        name: format!("release-{created_at}"),
        created_at,
        version_ids,
    }
}

#[test]
fn an_automatic_fit_never_goes_back_behind_the_release_in_force() {
    let mut data = measured(8);
    let now = 100;
    let measured_at = training_ledger(&data, &request(), now)
        .unwrap()
        .measured
        .unwrap();
    // Without a release the newest counted measurement alone decides.
    assert_eq!(
        automatic_cutoff(&data, &request(), now).unwrap(),
        measured_at
    );
    let all: Vec<String> = data.versions.iter().map(|v| v.id.clone()).collect();
    let mut kept = all.clone();
    kept.retain(|id| id != "v00" && id != "v01");
    // A release later than the last measurement retires two training cases;
    // one that is not made yet changes nothing.
    let released_at = measured_at + 10;
    data.releases = vec![release(released_at, kept), release(now + 50, all)];
    let cutoff = automatic_cutoff(&data, &request(), now).unwrap();
    assert_eq!(cutoff, released_at);
    let automatic = training_request(&data, &request(), cutoff).unwrap();
    assert_eq!(automatic.version_ids.len(), 14);
    assert!(!automatic.version_ids.contains(&"v00".to_owned()));
    let artifact = fit(&data, automatic).unwrap();
    assert_eq!(artifact.model.cutoff_at, released_at);
    // An explicit earlier cutoff still means the pool of that date.
    let explicit = training_request(&data, &request(), measured_at).unwrap();
    assert_eq!(explicit.version_ids.len(), 16);
    let artifact = fit(&data, explicit).unwrap();
    assert_eq!(artifact.model.cutoff_at, measured_at);
    // Measurements newer than the release move the cutoff on, up to now.
    for (finished_at, expected) in [(released_at + 5, released_at + 5), (now + 1, released_at)] {
        for attempt in data.attempts.iter_mut().filter(|a| a.version_id == "v02") {
            attempt.finished_at = Some(finished_at);
        }
        assert_eq!(automatic_cutoff(&data, &request(), now).unwrap(), expected);
    }
}

#[test]
fn an_excluded_training_case_enters_no_fit_at_any_cutoff() {
    let mut data = measured(8);
    let explicit = training_request(&data, &request(), 10).unwrap();
    assert!(explicit.version_ids.contains(&"v00".to_owned()));
    data.excluded_version_ids.insert("v00".into());
    for cutoff in [2, 10] {
        let chosen = training_request(&data, &request(), cutoff).unwrap();
        assert_eq!(chosen.version_ids.len(), 15);
        assert!(!chosen.version_ids.contains(&"v00".to_owned()));
        // Nor does a fit that names it, with a cutoff before the discovery.
        let mut named = explicit.clone();
        named.cutoff_at = cutoff;
        assert_eq!(
            fit(&data, named).unwrap_err().code,
            "insufficient_training_evidence"
        );
    }
}

#[tokio::test]
async fn an_attested_qualification_never_counts_an_excluded_case() {
    let directory = crate::test_support::TempRoot::new();
    let store = Store::open(directory.path()).await.unwrap();
    directory.register(&store.pool);
    for family in ["invented-first", "invented-second"] {
        let mut draft = crate::services::benchmarks::seeds::definitions().remove(0);
        draft.split = "held_out".into();
        draft.work_class_id = "debug".into();
        draft.task_family = family.into();
        let definition = store.save_draft(None, None, draft).await.unwrap();
        let version = store.publish(&definition.id, 1).await.unwrap();
        sqlx::query("INSERT INTO selector_qualifications(id,request_key,request_hash,version_id,content_hash,manifest_hash,evaluator_revision,created_at,phase,status,record_json,record_hash) VALUES(?1,?1,'',?1,?2,?3,?4,1,'terminal','controls_verified_review_attested','{}','')")
            .bind(&version.id)
            .bind(&version.content_hash)
            .bind(hash(&version.manifest).unwrap())
            .bind(&version.manifest.evaluator.revision)
            .execute(&store.pool)
            .await
            .unwrap();
    }
    let mut data = measured(0);
    data.versions = store.all_versions().await.unwrap();
    let ids: BTreeSet<String> = data.versions.iter().map(|v| v.id.clone()).collect();
    let countable = store.countable_held_out(&data, "debug").await.unwrap();
    assert_eq!(countable.into_keys().collect::<BTreeSet<_>>(), ids);
    let excluded = data.versions[0].id.clone();
    store.exclude_version(&excluded).await;
    data.excluded_version_ids = store.excluded_version_ids().await.unwrap();
    let countable = store.countable_held_out(&data, "debug").await.unwrap();
    assert_eq!(countable.len(), 1);
    assert!(!countable.contains_key(&excluded));
    directory.close().await;
}

/// The run and its evaluations came from the native service. Only the
/// independent qualification records here are fixture bindings.
pub(in crate::services::benchmarks) fn check_saved_votes(
    mut data: QueryData,
    class: &str,
    now: i64,
) {
    let mut req = request();
    req.work_class_id = class.to_owned();
    req.persona_order = vec![matcher("fake-pass")];
    let cutoff = automatic_cutoff(&data, &req, now).unwrap();
    let fit_request = training_request(&data, &req, cutoff).unwrap();
    assert_eq!(fit_request.version_ids.len(), 8);
    let artifact = fit(&data, fit_request).unwrap();
    assert_eq!(artifact.model.common_cases, 8);
    assert!(artifact
        .snapshot
        .examples
        .iter()
        .flat_map(|e| &e.targets)
        .all(|t| (t.reward.unwrap() - 0.8).abs() < 1e-9));
    let persona = persona_keys(&artifact.model, &req.persona_order);
    let bindings = countable(&data);
    let held = held_out_cases(&data, &artifact, &persona, &bindings, now).unwrap();
    assert_eq!((held.cases.len(), held.ungraded), (8, 0));
    // One foreign judge on one of three repetitions invalidates the cell.
    for split in ["train", "held_out"] {
        let version = data
            .versions
            .iter()
            .find(|v| v.manifest.split == split && v.manifest.work_class_id == class)
            .unwrap();
        let a = data
            .attempts
            .iter_mut()
            .find(|a| a.version_id == version.id && a.repetition == 2)
            .unwrap();
        a.evaluations[1].judge.as_mut().unwrap().account_id = Some("foreign".into());
        assert!(crate::services::benchmarks::judge_panel::validate_evidence(
            &version.manifest,
            a,
            now
        )
        .is_err());
    }
    assert_eq!(
        training_request(&data, &req, now).unwrap_err().code,
        "insufficient_training_evidence"
    );
    let invalid = held_out_cases(&data, &artifact, &persona, &bindings, now).unwrap();
    assert!(invalid.cases.is_empty());
}
