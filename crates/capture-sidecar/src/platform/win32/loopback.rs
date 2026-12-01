//! Process loopback: `ActivateAudioInterfaceAsync` on the virtual process-loopback
//! device, for one process and its children
//! (`PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE`), then an event-driven shared
//! capture in the one format of `frame`: 48 kHz stereo signed 16-bit, which Windows
//! converts to (`AUTOCONVERTPCM`). The capture ends when the process exits.

use std::mem::ManuallyDrop;
use std::time::Duration;

use windows::Win32::Foundation::{CloseHandle, HANDLE, WAIT_OBJECT_0, WAIT_TIMEOUT};
use windows::Win32::Media::Audio::{
    AUDCLNT_BUFFERFLAGS_DATA_DISCONTINUITY, AUDCLNT_BUFFERFLAGS_SILENT, AUDCLNT_SHAREMODE_SHARED,
    AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM, AUDCLNT_STREAMFLAGS_EVENTCALLBACK,
    AUDCLNT_STREAMFLAGS_LOOPBACK, AUDIOCLIENT_ACTIVATION_PARAMS, AUDIOCLIENT_ACTIVATION_PARAMS_0,
    AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK, AUDIOCLIENT_PROCESS_LOOPBACK_PARAMS,
    ActivateAudioInterfaceAsync, IActivateAudioInterfaceAsyncOperation,
    IActivateAudioInterfaceCompletionHandler, IAudioCaptureClient, IAudioClient,
    PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE, VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK,
    WAVE_FORMAT_PCM, WAVEFORMATEX,
};
use windows::Win32::System::Com::StructuredStorage::{
    PROPVARIANT, PROPVARIANT_0, PROPVARIANT_0_0, PROPVARIANT_0_0_0,
};
use windows::Win32::System::Com::{BLOB, COINIT_MULTITHREADED, CoInitializeEx};
use windows::Win32::System::Threading::{
    CreateEventW, OpenProcess, PROCESS_SYNCHRONIZE, WaitForMultipleObjects, WaitForSingleObject,
};
use windows::Win32::System::Variant::VT_BLOB;
use windows::core::{HRESULT, IUnknown, Interface};

use self::completion::Completion;
use super::failure_of;
use crate::clock::SampleClock;
use crate::failure::Failure;
use crate::frame::{BLOCK_ALIGN, CHANNELS, FLAG_DISCONTINUITY, FLAG_SILENT, SAMPLE_RATE};
use crate::pump::{Capture, Packet};

/// How long Windows may take to activate the capture.
const ACTIVATION_TIMEOUT_MS: u32 = 5_000;
/// The capture buffer: 200 ms, in 100 ns units, ample beside the 100 ms between reads.
const BUFFER_HNS: i64 = 2_000_000;

/// A Win32 handle closed when dropped.
#[derive(Debug)]
struct Owned(HANDLE);

impl Drop for Owned {
    fn drop(&mut self) {
        // SAFETY: the handle is owned here and closed once.
        unsafe {
            let _ = CloseHandle(self.0);
        }
    }
}

/// A running process-loopback capture.
#[derive(Debug)]
pub struct Loopback {
    client: IAudioClient,
    capture: IAudioCaptureClient,
    /// Signalled by Windows when samples are ready.
    ready: Owned,
    /// The captured process, signalled when it exits; `None` if it cannot be watched.
    process: Option<Owned>,
    clock: SampleClock,
}

impl Loopback {
    pub fn start(pid: u32) -> Result<Loopback, Failure> {
        // SAFETY: COM is initialised for this thread before any COM call.
        unsafe {
            CoInitializeEx(None, COINIT_MULTITHREADED)
                .ok()
                .map_err(|_| Failure::ActivationFailed)?;
            let client = activate(pid)?;
            let ready = Owned(
                CreateEventW(None, false, false, None).map_err(|_| Failure::ActivationFailed)?,
            );
            let capture = initialize(&client, &ready)?;
            let process = OpenProcess(PROCESS_SYNCHRONIZE, false, pid).ok().map(Owned);
            let clock = SampleClock::default();
            Ok(Loopback {
                client,
                capture,
                ready,
                process,
                clock,
            })
        }
    }

    /// Takes the next packet Windows holds, if any.
    fn read(&mut self) -> Result<Option<Packet>, Failure> {
        // SAFETY: a plain query of the started client.
        let size =
            unsafe { self.capture.GetNextPacketSize() }.map_err(|_| Failure::StreamFailed)?;
        if size == 0 {
            return Ok(None);
        }
        let (pcm, frames, flags, tick) = self.take_buffer()?;
        let silent = flags & (AUDCLNT_BUFFERFLAGS_SILENT.0 as u32) != 0;
        let position = self.clock.place(frames, (tick != 0).then_some(tick));
        Ok(Some(Packet {
            position,
            flags: packet_flags(flags, silent),
            pcm,
        }))
    }

