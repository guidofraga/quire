//! `quire mcp` as an assistant's app sees it, and the guide it hands out (site/llms.txt).

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::io::Write as _;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use serde_json::{Value, json};

struct Folder(PathBuf);
impl Folder {
    fn new(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("quire-mcp-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("work/sub")).unwrap();
        Folder(dir)
    }
    fn work(&self) -> String {
        self.0.join("work").to_str().unwrap().to_string()
    }
}
impl Drop for Folder {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// What the server answers to these lines, and that it ends by itself when the input does.
fn talk(args: &[&str], lines: &[String]) -> Vec<Value> {
    let mut server = Command::new(env!("CARGO_BIN_EXE_quire"))
        .arg("mcp")
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut input = server.stdin.take().unwrap();
    let text = lines.join("\n") + "\n";
    let writer = std::thread::spawn(move || input.write_all(text.as_bytes()).unwrap());
    let out = server.wait_with_output().unwrap();
    writer.join().unwrap();
    assert!(out.status.success());
    String::from_utf8(out.stdout).unwrap().lines().map(|l| serde_json::from_str(l).unwrap()).collect()
}

fn request(id: u64, method: &str, mut params: Value) -> String {
    params["_meta"] = json!({ "io.modelcontextprotocol/protocolVersion": "2026-07-28",
        "io.modelcontextprotocol/clientCapabilities": {} });
    json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params }).to_string()
}

fn call(id: u64, tool: &str, arguments: Value) -> String {
    request(id, "tools/call", json!({ "name": tool, "arguments": arguments }))
}

/// Calls to tools, each answer as (failed, its text).
fn calls(args: &[&str], list: &[(&str, Value)]) -> Vec<(bool, String)> {
    let lines: Vec<String> = list.iter().map(|(tool, a)| call(1, tool, a.clone())).collect();
    let answers = talk(args, &lines);
    assert_eq!(answers.len(), list.len());
    let text = |a: &Value| a["result"]["content"][0]["text"].as_str().unwrap_or_default().to_string();
    answers.iter().map(|a| (a["result"]["isError"] != false, text(a))).collect()
}

fn names(answer: &Value) -> Vec<&str> {
    answer["result"]["tools"].as_array().unwrap().iter().map(|t| t["name"].as_str().unwrap()).collect()
}

#[test]
fn a_client_of_today_needs_no_handshake() {
    let wrong = request(4, "tools/list", json!({})).replace("2026-07-28", "1900-01-01");
    let answers = talk(
        &[],
        &[
            request(1, "server/discover", json!({})),
            json!({ "jsonrpc": "2.0", "method": "notifications/cancelled", "params": {} }).to_string(),
            request(2, "tools/list", json!({})),
            request(3, "no/such", json!({})),
            wrong,
            call(5, "nope", json!({})),
            "{".into(),
            json!({ "jsonrpc": "2.0", "id": 6, "method": "tools/list" }).to_string(),
        ],
    );
    let r = &answers[0]["result"];
    assert_eq!((&r["supportedVersions"], &r["resultType"]), (&json!(["2026-07-28"]), &json!("complete")));
    assert_eq!(r["_meta"]["io.modelcontextprotocol/serverInfo"]["name"], "quire");
    assert!(r["ttlMs"].is_u64() && r["cacheScope"].is_string());
    // the notification had no answer; without a folder there is nothing about files
    assert_eq!(names(&answers[1]), ["calculate", "list_functions", "syntax_guide"]);
    let codes: Vec<&Value> = answers[2..].iter().map(|a| &a["error"]["code"]).collect();
    assert_eq!(codes, [-32601, -32022, -32602, -32700, -32602]);
    assert_eq!(answers[3]["error"]["data"]["supported"], json!(["2026-07-28"]));
    assert_eq!((&answers[4]["id"], &answers[5]["id"]), (&json!(5), &Value::Null));
}

#[test]
fn an_earlier_client_opens_with_initialize() {
    let earlier = |id: u64, method: &str, params: Value| json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params });
    let hello =
        |v: &str| earlier(0, "initialize", json!({ "protocolVersion": v, "capabilities": {} })).to_string();
    let batch = json!([earlier(3, "ping", json!({})), { "jsonrpc": "2.0", "method": "notifications/x" }]);
    let answers = talk(
        &[],
        &[
            hello("2025-06-18"),
            json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }).to_string(),
            earlier(1, "tools/list", json!({})).to_string(),
            earlier(
                2,
                "tools/call",
                json!({ "name": "calculate", "arguments": { "lines": "2 m + 30 cm = m" } }),
            )
            .to_string(),
            batch.to_string(),
            hello("2099-01-01"),
        ],
    );
    assert_eq!(answers[0]["result"]["protocolVersion"], "2025-06-18");
    assert_eq!(names(&answers[1]).len(), 3);
    assert!(answers[1]["result"].get("resultType").is_none());
    assert!(answers[2]["result"]["content"][0]["text"].as_str().unwrap().contains("2.3 'm"));
    assert_eq!(answers[3], json!([{ "jsonrpc": "2.0", "id": 3, "result": {} }]));
    assert_eq!(answers[4]["result"]["protocolVersion"], "2025-11-25");
}

