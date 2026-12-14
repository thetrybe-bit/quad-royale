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

float triWave(float phase) {
  float x = std::fmod(phase, kTwoPi);
  if (x < 0.0f) x += kTwoPi;
  float u = x / kTwoPi;
  return (u < 0.25f) ? (4.0f * u) : ((u < 0.75f) ? (2.0f - 4.0f * u) : (4.0f * u - 4.0f));
}

// Mirrors client/audio.ts:playSynthCampusFanfare (4-char logo campus bell + marimba + D-maj9 fanfare)
std::vector<float> synthCampusFanfare() {
  constexpr float kTotalSec = 2.45f;
  const size_t count = static_cast<size_t>(kTotalSec * kSampleRate);
  std::vector<float> dry(count, 0.0f);

  auto addSample = [&](size_t idx, float v) {
    if (idx < count) dry[idx] += v;
  };

  // Beat 1 (0.00s - 0.22s): Crisp campus punch thump (185Hz -> 68Hz)
  {
    const size_t n = static_cast<size_t>(0.22f * kSampleRate);
    float phase = 0.0f;
    for (size_t i = 0; i < n; ++i) {
      float t = static_cast<float>(i) / static_cast<float>(kSampleRate);
      float u = std::min(1.0f, t / 0.18f);
      float freq = 185.0f * std::pow(68.0f / 185.0f, u);
      phase += kTwoPi * freq / static_cast<float>(kSampleRate);
      float env = std::min(1.0f, t / 0.012f) * std::exp(-t * 28.0f);
      addSample(i, triWave(phase) * env * 0.52f);
    }
  }

  // Phase 1 (0.02s - 0.36s): 4-note ascending campus bell arpeggio (D5 -> F#5 -> A5 -> D6)
  {
    const float freqs[4] = {587.33f, 739.99f, 880.0f, 1174.66f};
    const float times[4] = {0.02f, 0.12f, 0.22f, 0.34f};
    for (int k = 0; k < 4; ++k) {
      const size_t start = static_cast<size_t>(times[k] * kSampleRate);
      const size_t len = static_cast<size_t>(0.46f * kSampleRate);
      const float f = freqs[k];
      const float peak = (k == 3) ? 0.40f : 0.29f;
      for (size_t i = 0; i < len; ++i) {
        float t = static_cast<float>(i) / static_cast<float>(kSampleRate);
        float env = std::min(1.0f, t / 0.010f) * std::exp(-t * 11.5f);
        float s = triWave(kTwoPi * f * t) + std::sin(kTwoPi * f * 2.0f * t) * 0.28f;
        addSample(start + i, s * env * peak);
      }
    }
  }

  // Phase 2 (0.50s - 0.90s): Playful campus marimba turnaround (B5 -> A5 -> F#5)
  {
    const float freqs[3] = {987.77f, 880.0f, 739.99f};
    const float times[3] = {0.50f, 0.64f, 0.78f};
    for (int k = 0; k < 3; ++k) {
      const size_t start = static_cast<size_t>(times[k] * kSampleRate);
      const size_t len = static_cast<size_t>(0.36f * kSampleRate);
      const float f = freqs[k];
      for (size_t i = 0; i < len; ++i) {
        float t = static_cast<float>(i) / static_cast<float>(kSampleRate);
        float env = std::min(1.0f, t / 0.012f) * std::exp(-t * 13.0f);
        float s = std::sin(kTwoPi * (f * 0.5f) * t) + triWave(kTwoPi * f * t) * 0.62f;
        addSample(start + i, s * env * 0.26f);
      }
    }
  }

  // Phase 3 (0.98s - 2.10s): Triumphant resolving D-major-9th brass/chime chord
  {
    const size_t start = static_cast<size_t>(0.98f * kSampleRate);
    const size_t len = static_cast<size_t>(1.12f * kSampleRate);
    const float bassFreqs[2] = {146.83f, 293.66f};
    const float chordFreqs[5] = {587.33f, 739.99f, 880.0f, 1174.66f, 1318.51f};
    const float detuneRatio = std::pow(2.0f, 5.0f / 1200.0f);
    for (size_t i = 0; i < len; ++i) {
      float t = static_cast<float>(i) / static_cast<float>(kSampleRate);
      float padEnv = std::min(1.0f, t / 0.08f) * std::exp(-t * 3.8f);
      float bass = 0.0f;
      for (float bf : bassFreqs) {
        bass += std::sin(kTwoPi * bf * t) * 0.75f + triWave(kTwoPi * bf * t) * 0.25f;
      }
      float pad = 0.0f;
      float chime = 0.0f;
      float chimeEnv = std::min(1.0f, t / 0.012f) * std::exp(-t * 9.5f);
      for (int c = 0; c < 5; ++c) {
        float f = chordFreqs[c];
        pad += (triWave(kTwoPi * (f / detuneRatio) * t) + triWave(kTwoPi * (f * detuneRatio) * t)) * 0.075f;
        chime += std::sin(kTwoPi * f * t) * (c >= 3 ? 0.14f : 0.10f);
      }
      addSample(start + i, (bass * 0.15f + pad) * padEnv + chime * chimeEnv);
    }
  }

  // Light courtyard echo taps (0.14s @ 0.22, 0.29s @ 0.11) + master gain
  std::vector<float> out(count, 0.0f);
  const size_t d1 = static_cast<size_t>(0.14f * kSampleRate);
  const size_t d2 = static_cast<size_t>(0.29f * kSampleRate);
  for (size_t i = 0; i < count; ++i) {
    float v = dry[i];
    if (i >= d1) v += dry[i - d1] * 0.22f;
    if (i >= d2) v += dry[i - d2] * 0.11f;
    out[i] = std::clamp(v * 0.44f, -0.92f, 0.92f);
  }
  return out;
}

