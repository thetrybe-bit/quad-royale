#include "audio.hpp"

#include <windows.h>
#include <mmsystem.h>

#include <algorithm>
#include <array>
#include <cmath>
#include <random>

namespace qr {
namespace {

constexpr int kSampleRate = 44100;
constexpr int kChunkFrames = 1024;
constexpr int kNumBuffers = 4;
constexpr float kTwoPi = 6.28318530718f;

float whiteNoise(uint32_t& state) {
  state = state * 1664525u + 1013904223u;
  return (static_cast<float>((state >> 8) & 0xFFFFu) / 32768.0f) - 1.0f;
}

std::vector<float> synthSweep(
    float durationSec,
    float fStart,
    float fEnd,
    float noiseMix,
    float gain,
    float decay) {
  size_t count = static_cast<size_t>(durationSec * kSampleRate);
  std::vector<float> buf(count, 0.0f);
  float phase = 0.0f;
  uint32_t rng = 0x13579BDFu;
  for (size_t i = 0; i < count; ++i) {
    float t = static_cast<float>(i) / static_cast<float>(kSampleRate);
    float u = t / std::max(0.001f, durationSec);
    float freq = fStart + (fEnd - fStart) * u;
    phase += kTwoPi * freq / static_cast<float>(kSampleRate);
    float env = std::exp(-u * decay) * std::min(1.0f, t / 0.004f);
    float tone = std::sin(phase);
    float n = whiteNoise(rng);
    buf[i] = ((1.0f - noiseMix) * tone + noiseMix * n) * env * gain;
  }
  return buf;
}

std::vector<float> synthArpeggio(const std::vector<float>& freqs, float stepSec, float noteLenSec, float gain) {
  float totalSec = static_cast<float>(freqs.size()) * stepSec + noteLenSec;
  size_t count = static_cast<size_t>(totalSec * kSampleRate);
  std::vector<float> buf(count, 0.0f);
  for (size_t idx = 0; idx < freqs.size(); ++idx) {
    float startSec = static_cast<float>(idx) * stepSec;
    size_t startIdx = static_cast<size_t>(startSec * kSampleRate);
    size_t len = static_cast<size_t>(noteLenSec * kSampleRate);
    float f = freqs[idx];
    for (size_t i = 0; i < len && startIdx + i < count; ++i) {
      float t = static_cast<float>(i) / static_cast<float>(kSampleRate);
      float u = t / noteLenSec;
      float env = std::exp(-u * 4.5f) * std::min(1.0f, t / 0.006f);
      float s = std::sin(kTwoPi * f * t) * 0.7f + std::sin(kTwoPi * f * 2.0f * t) * 0.25f;
      buf[startIdx + i] += s * env * gain;
    }
  }
  return buf;
}

}  // namespace

AudioEngine::~AudioEngine() { shutdown(); }

void AudioEngine::buildPresets() {
  presets_.resize(9);
  presets_[static_cast<size_t>(SfxId::UiClick)] = synthSweep(0.045f, 880.0f, 1180.0f, 0.05f, 0.22f, 6.0f);
  presets_[static_cast<size_t>(SfxId::Deploy)] = synthArpeggio({260.0f, 392.0f, 523.25f}, 0.04f, 0.14f, 0.28f);
  presets_[static_cast<size_t>(SfxId::Hit)] = synthSweep(0.08f, 220.0f, 75.0f, 0.45f, 0.30f, 7.0f);
  presets_[static_cast<size_t>(SfxId::Emp)] = synthSweep(0.32f, 1400.0f, 140.0f, 0.25f, 0.36f, 3.8f);
  presets_[static_cast<size_t>(SfxId::TowerFire)] = synthSweep(0.16f, 180.0f, 48.0f, 0.55f, 0.38f, 5.2f);
  presets_[static_cast<size_t>(SfxId::SpikePop)] = synthSweep(0.12f, 1600.0f, 620.0f, 0.35f, 0.30f, 6.5f);
  presets_[static_cast<size_t>(SfxId::Crown)] = synthArpeggio({523.25f, 659.25f, 783.99f, 1046.5f}, 0.065f, 0.28f, 0.32f);
  presets_[static_cast<size_t>(SfxId::Win)] = synthArpeggio({523.25f, 659.25f, 783.99f, 1046.5f, 1318.5f}, 0.08f, 0.38f, 0.32f);
  presets_[static_cast<size_t>(SfxId::Lose)] = synthArpeggio({392.0f, 349.23f, 311.13f, 261.63f}, 0.11f, 0.36f, 0.30f);
}

bool AudioEngine::init(const std::filesystem::path& assetsDir, bool headless) {
  assetsDir_ = assetsDir;
  buildPresets();
  if (headless) {
    initialized_.store(true);
    return true;
  }

  WAVEFORMATEX wfx = {};
  wfx.wFormatTag = WAVE_FORMAT_PCM;
  wfx.nChannels = 1;
  wfx.nSamplesPerSec = kSampleRate;
  wfx.wBitsPerSample = 16;
  wfx.nBlockAlign = wfx.nChannels * (wfx.wBitsPerSample / 8);
  wfx.nAvgBytesPerSec = wfx.nSamplesPerSec * wfx.nBlockAlign;

  HWAVEOUT hwo = nullptr;
  MMRESULT mr = waveOutOpen(&hwo, WAVE_MAPPER, &wfx, 0, 0, CALLBACK_NULL);
  if (mr == MMSYSERR_NOERROR && hwo != nullptr) {
    hWaveOut_ = hwo;
    running_.store(true);
    mixerThread_ = std::thread([this]() { mixerLoop(); });
  } else {
    running_.store(true);  // Still allow MCI thread or silent fallback cleanly
  }

  mciThread_ = std::thread([this]() { mciLoop(); });
  initialized_.store(true);
  return true;
}

void AudioEngine::shutdown() {
  if (!initialized_.exchange(false)) return;
  running_.store(false);
  {
    std::lock_guard<std::mutex> lock(mciMutex_);
    desiredBgm_ = BgmMode::None;
    mciDirty_ = true;
  }
  mciCv_.notify_all();
  if (mciThread_.joinable()) mciThread_.join();
  if (mixerThread_.joinable()) mixerThread_.join();

  if (hWaveOut_) {
    HWAVEOUT hwo = static_cast<HWAVEOUT>(hWaveOut_);
    waveOutReset(hwo);
    waveOutClose(hwo);
    hWaveOut_ = nullptr;
  }
}

void AudioEngine::playSfx(SfxId id) {
  if (!initialized_.load() || muted_.load() || !hWaveOut_) return;
  size_t idx = static_cast<size_t>(id);
  if (idx >= presets_.size()) return;
  std::lock_guard<std::mutex> lock(voiceMutex_);
  if (activeVoices_.size() >= 16) activeVoices_.erase(activeVoices_.begin());
  activeVoices_.push_back(Voice{presets_[idx], 0, 1.0f});
}

void AudioEngine::setBgm(BgmMode mode) {
  if (!initialized_.load()) return;
  {
    std::lock_guard<std::mutex> lock(mciMutex_);
    if (desiredBgm_ == mode) return;
    desiredBgm_ = mode;
    mciDirty_ = true;
  }
  mciCv_.notify_one();
}

void AudioEngine::setMuted(bool muted) {
  bool prev = muted_.exchange(muted);
  if (prev == muted) return;
  if (muted) {
    std::lock_guard<std::mutex> lock(voiceMutex_);
    activeVoices_.clear();
  }
  {
    std::lock_guard<std::mutex> lock(mciMutex_);
    mciDirty_ = true;
  }
  mciCv_.notify_one();
}

void AudioEngine::mixerLoop() {
  HWAVEOUT hwo = static_cast<HWAVEOUT>(hWaveOut_);
  if (!hwo) return;

  std::array<std::vector<int16_t>, kNumBuffers> buffers;
  std::array<WAVEHDR, kNumBuffers> headers = {};
  for (int i = 0; i < kNumBuffers; ++i) {
    buffers[static_cast<size_t>(i)].assign(kChunkFrames, 0);
    headers[static_cast<size_t>(i)].lpData = reinterpret_cast<LPSTR>(buffers[static_cast<size_t>(i)].data());
    headers[static_cast<size_t>(i)].dwBufferLength = static_cast<DWORD>(kChunkFrames * sizeof(int16_t));
    waveOutPrepareHeader(hwo, &headers[static_cast<size_t>(i)], sizeof(WAVEHDR));
    headers[static_cast<size_t>(i)].dwFlags |= WHDR_DONE;
  }

  std::vector<float> mixBuf(kChunkFrames, 0.0f);

  while (running_.load()) {
    bool queuedAny = false;
    for (int i = 0; i < kNumBuffers; ++i) {
      auto& hdr = headers[static_cast<size_t>(i)];
      if ((hdr.dwFlags & WHDR_DONE) == 0) continue;

      std::fill(mixBuf.begin(), mixBuf.end(), 0.0f);
      if (!muted_.load()) {
        std::lock_guard<std::mutex> lock(voiceMutex_);
        for (size_t v = 0; v < activeVoices_.size();) {
          auto& voice = activeVoices_[v];
          size_t remain = voice.samples.size() - voice.cursor;
          size_t toMix = std::min(remain, static_cast<size_t>(kChunkFrames));
          for (size_t s = 0; s < toMix; ++s) {
            mixBuf[s] += voice.samples[voice.cursor + s] * voice.gain;
          }
          voice.cursor += toMix;
          if (voice.cursor >= voice.samples.size()) {
            activeVoices_.erase(activeVoices_.begin() + static_cast<ptrdiff_t>(v));
          } else {
            ++v;
          }
        }
      }

      auto& dst = buffers[static_cast<size_t>(i)];
      for (size_t s = 0; s < kChunkFrames; ++s) {
        float clamped = std::clamp(mixBuf[s], -0.95f, 0.95f);
        dst[s] = static_cast<int16_t>(clamped * 32767.0f);
      }

      hdr.dwFlags &= ~WHDR_DONE;
      waveOutWrite(hwo, &hdr, sizeof(WAVEHDR));
      queuedAny = true;
    }
    if (!queuedAny) {
      Sleep(8);
    }
  }

  waveOutReset(hwo);
  for (int i = 0; i < kNumBuffers; ++i) {
    waveOutUnprepareHeader(hwo, &headers[static_cast<size_t>(i)], sizeof(WAVEHDR));
  }
}

void AudioEngine::mciLoop() {
  BgmMode currentLoaded = BgmMode::None;
  bool isOpen = false;

  auto closeBgm = [&]() {
    if (isOpen) {
      mciSendStringW(L"stop qr_bgm", nullptr, 0, nullptr);
      mciSendStringW(L"close qr_bgm", nullptr, 0, nullptr);
      isOpen = false;
      currentLoaded = BgmMode::None;
    }
  };

  while (running_.load()) {
    BgmMode target = BgmMode::None;
    bool isMutedNow = false;
    {
      std::unique_lock<std::mutex> lock(mciMutex_);
      mciCv_.wait(lock, [this]() { return !running_.load() || mciDirty_; });
      if (!running_.load()) break;
      mciDirty_ = false;
      target = desiredBgm_;
      isMutedNow = muted_.load();
    }

    if (isMutedNow || target == BgmMode::None) {
      if (isOpen) {
        mciSendStringW(L"pause qr_bgm", nullptr, 0, nullptr);
      }
      if (target == BgmMode::None) {
        closeBgm();
      }
      continue;
    }

    if (currentLoaded != target || !isOpen) {
      closeBgm();
      std::filesystem::path mp3 =
          assetsDir_ / "audio" / "bgm" / (target == BgmMode::Battle ? "battle.mp3" : "lobby.mp3");
      std::error_code ec;
      if (std::filesystem::is_regular_file(mp3, ec)) {
        std::wstring cmd = L"open \"" + mp3.wstring() + L"\" type mpegvideo alias qr_bgm";
        if (mciSendStringW(cmd.c_str(), nullptr, 0, nullptr) == 0) {
          isOpen = true;
          currentLoaded = target;
          mciSendStringW(L"setaudio qr_bgm volume to 260", nullptr, 0, nullptr);
          mciSendStringW(L"play qr_bgm repeat", nullptr, 0, nullptr);
        }
      }
    } else if (isOpen) {
      mciSendStringW(L"setaudio qr_bgm volume to 260", nullptr, 0, nullptr);
      mciSendStringW(L"resume qr_bgm", nullptr, 0, nullptr);
    }
  }

  closeBgm();
}

}  // namespace qr
