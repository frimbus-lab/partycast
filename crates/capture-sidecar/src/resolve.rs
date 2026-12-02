//! Which process tree a window's sound comes from, behind a port so the rules run
//! anywhere: the window's own process, except for a Store app's frame, whose sound comes
//! from the app's process in a child window; never a tree that holds PartyCast, whose
//! own voice chat would then be captured.

use crate::failure::Failure;

/// What the system says about windows and processes.
pub trait WindowSystem {
    /// The process that owns `window`, or `None` if there is no such window.
    fn owner(&self, window: u64) -> Option<u32>;
    /// The child windows of `window`.
    fn children(&self, window: u64) -> Vec<u64>;
    /// The process's executable file name, such as `game.exe`.
    fn image_name(&self, pid: u32) -> Option<String>;
    /// The process that started `pid`, if known.
    fn parent(&self, pid: u32) -> Option<u32>;
}

/// Hosts the frames of Store (UWP) apps; the app itself runs in another process.
const FRAME_HOST: &str = "applicationframehost.exe";
/// How far up the process tree to look; parent ids can be stale and form a cycle.
const MAX_DEPTH: usize = 64;

/// The process whose tree to capture for `window`, refusing PartyCast's own tree.
pub fn target_process(
    system: &impl WindowSystem,
    window: u64,
    app_pid: u32,
) -> Result<u32, Failure> {
    let owner = system
        .owner(window)
        .filter(|&pid| pid != 0)
        .ok_or(Failure::WindowNotFound)?;
    let pid = if is_frame_host(system, owner) {
        hosted_app(system, window, owner).unwrap_or(owner)
    } else {
        owner
    };
    // The System and Idle processes own no windows an app may capture.
    if pid <= 4 {
        return Err(Failure::AccessDenied);
    }
    if pid == app_pid || is_ancestor(system, pid, app_pid) {
        return Err(Failure::OwnProcess);
    }
    Ok(pid)
}

fn is_frame_host(system: &impl WindowSystem, pid: u32) -> bool {
    system
        .image_name(pid)
        .is_some_and(|name| name.eq_ignore_ascii_case(FRAME_HOST))
}

/// The first child window owned by another process than the frame's host.
fn hosted_app(system: &impl WindowSystem, window: u64, host: u32) -> Option<u32> {
    system
        .children(window)
        .into_iter()
        .filter_map(|child| system.owner(child))
        .find(|&pid| pid != 0 && pid != host)
}

/// Whether `ancestor` started `pid`, directly or further up.
fn is_ancestor(system: &impl WindowSystem, ancestor: u32, pid: u32) -> bool {
    let mut current = pid;
    for _ in 0..MAX_DEPTH {
        match system.parent(current) {
            Some(parent) if parent == ancestor => return true,
            Some(parent) if parent != 0 && parent != current => current = parent,
            _ => return false,
        }
    }
    false
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use super::*;

    /// Windows and processes as a test lays them out.
    #[derive(Default)]
    struct Fake {
        windows: HashMap<u64, (u32, Vec<u64>)>,
        processes: HashMap<u32, (&'static str, u32)>,
    }

    impl Fake {
        fn window(mut self, window: u64, owner: u32, children: &[u64]) -> Self {
            self.windows.insert(window, (owner, children.to_vec()));
            self
        }
        fn process(mut self, pid: u32, name: &'static str, parent: u32) -> Self {
            self.processes.insert(pid, (name, parent));
            self
        }
    }

    impl WindowSystem for Fake {
        fn owner(&self, window: u64) -> Option<u32> {
            self.windows.get(&window).map(|(owner, _)| *owner)
        }
        fn children(&self, window: u64) -> Vec<u64> {
            self.windows
                .get(&window)
                .map_or_default(|(_, children)| children.clone())
        }
        fn image_name(&self, pid: u32) -> Option<String> {
            self.processes.get(&pid).map(|(name, _)| (*name).to_owned())
        }
        fn parent(&self, pid: u32) -> Option<u32> {
            self.processes.get(&pid).map(|(_, parent)| *parent)
        }
    }

    const APP: u32 = 100;

    fn desktop() -> Fake {
        Fake::default()
            .process(10, "explorer.exe", 4)
            .process(APP, "PartyCast.exe", 10)
    }

    #[test]
    fn captures_the_process_that_owns_the_window() {
        let system = desktop().window(7, 300, &[]).process(300, "game.exe", 10);
        assert_eq!(target_process(&system, 7, APP), Ok(300));
    }

    #[test]
    fn a_window_that_is_gone_is_not_found() {
        assert_eq!(
            target_process(&desktop(), 7, APP),
            Err(Failure::WindowNotFound)
        );
        let orphan = desktop().window(7, 0, &[]);
        assert_eq!(
            target_process(&orphan, 7, APP),
            Err(Failure::WindowNotFound)
        );
    }

    #[test]
    fn a_store_app_is_found_behind_its_frame() {
        let system = desktop()
            .window(7, 200, &[8, 9])
            .window(8, 200, &[])
            .window(9, 400, &[])
            .process(200, "ApplicationFrameHost.exe", 10)
            .process(400, "Music.exe", 10);
        assert_eq!(target_process(&system, 7, APP), Ok(400));
        let suspended = desktop()
            .window(7, 200, &[])
            .process(200, "ApplicationFrameHost.exe", 10);
        assert_eq!(target_process(&suspended, 7, APP), Ok(200));
    }

    #[test]
    fn refuses_partycast_and_the_trees_that_hold_it() {
        let own = desktop().window(7, APP, &[]);
        assert_eq!(target_process(&own, 7, APP), Err(Failure::OwnProcess));
        // Sharing File Explorer, which started PartyCast, would capture the call.
        let explorer = desktop().window(7, 10, &[]);
        assert_eq!(target_process(&explorer, 7, APP), Err(Failure::OwnProcess));
    }

    #[test]
    fn refuses_system_processes() {
        let system = desktop().window(7, 4, &[]);
        assert_eq!(target_process(&system, 7, APP), Err(Failure::AccessDenied));
    }

    #[test]
    fn stale_parent_cycles_end() {
        let system = Fake::default()
            .window(7, 300, &[])
            .process(300, "game.exe", 10)
            .process(APP, "PartyCast.exe", 500)
            .process(500, "a.exe", 600)
            .process(600, "b.exe", 500);
        assert_eq!(target_process(&system, 7, APP), Ok(300));
        let selfish = Fake::default()
            .window(7, 300, &[])
            .process(APP, "PartyCast.exe", APP);
        assert_eq!(target_process(&selfish, 7, APP), Ok(300));
    }
}
