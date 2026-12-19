//! `quire serve` answers only requests that carry the token it made at start, and refuses
//! oversized header lines.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

struct Server(Child);
impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn start() -> (Server, u16, String) {
    let port = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    let file = std::env::temp_dir().join(format!("quire-serve-token-test-{}-{port}", std::process::id()));
    let _ = std::fs::remove_file(&file);
    let child = Command::new(env!("CARGO_BIN_EXE_quire"))
        .args(["serve", "--port", &port.to_string()])
        .env("QUIRE_DEV_TOKEN_FILE", &file)
        .stdout(Stdio::null())
        .spawn()
        .unwrap();
    let server = Server(child);
    let started = Instant::now();
    let token = loop {
        if let Ok(t) = std::fs::read_to_string(&file)
            && !t.is_empty()
            && TcpStream::connect(("127.0.0.1", port)).is_ok()
        {
            break t;
        }
        assert!(started.elapsed() < Duration::from_secs(20), "the server did not start");
        std::thread::sleep(Duration::from_millis(50));
    };
    let _ = std::fs::remove_file(&file);
    (server, port, token)
}

fn request(port: u16, extra: &str) -> String {
    let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
    s.set_read_timeout(Some(Duration::from_secs(10))).unwrap();
    let body = "{}";
    let _ = write!(
        s,
        "POST /api/library HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nx-quire-dev: 1\r\n{extra}Content-Length: {}\r\n\r\n{body}",
        body.len()
    );
    let mut out = String::new();
    let _ = s.read_to_string(&mut out);
    out
}

#[test]
fn a_request_needs_the_token() {
    let (_server, port, token) = start();
    assert_eq!(token.len(), 32, "128 bits as hex");
    assert!(request(port, "").starts_with("HTTP/1.1 403"), "no token");
    assert!(request(port, "x-quire-token: nope\r\n").starts_with("HTTP/1.1 403"), "wrong token");
    assert!(request(port, &format!("x-quire-token: {token}\r\n")).starts_with("HTTP/1.1 200"), "right token");
}

#[test]
fn an_oversized_header_line_ends_the_request() {
    let (_server, port, token) = start();
    let long = "a".repeat(20_000);
    let out = request(port, &format!("x-quire-token: {token}\r\nx-long: {long}\r\n"));
    assert!(!out.starts_with("HTTP/1.1 200"), "{out:.80}");
}
