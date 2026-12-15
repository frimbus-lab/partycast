#!/usr/bin/env bash
# Prepares an Ubuntu 24.04 CI runner to build the LiveKit Rust SDK, which the
# client preview's media crate links (apps/client/crates/media).
#
# webrtc-sys compiles against the libc++ inside LiveKit's prebuilt libwebrtc,
# which needs clang 21 or later; Ubuntu 24.04 has clang 18, so clang 21 comes
# from LLVM's own signed apt repository. The SDK's desktop capturer needs the
# GLib and X11 headers, and its VA-API encoder (AMD and Intel graphics) the
# libva headers. With --nvidia it also installs cuda.h, the one CUDA header
# webrtc-sys needs to build its NVENC encoder and NVDEC decoder (it loads the
# driver's libraries at run time); without it a Linux build encodes on the
# processor even on an NVIDIA card. Writes CC, CXX and, with --nvidia,
# CUDA_HOME to $GITHUB_ENV.
set -euo pipefail

llvm_version=21
cuda_package=cuda-driver-dev-12-9
cuda_home=/usr/local/cuda-12.9

nvidia=false
for argument in "$@"; do
  case "${argument}" in
    --nvidia) nvidia=true ;;
    *) echo "usage: $0 [--nvidia]" >&2; exit 2 ;;
  esac
done

codename=$(. /etc/os-release && echo "${VERSION_CODENAME}")
curl --fail --silent --show-error --location https://apt.llvm.org/llvm-snapshot.gpg.key \
  | sudo gpg --dearmor --yes -o /usr/share/keyrings/llvm.gpg
echo "deb [signed-by=/usr/share/keyrings/llvm.gpg] https://apt.llvm.org/${codename}/ llvm-toolchain-${codename}-${llvm_version} main" \
  | sudo tee /etc/apt/sources.list.d/llvm.list >/dev/null

if [ "${nvidia}" = true ]; then
  keyring=$(mktemp)
  curl --fail --silent --show-error --location -o "${keyring}" \
    "https://developer.download.nvidia.com/compute/cuda/repos/ubuntu2404/x86_64/cuda-keyring_1.1-1_all.deb"
  sudo dpkg -i "${keyring}"
  rm -f "${keyring}"
fi

sudo apt-get update
packages=(
  "clang-${llvm_version}"
  libglib2.0-dev libx11-dev libxext-dev libxfixes-dev libxdamage-dev libxrandr-dev
  libxcomposite-dev libdrm-dev libgbm-dev libva-dev
)
if [ "${nvidia}" = true ]; then
  packages+=("${cuda_package}")
fi
sudo apt-get install -y --no-install-recommends "${packages[@]}"

if [ -n "${GITHUB_ENV:-}" ]; then
  {
    echo "CC=clang-${llvm_version}"
    echo "CXX=clang++-${llvm_version}"
    if [ "${nvidia}" = true ]; then
      echo "CUDA_HOME=${cuda_home}"
    fi
  } >> "${GITHUB_ENV}"
fi
