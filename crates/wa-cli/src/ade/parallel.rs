//! A batch carries reviewed requests, never an endpoint, credential or command.
//! Workers share neither context nor results and there is no fallback provider.
use super::{answer, infer_one, now, validate_request, Answer, Failure, Result};
use serde_json::{json, Value};
use std::{collections::HashSet, path::Path, time::Instant};

type Jobs = Vec<(Value, String)>;
pub(super) fn validate(v: Value) -> Result<(String, Jobs)> {
    let bad = || Failure::input("대안의 공통 원본·검토 범위·순서·한도를 확인하세요");
    let batch = v["id"]
        .as_str()
        .filter(|id| !id.is_empty() && id.len() <= 100)
        .ok_or_else(bad)?;
    let tasks = v["requests"]
        .as_array()
        .filter(|list| (2..=5).contains(&list.len()))
        .ok_or_else(bad)?;
    if v["namespace"] != "workanything.ade.parallel.v1" {
        return Err(bad());
    }
    let mut seen = HashSet::new();
    let mut names = HashSet::new();
    let mut jobs = Vec::with_capacity(tasks.len());
    let mut sum = 0.0;
    for (i, item) in tasks.iter().enumerate() {
        let validated = validate_request(item.clone())?;
        let params = &item["comparison"];
        if !seen.insert(item["id"].as_str())
            || params["id"] != batch
            || params["index"] != i
            || params["count"] != tasks.len()
            || params["name"].as_str().is_none_or(|name| {
                name.trim().is_empty() || name.len() > 200 || !names.insert(name)
            })
            || params["terms"] != tasks[0]["comparison"]["terms"]
            || [
                "canvas",
                "agent",
                "goal",
                "criteria",
                "createdAt",
                "expiresAt",
                "skills",
                "memory",
                "scope",
                "inputs",
                "illustrations",
                "edges",
            ]
            .iter()
            .any(|k| item[k] != tasks[0][k])
            || item["inputs"].as_array().is_none_or(|list| {
                list.iter()
                    .any(|input| input["write"] != false || input["execute"] != false)
            })
        {
            return Err(bad());
        }
        sum += item["budget"].as_f64().ok_or_else(bad)?;
        jobs.push(validated);
    }
    let budget = v["budget"]
        .as_f64()
        .filter(|n| (0.0..=1_000_000.0).contains(n))
        .ok_or_else(bad)?;
    if sum > budget + 1e-9 {
        return Err(bad());
    }
    Ok((batch.to_owned(), jobs))
}
pub(super) fn invoke(
    request: &Path,
    ports: &[u16],
    limit: u32,
    timeout: u64,
    images: bool,
) -> Result<Value> {
    let (batch, jobs) = validate(crate::read_json(request)?)?;
    if ports.len() != jobs.len() || ports.iter().any(|port| *port < 1024) {
        return Err(Failure::input("대안 순서대로 각 루프백 포트를 명시하세요"));
    }
    if !images && jobs.iter().any(|(v, _)| v.get("illustrations").is_some()) {
        return Err(Failure::input("이미지 전송에는 --images가 필요합니다"));
    }
    let started = now();
    let results = std::thread::scope(|scope| {
        let workers: Vec<_> = jobs
            .into_iter()
            .zip(ports)
            .map(|(job, &port)| {
                scope.spawn(move || {
                    let started = now();
                    let timer = Instant::now();
                    let (v, hash) = job;
                    let (response, mut usage) =
                        match infer_one((v.clone(), hash.clone()), port, limit, timeout, images) {
                            Ok(result) => result,
                            Err(failure) => {
                                let error = answer(
                                    &v,
                                    hash,
                                    Answer {
                                        text: failure.message,
                                        cost: None,
                                        status: Some("failed".into()),
                                        changes: vec![],
                                    },
                                )?;
                                (error, json!({"finishReason":"error","inputTokens":null,"outputTokens":null}))
                            }
                        };
                    usage["startedAt"] = json!(started);
                    usage["elapsedMs"] = json!(timer.elapsed().as_millis());
                    Ok(json!({"response":response,"usage":usage}))
                })
            })
            .collect();
        workers
            .into_iter()
            .map(|worker| {
                worker
                    .join()
                    .map_err(|_| Failure::local("대안 실행 작업 중단"))?
            })
            .collect::<Result<Vec<Value>>>()
    })?;
    Ok(
        json!({"namespace":"workanything.ade.parallel.results.v1","id":batch,"startedAt":started,"results":results}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use sha2::{Digest, Sha256};
    fn requests() -> Value {
        let arms:Vec<_>=(0..3).map(|i|json!({
            "namespace":wa_core::ade::REQUEST,"agent":"data-helper","canvas":"analysis","id":format!("task-{i}"),"role":"Analyst",
            "model":"user model","goal":"summary","criteria":"two sentences","budget":0.1,"expiresAt":now()/60000*60000+3600000,
            "inputs":[{"canvas":"analysis","id":"metric","text":"12","digest":format!("{:x}",Sha256::digest(b"12")),"write":false,"execute":false}],
            "comparison":{"id":"study","name":format!("task-{i}"),"index":i,"count":3,"terms":["12"]}
        })).collect();
        json!({"namespace":"workanything.ade.parallel.v1","id":"study","budget":0.30,"requests":arms})
    }
    #[test]
    fn local_inference_keeps_user_data_and_edges_without_internal_ids_or_receipts() {
        let mut input = requests()["requests"][0].clone();
        input["inputs"][0]["id"] = json!("machine-only-a");
        let mut other = input["inputs"][0].clone();
        other["id"] = json!("machine-only-b");
        other["text"] = json!("second source");
        input["inputs"].as_array_mut().unwrap().push(other);
        input["edges"] = json!([{"canvas":"analysis","from":"machine-only-a","to":"machine-only-b","relation":"input"}]);
        let text = crate::ade::local_prompt(&input);
        assert!(
            text.contains("1 → 2") && text.contains("second source") && text.contains("summary")
        );
        for marker in [
            "machine-only",
            "digest",
            "write",
            "execute",
            "agent",
            "budget",
        ] {
            assert!(!text.contains(marker), "{marker}");
        }
    }
    #[test]
    fn refuses_changed_scope_and_cost_before_contacting_any_worker() {
        let mut v = requests();
        assert_eq!(validate(v.clone()).unwrap().1.len(), 3);
        for (path, new_value) in [
            ("/requests/1/inputs/0/write", json!(true)),
            ("/requests/1/inputs/0/execute", json!(true)),
            ("/requests/2/inputs/0/id", json!("other")),
            ("/requests/2/comparison/index", json!(0)),
            ("/requests/1/goal", json!("different")),
            ("/requests/2/id", json!("task-0")),
            ("/budget", json!(0.29)),
        ] {
            let mut changed = v.clone();
            *changed.pointer_mut(path).unwrap() = new_value;
            assert!(validate(changed).is_err(), "{path}");
        }
        v["requests"].as_array_mut().unwrap().pop();
        assert!(validate(v).is_err());
    }
}