#[test]
fn lines_are_worked_out_together() {
    let answers = calls(
        &[],
        &[
            (
                "calculate",
                json!({ "lines": "q := 12 kN/m\nM := q*(6 m)^2/8 = kN*m\nM <= 50 kN*m\nf(x) := x^2", "decimals": 1 }),
            ),
            ("calculate", json!({ "lines": "a := 2\na + 6 m" })),
            ("calculate", json!({ "line": "1" })),
            ("calculate", json!({ "lines": 5 })),
            // one that never ends is stopped
            ("calculate", json!({ "lines": "while(1 < 2, 1)" })),
            ("list_functions", json!({ "search": "bessel" })),
            ("syntax_guide", json!({})),
        ],
    );
    let v: Value = serde_json::from_str(&answers[0].1).unwrap();
    assert_eq!((answers[0].0, &v["regions"][1]["result"]), (false, &json!("54 'kN*'m")));
    assert_eq!((&v["regions"][2]["check"], &v["errors"]), (&json!(false), &json!(0)));
    let v: Value = serde_json::from_str(&answers[1].1).unwrap();
    assert_eq!((answers[1].0, &v["ok"]), (false, &json!(false)));
    assert_eq!(answers[2], (true, "there is no argument line; there is lines, decimals".into()));
    assert!(answers[3].0 && !answers[4].0 && answers[4].1.contains("error"));
    let v: Value = serde_json::from_str(&answers[5].1).unwrap();
    assert_eq!(v["functions"].as_array().unwrap().len(), 4);
    assert!(answers[6].1.starts_with("# Quire"));
}

