#pragma once

#include <windows.h>
#include <d3d11.h>
#include <dxgi.h>
#include <wrl/client.h>
#include <DirectXMath.h>

#include <atomic>
#include <deque>
#include <filesystem>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <unordered_map>
#include <unordered_set>
#include <vector>

#include "../backend/game_data.hpp"
#include "glb_loader.hpp"
#include "../backend/settings.hpp"

namespace qr {

struct ScreenPoint {
  float x = 0.0f;
  float y = 0.0f;
  bool visible = false;
};

struct WorldPoint {
  float wx = 9.0f;
  float wy = 20.0f;
  bool hit = false;
};

struct ModelLoadSummary {
  int totalExpected = 14;
  int loadedCount = 0;
  size_t totalTriangles = 0;
  std::vector<std::string> failedModels;
};

struct UnitAnimState {
  float visX = 0.0f;
  float visY = 0.0f;
  float visYaw = 0.0f;
  float turretYaw = 0.0f;
  float walkPhase = 0.0f;
  float lastHp = 0.0f;
  float trailHp = 0.0f;
  float drainHoldTimer = 0.0f;
  float hitFlash = 0.0f;
  float dropElapsed = 0.0f;
  bool dropActive = false;
  bool landedDustSpawned = false;
  std::string kind;
  std::string layer;
  bool isMine = true;
  float radius = 0.45f;
  bool initialized = false;
};

struct TowerAnimState {
  float turretYaw = 0.0f;
  float turretDropY = 0.0f;
  float lastHp = 0.0f;
  float trailHp = 0.0f;
  float drainHoldTimer = 0.0f;
  float hitFlash = 0.0f;
  float recoil = 0.0f;
  float smokeTimer = 0.0f;
  float wakeBounceTimer = 0.0f;
  bool prevAwake = false;
  bool rubbleSmokeSeeded = false;
  float worldX = 9.0f;
  float worldY = 16.0f;
  bool isKing = false;
  bool initialized = false;
};

struct TrapAnimState {
  float spikeOffsetY = -0.34f;
  bool initialized = false;
};

class Renderer3D {
 public:
  Renderer3D() = default;
  ~Renderer3D();

  Renderer3D(const Renderer3D&) = delete;
  Renderer3D& operator=(const Renderer3D&) = delete;

  bool init(
      HWND hwnd,
      uint32_t width,
      uint32_t height,
      const std::filesystem::path& assetsDir,
      const GraphicsSettings& initialGfx = makeGraphicsPreset("high"),
      std::string* outErr = nullptr,
      bool deferModelLoad = false);
  void shutdown();
  void resize(uint32_t width, uint32_t height);
  void applyGraphicsSettings(const GraphicsSettings& gfx);
  const GraphicsSettings& graphicsSettings() const { return gfx_; }

  // Progressive main-thread GPU upload of models parsed on background worker
  int stepProgressiveModelUpload(int maxPerFrame = 2);
  bool allModelsReady() const;
  int loadedModelCount() const { return modelSummary_.loadedCount; }
  int totalModelCount() const { return modelSummary_.totalExpected; }

  // Accessors for Direct2D surface sharing (DXGI backbuffer)
  ID3D11Device* device() const { return device_.Get(); }
  ID3D11DeviceContext* context() const { return ctx_.Get(); }
  IDXGISwapChain* swapChain() const { return swapChain_.Get(); }
  bool isWarpDevice() const { return usingWarp_; }
  uint32_t msaaSamples() const { return msaaSamples_; }
  uint32_t shadowMapSize() const { return activeShadowSize_; }
  uint32_t lastFrameDrawCalls() const { return lastFrameDrawCalls_; }
  uint32_t lastFrameInstances() const { return lastFrameInstances_; }
  const ModelLoadSummary& modelSummary() const { return modelSummary_; }

