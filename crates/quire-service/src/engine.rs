//! The thread evaluation runs on.
//!
//! A recursive function nests as deep as its calls: 1000 levels of `g(n) := if(n <= 0, 0, 1 + g(n - 1))`
//! take a few megabytes of stack in an optimised build and several times that in a debug one,
//! more than the 2 MB a pool thread or the 512 KB some platforms give a spawned one. So the
//! calls that evaluate a document ([`crate::report`], autocomplete, a save's results) run on
//! one thread of their own with a [`STACK`]-sized stack, which tells the evaluator it may recurse
//! that deep ([`quire_eval::assume_large_stack`]). It also keeps the engine off the thread
//! that draws the windows and menus, and lets the last answers be remembered (see `memo`).
//!
//! The browser keeps the smaller limit (256 nested calls): WebAssembly runs on the browser's own
//! stack, about 1 MB whatever the module asks for, in a page or in a worker, so a deeper
//! recursion would trap. There the engine runs in a worker (`app/src/engine.worker.ts`), off the
//! page's thread, on that stack.

/// Stack of the engine's thread. Reserved, not used: only what a deep recursion touches is.
pub const STACK: usize = 64 << 20;

#[cfg(not(target_arch = "wasm32"))]
mod native {
    use std::cell::Cell;
    use std::panic::{AssertUnwindSafe, catch_unwind, resume_unwind};
    use std::sync::mpsc::{Sender, channel};
    use std::sync::{Mutex, OnceLock};

    type Job = Box<dyn FnOnce() + Send>;

    thread_local! {
        static ON_ENGINE: Cell<bool> = const { Cell::new(false) };
    }

    static ENGINE: OnceLock<Mutex<Sender<Job>>> = OnceLock::new();

    fn sender() -> Sender<Job> {
        let engine = ENGINE.get_or_init(|| {
            let (tx, rx) = channel::<Job>();
            // if no thread can be made the channel closes, and a caller finds that out
            let _ = std::thread::Builder::new().name("quire-engine".into()).stack_size(super::STACK).spawn(
                move || {
                    quire_eval::assume_large_stack();
                    ON_ENGINE.with(|e| e.set(true));
                    // a job that panics is reported to its caller; the engine goes on
                    for job in rx {
                        job();
                    }
                },
            );
            Mutex::new(tx)
        });
        engine.lock().map(|tx| tx.clone()).unwrap_or_else(|e| e.into_inner().clone())
    }

    pub fn on_engine() -> bool {
        ON_ENGINE.with(Cell::get)
    }

    pub fn run<R: Send + 'static>(f: impl FnOnce() -> R + Send + 'static) -> R {
        if on_engine() {
            return f();
        }
        let (tx, rx) = channel();
        let job: Job = Box::new(move || {
            let _ = tx.send(catch_unwind(AssertUnwindSafe(f)));
        });
        if sender().send(job).is_err() {
            resume_unwind(Box::new("the engine thread has stopped"));
        }
        match rx.recv() {
            Ok(Ok(r)) => r,
            Ok(Err(panic)) => resume_unwind(panic),
            Err(_) => resume_unwind(Box::new("the engine thread has stopped")),
        }
    }
}

/// Runs `f` on the engine's thread and waits for its answer (a panic in `f` panics here).
#[cfg(not(target_arch = "wasm32"))]
pub fn run<R: Send + 'static>(f: impl FnOnce() -> R + Send + 'static) -> R {
    native::run(f)
}

/// In the browser there is one thread, the worker's: `f` runs on it.
#[cfg(target_arch = "wasm32")]
pub fn run<R: Send + 'static>(f: impl FnOnce() -> R + Send + 'static) -> R {
    f()
}

/// [`run`] for work on a document held by reference: a copy goes over unless already there.
pub(crate) fn run_on<R: Send + 'static>(
    doc: &serde_json::Value,
    f: impl FnOnce(&serde_json::Value) -> R + Send + 'static,
) -> R {
    #[cfg(not(target_arch = "wasm32"))]
    if native::on_engine() {
        return f(doc);
    }
    #[cfg(target_arch = "wasm32")]
    return f(doc);
    #[cfg(not(target_arch = "wasm32"))]
    {
        let doc = doc.clone();
        run(move || f(&doc))
    }
}

#[cfg(test)]
mod tests {
    use serde_json::{Value as Json, json};

    fn recursion(depth: u32) -> Json {
        json!({
            "format": "quire/1",
            "regions": [
                {"id": "f", "kind": "math", "at": [0, 0], "expr": "g(n) := if(n <= 0, 0, 1 + g(n - 1))"},
                {"id": "r", "kind": "math", "at": [0, 40], "expr": format!("g({depth})"), "show": "value"}
            ]
        })
    }

    fn shown(doc: &Json) -> Result<(Option<String>, Option<String>), Box<dyn std::error::Error>> {
        let report = crate::report(doc)?;
        let r = report.regions.get(1).ok_or("no region")?;
        Ok((r.result_text.clone(), r.error.clone()))
    }

    /// 900 nested calls need more stack than a pool thread has (the test's own thread is a 2 MB
    /// one, and this runs in release and debug builds): they run on the engine's.
    #[test]
    fn a_recursion_of_900_calls_runs_on_the_engine_thread() -> Result<(), Box<dyn std::error::Error>> {
        assert_eq!(shown(&recursion(900))?, (Some("900".to_string()), None));
        Ok(())
    }

    #[test]
    fn a_runaway_recursion_is_an_error_not_a_crash() -> Result<(), Box<dyn std::error::Error>> {
        let (result, error) = shown(&recursion(100_000))?;
        assert_eq!(result, None);
        assert!(error.is_some_and(|e| e.contains("too deeply")));
        Ok(())
    }
}
