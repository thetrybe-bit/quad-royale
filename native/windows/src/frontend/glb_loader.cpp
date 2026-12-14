#include "glb_loader.hpp"

#include <algorithm>
#include <cmath>
#include <cstring>
#include <limits>
#include <unordered_map>

#include "../backend/assets.hpp"
#include "../backend/json.hpp"

using namespace DirectX;

namespace qr {
namespace {

constexpr uint32_t kGlbMagic = 0x46546C67u;       // "glTF"
constexpr uint32_t kChunkJson = 0x4E4F534Au;      // "JSON"
constexpr uint32_t kChunkBin = 0x004E4942u;       // "BIN\0"
constexpr int kCompByte = 5120;
constexpr int kCompUByte = 5121;
constexpr int kCompShort = 5122;
constexpr int kCompUShort = 5123;
constexpr int kCompUInt = 5125;
constexpr int kCompFloat = 5126;

struct JointNameEntry {
  const char* name;
  JointId id;
};

constexpr std::array<JointNameEntry, kJointCount> kJointTable = {{
    {"Body", JointId::Body},
    {"Turret", JointId::Turret},
    {"Barrel", JointId::Barrel},
    {"Head", JointId::Head},
    {"Jaw", JointId::Jaw},
    {"Arm_L", JointId::ArmL},
    {"Arm_R", JointId::ArmR},
    {"Leg_L", JointId::LegL},
    {"Leg_R", JointId::LegR},
    {"Leg_FL", JointId::LegFL},
    {"Leg_FR", JointId::LegFR},
    {"Leg_BL", JointId::LegBL},
    {"Leg_BR", JointId::LegBR},
    {"Tail", JointId::Tail},
    {"Rotor_FL", JointId::RotorFL},
    {"Rotor_FR", JointId::RotorFR},
    {"Rotor_BL", JointId::RotorBL},
    {"Rotor_BR", JointId::RotorBR},
    {"Spikes", JointId::Spikes},
    {"Ring_A", JointId::RingA},
    {"Ring_B", JointId::RingB},
}};

float srgbChannelToLinear(float c) {
  c = std::clamp(c, 0.0f, 1.0f);
  if (c <= 0.04045f) return c / 12.92f;
  return std::pow((c + 0.055f) / 1.055f, 2.4f);
}

int linearToSrgbByte(float c) {
  c = std::clamp(c, 0.0f, 1.0f);
  float s = (c <= 0.0031308f) ? (c * 12.92f) : (1.055f * std::pow(c, 1.0f / 2.4f) - 0.055f);
  return std::clamp(static_cast<int>(std::lround(s * 255.0f)), 0, 255);
}

struct TeamColorSwap {
  uint32_t fromHex;
  uint32_t toHex;
  bool hasEmissive = false;
  uint32_t emissiveHex = 0;
  float maxMetallic = 0.55f;  // Guard against mis-coloring high-metallic gunmetal barrels
  int tolerance = 9;
};

bool matchesSrgb(const XMFLOAT4& linColor, float metallic, const TeamColorSwap& swap) {
  if (metallic > swap.maxMetallic) return false;
  int r = linearToSrgbByte(linColor.x);
  int g = linearToSrgbByte(linColor.y);
  int b = linearToSrgbByte(linColor.z);
  int tr = static_cast<int>((swap.fromHex >> 16) & 0xFFu);
  int tg = static_cast<int>((swap.fromHex >> 8) & 0xFFu);
  int tb = static_cast<int>(swap.fromHex & 0xFFu);
  return std::abs(r - tr) <= swap.tolerance &&
         std::abs(g - tg) <= swap.tolerance &&
         std::abs(b - tb) <= swap.tolerance;
}

const std::vector<TeamColorSwap>& swapsForModel(const std::string& modelId) {
  static const std::unordered_map<std::string, std::vector<TeamColorSwap>> kSwaps = {
      {"tower_king", {
          {0x283c63, 0x881337, false, 0, 0.50f, 8},
          {0x3b5998, 0xe11d48, false, 0, 0.50f, 10},
          {0x38bdf8, 0xfb7185, true, 0xe11d48, 0.50f, 12},
      }},
      {"tower_princess", {
          {0x334768, 0x991b1b, false, 0, 0.50f, 8},
          {0x475f85, 0xdc2626, false, 0, 0.50f, 10},
          {0xe8a838, 0xef4444, false, 0, 0.50f, 10},
          {0x38bdf8, 0xfb7185, true, 0xe11d48, 0.50f, 12},
      }},
      {"campus_tesla", {
          {0x36475e, 0x7f1d1d, false, 0, 0.50f, 8},
          {0x22d3ee, 0xfb7185, true, 0xe11d48, 0.50f, 12},
          {0x67e8f9, 0xfda4af, true, 0xe11d48, 0.50f, 12},
      }},
      {"pe_juggernaut", {
          {0x283852, 0x7f1d1d, false, 0, 0.50f, 8},
      }},
      {"club_drone", {
          {0x334155, 0x7f1d1d, false, 0, 0.40f, 8},
          {0x38bdf8, 0xf87171, false, 0, 0.50f, 12},
          {0x22d3ee, 0xfb7185, true, 0xe11d48, 0.50f, 12},
      }},
      {"buyi_kennel", {
          {0x1e3a8a, 0x7f1d1d, false, 0, 0.50f, 10},
          {0x2563eb, 0xdc2626, false, 0, 0.50f, 10},
      }},
      {"buyi_wild_dog", {
          {0x1e3a8a, 0x7f1d1d, false, 0, 0.50f, 10},
          {0x2563eb, 0xdc2626, false, 0, 0.50f, 10},
      }},
      {"disco_zombie", {
          {0x10b981, 0xbe123c, false, 0, 0.50f, 10},
          {0x34d399, 0xfb7185, true, 0xe11d48, 0.50f, 12},
      }},
      {"archery_senior", {
          {0x312e81, 0x7f1d1d, false, 0, 0.50f, 10},
          {0x9333ea, 0xdc2626, false, 0, 0.50f, 10},
          {0x7e22ce, 0xb91c1c, false, 0, 0.50f, 10},
      }},
      {"roller_charger", {
          {0x334155, 0x7f1d1d, false, 0, 0.50f, 8},
          {0x22d3ee, 0xfb7185, true, 0xe11d48, 0.50f, 12},
      }},
      {"wild_dog", {
          {0xf59e0b, 0xef4444, true, 0xdc2626, 0.50f, 12},
      }},
      {"weak_wild_dog", {
          {0x34d399, 0xfb7185, true, 0xe11d48, 0.50f, 12},
          {0x6ee7b7, 0xfda4af, true, 0xe11d48, 0.50f, 12},
      }},
      {"hidden_spikes", {
          {0x22d3ee, 0xfb7185, true, 0xe11d48, 0.50f, 12},
          {0x38bdf8, 0xf87171, true, 0xdc2626, 0.50f, 12},
      }},
      {"emp_pulse", {
          {0x22d3ee, 0xfb7185, true, 0xe11d48, 0.50f, 12},
          {0x818cf8, 0xf43f5e, true, 0xe11d48, 0.50f, 12},
      }},
  };
  static const std::vector<TeamColorSwap> kEmpty;
  auto it = kSwaps.find(modelId);
  return it != kSwaps.end() ? it->second : kEmpty;
}

struct AccessorView {
  const uint8_t* ptr = nullptr;
  size_t count = 0;
  size_t stride = 0;
  int componentType = 0;
  std::string type;
};

size_t componentSize(int compType) {
  switch (compType) {
    case kCompByte:
    case kCompUByte: return 1;
    case kCompShort:
    case kCompUShort: return 2;
    case kCompUInt:
    case kCompFloat: return 4;
    default: return 0;
  }
}

size_t numComponents(std::string_view type) {
  if (type == "SCALAR") return 1;
  if (type == "VEC2") return 2;
  if (type == "VEC3") return 3;
  if (type == "VEC4") return 4;
  if (type == "MAT4") return 16;
  return 0;
}

bool resolveAccessor(
    const json::Value& root,
    const uint8_t* binData,
    size_t binSize,
    int accessorIndex,
    AccessorView& out) {
  const auto& accessors = root["accessors"].asArray();
  const auto& views = root["bufferViews"].asArray();
  if (accessorIndex < 0 || static_cast<size_t>(accessorIndex) >= accessors.size()) return false;
  const auto& acc = accessors[static_cast<size_t>(accessorIndex)];
  int bvIdx = acc["bufferView"].asInt(-1);
  if (bvIdx < 0 || static_cast<size_t>(bvIdx) >= views.size()) return false;
  const auto& bv = views[static_cast<size_t>(bvIdx)];

  int compType = acc["componentType"].asInt(0);
  std::string type = acc["type"].asString();
  size_t compSz = componentSize(compType);
  size_t nComp = numComponents(type);
  size_t elemSz = compSz * nComp;
  if (elemSz == 0) return false;

  double countNum = acc["count"].asNumber(-1.0);
  double bvOffNum = bv["byteOffset"].asNumber(0.0);
  double accOffNum = acc["byteOffset"].asNumber(0.0);
  double strideNum = bv["byteStride"].asNumber(0.0);
  if (!std::isfinite(countNum) || !std::isfinite(bvOffNum) || !std::isfinite(accOffNum) || !std::isfinite(strideNum)) {
    return false;
  }
  if (countNum < 0.0 || bvOffNum < 0.0 || accOffNum < 0.0 || strideNum < 0.0) return false;
  constexpr double kMaxSafeSize = 1073741824.0;  // 1 GiB upper sanity bound
  if (countNum > kMaxSafeSize || bvOffNum > kMaxSafeSize || accOffNum > kMaxSafeSize || strideNum > kMaxSafeSize) {
    return false;
  }

  size_t count = static_cast<size_t>(std::llround(countNum));
  size_t bvOffset = static_cast<size_t>(std::llround(bvOffNum));
  size_t accOffset = static_cast<size_t>(std::llround(accOffNum));
  size_t stride = static_cast<size_t>(std::llround(strideNum));
  if (stride == 0) stride = elemSz;
  if (stride < elemSz) return false;

  if (bvOffset > binSize || accOffset > binSize - bvOffset) return false;
  size_t totalOffset = bvOffset + accOffset;
  size_t avail = binSize - totalOffset;
  if (count > 0) {
    if (elemSz > avail) return false;
    if ((count - 1) > (avail - elemSz) / stride) return false;
  }

  out.ptr = binData + totalOffset;
  out.count = count;
  out.stride = stride;
  out.componentType = compType;
  out.type = std::move(type);
  return true;
}

constexpr int kMaxGlbNodeDepth = 64;

void computeBoundsRecursive(
    const GlbModel& model,
    int nodeIdx,
    const XMMATRIX& parentWorld,
    XMFLOAT3& bmin,
    XMFLOAT3& bmax,
    bool& hasAny,
    int depth = 0) {
  if (depth > kMaxGlbNodeDepth || nodeIdx < 0 || static_cast<size_t>(nodeIdx) >= model.nodes.size()) return;
  const auto& node = model.nodes[static_cast<size_t>(nodeIdx)];
  XMMATRIX local = XMLoadFloat4x4(&node.localMatrix);
  XMMATRIX world = XMMatrixMultiply(local, parentWorld);

  if (node.meshIndex >= 0 && static_cast<size_t>(node.meshIndex) < model.meshes.size()) {
    const auto& mesh = model.meshes[static_cast<size_t>(node.meshIndex)];
    for (const auto& prim : mesh.primitives) {
      for (const auto& v : prim.vertices) {
        XMVECTOR p = XMVector3TransformCoord(XMLoadFloat3(&v.pos), world);
        XMFLOAT3 wp;
        XMStoreFloat3(&wp, p);
        if (!hasAny) {
          bmin = wp;
          bmax = wp;
          hasAny = true;
        } else {
          bmin.x = std::min(bmin.x, wp.x);
          bmin.y = std::min(bmin.y, wp.y);
          bmin.z = std::min(bmin.z, wp.z);
          bmax.x = std::max(bmax.x, wp.x);
          bmax.y = std::max(bmax.y, wp.y);
          bmax.z = std::max(bmax.z, wp.z);
        }
      }
    }
  }
  for (int child : node.children) {
    computeBoundsRecursive(model, child, world, bmin, bmax, hasAny, depth + 1);
  }
}

}  // namespace

XMFLOAT3 srgbHexToLinear(uint32_t hex) {
  float r = static_cast<float>((hex >> 16) & 0xFFu) / 255.0f;
  float g = static_cast<float>((hex >> 8) & 0xFFu) / 255.0f;
  float b = static_cast<float>(hex & 0xFFu) / 255.0f;
  return {srgbChannelToLinear(r), srgbChannelToLinear(g), srgbChannelToLinear(b)};
}

int lookupJointId(std::string_view nodeName) {
  for (const auto& e : kJointTable) {
    if (nodeName == e.name) return static_cast<int>(e.id);
  }
  return -1;
}

const char* jointIdName(JointId id) {
  size_t idx = static_cast<size_t>(id);
  return idx < kJointTable.size() ? kJointTable[idx].name : "";
}

std::vector<GlbMaterial> buildEnemyMaterials(
    const std::string& modelId,
    const std::vector<GlbMaterial>& allyMaterials) {
  std::vector<GlbMaterial> out = allyMaterials;
  const auto& swaps = swapsForModel(modelId);
  if (swaps.empty()) return out;

  for (auto& mat : out) {
    for (const auto& sw : swaps) {
      if (matchesSrgb(mat.baseColor, mat.metallic, sw)) {
        XMFLOAT3 lin = srgbHexToLinear(sw.toHex);
        mat.baseColor.x = lin.x;
        mat.baseColor.y = lin.y;
        mat.baseColor.z = lin.z;
        if (sw.hasEmissive) {
          XMFLOAT3 em = srgbHexToLinear(sw.emissiveHex);
          mat.emissive = {em.x * 0.9f, em.y * 0.9f, em.z * 0.9f};
        }
        break;
      }
    }
  }
  return out;
}

bool loadGlbFromFile(
    const std::filesystem::path& filePath,
    const std::string& modelId,
    GlbModel& outModel,
    std::string* outError) {
  auto fail = [&](std::string msg) -> bool {
    if (outError) *outError = std::move(msg);
    return false;
  };

  std::vector<uint8_t> bytes;
  if (!readFileBytesWithRetry(filePath, bytes)) {
    return fail("Failed to read GLB file: " + filePath.string());
  }
  if (bytes.size() < 20) return fail("GLB file too small");

  uint32_t magic = 0, version = 0, totalLen = 0;
  std::memcpy(&magic, bytes.data() + 0, 4);
  std::memcpy(&version, bytes.data() + 4, 4);
  std::memcpy(&totalLen, bytes.data() + 8, 4);
  if (magic != kGlbMagic || version != 2) {
    return fail("Invalid GLB header or unsupported glTF version");
  }
  if (totalLen > bytes.size()) {
    return fail("GLB total length exceeds file size");
  }

  std::string_view jsonChunk;
  const uint8_t* binData = nullptr;
  size_t binSize = 0;

  size_t offset = 12;
  while (offset + 8 <= totalLen) {
    uint32_t chunkLen = 0, chunkType = 0;
    std::memcpy(&chunkLen, bytes.data() + offset, 4);
    std::memcpy(&chunkType, bytes.data() + offset + 4, 4);
    offset += 8;
    if (chunkLen > totalLen - offset) return fail("Corrupt GLB chunk length");
    if (chunkType == kChunkJson && jsonChunk.empty()) {
      jsonChunk = std::string_view(reinterpret_cast<const char*>(bytes.data() + offset), chunkLen);
    } else if (chunkType == kChunkBin && binData == nullptr) {
      binData = bytes.data() + offset;
      binSize = chunkLen;
    }
    offset += chunkLen;
  }

  if (jsonChunk.empty()) return fail("GLB missing JSON chunk");

  json::Value root;
  std::string jsonErr;
  if (!json::parse(jsonChunk, root, &jsonErr)) {
    return fail("GLB JSON parse error: " + jsonErr);
  }

  outModel = GlbModel{};
  outModel.id = modelId;

  // 1. Parse materials
  for (const auto& mv : root["materials"].asArray()) {
    GlbMaterial mat;
    const auto& pbr = mv["pbrMetallicRoughness"];
    const auto& bc = pbr["baseColorFactor"].asArray();
    if (bc.size() >= 4) {
      mat.baseColor = {bc[0].asFloat(1.0f), bc[1].asFloat(1.0f), bc[2].asFloat(1.0f), bc[3].asFloat(1.0f)};
    } else if (bc.size() == 3) {
      mat.baseColor = {bc[0].asFloat(1.0f), bc[1].asFloat(1.0f), bc[2].asFloat(1.0f), 1.0f};
    }
    mat.roughness = std::clamp(pbr["roughnessFactor"].asFloat(0.85f), 0.04f, 1.0f);
    mat.metallic = std::clamp(pbr["metallicFactor"].asFloat(0.0f), 0.0f, 1.0f);

    float emissiveStrength = 1.0f;
    if (const auto* ext = mv.get("extensions")) {
      if (const auto* kem = ext->get("KHR_materials_emissive_strength")) {
        emissiveStrength = std::max(0.0f, (*kem)["emissiveStrength"].asFloat(1.0f));
      }
    }
    const auto& em = mv["emissiveFactor"].asArray();
    if (em.size() >= 3) {
      mat.emissive = {
          em[0].asFloat(0.0f) * emissiveStrength,
          em[1].asFloat(0.0f) * emissiveStrength,
          em[2].asFloat(0.0f) * emissiveStrength,
      };
    }

    // Preserve glass (roughness < 0.25) & emissive materials; softly matten opaque matte materials
    bool isEmissive = (mat.emissive.x + mat.emissive.y + mat.emissive.z) > 0.01f;
    if (mat.metallic < 0.4f && mat.roughness >= 0.25f && !isEmissive) {
      mat.roughness = std::max(mat.roughness, 0.78f);
      mat.metallic = std::min(mat.metallic, 0.06f);
    }

    mat.alphaBlend = (mv["alphaMode"].asString() == "BLEND") || (mat.baseColor.w < 0.99f);
    mat.doubleSided = mv["doubleSided"].asBool(false);
    outModel.materials.push_back(mat);
  }
  if (outModel.materials.empty()) {
    outModel.materials.push_back(GlbMaterial{});
  }
  outModel.enemyMaterials = buildEnemyMaterials(modelId, outModel.materials);

  // 2. Parse meshes
  for (const auto& meshVal : root["meshes"].asArray()) {
    GlbMesh mesh;
    for (const auto& primVal : meshVal["primitives"].asArray()) {
      int mode = primVal["mode"].asInt(4);
      if (mode != 4) continue;  // Only TRIANGLES

      const auto& attrs = primVal["attributes"];
      if (!attrs.has("POSITION")) continue;

      AccessorView posAcc;
      if (!resolveAccessor(root, binData, binSize, attrs["POSITION"].asInt(-1), posAcc)) {
        return fail("Invalid POSITION accessor");
      }
      if (posAcc.componentType != kCompFloat || posAcc.type != "VEC3") {
        return fail("Unsupported POSITION format");
      }

      AccessorView normAcc;
      bool hasNorm = false;
      if (attrs.has("NORMAL")) {
        hasNorm = resolveAccessor(root, binData, binSize, attrs["NORMAL"].asInt(-1), normAcc) &&
                  normAcc.componentType == kCompFloat && normAcc.type == "VEC3" &&
                  normAcc.count == posAcc.count;
      }

      AccessorView uvAcc;
      bool hasUv = false;
      if (attrs.has("TEXCOORD_0")) {
        hasUv = resolveAccessor(root, binData, binSize, attrs["TEXCOORD_0"].asInt(-1), uvAcc) &&
                uvAcc.componentType == kCompFloat && uvAcc.type == "VEC2" &&
                uvAcc.count == posAcc.count;
      }

      GlbPrimitive prim;
      prim.materialIndex = primVal["material"].asInt(0);
      if (prim.materialIndex < 0 || static_cast<size_t>(prim.materialIndex) >= outModel.materials.size()) {
        prim.materialIndex = 0;
      }

      prim.vertices.resize(posAcc.count);
      for (size_t i = 0; i < posAcc.count; ++i) {
        const float* p = reinterpret_cast<const float*>(posAcc.ptr + i * posAcc.stride);
        prim.vertices[i].pos = {p[0], p[1], p[2]};
        if (hasNorm) {
          const float* n = reinterpret_cast<const float*>(normAcc.ptr + i * normAcc.stride);
          prim.vertices[i].normal = {n[0], n[1], n[2]};
        } else {
          prim.vertices[i].normal = {0.0f, 1.0f, 0.0f};
        }
        if (hasUv) {
          const float* uv = reinterpret_cast<const float*>(uvAcc.ptr + i * uvAcc.stride);
          prim.vertices[i].uv = {uv[0], uv[1]};
        } else {
          prim.vertices[i].uv = {0.0f, 0.0f};
        }
      }

      if (primVal.has("indices")) {
        AccessorView idxAcc;
        if (!resolveAccessor(root, binData, binSize, primVal["indices"].asInt(-1), idxAcc)) {
          return fail("Invalid indices accessor");
        }
        prim.indices.resize(idxAcc.count);
        for (size_t i = 0; i < idxAcc.count; ++i) {
          const uint8_t* ptr = idxAcc.ptr + i * idxAcc.stride;
          uint32_t idx = 0;
          if (idxAcc.componentType == kCompUByte) {
            idx = *ptr;
          } else if (idxAcc.componentType == kCompUShort) {
            uint16_t v = 0;
            std::memcpy(&v, ptr, 2);
            idx = v;
          } else if (idxAcc.componentType == kCompUInt) {
            std::memcpy(&idx, ptr, 4);
          } else {
            return fail("Unsupported index component type");
          }
          if (idx >= prim.vertices.size()) return fail("Index out of range");
          prim.indices[i] = idx;
        }
      } else {
        prim.indices.resize(prim.vertices.size());
        for (size_t i = 0; i < prim.vertices.size(); ++i) {
          prim.indices[i] = static_cast<uint32_t>(i);
        }
      }

      // Generate flat normals if NORMAL attribute was absent
      if (!hasNorm && prim.indices.size() >= 3) {
        for (size_t i = 0; i + 2 < prim.indices.size(); i += 3) {
          auto& v0 = prim.vertices[prim.indices[i]];
          auto& v1 = prim.vertices[prim.indices[i + 1]];
          auto& v2 = prim.vertices[prim.indices[i + 2]];
          XMVECTOR p0 = XMLoadFloat3(&v0.pos);
          XMVECTOR p1 = XMLoadFloat3(&v1.pos);
          XMVECTOR p2 = XMLoadFloat3(&v2.pos);
          XMVECTOR n = XMVector3Normalize(XMVector3Cross(XMVectorSubtract(p1, p0), XMVectorSubtract(p2, p0)));
          XMFLOAT3 nf;
          XMStoreFloat3(&nf, n);
          v0.normal = nf;
          v1.normal = nf;
          v2.normal = nf;
        }
      }

      outModel.totalVertices += prim.vertices.size();
      outModel.totalTriangles += prim.indices.size() / 3;
      mesh.primitives.push_back(std::move(prim));
    }
    outModel.meshes.push_back(std::move(mesh));
  }

  // 3. Parse nodes
  const auto& nodesArr = root["nodes"].asArray();
  outModel.nodes.resize(nodesArr.size());
  for (size_t i = 0; i < nodesArr.size(); ++i) {
    const auto& nv = nodesArr[i];
    auto& node = outModel.nodes[i];
    node.name = nv["name"].asString();
    node.jointIndex = lookupJointId(node.name);
    if (node.jointIndex >= 0 && outModel.jointNodes[static_cast<size_t>(node.jointIndex)] < 0) {
      outModel.jointNodes[static_cast<size_t>(node.jointIndex)] = static_cast<int>(i);
    }
    node.meshIndex = nv.has("mesh") ? nv["mesh"].asInt(-1) : -1;
    for (const auto& c : nv["children"].asArray()) {
      int ci = c.asInt(-1);
      if (ci >= 0 && static_cast<size_t>(ci) < nodesArr.size()) {
        node.children.push_back(ci);
      }
    }

    XMMATRIX local = XMMatrixIdentity();
    if (nv.has("matrix")) {
      const auto& ma = nv["matrix"].asArray();
      if (ma.size() == 16) {
        // glTF column-major 16 floats laid into row-major XMFLOAT4X4 directly matches row-vector convention!
        XMFLOAT4X4 fm(
            ma[0].asFloat(), ma[1].asFloat(), ma[2].asFloat(), ma[3].asFloat(),
            ma[4].asFloat(), ma[5].asFloat(), ma[6].asFloat(), ma[7].asFloat(),
            ma[8].asFloat(), ma[9].asFloat(), ma[10].asFloat(), ma[11].asFloat(),
            ma[12].asFloat(), ma[13].asFloat(), ma[14].asFloat(), ma[15].asFloat());
        local = XMLoadFloat4x4(&fm);
      }
    } else {
      XMFLOAT3 t = {0, 0, 0};
      XMFLOAT4 r = {0, 0, 0, 1};
      XMFLOAT3 s = {1, 1, 1};
      const auto& ta = nv["translation"].asArray();
      if (ta.size() == 3) t = {ta[0].asFloat(), ta[1].asFloat(), ta[2].asFloat()};
      const auto& ra = nv["rotation"].asArray();
      if (ra.size() == 4) r = {ra[0].asFloat(), ra[1].asFloat(), ra[2].asFloat(), ra[3].asFloat()};
      const auto& sa = nv["scale"].asArray();
      if (sa.size() == 3) s = {sa[0].asFloat(1.0f), sa[1].asFloat(1.0f), sa[2].asFloat(1.0f)};
      XMMATRIX ms = XMMatrixScaling(s.x, s.y, s.z);
      XMMATRIX mr = XMMatrixRotationQuaternion(XMLoadFloat4(&r));
      XMMATRIX mt = XMMatrixTranslation(t.x, t.y, t.z);
      local = XMMatrixMultiply(XMMatrixMultiply(ms, mr), mt);
    }

    XMStoreFloat4x4(&node.localMatrix, local);
    XMVECTOR scaleV, quatV, transV;
    if (XMMatrixDecompose(&scaleV, &quatV, &transV, local)) {
      XMStoreFloat3(&node.restScale, scaleV);
      XMStoreFloat4(&node.restQuat, quatV);
      XMStoreFloat3(&node.restPos, transV);
    }
  }

  // 4. Root nodes from default scene
  const auto& scenes = root["scenes"].asArray();
  int sceneIdx = root["scene"].asInt(0);
  if (!scenes.empty() && sceneIdx >= 0 && static_cast<size_t>(sceneIdx) < scenes.size()) {
    for (const auto& rn : scenes[static_cast<size_t>(sceneIdx)]["nodes"].asArray()) {
      int idx = rn.asInt(-1);
      if (idx >= 0 && static_cast<size_t>(idx) < outModel.nodes.size()) {
        outModel.rootNodes.push_back(idx);
      }
    }
  }
  if (outModel.rootNodes.empty() && !outModel.nodes.empty()) {
    std::vector<bool> hasParent(outModel.nodes.size(), false);
    for (const auto& n : outModel.nodes) {
      for (int c : n.children) {
        if (c >= 0 && static_cast<size_t>(c) < hasParent.size()) hasParent[static_cast<size_t>(c)] = true;
      }
    }
    for (size_t i = 0; i < outModel.nodes.size(); ++i) {
      if (!hasParent[i]) outModel.rootNodes.push_back(static_cast<int>(i));
    }
  }

  bool hasAny = false;
  for (int rn : outModel.rootNodes) {
    computeBoundsRecursive(outModel, rn, XMMatrixIdentity(), outModel.boundsMin, outModel.boundsMax, hasAny);
  }
  return true;
}

}  // namespace qr