    /// Copies out the buffer Windows lends, and gives it back: the samples (zeros when
    /// marked silent), their count in frames, Windows' flags and the capture time.
    fn take_buffer(&self) -> Result<(Vec<u8>, u32, u32, u64), Failure> {
        let (mut data, mut frames, mut flags, mut tick) =
            (std::ptr::null_mut(), 0_u32, 0_u32, 0_u64);
        // SAFETY: the lent buffer holds `frames` whole blocks of the format asked for, and
        // is read only before `ReleaseBuffer`.
        unsafe {
            self.capture
                .GetBuffer(
                    &raw mut data,
                    &raw mut frames,
                    &raw mut flags,
                    None,
                    Some(&raw mut tick),
                )
                .map_err(|_| Failure::StreamFailed)?;
            let length = frames as usize * BLOCK_ALIGN;
            let silent = flags & (AUDCLNT_BUFFERFLAGS_SILENT.0 as u32) != 0;
            let pcm = if silent || data.is_null() {
                vec![0; length]
            } else {
                std::slice::from_raw_parts(data, length).to_vec()
            };
            self.capture
                .ReleaseBuffer(frames)
                .map_err(|_| Failure::StreamFailed)?;
            Ok((pcm, frames, flags, tick))
        }
    }
}

/// Activates, initialises and starts a client for `pid`, then releases it: a probe.
///
/// # Safety
///
/// COM must be initialised on the calling thread.
pub(super) unsafe fn initialize_for_probe(pid: u32) -> Result<(), Failure> {
    // SAFETY: as the caller promised; the event outlives the client.
    unsafe {
        let client = activate(pid)?;
        let ready =
            Owned(CreateEventW(None, false, false, None).map_err(|_| Failure::ActivationFailed)?);
        let capture = initialize(&client, &ready)?;
        let _ = client.Stop();
        drop(capture);
        drop(client);
        Ok(())
    }
}

/// Sets up the shared, event-driven loopback stream in the one format, and starts it.
unsafe fn initialize(client: &IAudioClient, ready: &Owned) -> Result<IAudioCaptureClient, Failure> {
    let format = capture_format();
    let flags = AUDCLNT_STREAMFLAGS_LOOPBACK
        | AUDCLNT_STREAMFLAGS_EVENTCALLBACK
        | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM;
    // SAFETY: `format` outlives the call; the event stays open as long as the client.
    unsafe {
        client
            .Initialize(
                AUDCLNT_SHAREMODE_SHARED,
                flags,
                BUFFER_HNS,
                0,
                &raw const format,
                None,
            )
            .map_err(|error| failure_of(&error, Failure::ActivationFailed))?;
        client
            .SetEventHandle(ready.0)
            .map_err(|_| Failure::ActivationFailed)?;
        let capture: IAudioCaptureClient =
            client.GetService().map_err(|_| Failure::ActivationFailed)?;
        client
            .Start()
            .map_err(|error| failure_of(&error, Failure::ActivationFailed))?;
        Ok(capture)
    }
}

fn packet_flags(windows_flags: u32, silent: bool) -> u32 {
    let mut flags = if silent { FLAG_SILENT } else { 0 };
    if windows_flags & (AUDCLNT_BUFFERFLAGS_DATA_DISCONTINUITY.0 as u32) != 0 {
        flags |= FLAG_DISCONTINUITY;
    }
    flags
}

impl Capture for Loopback {
    fn next(&mut self, timeout: Duration) -> Result<Option<Packet>, Failure> {
        if let Some(packet) = self.read()? {
            return Ok(Some(packet));
        }
        let mut handles = vec![self.ready.0];
        handles.extend(self.process.as_ref().map(|process| process.0));
        let millis = u32::try_from(timeout.as_millis()).unwrap_or(u32::MAX);
        // SAFETY: both handles stay open for the wait.
        let woke = unsafe { WaitForMultipleObjects(&handles, false, millis) };
        match woke {
            WAIT_TIMEOUT => Ok(None),
            event if event == WAIT_OBJECT_0 => self.read(),
            event if event.0 == WAIT_OBJECT_0.0 + 1 => Err(Failure::TargetExited),
            _ => Err(Failure::StreamFailed),
        }
    }
}

impl Drop for Loopback {
    fn drop(&mut self) {
        // SAFETY: stopping a started client; failure leaves nothing to clean up.
        unsafe {
            let _ = self.client.Stop();
        }
    }
}

fn capture_format() -> WAVEFORMATEX {
    let block = u16::try_from(BLOCK_ALIGN).expect("4 bytes");
    WAVEFORMATEX {
        wFormatTag: u16::try_from(WAVE_FORMAT_PCM).expect("format tag 1"),
        nChannels: CHANNELS,
        nSamplesPerSec: SAMPLE_RATE,
        nAvgBytesPerSec: SAMPLE_RATE * u32::from(block),
        nBlockAlign: block,
        wBitsPerSample: 16,
        cbSize: 0,
    }
}