std::vector<float> synthFallbackBark() {
  constexpr float kDur = 0.56f;
  const size_t count = static_cast<size_t>(kDur * kSampleRate);
  std::vector<float> buf(count, 0.0f);
  uint32_t rng = 0x2468ACE1u;
  struct BarkSpec { float offset; float fPeak; float fEnd; float dur; float amp; };
  const BarkSpec barks[2] = {
      {0.00f, 275.0f, 112.0f, 0.20f, 0.46f},
      {0.25f, 305.0f, 125.0f, 0.22f, 0.42f},
  };
  for (const auto& b : barks) {
    size_t start = static_cast<size_t>(b.offset * kSampleRate);
    size_t len = static_cast<size_t>(b.dur * kSampleRate);
    float phase = 0.0f;
    for (size_t i = 0; i < len && start + i < count; ++i) {
      float t = static_cast<float>(i) / static_cast<float>(kSampleRate);
      float u = t / b.dur;
      float freq = (u < 0.25f) ? (165.0f + (b.fPeak - 165.0f) * (u / 0.25f))
                               : (b.fPeak + (b.fEnd - b.fPeak) * ((u - 0.25f) / 0.75f));
      phase += kTwoPi * freq / static_cast<float>(kSampleRate);
      float env = std::min(1.0f, t / 0.015f) * std::exp(-u * 5.2f);
      float raw = std::tanh((triWave(phase) * 0.8f + whiteNoise(rng) * 0.35f) * 2.1f);
      buf[start + i] += raw * env * b.amp;
    }
  }
  return buf;
}

std::vector<float> synthMatchStartHorn() {
  constexpr float kDur = 1.05f;
  const size_t count = static_cast<size_t>(kDur * kSampleRate);
  std::vector<float> buf(count, 0.0f);
  // Authentic Clash Royale opening horn triad (D4 -> F#4 -> A4 -> D5) + deep timpani boom!
  struct Note { float t0; float dur; float freq; float amp; };
  const Note notes[5] = {
      {0.00f, 0.14f, 293.66f, 0.34f},
      {0.12f, 0.14f, 369.99f, 0.36f},
      {0.24f, 0.16f, 440.00f, 0.40f},
      {0.38f, 0.64f, 587.33f, 0.46f},
      {0.38f, 0.64f, 293.66f, 0.28f},
  };
  for (const auto& n : notes) {
    size_t s0 = static_cast<size_t>(n.t0 * kSampleRate);
    size_t len = static_cast<size_t>(n.dur * kSampleRate);
    for (size_t i = 0; i < len && s0 + i < count; ++i) {
      float t = static_cast<float>(i) / static_cast<float>(kSampleRate);
      float u = t / n.dur;
      float env = std::min(1.0f, t / 0.018f) * std::exp(-u * 2.4f);
      float brass = std::sin(kTwoPi * n.freq * t) * 0.56f +
                    triWave(kTwoPi * n.freq * 2.0f * t) * 0.30f +
                    std::sin(kTwoPi * n.freq * 3.0f * t) * 0.14f;
      buf[s0 + i] += std::tanh(brass * 1.45f) * env * n.amp;
    }
  }
  // Timpani war-drum hits at 0.00s and 0.38s
  const float drumTimes[2] = {0.00f, 0.38f};
  for (float dt0 : drumTimes) {
    size_t s0 = static_cast<size_t>(dt0 * kSampleRate);
    size_t len = static_cast<size_t>(0.24f * kSampleRate);
    float ph = 0.0f;
    for (size_t i = 0; i < len && s0 + i < count; ++i) {
      float t = static_cast<float>(i) / static_cast<float>(kSampleRate);
      float f = 115.0f * std::pow(55.0f / 115.0f, std::min(1.0f, t / 0.16f));
      ph += kTwoPi * f / static_cast<float>(kSampleRate);
      float env = std::min(1.0f, t / 0.004f) * std::exp(-t * 14.0f);
      buf[s0 + i] = std::clamp(buf[s0 + i] + std::sin(ph) * env * 0.42f, -0.94f, 0.94f);
    }
  }
  return buf;
}