  void setLobbyShowcase(bool enabled) { lobbyShowcase_ = enabled; }
  bool isLobbyShowcase() const { return lobbyShowcase_; }
  void resetMatchVisuals();
  void clearDyingGhosts() { dyingGhosts_.clear(); }
  void triggerMatchStartSwoop();
  void triggerTowerDestroyedVfx(float wx, float wy, bool isKing);
  void triggerShake(float intensity, float duration = 0.25f);
  void addOptimisticDeployRing(float wx, float wy, float radius, bool isMine);
  void seedTrailHpForSmokeTest(const std::string& id, bool isTower, float trailHp);

  // Camera projection & raycasting
  ScreenPoint worldToScreen(float wx, float wy, float elevation = 0.0f) const;
  ScreenPoint getTowerScreenPos(const std::string& towerId) const;
  WorldPoint screenToWorld(float sx, float sy) const;

  // Query interpolated state for smooth 2D HUD HP bars
  float getUnitTrailHp(const std::string& id, float fallback) const;
  float getTowerTrailHp(const std::string& id, float fallback) const;
  void getUnitVisualPos(const std::string& id, float fallbackX, float fallbackY, float& outX, float& outY) const;

  // Renders the 3D scene and resolves/blits into the SwapChain backbuffer (ready for Direct2D overlay)
  void renderScene(
      const GameStateSnapshot* snap,
      const std::string& selectedCardId,
      const DeployPreviewState& preview,
      float dt,
      float timeSec);

  void present(bool vsync = true);

  // Captures the final SwapChain backbuffer (3D + Direct2D UI) to a PNG file using WIC
  bool saveScreenshotPng(const std::filesystem::path& outPath, std::string* outErr = nullptr);

 private:
  struct GpuMesh {
    Microsoft::WRL::ComPtr<ID3D11Buffer> vb;
    Microsoft::WRL::ComPtr<ID3D11Buffer> ib;
    uint32_t indexCount = 0;
  };

  struct GpuPrimitive {
    GpuMesh mesh;
    int materialIndex = 0;
  };

  struct GpuGlbModel {
    GlbModel cpu;
    std::vector<std::vector<GpuPrimitive>> meshPrims;
  };

  struct StaticChunk {
    GpuMesh mesh;
    DirectX::XMFLOAT4 baseColor = {1, 1, 1, 1};
    DirectX::XMFLOAT3 emissive = {0, 0, 0};
    float roughness = 0.88f;
    float metallic = 0.02f;
    int surfaceMode = 0;
    bool alphaBlend = false;
    bool castShadow = true;
    bool doubleSided = false;
    bool unlit = false;
    bool isBackdropChunk = false;
  };

  struct DrawItem {
    const GpuMesh* mesh = nullptr;
    DirectX::XMFLOAT4X4 world;
    DirectX::XMFLOAT4 baseColor = {1, 1, 1, 1};
    DirectX::XMFLOAT3 emissive = {0, 0, 0};
    float roughness = 0.85f;
    float metallic = 0.04f;
    int surfaceMode = 0;
    float hitFlash = 0.0f;
    bool alphaBlend = false;
    bool castShadow = true;
    bool doubleSided = false;
    bool unlit = false;
    bool isBackdropChunk = false;
  };

  struct InstanceData {
    DirectX::XMFLOAT4 worldRow0;
    DirectX::XMFLOAT4 worldRow1;
    DirectX::XMFLOAT4 worldRow2;
    DirectX::XMFLOAT4 worldRow3;
    DirectX::XMFLOAT4 baseColor;
    DirectX::XMFLOAT4 emissiveAndRough;   // xyz = emissive, w = roughness
    DirectX::XMFLOAT4 metalSurfUnlitHit;  // x = metallic, y = surfaceMode, z = unlit, w = hitFlash
  };

  struct Particle3D {
    bool active = false;
    DirectX::XMFLOAT3 pos = {0, 0, 0};
    DirectX::XMFLOAT3 vel = {0, 0, 0};
    DirectX::XMFLOAT4 color = {1, 1, 1, 1};
    float size = 0.2f;
    float gravity = 9.5f;
    float life = 0.0f;
    float maxLife = 1.0f;
    float rot = 0.0f;
    float vRot = 0.0f;
  };

