//! The computer a run is on, and the processor, memory and graphics load of
//! processes, through `sysinfo`.
//!
//! Processor percentages count one core as 100, as `top` and Activity Monitor
//! do: a process busy on two cores reads 200. `cpu_share_percent` divides by the
//! logical cores, as the Windows Task Manager does. Memory is the resident set
//! (the working set on Windows); summed over processes it counts shared pages
//! more than once, so compare like with like.

use std::collections::BTreeSet;

use serde::Serialize;
use sysinfo::{
    CpuRefreshKind, Gpus, Pid, ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind,
};

use crate::measure::ProcessRow;
use crate::meters::count;
use crate::record::Sample;

/// What a report says about the computer.
#[derive(Debug, Clone, Default, Serialize)]
pub struct SystemInfo {
    pub os: String,
    pub os_version: String,
    pub kernel: String,
    pub architecture: String,
    pub cpu: String,
    pub logical_cores: usize,
    pub physical_cores: Option<usize>,
    pub memory_bytes: u64,
    /// Graphics adapters, as the system names them.
    pub gpus: Vec<GpuInfo>,
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct GpuInfo {
    pub vendor: Option<String>,
    pub model: Option<String>,
}

/// Which processes a refresh reads: only this one is cheaper, and keeps the
/// probe's own cost out of what it measures.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Scope {
    Own,
    All,
}

/// Reads processor, memory and graphics load once a second.
#[derive(Debug)]
pub struct Sampler {
    system: System,
    gpus: Option<Gpus>,
    scope: Scope,
}

impl Sampler {
    /// A sampler that has taken its first reading, so the next one has a
    /// processor time to compare with.
    ///
    /// # Errors
    /// When `sysinfo` does not support this system.
    pub fn new(scope: Scope) -> Result<Self, sysinfo::Error> {
        let mut system = System::new()?;
        system.refresh_cpu_list(CpuRefreshKind::nothing().with_usage());
        let gpus = Gpus::new_with_refreshed_list().ok();
        let mut sampler = Self {
            system,
            gpus,
            scope,
        };
        sampler.refresh();
        Ok(sampler)
    }

    /// Takes a reading; call it once a second.
    pub fn refresh(&mut self) {
        self.system.refresh_cpu_usage();
        let kind = ProcessRefreshKind::nothing()
            .with_cpu()
            .with_memory()
            .with_gpu_usage()
            .with_exe(UpdateKind::OnlyIfNotSet);
        let own = [Pid::from_u32(std::process::id())];
        let which = match self.scope {
            Scope::Own => ProcessesToUpdate::Some(&own),
            Scope::All => ProcessesToUpdate::All,
        };
        self.system.refresh_processes_specifics(which, true, kind);
        if let Some(gpus) = &mut self.gpus {
            gpus.refresh(false);
        }
    }

    /// The processes of the last reading, for choosing a group by name.
    pub fn rows(&self) -> Vec<ProcessRow> {
        self.system
            .processes()
            .values()
            .map(|process| ProcessRow {
                pid: process.pid().as_u32(),
                parent: process.parent().map(Pid::as_u32),
                name: process.name().to_string_lossy().into_owned(),
                executable: process
                    .exe()
                    .and_then(|path| path.file_name())
                    .map(|name| name.to_string_lossy().into_owned()),
            })
            .collect()
    }

    /// The load of the processes `pids` together, and of the whole computer.
    pub fn sample(&self, pids: &BTreeSet<u32>) -> Sample {
        let processes: Vec<_> = pids
            .iter()
            .filter_map(|pid| self.system.process(Pid::from_u32(*pid)))
            .collect();
        // An empty sum of floats is -0.0; load is never negative.
        let cpu = processes
            .iter()
            .map(|process| f64::from(process.cpu_usage()))
            .sum::<f64>()
            .abs();
        let memory: u64 = processes.iter().map(|process| process.memory()).sum();
        let gpu: Vec<f64> = processes
            .iter()
            .filter_map(|process| process.gpu_usage())
            .map(f64::from)
            .collect();
        let cores = count(self.system.cpus().len().max(1) as u64);
        let mut sample = Sample::default();
        sample.metric("processes", Some(count(processes.len() as u64)));
        sample.metric("cpu_percent", Some(cpu));
        sample.metric("cpu_share_percent", Some(cpu / cores));
        sample.metric("memory_bytes", Some(count(memory)));
        sample.metric("gpu_percent", (!gpu.is_empty()).then(|| gpu.iter().sum()));
        self.machine(&mut sample);
        sample
    }

    /// This process's load.
    pub fn own(&self) -> Sample {
        self.sample(&BTreeSet::from([std::process::id()]))
    }

    fn machine(&self, sample: &mut Sample) {
        sample.metric(
            "system_cpu_percent",
            Some(f64::from(self.system.global_cpu_usage())),
        );
        for (index, gpu) in self.gpus.iter().flat_map(|gpus| gpus.iter()).enumerate() {
            let usage = gpu.usage().map(f64::from);
            sample.metric(&format!("system_gpu{index}_percent"), usage);
        }
    }
}

/// Describes this computer. What `sysinfo` cannot tell is left empty.
pub fn describe() -> SystemInfo {
    let mut info = SystemInfo {
        os: System::name().unwrap_or_default(),
        os_version: System::long_os_version().unwrap_or_default(),
        kernel: System::kernel_version().unwrap_or_default(),
        architecture: System::cpu_arch(),
        physical_cores: System::physical_core_count().ok(),
        ..SystemInfo::default()
    };
    if let Ok(mut system) = System::new() {
        system.refresh_cpu_list(CpuRefreshKind::nothing());
        system.refresh_memory();
        info.cpu = system
            .cpus()
            .first()
            .map_or_else(String::new, |cpu| cpu.brand().trim().to_owned());
        info.logical_cores = system.cpus().len();
        info.memory_bytes = system.total_memory();
    }
    if let Ok(gpus) = Gpus::new_with_refreshed_list() {
        info.gpus = gpus
            .iter()
            .map(|gpu| GpuInfo {
                vendor: gpu.vendor().map(str::to_owned),
                model: gpu.model().map(str::to_owned),
            })
            .collect();
    }
    info
}

/// This computer's name, to tell probes apart in a room.
pub fn host_name() -> String {
    System::host_name().unwrap_or_default()
}
