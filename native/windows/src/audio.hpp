#pragma once

#include <atomic>
#include <condition_variable>
#include <cstdint>
#include <filesystem>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

namespace qr {

enum class SfxId {
  UiClick,
  Deploy,
  Hit,
  Emp,
  TowerFire,
  SpikePop,
  Crown,
  Win,
  Lose
};

enum class BgmMode {
  None,
  Lobby,
  Battle
};

class AudioEngine {
 public:
  AudioEngine() = default;
  ~AudioEngine();

  AudioEngine(const AudioEngine&) = delete;
  AudioEngine& operator=(const AudioEngine&) = delete;

  bool init(const std::filesystem::path& assetsDir, bool headless = false);
  void shutdown();

  void playSfx(SfxId id);
  void setBgm(BgmMode mode);
  void setMuted(bool muted);
  bool isMuted() const { return muted_.load(); }
  void toggleMute() { setMuted(!isMuted()); }

 private:
  struct Voice {
    std::vector<float> samples;
    size_t cursor = 0;
    float gain = 1.0f;
  };

  void buildPresets();
  void mixerLoop();
  void mciLoop();

  std::filesystem::path assetsDir_;
  std::atomic<bool> initialized_{false};
  std::atomic<bool> running_{false};
  std::atomic<bool> muted_{false};

  std::vector<std::vector<float>> presets_;
  std::mutex voiceMutex_;
  std::vector<Voice> activeVoices_;

  void* hWaveOut_ = nullptr;
  std::thread mixerThread_;

  // Async MCI BGM worker so MP3 loading never stalls rendering
  std::mutex mciMutex_;
  std::condition_variable mciCv_;
  BgmMode desiredBgm_ = BgmMode::None;
  bool mciDirty_ = false;
  std::thread mciThread_;
};

}  // namespace qr