#[test]
fn a_document_is_made_read_changed_and_exported() {
    let folder = Folder::new("whole");
    let work = folder.work();
    let text = "# Beam\n\n```math\nL := 6 m\nq := 12 kN/m\nM := q*L^2/8 = kN*m\n```\n";
    let made = calls(
        &[&work],
        &[
            ("create_document", json!({ "path": "sub/beam.quire", "text": text })),
            ("create_document", json!({ "path": "sub/beam.quire", "text": "Other" })),
            ("list_documents", json!({})),
            ("read_document", json!({ "path": "sub/beam.quire" })),
        ],
    );
    let v: Value = serde_json::from_str(&made[0].1).unwrap();
    assert_eq!((&v["written"], &v["problems"]), (&json!("sub/beam.quire"), &json!([])));
    assert!(made[1].0 && made[1].1.contains("overwrite"));
    assert_eq!(made[2].1, r#"{"documents":["sub/beam.quire"],"more":false}"#);
    let v: Value = serde_json::from_str(&made[3].1).unwrap();
    assert_eq!(v["regions"][1]["text"], "L := 6 m");
    let id = v["regions"][1]["id"].as_str().unwrap();

    let path = "sub/beam.quire";
    let done = calls(
        &[&work],
        &[
            (
                "edit_document",
                json!({ "path": path, "changes": [
                { "action": "set", "id": id, "text": "L := 8 m" },
                { "action": "insert", "after": id, "text": "g.k := 1 kN/m", "math": true } ] }),
            ),
            (
                "edit_document",
                json!({ "path": path, "changes": [
                { "action": "set", "id": id, "text": "L := 9 m" }, { "action": "remove", "id": "zzzzzz" } ] }),
            ),
            ("edit_document", json!({ "path": path, "changes": [{ "action": "set", "region": id }] })),
            ("evaluate_document", json!({ "path": path })),
            ("validate_document", json!({ "path": path })),
            ("export_word", json!({ "path": path })),
            ("export_word", json!({ "path": path })),
        ],
    );
    let v: Value = serde_json::from_str(&done[0].1).unwrap();
    assert_eq!(v["changed"].as_array().unwrap().len(), 2);
    assert!(done[1].0 && done[2].0);
    let v: Value = serde_json::from_str(&done[3].1).unwrap();
    assert_eq!(v["regions"][3]["result"], "96 'kN*'m", "the change that failed changed nothing");
    assert!(!done[4].0);
    assert_eq!(done[5], (false, r#"{"written":"sub/beam.docx"}"#.into()));
    assert!(done[6].0, "a file that is there is not written over unasked");
    assert!(folder.0.join("work/sub/beam.docx").is_file());
}

#[test]
fn nothing_outside_the_folder_is_read_or_written() {
    let folder = Folder::new("outside");
    let work = folder.work();
    let secret = folder.0.join("secret.quire");
    std::fs::create_dir_all(&secret).unwrap();
    let doc = json!({ "format": "quire/1", "regions": [{ "id": "aaaaaa", "kind": "text", "at": [0, 0], "text": "SECRET" }] });
    std::fs::write(secret.join("document.json"), doc.to_string()).unwrap();
    let mut asked =
        vec!["../secret.quire".to_string(), "sub/../../secret.quire".into(), secret.to_str().unwrap().into()];
    #[cfg(unix)]
    {
        use std::os::unix::fs::symlink;
        symlink(&secret, folder.0.join("work/link.quire")).unwrap();
        symlink(&folder.0, folder.0.join("work/up")).unwrap();
        std::fs::create_dir(folder.0.join("work/inner.quire")).unwrap();
        symlink(secret.join("document.json"), folder.0.join("work/inner.quire/document.json")).unwrap();
        symlink(folder.0.join("new.quire"), folder.0.join("work/dangling.quire")).unwrap();
        asked.extend(["link.quire", "up/secret.quire", "inner.quire", "dangling.quire"].map(String::from));
    }
    let mut list = Vec::new();
    for path in &asked {
        list.push(("read_document", json!({ "path": path })));
        list.push(("create_document", json!({ "path": path, "text": "x", "overwrite": true })));
        list.push((
            "edit_document",
            json!({ "path": path, "changes": [{ "action": "remove", "id": "aaaaaa" }] }),
        ));
    }
    list.push(("create_document", json!({ "path": "../new.quirez", "text": "x" })));
    list.push(("create_document", json!({ "path": "notes.txt", "text": "x" })));
    for ((tool, a), (failed, text)) in list.iter().zip(calls(&[&work], &list)) {
        assert!(failed && !text.contains("SECRET"), "{tool} {a}: {text}");
    }
    assert_eq!(std::fs::read_to_string(secret.join("document.json")).unwrap(), doc.to_string());
    let mut left: Vec<_> = std::fs::read_dir(&folder.0).unwrap().map(|e| e.unwrap().file_name()).collect();
    left.sort();
    assert_eq!(left, ["secret.quire", "work"]);

    // nor is anything written with --read-only
    let answers = talk(&["--read-only", &work], &[request(1, "tools/list", json!({}))]);
    let tools = names(&answers[0]);
    assert!(
        tools.contains(&"read_document")
            && !tools.iter().any(|t| ["create_document", "edit_document", "export_word"].contains(t))
    );
}

/// Every example in the guide makes a document with nothing to warn about; every mistake in it is
/// one, and what it says to write instead is right.
#[test]
fn the_guide_is_right() {
    let guide = std::fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join("../../site/llms.txt"));
    let guide = guide.unwrap().replace("\r\n", "\n");
    let folder = Folder::new("guide");
    let work = folder.work();
    let examples: Vec<&str> =
        guide.split("````markdown\n").skip(1).map(|s| s.split("````").next().unwrap()).collect();
    assert_eq!(examples.len(), 3);
    let list: Vec<_> = examples
        .iter()
        .enumerate()
        .map(|(i, text)| ("create_document", json!({ "path": format!("{i}.quire"), "text": text })))
        .collect();
    for (failed, text) in calls(&[&work], &list) {
        let v: Value = serde_json::from_str(&text).unwrap_or_default();
        assert_eq!((failed, &v["problems"]), (false, &json!([])), "{text}");
    }

    let table = guide.split("| Wrong | Right |").nth(1).unwrap().split("\n\n").next().unwrap();
    let mut mistakes = 0;
    for row in table.lines().skip(2) {
        let code: Vec<&str> = row.split('`').collect();
        // a line in a name is allowed: it is only not a subscript
        if code[1].contains('_') {
            continue;
        }
        mistakes += 1;
        let with = |line: &str| json!({ "lines": format!("a := 2\nb := 3\n{line}") });
        let answers = calls(&[], &[("calculate", with(code[1])), ("calculate", with(code[3]))]);
        let ok = |i: usize| serde_json::from_str::<Value>(&answers[i].1).unwrap()["ok"] == true;
        assert!(!ok(0), "{} is not a mistake: {}", code[1], answers[0].1);
        assert!(ok(1), "{} is wrong: {}", code[3], answers[1].1);
    }
    assert!(mistakes > 8);
}

#[test]
fn a_message_too_large_is_refused_and_the_next_one_answered() {
    let many = format!("[{}]", vec![request(1, "ping", json!({})); 200].join(","));
    let long = " ".repeat((64 << 20) + 10);
    let answers = talk(&[], &[many, long, request(7, "tools/list", json!({}))]);
    assert_eq!(answers.len(), 3);
    assert_eq!(
        (&answers[0]["error"]["code"], &answers[1]["error"]["code"]),
        (&json!(-32600), &json!(-32600))
    );
    assert_eq!(answers[2]["id"], 7);
}
