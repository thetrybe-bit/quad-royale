#pragma once

#include <DirectXMath.h>

#include <array>
#include <cstdint>
#include <filesystem>
#include <string>
#include <string_view>
#include <vector>

namespace qr {

enum class JointId : int {
  Body = 0,
  Turret,
  Barrel,
  Head,
  Jaw,
  ArmL,
  ArmR,
  LegL,
  LegR,
  LegFL,
  LegFR,
  LegBL,
  LegBR,
  Tail,
  RotorFL,
  RotorFR,
  RotorBL,
  RotorBR,
  Spikes,
  RingA,
  RingB,
  Count
};

constexpr size_t kJointCount = static_cast<size_t>(JointId::Count);

struct Vertex3D {
  DirectX::XMFLOAT3 pos;
  DirectX::XMFLOAT3 normal;
  DirectX::XMFLOAT2 uv;
};

struct GlbMaterial {
  DirectX::XMFLOAT4 baseColor = {1.0f, 1.0f, 1.0f, 1.0f};  // Linear RGBA
  DirectX::XMFLOAT3 emissive = {0.0f, 0.0f, 0.0f};          // Linear RGB * strength
  float roughness = 0.85f;
  float metallic = 0.04f;
  bool alphaBlend = false;
  bool doubleSided = false;
};

struct GlbPrimitive {
  std::vector<Vertex3D> vertices;
  std::vector<uint32_t> indices;
  int materialIndex = -1;
};

struct GlbMesh {
  std::vector<GlbPrimitive> primitives;
};

struct GlbNode {
  std::string name;
  int jointIndex = -1;  // JointId int or -1
  int meshIndex = -1;
  std::vector<int> children;
  DirectX::XMFLOAT4X4 localMatrix;
  DirectX::XMFLOAT3 restPos = {0, 0, 0};
  DirectX::XMFLOAT4 restQuat = {0, 0, 0, 1};
  DirectX::XMFLOAT3 restScale = {1, 1, 1};
};

struct GlbModel {
  std::string id;
  std::vector<GlbMaterial> materials;
  std::vector<GlbMaterial> enemyMaterials;  // Precomputed enemy color-swapped palette
  std::vector<GlbMesh> meshes;
  std::vector<GlbNode> nodes;
  std::vector<int> rootNodes;
  std::array<int, kJointCount> jointNodes;
  DirectX::XMFLOAT3 boundsMin = {0, 0, 0};
  DirectX::XMFLOAT3 boundsMax = {0, 0, 0};
  size_t totalTriangles = 0;
  size_t totalVertices = 0;

  GlbModel() { jointNodes.fill(-1); }
};

struct JointOverride {
  bool active = false;
  bool visible = true;
  bool replaceRotation = false;
  DirectX::XMFLOAT3 posOffset = {0, 0, 0};
  DirectX::XMFLOAT3 eulerXYZ = {0, 0, 0};  // Right-handed radians (matching Three.js XYZ Euler)
  DirectX::XMFLOAT3 scaleMul = {1, 1, 1};
};

using JointPose = std::array<JointOverride, kJointCount>;

int lookupJointId(std::string_view nodeName);
const char* jointIdName(JointId id);

bool loadGlbFromFile(
    const std::filesystem::path& filePath,
    const std::string& modelId,
    GlbModel& outModel,
    std::string* outError = nullptr);

// Build enemy-swapped material vector for a given modelId, accurately preserving
// gunmetal cannon barrels (e.g. #334155 metallic) while recoloring team accents.
std::vector<GlbMaterial> buildEnemyMaterials(
    const std::string& modelId,
    const std::vector<GlbMaterial>& allyMaterials);

// Helper: convert sRGB 0xRRGGBB to linear XMFLOAT3.
DirectX::XMFLOAT3 srgbHexToLinear(uint32_t hex);

}  // namespace qr
