//! The parser's work, counted in steps, so that its tests can state that it
//! is linear exactly, rather than time it (`properties.rs`). Every loop of the
//! parser counts its iterations here, and every scan or copy of text its
//! bytes; a loop added to the parser must do the same. Outside this crate's
//! own tests the count compiles to nothing.

#[cfg(test)]
thread_local! {
    static STEPS: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

/// Counts `steps` of work: loop iterations, or bytes scanned or copied.
#[inline]
pub(super) fn count(steps: usize) {
    #[cfg(test)]
    STEPS.with(|total| total.set(total.get().saturating_add(steps)));
    #[cfg(not(test))]
    let _ = steps;
}

/// What `run` returns, and the steps it counted.
#[cfg(test)]
pub(super) fn counted<T>(run: impl FnOnce() -> T) -> (T, usize) {
    STEPS.with(|total| total.set(0));
    let result = run();
    (result, STEPS.with(std::cell::Cell::get))
}
