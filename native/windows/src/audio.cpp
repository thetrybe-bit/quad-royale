#include "audio.hpp"

#include <windows.h>
#include <mmsystem.h>
#include <mfapi.h>
#include <mfidl.h>
#include <mfreadwrite.h>
#include <wrl/client.h>

#include <algorithm>
#include <array>
#include <cmath>
#include <cstring>

using Microsoft::WRL::ComPtr;

namespace qr {
namespace {

constexpr int kSampleRate = 44100;
constexpr int kChunkFrames = 1024;
constexpr int kNumBuffers = 4;
constexpr float kPi = 3.14159265359f;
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

std::vector<float> stereoInt16ToMonoFloatResampled(
    const std::vector<int16_t>& stereoPcm,
    float speedRatio,
    float gain) {
  size_t srcFrames = stereoPcm.size() / 2;
  if (srcFrames == 0 || speedRatio <= 0.01f) return {};
  size_t dstFrames = static_cast<size_t>(static_cast<double>(srcFrames) / static_cast<double>(speedRatio));
  std::vector<float> out(dstFrames, 0.0f);
  for (size_t i = 0; i < dstFrames; ++i) {
    double pos = static_cast<double>(i) * static_cast<double>(speedRatio);
    size_t i0 = static_cast<size_t>(pos);
    size_t i1 = std::min(srcFrames - 1, i0 + 1);
    float frac = static_cast<float>(pos - static_cast<double>(i0));
    float m0 = 0.5f * (static_cast<float>(stereoPcm[i0 * 2]) + static_cast<float>(stereoPcm[i0 * 2 + 1])) / 32768.0f;
    float m1 = 0.5f * (static_cast<float>(stereoPcm[i1 * 2]) + static_cast<float>(stereoPcm[i1 * 2 + 1])) / 32768.0f;
    out[i] = (m0 + (m1 - m0) * frac) * gain;
  }
  return out;
}

}  // namespace

AudioEngine::~AudioEngine() { shutdown(); }

void AudioEngine::buildSynthPresets() {
  sfxBuffers_.resize(static_cast<size_t>(SfxId::Count));
  auto set = [&](SfxId id, std::vector<float> buf) {
    sfxBuffers_[static_cast<size_t>(id)] = std::make_shared<const std::vector<float>>(std::move(buf));
  };
  set(SfxId::UiClick, synthSweep(0.045f, 880.0f, 1180.0f, 0.05f, 0.22f, 6.0f));
  set(SfxId::Deploy, synthArpeggio({260.0f, 392.0f, 523.25f}, 0.04f, 0.14f, 0.28f));
  set(SfxId::Hit, synthSweep(0.08f, 220.0f, 75.0f, 0.45f, 0.30f, 7.0f));
  set(SfxId::Emp, synthSweep(0.32f, 1400.0f, 140.0f, 0.25f, 0.36f, 3.8f));
  set(SfxId::TowerFire, synthSweep(0.16f, 180.0f, 48.0f, 0.55f, 0.38f, 5.2f));
  set(SfxId::KingFire, synthSweep(0.20f, 135.0f, 36.0f, 0.55f, 0.44f, 4.6f));
  set(SfxId::SpikePop, synthSweep(0.12f, 1600.0f, 620.0f, 0.35f, 0.30f, 6.5f));
  set(SfxId::Crown, synthArpeggio({523.25f, 659.25f, 783.99f, 1046.5f}, 0.065f, 0.28f, 0.32f));
  set(SfxId::Win, synthArpeggio({523.25f, 659.25f, 783.99f, 1046.5f, 1318.5f}, 0.08f, 0.38f, 0.32f));
  set(SfxId::Lose, synthArpeggio({392.0f, 349.23f, 311.13f, 261.63f}, 0.11f, 0.36f, 0.30f));
  set(SfxId::CountdownTick, synthSweep(0.065f, 1046.5f, 880.0f, 0.04f, 0.26f, 9.0f));
}

bool AudioEngine::decodeMp3File(
    const std::filesystem::path& path,
    std::vector<int16_t>& outStereoPcm,
    size_t maxFrames) const {
  if (!mfReady_.load()) return false;
  std::error_code ec;
  if (!std::filesystem::is_regular_file(path, ec)) return false;

  ComPtr<IMFSourceReader> reader;
  if (FAILED(MFCreateSourceReaderFromURL(path.wstring().c_str(), nullptr, &reader)) || !reader) {
    return false;
  }

  reader->SetStreamSelection(static_cast<DWORD>(MF_SOURCE_READER_ALL_STREAMS), FALSE);
  reader->SetStreamSelection(static_cast<DWORD>(MF_SOURCE_READER_FIRST_AUDIO_STREAM), TRUE);

  ComPtr<IMFMediaType> partialType;
  if (FAILED(MFCreateMediaType(&partialType))) return false;
  partialType->SetGUID(MF_MT_MAJOR_TYPE, MFMediaType_Audio);
  partialType->SetGUID(MF_MT_SUBTYPE, MFAudioFormat_PCM);
  partialType->SetUINT32(MF_MT_AUDIO_BITS_PER_SAMPLE, 16);
  if (FAILED(reader->SetCurrentMediaType(static_cast<DWORD>(MF_SOURCE_READER_FIRST_AUDIO_STREAM), nullptr, partialType.Get()))) {
    return false;
  }

  ComPtr<IMFMediaType> actualType;
  if (FAILED(reader->GetCurrentMediaType(static_cast<DWORD>(MF_SOURCE_READER_FIRST_AUDIO_STREAM), &actualType))) {
    return false;
  }
  UINT32 srcChannels = 2;
  UINT32 srcRate = kSampleRate;
  UINT32 srcBits = 16;
  actualType->GetUINT32(MF_MT_AUDIO_NUM_CHANNELS, &srcChannels);
  actualType->GetUINT32(MF_MT_AUDIO_SAMPLES_PER_SECOND, &srcRate);
  actualType->GetUINT32(MF_MT_AUDIO_BITS_PER_SAMPLE, &srcBits);
  if (srcChannels == 0 || srcRate == 0 || srcBits != 16) return false;

  std::vector<int16_t> raw;
  raw.reserve(srcRate * srcChannels * 4);
  const size_t maxSrcFrames = static_cast<size_t>(
      static_cast<double>(maxFrames) * (static_cast<double>(srcRate) / static_cast<double>(kSampleRate)));

  while (true) {
    DWORD flags = 0;
    ComPtr<IMFSample> sample;
    HRESULT hr = reader->ReadSample(
        static_cast<DWORD>(MF_SOURCE_READER_FIRST_AUDIO_STREAM), 0, nullptr, &flags, nullptr, &sample);
    if (FAILED(hr) || (flags & MF_SOURCE_READERF_ENDOFSTREAM)) break;
    if (!sample) continue;

    ComPtr<IMFMediaBuffer> buf;
    if (FAILED(sample->ConvertToContiguousBuffer(&buf)) || !buf) continue;
    BYTE* data = nullptr;
    DWORD curLen = 0;
    if (SUCCEEDED(buf->Lock(&data, nullptr, &curLen)) && data && curLen >= 2) {
      size_t sampleCount = curLen / sizeof(int16_t);
      size_t oldSz = raw.size();
      raw.resize(oldSz + sampleCount);
      std::memcpy(raw.data() + oldSz, data, sampleCount * sizeof(int16_t));
      buf->Unlock();
    }
    if (raw.size() / srcChannels >= maxSrcFrames) break;
  }

  size_t srcFrames = raw.size() / srcChannels;
  if (srcFrames == 0) return false;

  // Convert & linearly resample to canonical 44.1kHz stereo int16
  if (srcRate == kSampleRate && srcChannels == 2) {
    outStereoPcm = std::move(raw);
    return true;
  }

  size_t dstFrames = std::min(
      maxFrames,
      static_cast<size_t>(static_cast<double>(srcFrames) * (static_cast<double>(kSampleRate) / static_cast<double>(srcRate))));
  outStereoPcm.resize(dstFrames * 2);
  double ratio = static_cast<double>(srcRate) / static_cast<double>(kSampleRate);
  for (size_t i = 0; i < dstFrames; ++i) {
    double p = static_cast<double>(i) * ratio;
    size_t i0 = std::min(srcFrames - 1, static_cast<size_t>(p));
    size_t i1 = std::min(srcFrames - 1, i0 + 1);
    float f = static_cast<float>(p - static_cast<double>(i0));

    auto sampleLR = [&](size_t frameIdx, float& l, float& r) {
      if (srcChannels == 1) {
        l = r = static_cast<float>(raw[frameIdx]);
      } else {
        l = static_cast<float>(raw[frameIdx * srcChannels + 0]);
        r = static_cast<float>(raw[frameIdx * srcChannels + 1]);
      }
    };
    float l0 = 0, r0 = 0, l1 = 0, r1 = 0;
    sampleLR(i0, l0, r0);
    sampleLR(i1, l1, r1);
    outStereoPcm[i * 2 + 0] = static_cast<int16_t>(std::clamp(l0 + (l1 - l0) * f, -32768.0f, 32767.0f));
    outStereoPcm[i * 2 + 1] = static_cast<int16_t>(std::clamp(r0 + (r1 - r0) * f, -32768.0f, 32767.0f));
  }
  return true;
}

void AudioEngine::decodeAssetsAsync() {
  CoInitializeEx(nullptr, COINIT_MULTITHREADED);

  // 1. Decode lightweight tower SFX MP3s first (<15ms)
  {
    std::vector<int16_t> pcm;
    if (running_.load() && decodeMp3File(assetsDir_ / "audio" / "sfx" / "towers" / "princess_fire.mp3", pcm, 44100u * 4u)) {
      auto pf = std::make_shared<const std::vector<float>>(stereoInt16ToMonoFloatResampled(pcm, 1.04f, 0.62f));
      auto kf = std::make_shared<const std::vector<float>>(stereoInt16ToMonoFloatResampled(pcm, 0.817f, 0.76f));
      std::lock_guard<std::mutex> lock(assetMutex_);
      sfxBuffers_[static_cast<size_t>(SfxId::TowerFire)] = std::move(pf);
      sfxBuffers_[static_cast<size_t>(SfxId::KingFire)] = std::move(kf);
      ++decodedMp3Count_;
    }
    pcm.clear();
    if (running_.load() && decodeMp3File(assetsDir_ / "audio" / "sfx" / "towers" / "princess_hit.mp3", pcm, 44100u * 4u)) {
      auto ph = std::make_shared<const std::vector<float>>(stereoInt16ToMonoFloatResampled(pcm, 1.0f, 0.50f));
      std::lock_guard<std::mutex> lock(assetMutex_);
      sfxBuffers_[static_cast<size_t>(SfxId::Hit)] = std::move(ph);
      ++decodedMp3Count_;
    }
  }

  // 2. Decode BGM MP3s smoothly in background (Lobby, Battle, optional Overtime)
  auto loadBgm = [&](const char* relName, float gain, std::shared_ptr<const BgmTrack>& dst) {
    if (!running_.load()) return;
    std::vector<int16_t> pcm;
    if (decodeMp3File(assetsDir_ / "audio" / "bgm" / relName, pcm)) {
      auto track = std::make_shared<BgmTrack>();
      track->stereoPcm = std::move(pcm);
      track->baseGain = gain;
      std::lock_guard<std::mutex> lock(assetMutex_);
      dst = std::move(track);
      ++decodedMp3Count_;
    }
  };

  loadBgm("lobby.mp3", 0.34f, bgmLobby_);
  loadBgm("battle.mp3", 0.32f, bgmBattle_);
  loadBgm("overtime.mp3", 0.38f, bgmOvertime_);

  CoUninitialize();
}

bool AudioEngine::init(const std::filesystem::path& assetsDir, bool headless) {
  assetsDir_ = assetsDir;
  buildSynthPresets();

  if (SUCCEEDED(MFStartup(MF_VERSION, MFSTARTUP_NOSOCKET))) {
    mfStarted_ = true;
    mfReady_.store(true);
  }

  if (headless) {
    // Synchronously verify Media Foundation MP3 decode on tiny tower SFX (<20ms) for --smoke-test
    std::vector<int16_t> pcm;
    if (decodeMp3File(assetsDir_ / "audio" / "sfx" / "towers" / "princess_fire.mp3", pcm, 44100u * 2u)) {
      ++decodedMp3Count_;
    }
    if (decodeMp3File(assetsDir_ / "audio" / "sfx" / "towers" / "princess_hit.mp3", pcm, 44100u * 2u)) {
      ++decodedMp3Count_;
    }
    initialized_.store(true);
    return true;
  }

  WAVEFORMATEX wfx = {};
  wfx.wFormatTag = WAVE_FORMAT_PCM;
  wfx.nChannels = 2;  // Stereo for spatial panning + stereo MP3 BGM!
  wfx.nSamplesPerSec = kSampleRate;
  wfx.wBitsPerSample = 16;
  wfx.nBlockAlign = wfx.nChannels * (wfx.wBitsPerSample / 8);
  wfx.nAvgBytesPerSec = wfx.nSamplesPerSec * wfx.nBlockAlign;

  running_.store(true);
  HWAVEOUT hwo = nullptr;
  MMRESULT mr = waveOutOpen(&hwo, WAVE_MAPPER, &wfx, 0, 0, CALLBACK_NULL);
  if (mr == MMSYSERR_NOERROR && hwo != nullptr) {
    hWaveOut_ = hwo;
    mixerThread_ = std::thread([this]() { mixerLoop(); });
  }
  loaderThread_ = std::thread([this]() { decodeAssetsAsync(); });

  initialized_.store(true);
  return true;
}

void AudioEngine::shutdown() {
  if (!initialized_.exchange(false)) return;
  running_.store(false);
  if (loaderThread_.joinable()) loaderThread_.join();
  if (mixerThread_.joinable()) mixerThread_.join();

  if (hWaveOut_) {
    HWAVEOUT hwo = static_cast<HWAVEOUT>(hWaveOut_);
    waveOutReset(hwo);
    waveOutClose(hwo);
    hWaveOut_ = nullptr;
  }
  {
    std::lock_guard<std::mutex> lock(assetMutex_);
    bgmLobby_.reset();
    bgmBattle_.reset();
    bgmOvertime_.reset();
  }
  if (mfStarted_) {
    MFShutdown();
    mfStarted_ = false;
    mfReady_.store(false);
  }
}

void AudioEngine::playSfx(SfxId id, float pan) {
  if (!initialized_.load() || muted_.load() || !hWaveOut_) return;
  size_t idx = static_cast<size_t>(id);
  std::shared_ptr<const std::vector<float>> samples;
  {
    std::lock_guard<std::mutex> lock(assetMutex_);
    if (idx < sfxBuffers_.size()) samples = sfxBuffers_[idx];
  }
  if (!samples || samples->empty()) return;

  // Constant-power stereo pan law
  float p = std::clamp(pan, -1.0f, 1.0f);
  float angle = (p + 1.0f) * (kPi * 0.25f);
  float gainL = std::cos(angle) * 1.15f;
  float gainR = std::sin(angle) * 1.15f;

  std::lock_guard<std::mutex> lock(voiceMutex_);
  if (activeVoices_.size() >= 20) activeVoices_.erase(activeVoices_.begin());
  activeVoices_.push_back(SfxVoice{std::move(samples), 0, gainL, gainR});
}

void AudioEngine::playSfxAtWorldX(SfxId id, float worldX) {
  float pan = std::clamp(((worldX - 9.0f) / 9.0f) * 0.75f, -0.8f, 0.8f);
  playSfx(id, pan);
}

void AudioEngine::setBgm(BgmMode mode) {
  std::lock_guard<std::mutex> lock(voiceMutex_);
  desiredBgm_ = mode;
}

void AudioEngine::setMuted(bool muted) {
  bool prev = muted_.exchange(muted);
  if (prev == muted) return;
  if (muted) {
    std::lock_guard<std::mutex> lock(voiceMutex_);
    activeVoices_.clear();
  }
}

void AudioEngine::mixerLoop() {
  HWAVEOUT hwo = static_cast<HWAVEOUT>(hWaveOut_);
  if (!hwo) return;

  std::array<std::vector<int16_t>, kNumBuffers> buffers;
  std::array<WAVEHDR, kNumBuffers> headers = {};
  for (int i = 0; i < kNumBuffers; ++i) {
    buffers[static_cast<size_t>(i)].assign(kChunkFrames * 2, 0);
    headers[static_cast<size_t>(i)].lpData = reinterpret_cast<LPSTR>(buffers[static_cast<size_t>(i)].data());
    headers[static_cast<size_t>(i)].dwBufferLength = static_cast<DWORD>(kChunkFrames * 2 * sizeof(int16_t));
    waveOutPrepareHeader(hwo, &headers[static_cast<size_t>(i)], sizeof(WAVEHDR));
    headers[static_cast<size_t>(i)].dwFlags |= WHDR_DONE;
  }

  std::vector<float> mixL(kChunkFrames, 0.0f);
  std::vector<float> mixR(kChunkFrames, 0.0f);
  BgmDeck activeDeck;
  BgmDeck fadeOutDeck;
  float muteGain = muted_.load() ? 0.0f : 1.0f;

  auto resolveTrack = [&](BgmMode mode, float& outSpeed) -> std::shared_ptr<const BgmTrack> {
    outSpeed = 1.0f;
    std::lock_guard<std::mutex> lock(assetMutex_);
    if (mode == BgmMode::Lobby) return bgmLobby_;
    if (mode == BgmMode::Battle) return bgmBattle_;
    if (mode == BgmMode::Overtime) {
      if (bgmOvertime_) return bgmOvertime_;
      outSpeed = 1.07f;  // Exciting tempo lift if dedicated overtime.mp3 is absent
      return bgmBattle_;
    }
    return nullptr;
  };

  auto mixDeck = [&](BgmDeck& deck, float targetFade, float fadeRate) {
    if (!deck.track || deck.track->stereoPcm.size() < 4) return;
    size_t totalFrames = deck.track->stereoPcm.size() / 2;
    const int16_t* pcm = deck.track->stereoPcm.data();
    float base = deck.track->baseGain;
    for (int s = 0; s < kChunkFrames; ++s) {
      if (deck.fade < targetFade) deck.fade = std::min(targetFade, deck.fade + fadeRate);
      else if (deck.fade > targetFade) deck.fade = std::max(targetFade, deck.fade - fadeRate);

      size_t f0 = static_cast<size_t>(deck.frameCursor) % totalFrames;
      size_t f1 = (f0 + 1) % totalFrames;
      float frac = static_cast<float>(deck.frameCursor - std::floor(deck.frameCursor));
      float l = (pcm[f0 * 2 + 0] + (pcm[f1 * 2 + 0] - pcm[f0 * 2 + 0]) * frac) * (1.0f / 32768.0f);
      float r = (pcm[f0 * 2 + 1] + (pcm[f1 * 2 + 1] - pcm[f0 * 2 + 1]) * frac) * (1.0f / 32768.0f);
      float g = base * deck.fade;
      mixL[static_cast<size_t>(s)] += l * g;
      mixR[static_cast<size_t>(s)] += r * g;

      deck.frameCursor += static_cast<double>(deck.speed);
      if (deck.frameCursor >= static_cast<double>(totalFrames)) {
        deck.frameCursor -= static_cast<double>(totalFrames);
      }
    }
  };

  constexpr float kCrossfadePerSample = 1.0f / (0.65f * kSampleRate);
  constexpr float kMuteFadePerSample = 1.0f / (0.16f * kSampleRate);

  while (running_.load()) {
    bool queuedAny = false;
    for (int i = 0; i < kNumBuffers; ++i) {
      auto& hdr = headers[static_cast<size_t>(i)];
      if ((hdr.dwFlags & WHDR_DONE) == 0) continue;

      std::fill(mixL.begin(), mixL.end(), 0.0f);
      std::fill(mixR.begin(), mixR.end(), 0.0f);

      BgmMode targetMode = BgmMode::None;
      {
        std::lock_guard<std::mutex> lock(voiceMutex_);
        targetMode = desiredBgm_;
      }

      float desiredSpeed = 1.0f;
      auto desiredTrack = resolveTrack(targetMode, desiredSpeed);
      if (targetMode != activeDeck.mode || (desiredTrack && !activeDeck.track)) {
        // Crossfade smoothly when track actually changes; keep cursor when only overtime speed shifts on same battle track
        if (desiredTrack == activeDeck.track && desiredTrack != nullptr) {
          activeDeck.mode = targetMode;
          activeDeck.speed = desiredSpeed;
        } else {
          if (activeDeck.track && activeDeck.fade > 0.01f) {
            fadeOutDeck = activeDeck;
          }
          activeDeck.track = desiredTrack;
          activeDeck.mode = targetMode;
          activeDeck.speed = desiredSpeed;
          activeDeck.frameCursor = 0.0;
          activeDeck.fade = 0.0f;
        }
      }

      // Mix crossfading BGM decks
      mixDeck(activeDeck, (activeDeck.track && targetMode != BgmMode::None) ? 1.0f : 0.0f, kCrossfadePerSample);
      if (fadeOutDeck.track) {
        mixDeck(fadeOutDeck, 0.0f, kCrossfadePerSample);
        if (fadeOutDeck.fade <= 0.001f) fadeOutDeck.track.reset();
      }

      // Mix stereo-panned SFX voices
      if (!muted_.load()) {
        std::lock_guard<std::mutex> lock(voiceMutex_);
        for (size_t v = 0; v < activeVoices_.size();) {
          auto& voice = activeVoices_[v];
          size_t remain = voice.samples->size() - voice.cursor;
          size_t toMix = std::min(remain, static_cast<size_t>(kChunkFrames));
          const float* src = voice.samples->data() + voice.cursor;
          for (size_t s = 0; s < toMix; ++s) {
            mixL[s] += src[s] * voice.gainL;
            mixR[s] += src[s] * voice.gainR;
          }
          voice.cursor += toMix;
          if (voice.cursor >= voice.samples->size()) {
            activeVoices_.erase(activeVoices_.begin() + static_cast<ptrdiff_t>(v));
          } else {
            ++v;
          }
        }
      }

      // Apply smooth master mute ramp & pack interleaved stereo int16
      float targetMute = muted_.load() ? 0.0f : 1.0f;
      auto& dst = buffers[static_cast<size_t>(i)];
      for (size_t s = 0; s < kChunkFrames; ++s) {
        if (muteGain < targetMute) muteGain = std::min(targetMute, muteGain + kMuteFadePerSample);
        else if (muteGain > targetMute) muteGain = std::max(targetMute, muteGain - kMuteFadePerSample);
        float cl = std::clamp(mixL[s] * muteGain, -0.95f, 0.95f);
        float cr = std::clamp(mixR[s] * muteGain, -0.95f, 0.95f);
        dst[s * 2 + 0] = static_cast<int16_t>(cl * 32767.0f);
        dst[s * 2 + 1] = static_cast<int16_t>(cr * 32767.0f);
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

}  // namespace qr