std::vector<float> synthDeployHeavy() {
  constexpr float kDur = 0.34f;
  const size_t count = static_cast<size_t>(kDur * kSampleRate);
  std::vector<float> buf(count, 0.0f);
  float phase = 0.0f;
  uint32_t rng = 0x5511AA22u;
  for (size_t i = 0; i < count; ++i) {
    float t = static_cast<float>(i) / static_cast<float>(kSampleRate);
    float u = t / kDur;
    float freq = 132.0f * std::pow(36.0f / 132.0f, std::min(1.0f, u * 1.4f));
    phase += kTwoPi * freq / static_cast<float>(kSampleRate);
    float subEnv = std::min(1.0f, t / 0.005f) * std::exp(-u * 6.2f);
    float crackEnv = std::min(1.0f, t / 0.002f) * std::exp(-t * 28.0f);
    float v = std::tanh(std::sin(phase) * 1.6f) * subEnv * 0.52f + whiteNoise(rng) * crackEnv * 0.30f;
    buf[i] = std::clamp(v, -0.92f, 0.92f);
  }
  return buf;
}

std::vector<float> synthDeployLight() {
  constexpr float kDur = 0.16f;
  const size_t count = static_cast<size_t>(kDur * kSampleRate);
  std::vector<float> buf(count, 0.0f);
  uint32_t rng = 0x99887766u;
  for (size_t i = 0; i < count; ++i) {
    float t = static_cast<float>(i) / static_cast<float>(kSampleRate);
    float u = t / kDur;
    float env = std::min(1.0f, t / 0.004f) * std::exp(-u * 7.5f);
    float tone = std::sin(kTwoPi * 523.25f * t) * 0.45f + triWave(kTwoPi * 783.99f * t) * 0.35f;
    float tap = whiteNoise(rng) * std::exp(-t * 60.0f) * 0.18f;
    buf[i] = (tone * env * 0.34f) + tap;
  }
  return buf;
}

std::vector<float> synthDeploySpell() {
  constexpr float kDur = 0.28f;
  const size_t count = static_cast<size_t>(kDur * kSampleRate);
  std::vector<float> buf(count, 0.0f);
  float phase = 0.0f;
  uint32_t rng = 0x31415926u;
  for (size_t i = 0; i < count; ++i) {
    float t = static_cast<float>(i) / static_cast<float>(kSampleRate);
    float u = t / kDur;
    float freq = 520.0f + 1180.0f * (1.0f - std::pow(1.0f - u, 2.0f));
    phase += kTwoPi * freq / static_cast<float>(kSampleRate);
    float env = std::min(1.0f, t / 0.008f) * std::exp(-u * 4.6f);
    float v = (std::sin(phase) * 0.65f + std::sin(phase * 1.5f) * 0.22f + whiteNoise(rng) * 0.16f) * env * 0.34f;
    buf[i] = v;
  }
  return buf;
}

std::vector<float> synthCardCycle() {
  constexpr float kDur = 0.11f;
  const size_t count = static_cast<size_t>(kDur * kSampleRate);
  std::vector<float> buf(count, 0.0f);
  float phase = 0.0f;
  uint32_t rng = 0x10203040u;
  for (size_t i = 0; i < count; ++i) {
    float t = static_cast<float>(i) / static_cast<float>(kSampleRate);
    float u = t / kDur;
    float freq = 420.0f + 680.0f * u;
    phase += kTwoPi * freq / static_cast<float>(kSampleRate);
    float env = std::min(1.0f, t / 0.005f) * std::exp(-u * 8.0f);
    buf[i] = (std::sin(phase) * 0.55f + whiteNoise(rng) * 0.35f) * env * 0.20f;
  }
  return buf;
}

