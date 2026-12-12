#pragma once

#include <windows.h>
#include <d3d11.h>
#include <dxgi.h>
#include <wrl/client.h>
#include <DirectXMath.h>

#include <filesystem>
#include <memory>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

#include "game_data.hpp"
#include "glb_loader.hpp"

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

struct DeployPreviewState {
  bool active = false;
  std::string cardId;
  float worldX = 9.0f;
  float worldY = 20.0f;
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
  float hitFlash = 0.0f;
  bool initialized = false;
};

struct TowerAnimState {
  float turretYaw = 0.0f;
  float turretDropY = 0.0f;
  float lastHp = 0.0f;
  float trailHp = 0.0f;
  float hitFlash = 0.0f;
  float recoil = 0.0f;
  float smokeTimer = 0.0f;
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

  bool init(HWND hwnd, uint32_t width, uint32_t height, const std::filesystem::path& assetsDir, std::string* outErr = nullptr);
  void shutdown();
  void resize(uint32_t width, uint32_t height);

  // Accessors for Direct2D surface sharing (DXGI backbuffer)
  ID3D11Device* device() const { return device_.Get(); }
  ID3D11DeviceContext* context() const { return ctx_.Get(); }
  IDXGISwapChain* swapChain() const { return swapChain_.Get(); }
  bool isWarpDevice() const { return usingWarp_; }
  uint32_t msaaSamples() const { return msaaSamples_; }
  const ModelLoadSummary& modelSummary() const { return modelSummary_; }

  void resetMatchVisuals();
  void triggerShake(float intensity, float duration = 0.25f);

  // Camera projection & raycasting
  ScreenPoint worldToScreen(float wx, float wy, float elevation = 0.0f) const;
  WorldPoint screenToWorld(float sx, float sy) const;

  // Query interpolated state for smooth 2D HUD HP bars
  float getUnitTrailHp(const std::string& id, float fallback) const;
  float getTowerTrailHp(const std::string& id, float fallback) const;
  void getUnitVisualPos(const std::string& id, float fallbackX, float fallbackY, float& outX, float& outY) const;