  struct RingVfx {
    DirectX::XMFLOAT3 pos = {0, 0, 0};
    DirectX::XMFLOAT4 color = {1, 1, 1, 1};
    float startRadius = 0.3f;
    float endRadius = 2.0f;
    float life = 0.0f;
    float maxLife = 0.5f;
  };

  struct DyingUnitGhost {
    std::string kind;
    bool isMine = true;
    float x = 0.0f;
    float y = 0.0f;
    float z = 0.0f;
    float yaw = 0.0f;
    float radius = 0.45f;
    float life = 0.25f;
    float maxLife = 0.25f;
  };

  struct LaunchingCrown3D {
    float x = 0.0f;
    float z = 0.0f;
    float life = 0.0f;
    float maxLife = 0.95f;
    bool isKing = false;
  };

  struct PuffVfx {
    DirectX::XMFLOAT3 pos = {0, 0, 0};
    DirectX::XMFLOAT3 vel = {0, 0, 0};
    DirectX::XMFLOAT4 color = {1, 1, 1, 1};
    float startRadius = 0.22f;
    float endRadius = 0.65f;
    float life = 0.0f;
    float maxLife = 0.55f;
  };

  struct SphereBlastVfx {
    DirectX::XMFLOAT3 pos = {0, 0, 0};
    DirectX::XMFLOAT4 color = {1, 1, 1, 1};
    float startRadius = 0.35f;
    float endRadius = 3.2f;
    float life = 0.0f;
    float maxLife = 0.48f;
  };

  struct LightningBoltVfx {
    DirectX::XMFLOAT3 start = {0, 0, 0};
    DirectX::XMFLOAT3 end = {0, 0, 0};
    uint32_t seed = 1;
    float life = 0.0f;
    float maxLife = 0.34f;
  };

  bool createRenderTargets(uint32_t width, uint32_t height);
  bool createShaders(std::string* outErr);
  bool createStates();
  bool createShadowResources(uint32_t size);
  bool ensureInstanceBuffer(size_t count);
  void createBuiltinGeometries();
  void buildCampusArenaGeometry();
  void loadAllGlbModels(const std::filesystem::path& assetsDir);
  void startAsyncGlbLoad(const std::filesystem::path& assetsDir);
  void stopAsyncGlbLoad();
  void uploadParsedGlbModel(const std::string& id, GlbModel&& cpuModel);
  bool uploadMesh(const std::vector<Vertex3D>& verts, const std::vector<uint32_t>& indices, GpuMesh& outMesh);

  void updateCamera(int mySide, float dt);
  void emitGlbModel(
      const GpuGlbModel& model,
      bool isMine,
      const DirectX::XMMATRIX& rootWorld,
      const JointPose& pose,
      float alphaOverride,
      bool castShadow,
      float hitFlash = 0.0f,
      int surfaceModeOverride = 0,
      uint32_t emissiveTintHex = 0,
      float emissiveIntensity = 0.0f);
  void emitGlbNodeRecursive(
      const GpuGlbModel& model,
      const std::vector<GlbMaterial>& mats,
      int nodeIdx,
      const DirectX::XMMATRIX& parentWorld,
      const JointPose& pose,
      float alphaOverride,
      bool castShadow,
      float hitFlash,
      int surfaceModeOverride,
      uint32_t emissiveTintHex,
      float emissiveIntensity,
      int depth = 0);