std::vector<float> synthCardReady() {
  // Subtle crisp glassy sparkle when a grayed-out card fills enough elixir and flashes full color!
  return synthArpeggio({1174.66f, 1567.98f}, 0.028f, 0.11f, 0.14f);
}

std::vector<float> synthElixirFull() {
  return synthArpeggio({1046.5f, 1318.51f}, 0.055f, 0.18f, 0.22f);
}

std::vector<float> synthDoubleElixirGong() {
  constexpr float kDur = 1.35f;
  const size_t count = static_cast<size_t>(kDur * kSampleRate);
  std::vector<float> buf(count, 0.0f);
  // Deep resonant bronze gong with inharmonic metallic overtones
  const float partials[6] = {110.0f, 167.2f, 248.6f, 372.0f, 541.5f, 795.0f};
  const float weights[6] = {0.50f, 0.36f, 0.28f, 0.20f, 0.14f, 0.09f};
  const float decays[6] = {2.1f, 2.6f, 3.3f, 4.4f, 6.0f, 8.2f};
  uint32_t rng = 0xC0FFEE11u;
  for (size_t i = 0; i < count; ++i) {
    float t = static_cast<float>(i) / static_cast<float>(kSampleRate);
    float attack = std::min(1.0f, t / 0.008f);
    float sum = 0.0f;
    for (int p = 0; p < 6; ++p) {
      float fm = std::sin(kTwoPi * 3.8f * t) * (p >= 2 ? 0.18f : 0.04f);
      sum += std::sin(kTwoPi * partials[p] * t + fm) * weights[p] * std::exp(-t * decays[p]);
    }
    float strike = whiteNoise(rng) * std::exp(-t * 32.0f) * 0.26f;
    buf[i] = std::clamp(std::tanh((sum + strike) * 1.15f) * attack * 0.48f, -0.92f, 0.92f);
  }
  return buf;
}

std::vector<float> synthKingWake() {
  constexpr float kDur = 0.68f;
  const size_t count = static_cast<size_t>(kDur * kSampleRate);
  std::vector<float> buf(count, 0.0f);
  // 0.00..0.24s mechanical cannon lift + 0.16..0.68s royal horn flourish
  float liftPhase = 0.0f;
  for (size_t i = 0; i < count; ++i) {
    float t = static_cast<float>(i) / static_cast<float>(kSampleRate);
    float v = 0.0f;
    if (t < 0.26f) {
      float u = t / 0.26f;
      float f = 150.0f + 260.0f * u;
      liftPhase += kTwoPi * f / static_cast<float>(kSampleRate);
      float env = std::min(1.0f, t / 0.01f) * (1.0f - u * 0.7f);
      v += triWave(liftPhase) * env * 0.26f;
    }
    if (t >= 0.14f) {
      float ht = t - 0.14f;
      float f = (ht < 0.14f) ? 392.0f : 587.33f;
      float env = std::min(1.0f, ht / 0.018f) * std::exp(-ht * 4.2f);
      float horn = std::sin(kTwoPi * f * ht) * 0.6f + triWave(kTwoPi * f * 2.0f * ht) * 0.3f;
      v += std::tanh(horn * 1.3f) * env * 0.42f;
    }
    buf[i] = std::clamp(v, -0.90f, 0.90f);
  }
  return buf;
}

std::vector<float> synthTowerDestroy(bool isKing) {
  float dur = isKing ? 0.96f : 0.66f;
  const size_t count = static_cast<size_t>(dur * kSampleRate);
  std::vector<float> buf(count, 0.0f);
  float phase = 0.0f;
  uint32_t rng = isKing ? 0xDEAD1001u : 0xBEEF2002u;
  float fStart = isKing ? 115.0f : 145.0f;
  float fEnd = isKing ? 28.0f : 40.0f;
  for (size_t i = 0; i < count; ++i) {
    float t = static_cast<float>(i) / static_cast<float>(kSampleRate);
    float u = t / dur;
    float f = fStart * std::pow(fEnd / fStart, std::min(1.0f, u * 1.3f));
    phase += kTwoPi * f / static_cast<float>(kSampleRate);
    float boomEnv = std::min(1.0f, t / 0.006f) * std::exp(-u * (isKing ? 3.6f : 5.0f));
    float rubbleEnv = std::min(1.0f, t / 0.015f) * std::exp(-u * (isKing ? 4.2f : 5.8f));
    float rumble = std::tanh(std::sin(phase) * 1.9f) * boomEnv * (isKing ? 0.56f : 0.46f);
    float rubble = whiteNoise(rng) * rubbleEnv * (isKing ? 0.36f : 0.28f);
    // Triumph short brass horn flourish riding atop the stone crumble (cr_gameplay_3crown.mp4 00:55 / 01:11!)
    float horn = 0.0f;
    if (t >= 0.08f) {
      float ht = t - 0.08f;
      float hf = isKing ? ((ht < 0.14f) ? 587.33f : 783.99f) : 523.25f;
      float hEnv = std::min(1.0f, ht / 0.018f) * std::exp(-ht * (isKing ? 3.2f : 5.0f));
      horn = (std::sin(kTwoPi * hf * ht) * 0.6f + triWave(kTwoPi * hf * 2.0f * ht) * 0.28f) * hEnv * 0.32f;
    }
    buf[i] = std::clamp(rumble + rubble + horn, -0.94f, 0.94f);
  }
  return buf;
}