  // Renders the 3D scene and resolves MSAA into the SwapChain backbuffer (ready for Direct2D overlay)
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
  };

  struct DrawItem {
    const GpuMesh* mesh = nullptr;
    DirectX::XMFLOAT4X4 world;
    DirectX::XMFLOAT4 baseColor = {1, 1, 1, 1};
    DirectX::XMFLOAT3 emissive = {0, 0, 0};
    float roughness = 0.85f;
    float metallic = 0.04f;
    int surfaceMode = 0;
    bool alphaBlend = false;
    bool castShadow = true;
    bool doubleSided = false;
    bool unlit = false;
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

  bool createRenderTargets(uint32_t width, uint32_t height);
  bool createShaders(std::string* outErr);
  bool createStates();
  bool createShadowResources();
  void createBuiltinGeometries();
  void buildCampusArenaGeometry();
  void loadAllGlbModels(const std::filesystem::path& assetsDir);
  bool uploadMesh(const std::vector<Vertex3D>& verts, const std::vector<uint32_t>& indices, GpuMesh& outMesh);

  void updateCamera(int mySide, float dt);
  void emitGlbModel(
      const GpuGlbModel& model,
      bool isMine,
      const DirectX::XMMATRIX& rootWorld,
      const JointPose& pose,
      float alphaOverride,
      bool castShadow);
  void emitGlbNodeRecursive(
      const GpuGlbModel& model,
      const std::vector<GlbMaterial>& mats,
      int nodeIdx,
      const DirectX::XMMATRIX& parentWorld,
      const JointPose& pose,
      float alphaOverride,
      bool castShadow,
      int depth = 0);

  void emitBox(
      const DirectX::XMMATRIX& world,
      uint32_t srgbHex,
      float alpha = 1.0f,
      uint32_t emissiveHex = 0,
      float emissiveIntensity = 0.0f,
      bool castShadow = true,
      bool unlit = false);
  void emitRing(
      float x, float y, float z,
      float radius,
      uint32_t srgbHex,
      float alpha,
      float scaleY = 1.0f);
  void emitPlane(
      float x, float y, float z,
      float width, float depth,
      uint32_t srgbHex,
      float alpha);

  void syncAndEmitEntities(const GameStateSnapshot& snap, float dt, float timeSec);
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
  void drawQueue(const std::vector<DrawItem>& items, bool shadowPass, float timeSec);

  HWND hwnd_ = nullptr;
  uint32_t width_ = 1280;
  uint32_t height_ = 720;
  uint32_t msaaSamples_ = 1;
  bool usingWarp_ = false;

  Microsoft::WRL::ComPtr<ID3D11Device> device_;
  Microsoft::WRL::ComPtr<ID3D11DeviceContext> ctx_;
  Microsoft::WRL::ComPtr<IDXGISwapChain> swapChain_;
  Microsoft::WRL::ComPtr<ID3D11Texture2D> backBuffer_;
  Microsoft::WRL::ComPtr<ID3D11Texture2D> msaaColorTex_;
  Microsoft::WRL::ComPtr<ID3D11RenderTargetView> sceneRtv_;
  Microsoft::WRL::ComPtr<ID3D11Texture2D> depthTex_;
  Microsoft::WRL::ComPtr<ID3D11DepthStencilView> depthDsv_;

  // Shadow map
  static constexpr uint32_t kShadowSize = 2048;
  Microsoft::WRL::ComPtr<ID3D11Texture2D> shadowTex_;
  Microsoft::WRL::ComPtr<ID3D11DepthStencilView> shadowDsv_;
  Microsoft::WRL::ComPtr<ID3D11ShaderResourceView> shadowSrv_;
  Microsoft::WRL::ComPtr<ID3D11SamplerState> shadowSampler_;

  // Shaders & input layout
  Microsoft::WRL::ComPtr<ID3D11VertexShader> mainVs_;
  Microsoft::WRL::ComPtr<ID3D11PixelShader> mainPs_;
  Microsoft::WRL::ComPtr<ID3D11VertexShader> shadowVs_;
  Microsoft::WRL::ComPtr<ID3D11InputLayout> inputLayout_;
  Microsoft::WRL::ComPtr<ID3D11Buffer> frameCb_;
  Microsoft::WRL::ComPtr<ID3D11Buffer> objectCb_;

  // Pipeline states
  Microsoft::WRL::ComPtr<ID3D11RasterizerState> rsCullBack_;
  Microsoft::WRL::ComPtr<ID3D11RasterizerState> rsCullNone_;
  Microsoft::WRL::ComPtr<ID3D11RasterizerState> rsShadow_;
  Microsoft::WRL::ComPtr<ID3D11DepthStencilState> dsDefault_;
  Microsoft::WRL::ComPtr<ID3D11DepthStencilState> dsReadOnly_;
  Microsoft::WRL::ComPtr<ID3D11BlendState> bsOpaque_;
  Microsoft::WRL::ComPtr<ID3D11BlendState> bsAlpha_;

  // Built-in geometries & static campus chunks
  GpuMesh unitBoxMesh_;
  GpuMesh unitPlaneMesh_;
  GpuMesh unitRingMesh_;
  GpuMesh unitDiscMesh_;
  std::vector<StaticChunk> campusChunks_;

  // Loaded GLB models
  std::unordered_map<std::string, std::unique_ptr<GpuGlbModel>> glbModels_;
  ModelLoadSummary modelSummary_;

  // Per-frame queues
  std::vector<DrawItem> opaqueQueue_;
  std::vector<DrawItem> alphaQueue_;

  // Dynamic visual state
  std::unordered_map<std::string, TowerAnimState> towerStates_;
  std::unordered_map<std::string, UnitAnimState> unitStates_;
  std::unordered_map<std::string, TrapAnimState> trapStates_;
  std::vector<Particle3D> particles_;
  std::vector<RingVfx> ringVfx_;
  std::unordered_set<std::string> seenVfxIds_;
  std::vector<std::string> seenVfxOrder_;

  // Camera matrices (right-handed matching Three.js)
  DirectX::XMFLOAT4X4 viewMat_;
  DirectX::XMFLOAT4X4 projMat_;
  DirectX::XMFLOAT4X4 viewProjMat_;
  DirectX::XMFLOAT4X4 lightViewProjMat_;
  DirectX::XMFLOAT3 camPos_ = {0, 48.6f, 37.6f};
  float shakeTimer_ = 0.0f;
  float shakeIntensity_ = 0.0f;
  uint32_t rngState_ = 0x5EED1234u;

  float rand01();
};

}  // namespace qr
