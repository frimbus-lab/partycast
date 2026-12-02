//! What `ActivateAudioInterfaceAsync` is given for process loopback: the parameters, and
//! a `PROPVARIANT` of type `VT_BLOB` that points at them.
//!
//! The windows crate gives `PROPVARIANT` a `Drop` that calls `PropVariantClear`
//! (windows 0.62.2, `src/extensions/Win32/System/StructuredStorage.rs`), and clearing a
//! `VT_BLOB` `CoTaskMemFree`s its data. This blob points at memory Rust owns, not COM,
//! so the variant must never be cleared: it is held in `ManuallyDrop`, inside the one
//! struct that also owns the parameters, so no caller can drop it by mistake or keep
//! the pointer past them. Borrowing, rather than copying into `CoTaskMemAlloc`ed memory
//! that the crate's `Drop` would then free, keeps a COM allocation and its failure out
//! of the path. Dropping it once made every activation corrupt the heap (0xC0000374).

use std::mem::ManuallyDrop;

use windows::Win32::Media::Audio::{
    AUDIOCLIENT_ACTIVATION_PARAMS, AUDIOCLIENT_ACTIVATION_PARAMS_0,
    AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK, AUDIOCLIENT_PROCESS_LOOPBACK_PARAMS,
    PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE,
};
use windows::Win32::System::Com::BLOB;
use windows::Win32::System::Com::StructuredStorage::{
    PROPVARIANT, PROPVARIANT_0, PROPVARIANT_0_0, PROPVARIANT_0_0_0,
};
use windows::Win32::System::Variant::VT_BLOB;

/// The activation parameters for one process tree, and the blob variant that points at
/// them. The parameters are boxed so the pointer survives moving this struct.
pub struct ActivationBlob {
    params: Box<AUDIOCLIENT_ACTIVATION_PARAMS>,
    /// Never dropped: see the module's documentation.
    variant: ManuallyDrop<PROPVARIANT>,
}

impl std::fmt::Debug for ActivationBlob {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ActivationBlob").finish_non_exhaustive()
    }
}

impl ActivationBlob {
    /// Process loopback of `pid` and its children.
    pub fn for_process_tree(pid: u32) -> ActivationBlob {
        let params = Box::new(AUDIOCLIENT_ACTIVATION_PARAMS {
            ActivationType: AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK,
            Anonymous: AUDIOCLIENT_ACTIVATION_PARAMS_0 {
                ProcessLoopbackParams: AUDIOCLIENT_PROCESS_LOOPBACK_PARAMS {
                    TargetProcessId: pid,
                    ProcessLoopbackMode: PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE,
                },
            },
        });
        let blob = BLOB {
            cbSize: u32::try_from(size_of::<AUDIOCLIENT_ACTIVATION_PARAMS>())
                .expect("a small struct"),
            pBlobData: std::ptr::from_ref::<AUDIOCLIENT_ACTIVATION_PARAMS>(&params)
                .cast::<u8>()
                .cast_mut(),
        };
        let variant = ManuallyDrop::new(PROPVARIANT {
            Anonymous: PROPVARIANT_0 {
                Anonymous: ManuallyDrop::new(PROPVARIANT_0_0 {
                    vt: VT_BLOB,
                    wReserved1: 0,
                    wReserved2: 0,
                    wReserved3: 0,
                    Anonymous: PROPVARIANT_0_0_0 { blob },
                }),
            },
        });
        ActivationBlob { params, variant }
    }

    /// The variant to pass, valid while `self` lives.
    pub fn as_ptr(&self) -> *const PROPVARIANT {
        std::ptr::from_ref::<PROPVARIANT>(&self.variant)
    }

    /// Whether the variant is a blob of the parameters' size that points at them.
    pub fn is_consistent(&self) -> bool {
        // SAFETY: `for_process_tree` wrote the `VT_BLOB` arm, and nothing changes it.
        let (vt, blob) = unsafe {
            let inner = &self.variant.Anonymous.Anonymous;
            (inner.vt, inner.Anonymous.blob)
        };
        vt == VT_BLOB
            && blob.pBlobData.cast_const() == std::ptr::from_ref(&*self.params).cast::<u8>()
            && blob.cbSize as usize == size_of::<AUDIOCLIENT_ACTIVATION_PARAMS>()
            && size_of::<AUDIOCLIENT_ACTIVATION_PARAMS>() == 12
    }
}