std::vector<float> synthCrownStamp(float baseFreq) {
  constexpr float kDur = 0.42f;
  const size_t count = static_cast<size_t>(kDur * kSampleRate);
  std::vector<float> buf(count, 0.0f);
  float phase = 0.0f;
  uint32_t rng = 0x77771111u;
  for (size_t i = 0; i < count; ++i) {
    float t = static_cast<float>(i) / static_cast<float>(kSampleRate);
    float u = t / kDur;
    // Heavy metallic slam + bright golden bell resonance
    float slamF = 165.0f * std::pow(48.0f / 165.0f, std::min(1.0f, t / 0.10f));
    phase += kTwoPi * slamF / static_cast<float>(kSampleRate);
    float slam = (std::sin(phase) * 0.72f + whiteNoise(rng) * 0.28f) * std::exp(-t * 24.0f) * 0.48f;
    float bellEnv = std::min(1.0f, t / 0.004f) * std::exp(-u * 5.0f);
    float bell = (std::sin(kTwoPi * baseFreq * t) * 0.55f +
                  std::sin(kTwoPi * baseFreq * 2.0f * t) * 0.28f +
                  std::sin(kTwoPi * baseFreq * 3.01f * t) * 0.14f) *
                 bellEnv * 0.40f;
    buf[i] = std::clamp(slam + bell, -0.92f, 0.92f);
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
  set(SfxId::DeployHeavy, synthDeployHeavy());
  set(SfxId::DeployLight, synthDeployLight());
  set(SfxId::DeploySpell, synthDeploySpell());
  set(SfxId::CardCycle, synthCardCycle());
  set(SfxId::CardReady, synthCardReady());
  set(SfxId::ElixirFull, synthElixirFull());
  set(SfxId::MatchStartHorn, synthMatchStartHorn());
  set(SfxId::DoubleElixirGong, synthDoubleElixirGong());
  set(SfxId::KingWake, synthKingWake());
  set(SfxId::TowerDestroyPrincess, synthTowerDestroy(false));
  set(SfxId::TowerDestroyKing, synthTowerDestroy(true));
  set(SfxId::CrownStamp1, synthCrownStamp(523.25f));
  set(SfxId::CrownStamp2, synthCrownStamp(659.25f));
  set(SfxId::CrownStamp3, synthCrownStamp(783.99f));
  set(SfxId::Hit, synthSweep(0.08f, 220.0f, 75.0f, 0.45f, 0.30f, 7.0f));
  set(SfxId::Emp, synthSweep(0.32f, 1400.0f, 140.0f, 0.25f, 0.36f, 3.8f));
  set(SfxId::TowerFire, synthSweep(0.16f, 180.0f, 48.0f, 0.55f, 0.38f, 5.2f));
  set(SfxId::KingFire, synthSweep(0.20f, 135.0f, 36.0f, 0.55f, 0.44f, 4.6f));
  set(SfxId::SpikePop, synthSweep(0.12f, 1600.0f, 620.0f, 0.35f, 0.30f, 6.5f));
  set(SfxId::Crown, synthArpeggio({523.25f, 659.25f, 783.99f, 1046.5f}, 0.065f, 0.28f, 0.32f));
  set(SfxId::Win, synthArpeggio({523.25f, 659.25f, 783.99f, 1046.5f, 1318.5f}, 0.08f, 0.38f, 0.32f));
  set(SfxId::Lose, synthArpeggio({392.0f, 349.23f, 311.13f, 261.63f}, 0.11f, 0.36f, 0.30f));
  set(SfxId::CountdownTick, synthSweep(0.065f, 1046.5f, 880.0f, 0.04f, 0.26f, 9.0f));
  set(SfxId::IntroFanfare, synthCampusFanfare());
  set(SfxId::IntroBark, synthFallbackBark());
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

  // 0. Decode intro bark MP3 FIRST (<5ms) so Stage 2 splash always uses the real public/audio/intro/bark.mp3!
  {
    std::vector<int16_t> pcm;
    if (running_.load() && decodeMp3File(assetsDir_ / "audio" / "intro" / "bark.mp3", pcm, 44100u * 5u)) {
      auto bark = std::make_shared<const std::vector<float>>(stereoInt16ToMonoFloatResampled(pcm, 1.0f, 0.82f));
      std::lock_guard<std::mutex> lock(assetMutex_);
      sfxBuffers_[static_cast<size_t>(SfxId::IntroBark)] = std::move(bark);
      introBarkDecoded_.store(true);
      ++decodedMp3Count_;
    }
    introAudioReady_.store(true);
  }

  // 1. Decode lightweight tower SFX MP3s (<15ms)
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
    // Synchronously verify Media Foundation MP3 decode on intro bark + tiny tower SFX (<25ms) for --smoke-test
    std::vector<int16_t> pcm;
    if (decodeMp3File(assetsDir_ / "audio" / "intro" / "bark.mp3", pcm, 44100u * 4u)) {
      introBarkDecoded_.store(true);
      ++decodedMp3Count_;
    }
    introAudioReady_.store(true);
    pcm.clear();
    if (decodeMp3File(assetsDir_ / "audio" / "sfx" / "towers" / "princess_fire.mp3", pcm, 44100u * 2u)) {
      ++decodedMp3Count_;
    }
    pcm.clear();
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
  activeVoices_.push_back(SfxVoice{std::move(samples), 0, gainL, gainR, false});
}

void AudioEngine::playSfxAtWorldX(SfxId id, float worldX) {
  float pan = std::clamp(((worldX - 9.0f) / 9.0f) * 0.75f, -0.8f, 0.8f);
  playSfx(id, pan);
}

void AudioEngine::playDeploySfxForCard(const std::string& cardId, float worldX) {
  if (cardId == "emp_pulse") {
    playSfxAtWorldX(SfxId::DeploySpell, worldX);
  } else if (cardId == "pe_juggernaut" || cardId == "disco_zombie" || cardId == "buyi_kennel") {
    playSfxAtWorldX(SfxId::DeployHeavy, worldX);
  } else {
    playSfxAtWorldX(SfxId::DeployLight, worldX);
  }
}

void AudioEngine::playCrownStamp(int crownIndex) {
  if (crownIndex <= 0) playSfx(SfxId::CrownStamp1);
  else if (crownIndex == 1) playSfx(SfxId::CrownStamp2);
  else playSfx(SfxId::CrownStamp3);
}

void AudioEngine::playSplashFanfare() {
  stopSplashIntro();
  if (!initialized_.load() || muted_.load() || !hWaveOut_) return;
  std::shared_ptr<const std::vector<float>> samples;
  {
    std::lock_guard<std::mutex> lock(assetMutex_);
    samples = sfxBuffers_[static_cast<size_t>(SfxId::IntroFanfare)];
  }
  if (!samples || samples->empty()) return;
  std::lock_guard<std::mutex> lock(voiceMutex_);
  activeVoices_.push_back(SfxVoice{std::move(samples), 0, 0.92f, 0.92f, true});
}

void AudioEngine::playSplashBark() {
  if (!initialized_.load() || muted_.load() || !hWaveOut_) return;
  std::shared_ptr<const std::vector<float>> samples;
  {
    std::lock_guard<std::mutex> lock(assetMutex_);
    samples = sfxBuffers_[static_cast<size_t>(SfxId::IntroBark)];
  }
  if (!samples || samples->empty()) return;
  std::lock_guard<std::mutex> lock(voiceMutex_);
  activeVoices_.push_back(SfxVoice{std::move(samples), 0, 0.96f, 0.96f, true});
}

void AudioEngine::stopSplashIntro() {
  std::lock_guard<std::mutex> lock(voiceMutex_);
  activeVoices_.erase(
      std::remove_if(activeVoices_.begin(), activeVoices_.end(),
                     [](const SfxVoice& v) { return v.isIntroVoice; }),
      activeVoices_.end());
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
