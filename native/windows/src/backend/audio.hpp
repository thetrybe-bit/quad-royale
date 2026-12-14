#pragma once

#include <atomic>
#include <cstdint>
#include <filesystem>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

namespace qr {

enum class SfxId : size_t {
  UiClick = 0,
  Deploy,
  DeployHeavy,
  DeployLight,
  DeploySpell,
  CardCycle,
  CardReady,
  ElixirFull,
  MatchStartHorn,
  DoubleElixirGong,
  KingWake,
  TowerDestroyPrincess,
  TowerDestroyKing,
  CrownStamp1,
  CrownStamp2,
  CrownStamp3,
  Hit,
  Emp,
  TowerFire,
  KingFire,
  SpikePop,
  Crown,
  Win,
  Lose,
  CountdownTick,
  IntroFanfare,
  IntroBark,
  Count
};

enum class BgmMode {
  None,
  Lobby,
  Battle,
  Overtime
};

class AudioEngine {
 public:
  AudioEngine() = default;
  ~AudioEngine();

  AudioEngine(const AudioEngine&) = delete;
  AudioEngine& operator=(const AudioEngine&) = delete;

  bool init(const std::filesystem::path& assetsDir, bool headless = false);
  void shutdown();

  // pan: -1.0 (far left) .. 0.0 (center) .. +1.0 (far right)
  void playSfx(SfxId id, float pan = 0.0f);
  void playSfxAtWorldX(SfxId id, float worldX);
  void playDeploySfxForCard(const std::string& cardId, float worldX);
  void playCrownStamp(int crownIndex);
  void playSplashFanfare();
  void playSplashBark();
  void stopSplashIntro();
  void setBgm(BgmMode mode);
  void setMuted(bool muted);
  bool isMuted() const { return muted_.load(); }
  void toggleMute() { setMuted(!isMuted()); }

  bool isMediaFoundationReady() const { return mfReady_.load(); }
  int decodedMp3Count() const { return decodedMp3Count_.load(); }
  bool hasDecodedIntroBark() const { return introBarkDecoded_.load(); }
  bool isIntroAudioReady() const { return introAudioReady_.load(); }

 private:
  struct SfxVoice {
    std::shared_ptr<const std::vector<float>> samples;  // Mono 44.1kHz float PCM
    size_t cursor = 0;
    float gainL = 1.0f;
    float gainR = 1.0f;
    bool isIntroVoice = false;
  };

  struct BgmTrack {
    std::vector<int16_t> stereoPcm;  // Interleaved L,R 44.1kHz int16
    float baseGain = 0.34f;
  };

  struct BgmDeck {
    std::shared_ptr<const BgmTrack> track;
    double frameCursor = 0.0;
    float fade = 0.0f;
    float speed = 1.0f;
    BgmMode mode = BgmMode::None;
  };

  void buildSynthPresets();
  void decodeAssetsAsync();
  bool decodeMp3File(
      const std::filesystem::path& path,
      std::vector<int16_t>& outStereoPcm,
      size_t maxFrames = 44100u * 360u) const;
  void mixerLoop();

  std::filesystem::path assetsDir_;
  std::atomic<bool> initialized_{false};
  std::atomic<bool> running_{false};
  std::atomic<bool> muted_{false};
  std::atomic<bool> mfReady_{false};
  std::atomic<int> decodedMp3Count_{0};
  std::atomic<bool> introBarkDecoded_{false};
  std::atomic<bool> introAudioReady_{false};
  bool mfStarted_ = false;

  std::mutex assetMutex_;
  std::vector<std::shared_ptr<const std::vector<float>>> sfxBuffers_;
  std::shared_ptr<const BgmTrack> bgmLobby_;
  std::shared_ptr<const BgmTrack> bgmBattle_;
  std::shared_ptr<const BgmTrack> bgmOvertime_;

  std::mutex voiceMutex_;
  std::vector<SfxVoice> activeVoices_;
  BgmMode desiredBgm_ = BgmMode::None;

  void* hWaveOut_ = nullptr;
  std::thread mixerThread_;
  std::thread loaderThread_;
};

}  // namespace qr