/// What to activate: process loopback of `pid` and its children.
pub(super) fn loopback_params(pid: u32) -> AUDIOCLIENT_ACTIVATION_PARAMS {
    AUDIOCLIENT_ACTIVATION_PARAMS {
        ActivationType: AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK,
        Anonymous: AUDIOCLIENT_ACTIVATION_PARAMS_0 {
            ProcessLoopbackParams: AUDIOCLIENT_PROCESS_LOOPBACK_PARAMS {
                TargetProcessId: pid,
                ProcessLoopbackMode: PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE,
            },
        },
    }
}

/// `params` as the blob `ActivateAudioInterfaceAsync` takes. Never cleared: the blob
/// points at `params`, which the caller owns, not at COM memory.
pub(super) fn blob_variant(params: &AUDIOCLIENT_ACTIVATION_PARAMS) -> PROPVARIANT {
    let blob = BLOB {
        cbSize: u32::try_from(size_of::<AUDIOCLIENT_ACTIVATION_PARAMS>()).expect("a small struct"),
        pBlobData: std::ptr::from_ref(params).cast::<u8>().cast_mut(),
    };
    PROPVARIANT {
        Anonymous: PROPVARIANT_0 {
            Anonymous: ManuallyDrop::new(PROPVARIANT_0_0 {
                vt: VT_BLOB,
                wReserved1: 0,
                wReserved2: 0,
                wReserved3: 0,
                Anonymous: PROPVARIANT_0_0_0 { blob },
            }),
        },
    }
}

/// Activates an `IAudioClient` that hears `pid` and its children, waiting for Windows.
pub(super) unsafe fn activate(pid: u32) -> Result<IAudioClient, Failure> {
    let params = loopback_params(pid);
    let variant = blob_variant(&params);
    // SAFETY: the event outlives the wait, and `params` and `variant` the activation.
    unsafe {
        let done =
            Owned(CreateEventW(None, true, false, None).map_err(|_| Failure::ActivationFailed)?);
        let handler: IActivateAudioInterfaceCompletionHandler = Completion { done: done.0 }.into();
        let operation = ActivateAudioInterfaceAsync(
            VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK,
            &IAudioClient::IID,
            Some(&raw const variant),
            &handler,
        )
        .map_err(|error| failure_of(&error, Failure::ActivationFailed))?;
        if WaitForSingleObject(done.0, ACTIVATION_TIMEOUT_MS) != WAIT_OBJECT_0 {
            // Windows may still call the handler; its event must stay open until then,
            // and the helper exits at once.
            std::mem::forget(done);
            return Err(Failure::ActivationFailed);
        }
        activated(&operation)
    }
}

/// The client an activation finished with, or why it failed.
unsafe fn activated(
    operation: &IActivateAudioInterfaceAsyncOperation,
) -> Result<IAudioClient, Failure> {
    let mut result = HRESULT(0);
    let mut interface: Option<IUnknown> = None;
    // SAFETY: both out-pointers are valid locals.
    unsafe { operation.GetActivateResult(&raw mut result, &raw mut interface) }
        .map_err(|error| failure_of(&error, Failure::ActivationFailed))?;
    result
        .ok()
        .map_err(|error| failure_of(&error, Failure::ActivationFailed))?;
    interface
        .ok_or(Failure::ActivationFailed)?
        .cast()
        .map_err(|_| Failure::ActivationFailed)
}

/// Tells `activate` that Windows finished, on whichever thread Windows calls it from.
// The code `implement` generates trips two pedantic lints; it is the windows crate's.
#[allow(clippy::ref_as_ptr, clippy::inline_always)]
mod completion {
    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::Media::Audio::{
        IActivateAudioInterfaceAsyncOperation, IActivateAudioInterfaceCompletionHandler,
        IActivateAudioInterfaceCompletionHandler_Impl,
    };
    use windows::Win32::System::Threading::SetEvent;
    use windows::core::{Ref, implement};

    // `implement` makes it agile (`IAgileObject`), as the activation requires.
    #[implement(IActivateAudioInterfaceCompletionHandler)]
    pub(super) struct Completion {
        pub(super) done: HANDLE,
    }

    impl IActivateAudioInterfaceCompletionHandler_Impl for Completion_Impl {
        fn ActivateCompleted(
            &self,
            _operation: Ref<IActivateAudioInterfaceAsyncOperation>,
        ) -> windows::core::Result<()> {
            // SAFETY: `activate` keeps the event open until this has run or the wait gave up.
            unsafe { SetEvent(self.done) }
        }
    }
}
