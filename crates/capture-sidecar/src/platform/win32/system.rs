//! Windows' answers to `resolve::WindowSystem`: window owners from `user32`, and the
//! process list (names and parents) from one Toolhelp snapshot taken at start.

use std::collections::HashMap;
use std::ffi::c_void;

use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM};
use windows::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW, TH32CS_SNAPPROCESS,
};
use windows::Win32::UI::WindowsAndMessaging::{
    EnumChildWindows, GetWindowThreadProcessId, IsWindow,
};
use windows::core::BOOL;

use crate::failure::Failure;
use crate::resolve::WindowSystem;

/// The processes running when the capture started: each one's parent and file name.
#[derive(Debug)]
pub struct Win32 {
    processes: HashMap<u32, (u32, String)>,
}

impl Win32 {
    pub fn snapshot() -> Result<Win32, Failure> {
        // SAFETY: the snapshot handle is closed below; each entry is sized as the API asks.
        unsafe {
            let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0)
                .map_err(|error| super::failure_of(&error, Failure::ActivationFailed))?;
            let mut processes = HashMap::new();
            let mut entry = PROCESSENTRY32W {
                dwSize: u32::try_from(size_of::<PROCESSENTRY32W>()).expect("a small struct"),
                ..Default::default()
            };
            let mut more = Process32FirstW(snapshot, &raw mut entry).is_ok();
            while more {
                processes.insert(
                    entry.th32ProcessID,
                    (entry.th32ParentProcessID, exe_name(&entry)),
                );
                more = Process32NextW(snapshot, &raw mut entry).is_ok();
            }
            let _ = CloseHandle(snapshot);
            Ok(Win32 { processes })
        }
    }
}

fn exe_name(entry: &PROCESSENTRY32W) -> String {
    let length = entry
        .szExeFile
        .iter()
        .position(|&unit| unit == 0)
        .unwrap_or(entry.szExeFile.len());
    String::from_utf16_lossy(&entry.szExeFile[..length])
}

/// The window a handle number names; handles are pointer-sized.
fn hwnd(window: u64) -> Option<HWND> {
    usize::try_from(window)
        .ok()
        .map(|handle| HWND(handle as *mut c_void))
}

impl WindowSystem for Win32 {
    fn owner(&self, window: u64) -> Option<u32> {
        let window = hwnd(window)?;
        let mut pid = 0_u32;
        // SAFETY: both calls only read the handle; an invalid one is refused, not used.
        unsafe {
            if !IsWindow(Some(window)).as_bool()
                || GetWindowThreadProcessId(window, Some(&raw mut pid)) == 0
            {
                return None;
            }
        }
        Some(pid)
    }

    fn children(&self, window: u64) -> Vec<u64> {
        let mut children: Vec<u64> = Vec::new();
        let Some(window) = hwnd(window) else {
            return children;
        };
        // SAFETY: `collect` runs only during this call, while `children` lives.
        unsafe {
            let _ = EnumChildWindows(
                Some(window),
                Some(collect),
                LPARAM(&raw mut children as isize),
            );
        }
        children
    }

    fn image_name(&self, pid: u32) -> Option<String> {
        self.processes.get(&pid).map(|(_, name)| name.clone())
    }

    fn parent(&self, pid: u32) -> Option<u32> {
        self.processes.get(&pid).map(|(parent, _)| *parent)
    }
}

/// `EnumChildWindows`' callback: adds each child to the list `list` points to.
unsafe extern "system" fn collect(child: HWND, list: LPARAM) -> BOOL {
    // SAFETY: `children` passed a pointer to its own live, unaliased vector.
    let list = unsafe { &mut *(list.0 as *mut Vec<u64>) };
    list.push(child.0 as usize as u64);
    // Enough to find a Store app's window; stop early on absurd trees.
    BOOL::from(list.len() < 256)
}