  void emitBox(
      const DirectX::XMMATRIX& world,
      uint32_t srgbHex,
      float alpha = 1.0f,
      uint32_t emissiveHex = 0,
      float emissiveIntensity = 0.0f,
      bool castShadow = true,
      bool unlit = false,
      float hitFlash = 0.0f);
  void emitSphere(
      const DirectX::XMMATRIX& world,
      uint32_t srgbHex,
      float alpha = 1.0f,
      uint32_t emissiveHex = 0,
      float emissiveIntensity = 0.0f,
      int surfaceMode = 0,
      bool castShadow = false,
      bool unlit = false);
  void emitCone(
      const DirectX::XMMATRIX& world,
      uint32_t srgbHex,
      float alpha = 1.0f,
      uint32_t emissiveHex = 0,
      float emissiveIntensity = 0.0f,
      float metallic = 0.72f,
      float roughness = 0.28f,
      bool castShadow = false);
  void emitAlignedSegment(
      DirectX::XMFLOAT3 p0,
      DirectX::XMFLOAT3 p1,
      float thickness,
      uint32_t srgbHex,
      float alpha,
      uint32_t emissiveHex,
      float emissiveIntensity,
      bool unlit = true);
  void emitJaggedLightning(
      DirectX::XMFLOAT3 p0,
      DirectX::XMFLOAT3 p1,
      int segments,
      float jitter,
      uint32_t seed,
      float coreThickness,
      float glowThickness,
      float alpha);
  void emitRing(
      float x, float y, float z,
      float radius,
      uint32_t srgbHex,
      float alpha,
      float scaleY = 1.0f);
  void emitContactShadow(float x, float y, float z, float radius, float alpha);
  void emitPlane(
      float x, float y, float z,
      float width, float depth,
      uint32_t srgbHex,
      float alpha);

  void syncAndEmitEntities(const GameStateSnapshot& snap, float dt, float timeSec);
  void emitLobbyPatrolUnits(float timeSec);
  void emitDeployOverlays(const GameStateSnapshot& snap, const std::string& selectedCardId, const DeployPreviewState& preview, float timeSec);
  void spawnParticleBurst(
      DirectX::XMFLOAT3 origin,
      int count,
      uint32_t srgbHex,
      float size,
      float speed,
      float life,
      float gravity = 9.5f);
  void updateParticlesAndVfx(float dt);
  void drawQueueInstanced(std::vector<DrawItem>& items, bool shadowPass);

  HWND hwnd_ = nullptr;
  uint32_t width_ = 1280;
  uint32_t height_ = 800;
  uint32_t renderWidth_ = 1280;
  uint32_t renderHeight_ = 800;
  uint32_t msaaSamples_ = 1;
  uint32_t activeShadowSize_ = 2048;
  bool usingWarp_ = false;
  GraphicsSettings gfx_ = makeGraphicsPreset("high");

  Microsoft::WRL::ComPtr<ID3D11Device> device_;
  Microsoft::WRL::ComPtr<ID3D11DeviceContext> ctx_;
  Microsoft::WRL::ComPtr<IDXGISwapChain> swapChain_;
  Microsoft::WRL::ComPtr<ID3D11Texture2D> backBuffer_;
  Microsoft::WRL::ComPtr<ID3D11RenderTargetView> backBufferRtv_;
  Microsoft::WRL::ComPtr<ID3D11Texture2D> sceneColorTex_;
  Microsoft::WRL::ComPtr<ID3D11Texture2D> sceneResolvedTex_;
  Microsoft::WRL::ComPtr<ID3D11ShaderResourceView> sceneResolvedSrv_;
  Microsoft::WRL::ComPtr<ID3D11RenderTargetView> sceneRtv_;
  Microsoft::WRL::ComPtr<ID3D11Texture2D> depthTex_;
  Microsoft::WRL::ComPtr<ID3D11DepthStencilView> depthDsv_;

  // Shadow map
  Microsoft::WRL::ComPtr<ID3D11Texture2D> shadowTex_;
  Microsoft::WRL::ComPtr<ID3D11DepthStencilView> shadowDsv_;
  Microsoft::WRL::ComPtr<ID3D11ShaderResourceView> shadowSrv_;
  Microsoft::WRL::ComPtr<ID3D11SamplerState> shadowSampler_;
  Microsoft::WRL::ComPtr<ID3D11SamplerState> linearSampler_;

  // Shaders, input layout & instancing buffer
  Microsoft::WRL::ComPtr<ID3D11VertexShader> mainVs_;
  Microsoft::WRL::ComPtr<ID3D11PixelShader> mainPs_;
  Microsoft::WRL::ComPtr<ID3D11VertexShader> shadowVs_;
  Microsoft::WRL::ComPtr<ID3D11VertexShader> blitVs_;
  Microsoft::WRL::ComPtr<ID3D11PixelShader> blitPs_;
  Microsoft::WRL::ComPtr<ID3D11VertexShader> lobbyBgVs_;
  Microsoft::WRL::ComPtr<ID3D11PixelShader> lobbyBgPs_;
  Microsoft::WRL::ComPtr<ID3D11InputLayout> inputLayout_;
  Microsoft::WRL::ComPtr<ID3D11Buffer> frameCb_;
  Microsoft::WRL::ComPtr<ID3D11Buffer> instanceVb_;
  size_t instanceCapacity_ = 0;

  // Pipeline states
  Microsoft::WRL::ComPtr<ID3D11RasterizerState> rsCullBack_;
  Microsoft::WRL::ComPtr<ID3D11RasterizerState> rsCullNone_;
  Microsoft::WRL::ComPtr<ID3D11RasterizerState> rsShadow_;
  Microsoft::WRL::ComPtr<ID3D11DepthStencilState> dsDefault_;
  Microsoft::WRL::ComPtr<ID3D11DepthStencilState> dsReadOnly_;
  Microsoft::WRL::ComPtr<ID3D11DepthStencilState> dsDisabled_;
  Microsoft::WRL::ComPtr<ID3D11BlendState> bsOpaque_;
  Microsoft::WRL::ComPtr<ID3D11BlendState> bsAlpha_;

  // Built-in geometries & static campus chunks
  GpuMesh unitBoxMesh_;
  GpuMesh unitPlaneMesh_;
  GpuMesh unitRingMesh_;
  GpuMesh unitDiscMesh_;
  GpuMesh unitSphereMesh_;
  GpuMesh unitConeMesh_;
  std::vector<StaticChunk> campusChunks_;

  // Loaded GLB models + async background loader queue
  struct PendingGlbItem {
    std::string id;
    bool ok = false;
    std::string err;
    GlbModel cpu;
  };
  std::unordered_map<std::string, std::unique_ptr<GpuGlbModel>> glbModels_;
  ModelLoadSummary modelSummary_;
  std::thread modelLoaderThread_;
  std::atomic<bool> modelLoaderStop_{false};
  std::atomic<bool> modelLoaderDone_{true};
  mutable std::mutex pendingGlbMutex_;
  std::deque<PendingGlbItem> pendingGlbQueue_;

  // Per-frame queues & instancing scratch buffer
  std::vector<DrawItem> opaqueQueue_;
  std::vector<DrawItem> alphaQueue_;
  std::vector<InstanceData> instanceScratch_;
  uint32_t lastFrameDrawCalls_ = 0;
  uint32_t lastFrameInstances_ = 0;

  // Dynamic visual state
  std::unordered_map<std::string, TowerAnimState> towerStates_;
  std::unordered_map<std::string, UnitAnimState> unitStates_;
  std::unordered_map<std::string, TrapAnimState> trapStates_;
  std::vector<Particle3D> particles_;
  std::vector<RingVfx> ringVfx_;
  std::vector<DyingUnitGhost> dyingGhosts_;
  std::vector<LaunchingCrown3D> launchingCrowns_;
  std::vector<PuffVfx> puffVfx_;
  std::vector<SphereBlastVfx> sphereBlastVfx_;
  std::vector<LightningBoltVfx> lightningBoltVfx_;
  std::unordered_map<std::string, DirectX::XMFLOAT3> projOrigins_;
  std::unordered_set<std::string> seenVfxIds_;
  std::vector<std::string> seenVfxOrder_;
  bool lobbyShowcase_ = false;
  float lastTimeSec_ = 0.0f;

  // Camera matrices (right-handed matching Three.js)
  DirectX::XMFLOAT4X4 viewMat_;
  DirectX::XMFLOAT4X4 projMat_;
  DirectX::XMFLOAT4X4 viewProjMat_;
  DirectX::XMFLOAT4X4 lightViewProjMat_;
  DirectX::XMFLOAT3 camPos_ = {0, 48.6f, 37.6f};
  float startSwoopTimer_ = 0.0f;
  float shakeTimer_ = 0.0f;
  float shakeDuration_ = 0.25f;
  float shakeIntensity_ = 0.0f;
  uint32_t rngState_ = 0x5EED1234u;

  float rand01();
};

}  // namespace qr
