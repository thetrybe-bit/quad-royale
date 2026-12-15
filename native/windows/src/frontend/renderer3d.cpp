#include "renderer3d.hpp"

#include <d3dcompiler.h>
#include <wincodec.h>

#include <algorithm>
#include <cmath>
#include <cstring>

using namespace DirectX;
using Microsoft::WRL::ComPtr;

namespace qr {
namespace {

constexpr float kPi = 3.14159265359f;
constexpr float kTwoPi = 6.28318530718f;

struct alignas(16) FrameCB {
  XMFLOAT4X4 viewProj;
  XMFLOAT4X4 lightViewProj;
  XMFLOAT4 camPosAndTime;      // xyz = camPos, w = timeSec
  XMFLOAT4 sunDirAndIntensity; // xyz = sunDir (to light), w = intensity
  XMFLOAT4 sunColor;
  XMFLOAT4 skyColor;
  XMFLOAT4 groundColor;
  XMFLOAT4 rimDir;
  XMFLOAT4 rimColor;
  XMFLOAT4 fogColorAndRange;   // xyz = fog linear, w = fogStart
  XMFLOAT4 fogEndAndShadow;    // x = fogEnd, y = 1/shadowSize, z = shadowEnabled (0/1), w = 0
  XMFLOAT4 screenParams;       // x = renderWidth, y = renderHeight, z = timeSec, w = lobbyShowcase
};

const char* kShaderSource = R"HLSL(
cbuffer FrameCB : register(b0) {
  float4x4 gViewProj;
  float4x4 gLightViewProj;
  float4 gCamPosAndTime;
  float4 gSunDirAndIntensity;
  float4 gSunColor;
  float4 gSkyColor;
  float4 gGroundColor;
  float4 gRimDir;
  float4 gRimColor;
  float4 gFogColorAndStart;
  float4 gFogEndAndShadow;
  float4 gScreenParams;
};

Texture2D<float> gShadowMap : register(t0);
SamplerComparisonState gShadowSampler : register(s0);

Texture2D<float4> gBlitTex : register(t1);
SamplerState gLinearSampler : register(s1);

struct VSIn {
  float3 pos : POSITION;
  float3 normal : NORMAL;
  float2 uv : TEXCOORD0;
  float4 iWorld0 : INSTANCE_W0;
  float4 iWorld1 : INSTANCE_W1;
  float4 iWorld2 : INSTANCE_W2;
  float4 iWorld3 : INSTANCE_W3;
  float4 iBaseColor : INSTANCE_COL;
  float4 iEmissiveRough : INSTANCE_EM;
  float4 iMetalSurfUnlitHit : INSTANCE_META;
};

struct VSOut {
  float4 svPos : SV_POSITION;
  float3 worldPos : TEXCOORD0;
  float3 worldNormal : TEXCOORD1;
  float2 uv : TEXCOORD2;
  float4 shadowPos : TEXCOORD3;
  float4 baseColor : TEXCOORD4;
  float4 emissiveRough : TEXCOORD5;
  float4 metalSurfUnlitHit : TEXCOORD6;
};

float4x4 buildWorld(VSIn input) {
  return float4x4(input.iWorld0, input.iWorld1, input.iWorld2, input.iWorld3);
}

// Cofactor/adjugate of 3x3 for accurate normals even under non-uniform scaling
float3x3 adjugate3x3(float3x3 m) {
  return float3x3(
    cross(m[1], m[2]),
    cross(m[2], m[0]),
    cross(m[0], m[1])
  );
}

float4 ShadowVS(VSIn input) : SV_POSITION {
  float4x4 world = buildWorld(input);
  float4 wp = mul(float4(input.pos, 1.0f), world);
  return mul(wp, gLightViewProj);
}

VSOut MainVS(VSIn input) {
  VSOut o;
  float4x4 world = buildWorld(input);
  float4 wp = mul(float4(input.pos, 1.0f), world);
  o.svPos = mul(wp, gViewProj);
  o.worldPos = wp.xyz;
  float3x3 m3 = (float3x3)world;
  float3 wn = mul(input.normal, adjugate3x3(m3));
  o.worldNormal = normalize(length(wn) > 1e-6f ? wn : input.normal);
  o.uv = input.uv;
  o.shadowPos = mul(wp, gLightViewProj);
  o.baseColor = input.iBaseColor;
  o.emissiveRough = input.iEmissiveRough;
  o.metalSurfUnlitHit = input.iMetalSurfUnlitHit;
  return o;
}

float hash21(float2 p) {
  p = frac(p * float2(123.34f, 456.21f));
  p += dot(p, p + 45.32f);
  return frac(p.x * p.y);
}

float sampleShadow(float4 shadowPos, float ndotl) {
  if (gFogEndAndShadow.z < 0.5f) return 1.0f;
  float3 proj = shadowPos.xyz / max(0.0001f, shadowPos.w);
  float2 uv = float2(proj.x * 0.5f + 0.5f, -proj.y * 0.5f + 0.5f);
  if (uv.x < 0.001f || uv.x > 0.999f || uv.y < 0.001f || uv.y > 0.999f || proj.z > 1.0f || proj.z < 0.0f) {
    return 1.0f;
  }
  float bias = max(0.0004f, 0.0014f * (1.0f - ndotl));
  float texel = gFogEndAndShadow.y;
  float sum = 0.0f;
  [unroll]
  for (int y = -1; y <= 1; ++y) {
    [unroll]
    for (int x = -1; x <= 1; ++x) {
      sum += gShadowMap.SampleCmpLevelZero(gShadowSampler, uv + float2(x, y) * texel, proj.z - bias);
    }
  }
  return sum / 9.0f;
}

float3 acesToneMap(float3 x) {
  const float a = 2.51f;
  const float b = 0.03f;
  const float c = 2.43f;
  const float d = 0.59f;
  const float e = 0.14f;
  return saturate((x * (a * x + b)) / (x * (c * x + d) + e));
}

float3 linearToSrgb(float3 c) {
  return pow(saturate(c), 1.0f / 2.2f);
}

float4 MainPS(VSOut input) : SV_TARGET {
  float3 albedo = input.baseColor.rgb;
  float alpha = input.baseColor.a;
  float roughness = input.emissiveRough.w;
  float metallic = input.metalSurfUnlitHit.x;
  int surfMode = (int)(input.metalSurfUnlitHit.y + 0.5f);
  float unlit = input.metalSurfUnlitHit.z;
  float hitFlash = saturate(input.metalSurfUnlitHit.w);
  float timeSec = gCamPosAndTime.w;

  // Soft radial contact shadow AO disc (mode 5)
  if (surfMode == 5) {
    float2 d = (input.uv - float2(0.5f, 0.5f)) * 2.0f;
    float r2 = dot(d, d);
    float falloff = exp(-r2 * 3.4f) * smoothstep(1.0f, 0.45f, sqrt(r2));
    return float4(0.02f, 0.03f, 0.05f, alpha * falloff);
  }

  float3 N = normalize(input.worldNormal);

  // Holographic deploy preview / EMP energy dome (mode 6)
  if (surfMode == 6) {
    float3 Vh = normalize(gCamPosAndTime.xyz - input.worldPos);
    float ndotv = saturate(abs(dot(N, Vh)));
    float fresnel = pow(1.0f - ndotv, 1.85f);
    float scan = 0.80f + 0.20f * sin(input.worldPos.y * 24.0f - timeSec * 9.0f);
    float3 holoCol = (albedo * 0.42f + input.emissiveRough.rgb * (0.68f + 1.45f * fresnel)) * scan;
    float holoAlpha = saturate(alpha * (0.36f + 0.64f * fresnel));
    return float4(linearToSrgb(acesToneMap(holoCol)), holoAlpha);
  }

  if (surfMode == 1) {
    // Rich saturated Clash Royale checkerboard campus turf + warm-center / vignette shading
    float2 tile = floor(input.worldPos.xz + float2(9.0f, 16.0f));
    float chk = fmod(abs(tile.x + tile.y), 2.0f);
    float3 gA = float3(0.088f, 0.310f, 0.036f);
    float3 gB = float3(0.058f, 0.228f, 0.025f);
    float h = hash21(floor(input.worldPos.xz * 8.0f));
    float grain = (h - 0.5f) * 0.016f;
    albedo = max(float3(0.01f, 0.04f, 0.005f), lerp(gA, gB, chk) + grain);
    float2 arenaRel = input.worldPos.xz / float2(10.5f, 17.0f);
    float centerGlow = exp(-dot(arenaRel, arenaRel) * 0.52f);
    float outerVig = smoothstep(0.92f, 1.95f, length(input.worldPos.xz / float2(11.5f, 19.0f)));
    albedo *= lerp(float3(1.0f, 1.0f, 1.0f), float3(1.10f, 1.08f, 0.92f), centerGlow * 0.65f);
    albedo *= lerp(1.0f, 0.68f, outerVig);
    N = normalize(N + float3((h - 0.5f) * 0.07f, 0.0f, (hash21(floor(input.worldPos.xz * 8.0f) + 19.0f) - 0.5f) * 0.07f));
  } else if (surfMode == 2) {
    // Warm cream limestone cobblestones with crisp dark recessed mortar seams (true linear space!)
    float2 p = input.worldPos.xz * 2.1f;
    float row = floor(p.y);
    float2 cell = float2(p.x + fmod(abs(row), 2.0f) * 0.5f, p.y);
    float2 f = frac(cell);
    float bevelX = smoothstep(0.04f, 0.13f, f.x) * smoothstep(0.04f, 0.13f, 1.0f - f.x);
    float bevelY = smoothstep(0.05f, 0.14f, f.y) * smoothstep(0.05f, 0.14f, 1.0f - f.y);
    float mortar = bevelX * bevelY;
    float h = hash21(floor(cell));
    float3 stone = lerp(float3(0.48f, 0.42f, 0.31f), float3(0.64f, 0.57f, 0.43f), h);
    float3 grout = float3(0.18f, 0.15f, 0.11f);
    albedo = lerp(grout, stone, mortar);
    N = normalize(N + float3((f.x - 0.5f) * (1.0f - bevelX) * 0.32f, 0.0f, (f.y - 0.5f) * (1.0f - bevelY) * 0.32f));
  } else if (surfMode == 3) {
    // Deep saturated turquoise river water + subtle foam crests
    float2 wp = input.worldPos.xz;
    float wave1 = sin(wp.x * 2.2f - timeSec * 2.4f + sin(wp.y * 3.1f) * 0.6f);
    float wave2 = cos(wp.x * 3.8f - timeSec * 3.3f - wp.y * 4.2f);
    float crest = smoothstep(0.68f, 0.96f, 0.5f + 0.28f * wave1 + 0.22f * wave2);
    float bankDist = abs(wp.y);
    float3 deepCol = float3(0.014f, 0.195f, 0.285f);
    float3 shallowCol = float3(0.030f, 0.325f, 0.435f);
    albedo = lerp(deepCol, shallowCol, saturate(bankDist * 0.85f));
    albedo = lerp(albedo, float3(0.62f, 0.86f, 0.94f), crest * 0.20f);
    N = normalize(N + float3(wave1 * 0.06f, 0.0f, wave2 * 0.06f));
    roughness = 0.36f;
    metallic = 0.04f;
  } else if (surfMode == 4) {
    // Rich warm cedar-mahogany arched bridge planks (#b66b30 / #9c5522 in linear)
    float2 wp = input.worldPos.xz;
    float plank = frac(wp.y * 4.2f);
    float seam = smoothstep(0.03f, 0.11f, plank) * smoothstep(0.03f, 0.11f, 1.0f - plank);
    float grain = sin(wp.x * 16.0f + sin(wp.y * 5.0f) * 2.0f) * 0.020f;
    float tint = hash21(float2(floor(wp.y * 4.2f), 3.0f)) * 0.055f;
    float3 wood = float3(0.32f, 0.100f, 0.020f) + tint + grain;
    albedo = max(float3(0.04f, 0.012f, 0.004f), wood * lerp(0.42f, 1.0f, seam));
    N = normalize(N + float3(0.0f, 0.0f, (plank - 0.5f) * (1.0f - seam) * 0.28f));
  }

  if (unlit > 0.5f) {
    float3 col = linearToSrgb(acesToneMap(albedo + input.emissiveRough.rgb));
    return float4(col, alpha);
  }

  float3 V = normalize(gCamPosAndTime.xyz - input.worldPos);
  float3 L = normalize(gSunDirAndIntensity.xyz);
  float3 H = normalize(L + V);

  float ndotl = saturate(dot(N, L));
  float shadow = sampleShadow(input.shadowPos, ndotl);

  // Energy-conserving Three.js PBR (1/PI diffuse BRDF) -> rich saturation & crisp dark shadows!
  const float kInvPi = 0.318309886f;
  float hemiT = N.y * 0.5f + 0.5f;
  float3 ambient = lerp(gGroundColor.rgb, gSkyColor.rgb, hemiT) * (0.64f * kInvPi) * albedo;

  float specPow = lerp(128.0f, 8.0f, saturate(roughness));
  float specStr = lerp(0.03f, 0.72f, metallic) + (1.0f - roughness) * 0.16f;
  float spec = pow(saturate(dot(N, H)), specPow) * specStr;
  float3 diffColor = albedo * (1.0f - metallic * 0.72f);
  float3 specColor = lerp(float3(1.0f, 1.0f, 1.0f), albedo, metallic);
  float3 sunLight = (diffColor * kInvPi * ndotl + specColor * spec * ndotl) * gSunColor.rgb * gSunDirAndIntensity.w * shadow;

  float3 R = normalize(gRimDir.xyz);
  float rimNdotL = saturate(dot(N, R));
  float3 rimLight = (diffColor * kInvPi) * rimNdotL * gRimColor.rgb * 0.32f;

  float3 color = ambient + sunLight + rimLight + input.emissiveRough.rgb;

  // Zero-cost crisp hit flash white overlay
  if (hitFlash > 0.001f) {
    color = lerp(color, float3(1.35f, 1.35f, 1.35f), hitFlash * 0.62f);
  }

  float dist = length(gCamPosAndTime.xyz - input.worldPos);
  float fogT = saturate((dist - gFogColorAndStart.w) / max(1.0f, gFogEndAndShadow.x - gFogColorAndStart.w));
  color = lerp(color, gFogColorAndStart.rgb, fogT * 0.55f);

  color = linearToSrgb(acesToneMap(color * 1.03f));
  return float4(color, alpha);
}

struct BlitOut {
  float4 pos : SV_POSITION;
  float2 uv : TEXCOORD0;
};

BlitOut BlitVS(uint vid : SV_VertexID) {
  BlitOut o;
  float2 uv = float2((vid << 1) & 2, vid & 2);
  o.uv = uv;
  o.pos = float4(uv * float2(2.0f, -2.0f) + float2(-1.0f, 1.0f), 0.0f, 1.0f);
  return o;
}

float4 BlitPS(BlitOut input) : SV_TARGET {
  return gBlitTex.Sample(gLinearSampler, input.uv);
}

BlitOut LobbyBgVS(uint vid : SV_VertexID) {
  BlitOut o;
  float2 uv = float2((vid << 1) & 2, vid & 2);
  o.uv = uv;
  o.pos = float4(uv * float2(2.0f, -2.0f) + float2(-1.0f, 1.0f), 0.0f, 1.0f);
  return o;
}

float4 LobbyBgPS(BlitOut input) : SV_TARGET {
  float2 uv = input.uv;
  float2 res = max(float2(1.0f, 1.0f), gScreenParams.xy);
  float2 px = uv * res;
  float scale = res.y / 880.0f;
  float halfStep = 22.0f * max(0.5f, scale);

  // Clash Royale 45-degree diamond studio backdrop
  float2 p = px / halfStep;
  float2 dCoord = float2((p.x + p.y) * 0.5f, (p.y - p.x) * 0.5f);
  float2 cell = floor(dCoord);
  float chk = fmod(abs(cell.x + cell.y), 2.0f);

  float3 topCol = float3(0.165f, 0.494f, 0.910f);  // #2A7EE8
  float3 midCol = float3(0.094f, 0.341f, 0.745f);  // #1857BE
  float3 deepCol = float3(0.051f, 0.204f, 0.471f); // #0D3478

  float3 base = lerp(topCol, midCol, smoothstep(0.05f, 0.65f, uv.y));
  base = lerp(base, deepCol, smoothstep(0.58f, 1.00f, uv.y));

  float3 lightDia = base * 1.13f + float3(0.015f, 0.032f, 0.055f);
  float3 darkDia = base * 0.87f;
  float3 col = lerp(darkDia, lightDia, chk);

  // Center studio blue halo behind floating 3D diorama
  float2 haloDelta = (uv - float2(0.5f, 0.39f)) * float2(1.0f, res.y / res.x * 0.92f);
  float haloDist = length(haloDelta);
  float halo = exp(-haloDist * haloDist * 6.8f);
  float pulse = 0.92f + 0.08f * sin(gScreenParams.z * 1.8f);
  col += float3(0.14f, 0.36f, 0.68f) * halo * 0.62f * pulse;

  // Radial vignette toward #0D3478
  float2 vigD = (uv - float2(0.5f, 0.48f)) * float2(1.18f, 1.05f);
  float vig = smoothstep(0.38f, 0.92f, length(vigD));
  col = lerp(col, deepCol * 0.74f, vig * 0.76f);

  return float4(saturate(col), 1.0f);
}
)HLSL";

struct MeshBuilder {
  std::vector<Vertex3D> verts;
  std::vector<uint32_t> indices;

  void addBox(float cx, float cy, float cz, float w, float h, float d, float rotY = 0.0f) {
    float hx = w * 0.5f;
    float hy = h * 0.5f;
    float hz = d * 0.5f;
    float c = std::cos(rotY);
    float s = std::sin(rotY);

    auto addFace = [&](XMFLOAT3 n, XMFLOAT3 p0, XMFLOAT3 p1, XMFLOAT3 p2, XMFLOAT3 p3) {
      uint32_t base = static_cast<uint32_t>(verts.size());
      auto xf = [&](XMFLOAT3 p) -> XMFLOAT3 {
        return {cx + p.x * c + p.z * s, cy + p.y, cz - p.x * s + p.z * c};
      };
      XMFLOAT3 rn = {n.x * c + n.z * s, n.y, -n.x * s + n.z * c};
      verts.push_back({xf(p0), rn, {0, 0}});
      verts.push_back({xf(p1), rn, {1, 0}});
      verts.push_back({xf(p2), rn, {1, 1}});
      verts.push_back({xf(p3), rn, {0, 1}});
      indices.insert(indices.end(), {base, base + 1, base + 2, base, base + 2, base + 3});
    };

    addFace({0, 0, 1}, {-hx, -hy, hz}, {hx, -hy, hz}, {hx, hy, hz}, {-hx, hy, hz});
    addFace({0, 0, -1}, {hx, -hy, -hz}, {-hx, -hy, -hz}, {-hx, hy, -hz}, {hx, hy, -hz});
    addFace({1, 0, 0}, {hx, -hy, hz}, {hx, -hy, -hz}, {hx, hy, -hz}, {hx, hy, hz});
    addFace({-1, 0, 0}, {-hx, -hy, -hz}, {-hx, -hy, hz}, {-hx, hy, hz}, {-hx, hy, -hz});
    addFace({0, 1, 0}, {-hx, hy, hz}, {hx, hy, hz}, {hx, hy, -hz}, {-hx, hy, -hz});
    addFace({0, -1, 0}, {-hx, -hy, -hz}, {hx, -hy, -hz}, {hx, -hy, hz}, {-hx, -hy, hz});
  }

  void addTiltedBox(float cx, float cy, float cz, float w, float h, float d, float rx, float ry, float rz) {
    float hx = w * 0.5f;
    float hy = h * 0.5f;
    float hz = d * 0.5f;
    XMMATRIX rot = XMMatrixMultiply(XMMatrixMultiply(XMMatrixRotationZ(rz), XMMatrixRotationY(ry)), XMMatrixRotationX(rx));

    auto addFace = [&](XMFLOAT3 n, XMFLOAT3 p0, XMFLOAT3 p1, XMFLOAT3 p2, XMFLOAT3 p3) {
      uint32_t base = static_cast<uint32_t>(verts.size());
      auto xf = [&](XMFLOAT3 p) -> XMFLOAT3 {
        XMFLOAT3 r;
        XMStoreFloat3(&r, XMVector3TransformNormal(XMVectorSet(p.x, p.y, p.z, 0.0f), rot));
        return {cx + r.x, cy + r.y, cz + r.z};
      };
      XMFLOAT3 rn;
      XMStoreFloat3(&rn, XMVector3Normalize(XMVector3TransformNormal(XMVectorSet(n.x, n.y, n.z, 0.0f), rot)));
      verts.push_back({xf(p0), rn, {0, 0}});
      verts.push_back({xf(p1), rn, {1, 0}});
      verts.push_back({xf(p2), rn, {1, 1}});
      verts.push_back({xf(p3), rn, {0, 1}});
      indices.insert(indices.end(), {base, base + 1, base + 2, base, base + 2, base + 3});
    };

    addFace({0, 0, 1}, {-hx, -hy, hz}, {hx, -hy, hz}, {hx, hy, hz}, {-hx, hy, hz});
    addFace({0, 0, -1}, {hx, -hy, -hz}, {-hx, -hy, -hz}, {-hx, hy, -hz}, {hx, hy, -hz});
    addFace({1, 0, 0}, {hx, -hy, hz}, {hx, -hy, -hz}, {hx, hy, -hz}, {hx, hy, hz});
    addFace({-1, 0, 0}, {-hx, -hy, -hz}, {-hx, -hy, hz}, {-hx, hy, hz}, {-hx, hy, -hz});
    addFace({0, 1, 0}, {-hx, hy, hz}, {hx, hy, hz}, {hx, hy, -hz}, {-hx, hy, -hz});
    addFace({0, -1, 0}, {-hx, -hy, -hz}, {hx, -hy, -hz}, {hx, -hy, hz}, {-hx, -hy, hz});
  }

  void addHorizontalPlane(float cx, float y, float cz, float w, float d) {
    float hx = w * 0.5f;
    float hz = d * 0.5f;
    uint32_t base = static_cast<uint32_t>(verts.size());
    verts.push_back({{cx - hx, y, cz + hz}, {0, 1, 0}, {0, 1}});
    verts.push_back({{cx + hx, y, cz + hz}, {0, 1, 0}, {1, 1}});
    verts.push_back({{cx + hx, y, cz - hz}, {0, 1, 0}, {1, 0}});
    verts.push_back({{cx - hx, y, cz - hz}, {0, 1, 0}, {0, 0}});
    indices.insert(indices.end(), {base, base + 1, base + 2, base, base + 2, base + 3});
  }

  void addArchedBridgeDeck(float cx, float bw, float deckLen) {
    constexpr int segs = 16;
    float hw = (bw - 0.08f) * 0.5f;
    float halfH = 0.04f;
    for (int i = 0; i < segs; ++i) {
      float z0 = -deckLen * 0.5f + deckLen * (static_cast<float>(i) / segs);
      float z1 = -deckLen * 0.5f + deckLen * (static_cast<float>(i + 1) / segs);
      float t0 = z0 / deckLen;
      float t1 = z1 / deckLen;
      float y0 = 0.17f + (1.0f - 4.0f * t0 * t0) * 0.17f;
      float y1 = 0.17f + (1.0f - 4.0f * t1 * t1) * 0.17f;

      XMVECTOR pA = XMVectorSet(cx - hw, y1 + halfH, z1, 0);
      XMVECTOR pB = XMVectorSet(cx + hw, y1 + halfH, z1, 0);
      XMVECTOR pC = XMVectorSet(cx + hw, y0 + halfH, z0, 0);
      XMVECTOR n = XMVector3Normalize(XMVector3Cross(XMVectorSubtract(pB, pA), XMVectorSubtract(pC, pA)));
      XMFLOAT3 nf;
      XMStoreFloat3(&nf, n);
      uint32_t base = static_cast<uint32_t>(verts.size());
      verts.push_back({{cx - hw, y1 + halfH, z1}, nf, {0, static_cast<float>(i + 1) / segs}});
      verts.push_back({{cx + hw, y1 + halfH, z1}, nf, {1, static_cast<float>(i + 1) / segs}});
      verts.push_back({{cx + hw, y0 + halfH, z0}, nf, {1, static_cast<float>(i) / segs}});
      verts.push_back({{cx - hw, y0 + halfH, z0}, nf, {0, static_cast<float>(i) / segs}});
      indices.insert(indices.end(), {base, base + 1, base + 2, base, base + 2, base + 3});

      auto addSide = [&](float sx, XMFLOAT3 sn, bool flip) {
        uint32_t sb = static_cast<uint32_t>(verts.size());
        verts.push_back({{sx, y0 - halfH, z0}, sn, {0, 0}});
        verts.push_back({{sx, y1 - halfH, z1}, sn, {1, 0}});
        verts.push_back({{sx, y1 + halfH, z1}, sn, {1, 1}});
        verts.push_back({{sx, y0 + halfH, z0}, sn, {0, 1}});
        if (!flip) indices.insert(indices.end(), {sb, sb + 1, sb + 2, sb, sb + 2, sb + 3});
        else indices.insert(indices.end(), {sb, sb + 2, sb + 1, sb, sb + 3, sb + 2});
      };
      addSide(cx + hw, {1, 0, 0}, true);
      addSide(cx - hw, {-1, 0, 0}, false);
    }
  }
};

float hash2(float a, float b) {
  float s = std::sin(a * 127.1f + b * 311.7f) * 43758.5453f;
  return s - std::floor(s);
}

float lerpAngle(float current, float target, float alpha) {
  float diff = std::fmod(target - current + kPi, kTwoPi);
  if (diff < 0.0f) diff += kTwoPi;
  diff -= kPi;
  return current + diff * alpha;
}

XMMATRIX eulerXYZRowMatrix(float rx, float ry, float rz) {
  return XMMatrixMultiply(XMMatrixMultiply(XMMatrixRotationZ(rz), XMMatrixRotationY(ry)), XMMatrixRotationX(rx));
}

}  // namespace

Renderer3D::~Renderer3D() { shutdown(); }

float Renderer3D::rand01() {
  rngState_ = rngState_ * 1664525u + 1013904223u;
  return static_cast<float>((rngState_ >> 8) & 0xFFFFFFu) / static_cast<float>(0x1000000u);
}

bool Renderer3D::init(
    HWND hwnd,
    uint32_t width,
    uint32_t height,
    const std::filesystem::path& assetsDir,
    const GraphicsSettings& initialGfx,
    std::string* outErr,
    bool deferModelLoad) {
  hwnd_ = hwnd;
  width_ = std::max(1u, width);
  height_ = std::max(1u, height);
  gfx_ = initialGfx;
  sanitizeGraphicsSettings(gfx_);

  DXGI_SWAP_CHAIN_DESC scd = {};
  scd.BufferCount = 1;
  scd.BufferDesc.Width = width_;
  scd.BufferDesc.Height = height_;
  scd.BufferDesc.Format = DXGI_FORMAT_B8G8R8A8_UNORM;
  scd.BufferDesc.RefreshRate.Numerator = 60;
  scd.BufferDesc.RefreshRate.Denominator = 1;
  scd.BufferUsage = DXGI_USAGE_RENDER_TARGET_OUTPUT;
  scd.OutputWindow = hwnd_;
  scd.SampleDesc.Count = 1;
  scd.SampleDesc.Quality = 0;
  scd.Windowed = TRUE;
  scd.SwapEffect = DXGI_SWAP_EFFECT_DISCARD;

  UINT flags = D3D11_CREATE_DEVICE_BGRA_SUPPORT;
  const D3D_FEATURE_LEVEL levels[] = {D3D_FEATURE_LEVEL_11_1, D3D_FEATURE_LEVEL_11_0};
  D3D_FEATURE_LEVEL chosen = D3D_FEATURE_LEVEL_11_0;

  HRESULT hr = D3D11CreateDeviceAndSwapChain(
      nullptr, D3D_DRIVER_TYPE_HARDWARE, nullptr, flags, levels, 2,
      D3D11_SDK_VERSION, &scd, &swapChain_, &device_, &chosen, &ctx_);
  if (FAILED(hr)) {
    usingWarp_ = true;
    hr = D3D11CreateDeviceAndSwapChain(
        nullptr, D3D_DRIVER_TYPE_WARP, nullptr, flags, levels, 2,
        D3D11_SDK_VERSION, &scd, &swapChain_, &device_, &chosen, &ctx_);
    if (FAILED(hr)) {
      if (outErr) *outErr = "D3D11CreateDeviceAndSwapChain failed (Hardware & WARP)";
      return false;
    }
  }

  UINT q4 = 0;
  bool supports4x = !usingWarp_ && SUCCEEDED(device_->CheckMultisampleQualityLevels(DXGI_FORMAT_B8G8R8A8_UNORM, 4, &q4)) && q4 > 0;
  msaaSamples_ = (gfx_.msaaEnabled && supports4x) ? 4 : 1;

  if (!createRenderTargets(width_, height_)) {
    if (outErr) *outErr = "Failed to create D3D11 render targets";
    return false;
  }
  if (!createShadowResources(static_cast<uint32_t>(gfx_.shadowSize))) {
    if (outErr) *outErr = "Failed to create D3D11 shadow map";
    return false;
  }
  if (!createShaders(outErr)) return false;
  if (!createStates()) {
    if (outErr) *outErr = "Failed to create D3D11 pipeline states";
    return false;
  }
  if (!ensureInstanceBuffer(4096)) {
    if (outErr) *outErr = "Failed to create D3D11 instance buffer";
    return false;
  }

  createBuiltinGeometries();
  buildCampusArenaGeometry();
  if (deferModelLoad) {
    startAsyncGlbLoad(assetsDir);
  } else {
    loadAllGlbModels(assetsDir);
  }

  particles_.resize(gfx_.fullParticles ? 240u : 80u);
  updateCamera(0, 0.0f);
  return true;
}

void Renderer3D::shutdown() {
  stopAsyncGlbLoad();
  if (ctx_) ctx_->ClearState();
  glbModels_.clear();
  campusChunks_.clear();
  unitBoxMesh_ = {};
  unitPlaneMesh_ = {};
  unitRingMesh_ = {};
  unitDiscMesh_ = {};
  unitSphereMesh_ = {};
  unitConeMesh_ = {};
  sceneRtv_.Reset();
  sceneColorTex_.Reset();
  sceneResolvedSrv_.Reset();
  sceneResolvedTex_.Reset();
  backBufferRtv_.Reset();
  depthDsv_.Reset();
  depthTex_.Reset();
  backBuffer_.Reset();
  shadowSrv_.Reset();
  shadowDsv_.Reset();
  shadowTex_.Reset();
  shadowSampler_.Reset();
  linearSampler_.Reset();
  frameCb_.Reset();
  instanceVb_.Reset();
  instanceCapacity_ = 0;
  mainVs_.Reset();
  mainPs_.Reset();
  shadowVs_.Reset();
  blitVs_.Reset();
  blitPs_.Reset();
  lobbyBgVs_.Reset();
  lobbyBgPs_.Reset();
  inputLayout_.Reset();
  rsCullBack_.Reset();
  rsCullNone_.Reset();
  rsShadow_.Reset();
  dsDefault_.Reset();
  dsReadOnly_.Reset();
  dsDisabled_.Reset();
  bsOpaque_.Reset();
  bsAlpha_.Reset();
  swapChain_.Reset();
  ctx_.Reset();
  device_.Reset();
}

bool Renderer3D::createRenderTargets(uint32_t width, uint32_t height) {
  sceneRtv_.Reset();
  sceneColorTex_.Reset();
  sceneResolvedSrv_.Reset();
  sceneResolvedTex_.Reset();
  backBufferRtv_.Reset();
  depthDsv_.Reset();
  depthTex_.Reset();
  backBuffer_.Reset();

  if (FAILED(swapChain_->GetBuffer(0, IID_PPV_ARGS(&backBuffer_)))) return false;
  if (FAILED(device_->CreateRenderTargetView(backBuffer_.Get(), nullptr, &backBufferRtv_))) return false;

  float scale = static_cast<float>(gfx_.renderScalePct) / 100.0f;
  renderWidth_ = std::max(160u, static_cast<uint32_t>(std::lround(static_cast<float>(width) * scale)));
  renderHeight_ = std::max(120u, static_cast<uint32_t>(std::lround(static_cast<float>(height) * scale)));
  bool scaled = (renderWidth_ != width || renderHeight_ != height);

  if (msaaSamples_ > 1 || scaled) {
    D3D11_TEXTURE2D_DESC cd = {};
    cd.Width = renderWidth_;
    cd.Height = renderHeight_;
    cd.MipLevels = 1;
    cd.ArraySize = 1;
    cd.Format = DXGI_FORMAT_B8G8R8A8_UNORM;
    cd.SampleDesc.Count = msaaSamples_;
    cd.Usage = D3D11_USAGE_DEFAULT;
    cd.BindFlags = D3D11_BIND_RENDER_TARGET | ((msaaSamples_ == 1 && scaled) ? D3D11_BIND_SHADER_RESOURCE : 0);
    if (FAILED(device_->CreateTexture2D(&cd, nullptr, &sceneColorTex_))) return false;
    if (FAILED(device_->CreateRenderTargetView(sceneColorTex_.Get(), nullptr, &sceneRtv_))) return false;

    if (scaled) {
      if (msaaSamples_ > 1) {
        D3D11_TEXTURE2D_DESC rd = cd;
        rd.SampleDesc.Count = 1;
        rd.BindFlags = D3D11_BIND_SHADER_RESOURCE;
        if (FAILED(device_->CreateTexture2D(&rd, nullptr, &sceneResolvedTex_))) return false;
        if (FAILED(device_->CreateShaderResourceView(sceneResolvedTex_.Get(), nullptr, &sceneResolvedSrv_))) return false;
      } else {
        sceneResolvedTex_ = sceneColorTex_;
        if (FAILED(device_->CreateShaderResourceView(sceneColorTex_.Get(), nullptr, &sceneResolvedSrv_))) return false;
      }
    }
  } else {
    sceneRtv_ = backBufferRtv_;
  }

  D3D11_TEXTURE2D_DESC dd = {};
  dd.Width = renderWidth_;
  dd.Height = renderHeight_;
  dd.MipLevels = 1;
  dd.ArraySize = 1;
  dd.Format = DXGI_FORMAT_D24_UNORM_S8_UINT;
  dd.SampleDesc.Count = msaaSamples_;
  dd.Usage = D3D11_USAGE_DEFAULT;
  dd.BindFlags = D3D11_BIND_DEPTH_STENCIL;
  if (FAILED(device_->CreateTexture2D(&dd, nullptr, &depthTex_))) return false;
  if (FAILED(device_->CreateDepthStencilView(depthTex_.Get(), nullptr, &depthDsv_))) return false;

  return true;
}

void Renderer3D::resize(uint32_t width, uint32_t height) {
  if (!swapChain_ || width == 0 || height == 0) return;
  width_ = width;
  height_ = height;
  ctx_->OMSetRenderTargets(0, nullptr, nullptr);
  sceneRtv_.Reset();
  sceneColorTex_.Reset();
  sceneResolvedSrv_.Reset();
  sceneResolvedTex_.Reset();
  backBufferRtv_.Reset();
  depthDsv_.Reset();
  depthTex_.Reset();
  backBuffer_.Reset();
  swapChain_->ResizeBuffers(1, width_, height_, DXGI_FORMAT_B8G8R8A8_UNORM, 0);
  createRenderTargets(width_, height_);
}

void Renderer3D::applyGraphicsSettings(const GraphicsSettings& gfx) {
  GraphicsSettings next = gfx;
  sanitizeGraphicsSettings(next);
  if (!device_) {
    gfx_ = next;
    return;
  }

  bool needTargets = (next.renderScalePct != gfx_.renderScalePct) || (next.msaaEnabled != gfx_.msaaEnabled);
  bool needShadow = (next.shadowSize != gfx_.shadowSize);
  gfx_ = next;

  UINT q4 = 0;
  bool supports4x = !usingWarp_ && SUCCEEDED(device_->CheckMultisampleQualityLevels(DXGI_FORMAT_B8G8R8A8_UNORM, 4, &q4)) && q4 > 0;
  uint32_t newMsaa = (gfx_.msaaEnabled && supports4x) ? 4 : 1;
  if (newMsaa != msaaSamples_) {
    msaaSamples_ = newMsaa;
    needTargets = true;
    createStates();
  }
  if (needTargets) {
    ctx_->OMSetRenderTargets(0, nullptr, nullptr);
    createRenderTargets(width_, height_);
  }
  if (needShadow) {
    createShadowResources(static_cast<uint32_t>(gfx_.shadowSize));
  }
  particles_.resize(gfx_.fullParticles ? 240u : 80u);
}

bool Renderer3D::createShadowResources(uint32_t size) {
  shadowSrv_.Reset();
  shadowDsv_.Reset();
  shadowTex_.Reset();
  activeShadowSize_ = size;

  uint32_t allocSize = (size > 0) ? size : 16u;  // Keep valid SRV bound even when shadows disabled
  D3D11_TEXTURE2D_DESC td = {};
  td.Width = allocSize;
  td.Height = allocSize;
  td.MipLevels = 1;
  td.ArraySize = 1;
  td.Format = DXGI_FORMAT_R32_TYPELESS;
  td.SampleDesc.Count = 1;
  td.Usage = D3D11_USAGE_DEFAULT;
  td.BindFlags = D3D11_BIND_DEPTH_STENCIL | D3D11_BIND_SHADER_RESOURCE;
  if (FAILED(device_->CreateTexture2D(&td, nullptr, &shadowTex_))) return false;

  D3D11_DEPTH_STENCIL_VIEW_DESC dsvd = {};
  dsvd.Format = DXGI_FORMAT_D32_FLOAT;
  dsvd.ViewDimension = D3D11_DSV_DIMENSION_TEXTURE2D;
  if (FAILED(device_->CreateDepthStencilView(shadowTex_.Get(), &dsvd, &shadowDsv_))) return false;

  D3D11_SHADER_RESOURCE_VIEW_DESC srvd = {};
  srvd.Format = DXGI_FORMAT_R32_FLOAT;
  srvd.ViewDimension = D3D11_SRV_DIMENSION_TEXTURE2D;
  srvd.Texture2D.MipLevels = 1;
  if (FAILED(device_->CreateShaderResourceView(shadowTex_.Get(), &srvd, &shadowSrv_))) return false;

  if (!shadowSampler_) {
    D3D11_SAMPLER_DESC sd = {};
    sd.Filter = D3D11_FILTER_COMPARISON_MIN_MAG_LINEAR_MIP_POINT;
    sd.AddressU = D3D11_TEXTURE_ADDRESS_BORDER;
    sd.AddressV = D3D11_TEXTURE_ADDRESS_BORDER;
    sd.AddressW = D3D11_TEXTURE_ADDRESS_BORDER;
    sd.BorderColor[0] = sd.BorderColor[1] = sd.BorderColor[2] = sd.BorderColor[3] = 1.0f;
    sd.ComparisonFunc = D3D11_COMPARISON_LESS_EQUAL;
    if (FAILED(device_->CreateSamplerState(&sd, &shadowSampler_))) return false;
  }

  if (!linearSampler_) {
    D3D11_SAMPLER_DESC ls = {};
    ls.Filter = D3D11_FILTER_MIN_MAG_MIP_LINEAR;
    ls.AddressU = D3D11_TEXTURE_ADDRESS_CLAMP;
    ls.AddressV = D3D11_TEXTURE_ADDRESS_CLAMP;
    ls.AddressW = D3D11_TEXTURE_ADDRESS_CLAMP;
    if (FAILED(device_->CreateSamplerState(&ls, &linearSampler_))) return false;
  }

  XMVECTOR sunEye = XMVectorSet(22.0f * 1.4f, 26.0f * 1.4f, 14.0f * 1.4f, 1.0f);
  XMVECTOR target = XMVectorSet(0.0f, 0.0f, 0.0f, 1.0f);
  XMVECTOR up = XMVectorSet(0.0f, 1.0f, 0.0f, 0.0f);
  XMMATRIX lView = XMMatrixLookAtRH(sunEye, target, up);
  XMMATRIX lProj = XMMatrixOrthographicRH(44.0f, 52.0f, 4.0f, 118.0f);
  XMStoreFloat4x4(&lightViewProjMat_, XMMatrixMultiply(lView, lProj));
  return true;
}

bool Renderer3D::createShaders(std::string* outErr) {
  auto compile = [&](const char* entry, const char* target, ComPtr<ID3DBlob>& blob) -> bool {
    ComPtr<ID3DBlob> errBlob;
    HRESULT hr = D3DCompile(
        kShaderSource, std::strlen(kShaderSource), "quad_royale_instanced.hlsl",
        nullptr, nullptr, entry, target, D3DCOMPILE_OPTIMIZATION_LEVEL3, 0, &blob, &errBlob);
    if (FAILED(hr)) {
      if (outErr) {
        *outErr = std::string("HLSL compile failed (") + entry + "): " +
                  (errBlob ? std::string(static_cast<const char*>(errBlob->GetBufferPointer()), errBlob->GetBufferSize()) : "unknown");
      }
      return false;
    }
    return true;
  };

  ComPtr<ID3DBlob> vsBlob, psBlob, shadowBlob, blitVsBlob, blitPsBlob, lobbyVsBlob, lobbyPsBlob;
  if (!compile("MainVS", "vs_5_0", vsBlob)) return false;
  if (!compile("MainPS", "ps_5_0", psBlob)) return false;
  if (!compile("ShadowVS", "vs_5_0", shadowBlob)) return false;
  if (!compile("BlitVS", "vs_5_0", blitVsBlob)) return false;
  if (!compile("BlitPS", "ps_5_0", blitPsBlob)) return false;
  if (!compile("LobbyBgVS", "vs_5_0", lobbyVsBlob)) return false;
  if (!compile("LobbyBgPS", "ps_5_0", lobbyPsBlob)) return false;

  if (FAILED(device_->CreateVertexShader(vsBlob->GetBufferPointer(), vsBlob->GetBufferSize(), nullptr, &mainVs_))) return false;
  if (FAILED(device_->CreatePixelShader(psBlob->GetBufferPointer(), psBlob->GetBufferSize(), nullptr, &mainPs_))) return false;
  if (FAILED(device_->CreateVertexShader(shadowBlob->GetBufferPointer(), shadowBlob->GetBufferSize(), nullptr, &shadowVs_))) return false;
  if (FAILED(device_->CreateVertexShader(blitVsBlob->GetBufferPointer(), blitVsBlob->GetBufferSize(), nullptr, &blitVs_))) return false;
  if (FAILED(device_->CreatePixelShader(blitPsBlob->GetBufferPointer(), blitPsBlob->GetBufferSize(), nullptr, &blitPs_))) return false;
  if (FAILED(device_->CreateVertexShader(lobbyVsBlob->GetBufferPointer(), lobbyVsBlob->GetBufferSize(), nullptr, &lobbyBgVs_))) return false;
  if (FAILED(device_->CreatePixelShader(lobbyPsBlob->GetBufferPointer(), lobbyPsBlob->GetBufferSize(), nullptr, &lobbyBgPs_))) return false;

  const D3D11_INPUT_ELEMENT_DESC layout[] = {
      {"POSITION", 0, DXGI_FORMAT_R32G32B32_FLOAT, 0, offsetof(Vertex3D, pos), D3D11_INPUT_PER_VERTEX_DATA, 0},
      {"NORMAL", 0, DXGI_FORMAT_R32G32B32_FLOAT, 0, offsetof(Vertex3D, normal), D3D11_INPUT_PER_VERTEX_DATA, 0},
      {"TEXCOORD", 0, DXGI_FORMAT_R32G32_FLOAT, 0, offsetof(Vertex3D, uv), D3D11_INPUT_PER_VERTEX_DATA, 0},
      {"INSTANCE_W", 0, DXGI_FORMAT_R32G32B32A32_FLOAT, 1, offsetof(InstanceData, worldRow0), D3D11_INPUT_PER_INSTANCE_DATA, 1},
      {"INSTANCE_W", 1, DXGI_FORMAT_R32G32B32A32_FLOAT, 1, offsetof(InstanceData, worldRow1), D3D11_INPUT_PER_INSTANCE_DATA, 1},
      {"INSTANCE_W", 2, DXGI_FORMAT_R32G32B32A32_FLOAT, 1, offsetof(InstanceData, worldRow2), D3D11_INPUT_PER_INSTANCE_DATA, 1},
      {"INSTANCE_W", 3, DXGI_FORMAT_R32G32B32A32_FLOAT, 1, offsetof(InstanceData, worldRow3), D3D11_INPUT_PER_INSTANCE_DATA, 1},
      {"INSTANCE_COL", 0, DXGI_FORMAT_R32G32B32A32_FLOAT, 1, offsetof(InstanceData, baseColor), D3D11_INPUT_PER_INSTANCE_DATA, 1},
      {"INSTANCE_EM", 0, DXGI_FORMAT_R32G32B32A32_FLOAT, 1, offsetof(InstanceData, emissiveAndRough), D3D11_INPUT_PER_INSTANCE_DATA, 1},
      {"INSTANCE_META", 0, DXGI_FORMAT_R32G32B32A32_FLOAT, 1, offsetof(InstanceData, metalSurfUnlitHit), D3D11_INPUT_PER_INSTANCE_DATA, 1},
  };
  if (FAILED(device_->CreateInputLayout(layout, 10, vsBlob->GetBufferPointer(), vsBlob->GetBufferSize(), &inputLayout_))) return false;

  D3D11_BUFFER_DESC cbd = {};
  cbd.Usage = D3D11_USAGE_DYNAMIC;
  cbd.BindFlags = D3D11_BIND_CONSTANT_BUFFER;
  cbd.CPUAccessFlags = D3D11_CPU_ACCESS_WRITE;
  cbd.ByteWidth = sizeof(FrameCB);
  if (FAILED(device_->CreateBuffer(&cbd, nullptr, &frameCb_))) return false;

  return true;
}

bool Renderer3D::ensureInstanceBuffer(size_t count) {
  if (count <= instanceCapacity_ && instanceVb_) return true;
  size_t nextCap = std::max<size_t>(4096u, instanceCapacity_ * 2u);
  while (nextCap < count) nextCap *= 2u;

  D3D11_BUFFER_DESC bd = {};
  bd.ByteWidth = static_cast<UINT>(nextCap * sizeof(InstanceData));
  bd.Usage = D3D11_USAGE_DYNAMIC;
  bd.BindFlags = D3D11_BIND_VERTEX_BUFFER;
  bd.CPUAccessFlags = D3D11_CPU_ACCESS_WRITE;
  ComPtr<ID3D11Buffer> vb;
  if (FAILED(device_->CreateBuffer(&bd, nullptr, &vb))) return false;
  instanceVb_ = std::move(vb);
  instanceCapacity_ = nextCap;
  return true;
}

bool Renderer3D::createStates() {
  rsCullBack_.Reset();
  rsCullNone_.Reset();
  rsShadow_.Reset();
  dsDefault_.Reset();
  dsReadOnly_.Reset();
  dsDisabled_.Reset();
  bsOpaque_.Reset();
  bsAlpha_.Reset();

  D3D11_RASTERIZER_DESC rd = {};
  rd.FillMode = D3D11_FILL_SOLID;
  rd.CullMode = D3D11_CULL_BACK;
  rd.FrontCounterClockwise = TRUE;
  rd.DepthClipEnable = TRUE;
  rd.MultisampleEnable = (msaaSamples_ > 1) ? TRUE : FALSE;
  if (FAILED(device_->CreateRasterizerState(&rd, &rsCullBack_))) return false;

  rd.CullMode = D3D11_CULL_NONE;
  if (FAILED(device_->CreateRasterizerState(&rd, &rsCullNone_))) return false;

  rd.CullMode = D3D11_CULL_BACK;
  rd.MultisampleEnable = FALSE;
  rd.DepthBias = 100;
  rd.SlopeScaledDepthBias = 1.6f;
  if (FAILED(device_->CreateRasterizerState(&rd, &rsShadow_))) return false;

  D3D11_DEPTH_STENCIL_DESC dsd = {};
  dsd.DepthEnable = TRUE;
  dsd.DepthWriteMask = D3D11_DEPTH_WRITE_MASK_ALL;
  dsd.DepthFunc = D3D11_COMPARISON_LESS_EQUAL;
  if (FAILED(device_->CreateDepthStencilState(&dsd, &dsDefault_))) return false;

  dsd.DepthWriteMask = D3D11_DEPTH_WRITE_MASK_ZERO;
  if (FAILED(device_->CreateDepthStencilState(&dsd, &dsReadOnly_))) return false;

  dsd.DepthEnable = FALSE;
  if (FAILED(device_->CreateDepthStencilState(&dsd, &dsDisabled_))) return false;

  D3D11_BLEND_DESC bd = {};
  bd.RenderTarget[0].BlendEnable = FALSE;
  bd.RenderTarget[0].RenderTargetWriteMask = D3D11_COLOR_WRITE_ENABLE_ALL;
  if (FAILED(device_->CreateBlendState(&bd, &bsOpaque_))) return false;

  bd.RenderTarget[0].BlendEnable = TRUE;
  bd.RenderTarget[0].SrcBlend = D3D11_BLEND_SRC_ALPHA;
  bd.RenderTarget[0].DestBlend = D3D11_BLEND_INV_SRC_ALPHA;
  bd.RenderTarget[0].BlendOp = D3D11_BLEND_OP_ADD;
  bd.RenderTarget[0].SrcBlendAlpha = D3D11_BLEND_ONE;
  bd.RenderTarget[0].DestBlendAlpha = D3D11_BLEND_INV_SRC_ALPHA;
  bd.RenderTarget[0].BlendOpAlpha = D3D11_BLEND_OP_ADD;
  if (FAILED(device_->CreateBlendState(&bd, &bsAlpha_))) return false;

  return true;
}

bool Renderer3D::uploadMesh(const std::vector<Vertex3D>& verts, const std::vector<uint32_t>& indices, GpuMesh& outMesh) {
  if (verts.empty() || indices.empty()) return false;
  D3D11_BUFFER_DESC vbd = {};
  vbd.ByteWidth = static_cast<UINT>(verts.size() * sizeof(Vertex3D));
  vbd.Usage = D3D11_USAGE_IMMUTABLE;
  vbd.BindFlags = D3D11_BIND_VERTEX_BUFFER;
  D3D11_SUBRESOURCE_DATA vsd = {verts.data(), 0, 0};
  if (FAILED(device_->CreateBuffer(&vbd, &vsd, &outMesh.vb))) return false;

  D3D11_BUFFER_DESC ibd = {};
  ibd.ByteWidth = static_cast<UINT>(indices.size() * sizeof(uint32_t));
  ibd.Usage = D3D11_USAGE_IMMUTABLE;
  ibd.BindFlags = D3D11_BIND_INDEX_BUFFER;
  D3D11_SUBRESOURCE_DATA isd = {indices.data(), 0, 0};
  if (FAILED(device_->CreateBuffer(&ibd, &isd, &outMesh.ib))) return false;

  outMesh.indexCount = static_cast<UINT>(indices.size());
  return true;
}

void Renderer3D::createBuiltinGeometries() {
  MeshBuilder box;
  box.addBox(0, 0, 0, 1, 1, 1);
  uploadMesh(box.verts, box.indices, unitBoxMesh_);

  MeshBuilder plane;
  plane.addHorizontalPlane(0, 0, 0, 1, 1);
  uploadMesh(plane.verts, plane.indices, unitPlaneMesh_);

  MeshBuilder ring;
  constexpr int kSegs = 40;
  for (int i = 0; i <= kSegs; ++i) {
    float a = kTwoPi * (static_cast<float>(i) / kSegs);
    float c = std::cos(a), s = std::sin(a);
    ring.verts.push_back({{c * 0.86f, 0, s * 0.86f}, {0, 1, 0}, {0, 0}});
    ring.verts.push_back({{c * 1.00f, 0, s * 1.00f}, {0, 1, 0}, {1, 0}});
  }
  for (int i = 0; i < kSegs; ++i) {
    uint32_t b = static_cast<uint32_t>(i * 2);
    ring.indices.insert(ring.indices.end(), {b, b + 1, b + 3, b, b + 3, b + 2});
  }
  uploadMesh(ring.verts, ring.indices, unitRingMesh_);

  MeshBuilder disc;
  disc.verts.push_back({{0, 0, 0}, {0, 1, 0}, {0.5f, 0.5f}});
  for (int i = 0; i <= 28; ++i) {
    float a = kTwoPi * (static_cast<float>(i) / 28.0f);
    disc.verts.push_back({{std::cos(a), 0, std::sin(a)}, {0, 1, 0}, {0.5f + 0.5f * std::cos(a), 0.5f + 0.5f * std::sin(a)}});
  }
  for (int i = 1; i <= 28; ++i) {
    disc.indices.insert(disc.indices.end(), {0, static_cast<uint32_t>(i + 1), static_cast<uint32_t>(i)});
  }
  uploadMesh(disc.verts, disc.indices, unitDiscMesh_);

  // Smooth UV sphere (radius 1.0, CCW outward normals) for cannonballs, EMP energy dome & elixir puffs
  {
    MeshBuilder sph;
    constexpr int kStacks = 12;
    constexpr int kSlices = 18;
    for (int i = 0; i <= kStacks; ++i) {
      float v = static_cast<float>(i) / static_cast<float>(kStacks);
      float phi = kPi * v;
      float sp = std::sin(phi), cp = std::cos(phi);
      for (int j = 0; j <= kSlices; ++j) {
        float u = static_cast<float>(j) / static_cast<float>(kSlices);
        float theta = kTwoPi * u;
        float x = sp * std::cos(theta);
        float y = cp;
        float z = sp * std::sin(theta);
        sph.verts.push_back({{x, y, z}, {x, y, z}, {u, v}});
      }
    }
    const int stride = kSlices + 1;
    for (int i = 0; i < kStacks; ++i) {
      for (int j = 0; j < kSlices; ++j) {
        uint32_t v00 = static_cast<uint32_t>(i * stride + j);
        uint32_t v01 = v00 + 1;
        uint32_t v10 = v00 + static_cast<uint32_t>(stride);
        uint32_t v11 = v10 + 1;
        sph.indices.insert(sph.indices.end(), {v00, v01, v11, v00, v11, v10});
      }
    }
    uploadMesh(sph.verts, sph.indices, unitSphereMesh_);
  }

  // Sharp forward-pointing cone (base radius 1.0 at z=0, tip at z=1.0, CCW outward) for arrowheads & spikes
  {
    MeshBuilder cone;
    constexpr int kConeSegs = 16;
    uint32_t tipIdx = 0;
    cone.verts.push_back({{0.0f, 0.0f, 1.0f}, {0.0f, 0.0f, 1.0f}, {0.5f, 1.0f}});
    uint32_t ringStart = 1;
    for (int j = 0; j <= kConeSegs; ++j) {
      float th = kTwoPi * (static_cast<float>(j) / static_cast<float>(kConeSegs));
      float ct = std::cos(th), st = std::sin(th);
      XMFLOAT3 n = {ct * 0.707f, st * 0.707f, 0.707f};
      cone.verts.push_back({{ct, st, 0.0f}, n, {static_cast<float>(j) / kConeSegs, 0.0f}});
    }
    for (int j = 0; j < kConeSegs; ++j) {
      cone.indices.insert(cone.indices.end(), {tipIdx, ringStart + static_cast<uint32_t>(j), ringStart + static_cast<uint32_t>(j + 1)});
    }
    uint32_t baseCenter = static_cast<uint32_t>(cone.verts.size());
    cone.verts.push_back({{0.0f, 0.0f, 0.0f}, {0.0f, 0.0f, -1.0f}, {0.5f, 0.5f}});
    uint32_t baseRing = static_cast<uint32_t>(cone.verts.size());
    for (int j = 0; j <= kConeSegs; ++j) {
      float th = kTwoPi * (static_cast<float>(j) / static_cast<float>(kConeSegs));
      cone.verts.push_back({{std::cos(th), std::sin(th), 0.0f}, {0.0f, 0.0f, -1.0f}, {0.5f + 0.5f * std::cos(th), 0.5f + 0.5f * std::sin(th)}});
    }
    for (int j = 0; j < kConeSegs; ++j) {
      cone.indices.insert(cone.indices.end(), {baseCenter, baseRing + static_cast<uint32_t>(j + 1), baseRing + static_cast<uint32_t>(j)});
    }
    uploadMesh(cone.verts, cone.indices, unitConeMesh_);
  }
}

void Renderer3D::buildCampusArenaGeometry() {
  campusChunks_.clear();

  struct BatchKey {
    uint32_t hex;
    uint32_t emHex;
    bool castShadow;
    bool isBackdrop;
    bool operator==(const BatchKey&) const = default;
  };
  struct BatchBucket {
    BatchKey key;
    MeshBuilder mb;
  };
  std::vector<BatchBucket> buckets;

  auto findOrCreateBucket = [&](uint32_t hex, bool castShadow, uint32_t emHex, bool isBackdrop) -> MeshBuilder& {
    BatchKey k{hex, emHex, castShadow, isBackdrop};
    for (auto& b : buckets) {
      if (b.key == k) return b.mb;
    }
    buckets.push_back({k, {}});
    return buckets.back().mb;
  };

  auto addBatchedBox = [&](float x, float y, float z, float w, float h, float d, uint32_t hex,
                           bool castShadow = true, uint32_t emHex = 0, bool isBackdrop = false) {
    findOrCreateBucket(hex, castShadow, emHex, isBackdrop).addBox(x, y, z, w, h, d);
  };
  auto addBatchedTiltedBox = [&](float x, float y, float z, float w, float h, float d,
                                 float rx, float ry, float rz, uint32_t hex,
                                 bool castShadow = true, uint32_t emHex = 0, bool isBackdrop = false) {
    findOrCreateBucket(hex, castShadow, emHex, isBackdrop).addTiltedBox(x, y, z, w, h, d, rx, ry, rz);
  };

  // ==================== CORE DIORAMA (isBackdropChunk = false) ====================
  // Plinth cutaway (geological diorama island base)
  addBatchedBox(0, -1.9f, 0, 25.4f, 1.2f, 38.6f, 0x263142, false);
  addBatchedBox(0, -1.16f, 0, 24.8f, 0.36f, 38.0f, 0x4b382a, false);
  addBatchedBox(0, -0.84f, 0, 24.4f, 0.32f, 37.6f, 0xe7dec8, false);
  addBatchedBox(0, -0.42f, -9.85f, 24.1f, 0.78f, 17.6f, 0x5f9a49, false);
  addBatchedBox(0, -0.42f, 9.85f, 24.1f, 0.78f, 17.6f, 0x5f9a49, false);

  // Checkerboard grass lawn planes
  {
    MeshBuilder grass;
    grass.addHorizontalPlane(0, 0.042f, -9.85f, 24.1f, 17.6f);
    grass.addHorizontalPlane(0, 0.042f, 9.85f, 24.1f, 17.6f);
    StaticChunk chunk;
    if (uploadMesh(grass.verts, grass.indices, chunk.mesh)) {
      chunk.surfaceMode = 1;
      chunk.roughness = 0.94f;
      chunk.metallic = 0.0f;
      chunk.castShadow = false;
      campusChunks_.push_back(std::move(chunk));
    }
  }

  // Cobblestone walkways + curbs
  {
    MeshBuilder cobble;
    for (float lx : {-5.0f, 5.0f}) {
      cobble.addHorizontalPlane(lx, 0.048f, -5.55f, 2.08f, 8.9f);
      cobble.addHorizontalPlane(lx, 0.048f, 5.55f, 2.08f, 8.9f);
    }
    cobble.addHorizontalPlane(0.0f, 0.048f, -9.0f, 11.2f, 2.04f);
    cobble.addHorizontalPlane(0.0f, 0.048f, 9.0f, 11.2f, 2.04f);
    // Ceremonial central threshold aprons behind both King Towers
    cobble.addHorizontalPlane(0.0f, 0.048f, -15.3f, 7.6f, 2.6f);
    cobble.addHorizontalPlane(0.0f, 0.048f, 15.3f, 7.6f, 2.6f);
    StaticChunk chunk;
    if (uploadMesh(cobble.verts, cobble.indices, chunk.mesh)) {
      chunk.surfaceMode = 2;
      chunk.roughness = 0.90f;
      chunk.metallic = 0.02f;
      chunk.castShadow = false;
      campusChunks_.push_back(std::move(chunk));
    }
    for (float wy = 6.25f; wy <= 25.75f; wy += 0.5f) {
      if (wy >= RIVER_MIN_Y - 0.3f && wy <= RIVER_MAX_Y + 0.3f) continue;
      float z = wy - 16.0f;
      for (float cx : {-6.06f, -3.94f, 3.94f, 6.06f}) {
        addBatchedBox(cx, 0.045f, z, 0.12f, 0.09f, 0.46f, 0xd5ccb6, false);
      }
    }
  }

  // Riverbed, stone embankments, and animated alpine water surface
  addBatchedBox(0, -0.86f, 0, 24.0f, 0.22f, 2.4f, 0x164e63, false);
  for (float bx = -11.75f; bx <= 11.75f; bx += 0.48f) {
    for (float bankZ : {-1.06f, 1.06f}) {
      float n = hash2(bx * 2.0f, bankZ);
      uint32_t topCol = n > 0.78f ? 0x7a9668 : (n > 0.4f ? 0xf4efe2 : 0xd6ccb6);
      addBatchedBox(bx, 0.04f, bankZ, 0.45f, 0.16f, 0.22f, topCol, true);
      addBatchedBox(bx, -0.2f, bankZ * 0.96f, 0.46f, 0.32f, 0.16f, 0xd6ccb6, false);
      addBatchedBox(bx, -0.52f, bankZ * 0.94f, 0.46f, 0.32f, 0.16f, 0x475569, false);
    }
  }
  {
    MeshBuilder water;
    water.addHorizontalPlane(0, -0.20f, 0, 23.9f, 1.94f);
    StaticChunk chunk;
    if (uploadMesh(water.verts, water.indices, chunk.mesh)) {
      chunk.baseColor = {1, 1, 1, 0.92f};
      chunk.surfaceMode = 3;
      chunk.roughness = 0.20f;
      chunk.metallic = 0.08f;
      chunk.alphaBlend = true;
      chunk.castShadow = false;
      campusChunks_.push_back(std::move(chunk));
    }
  }

  // Dual arched timber bridges (0.21..0.38)
  {
    MeshBuilder bridges;
    for (const auto& b : BRIDGES) {
      float bx = b.centerX - 9.0f;
      float bw = b.xMax - b.xMin;
      bridges.addArchedBridgeDeck(bx, bw, 2.54f);
      for (float pz : {-0.72f, 0.72f}) {
        for (int sx = -1; sx <= 1; ++sx) {
          addBatchedBox(bx + sx * 0.78f, -0.34f, pz, 0.68f, 0.84f, 0.36f, sx == 0 ? 0xd6ccb6 : 0x7a9668, true);
        }
      }
      for (float sx : {bx - bw * 0.5f + 0.24f, bx, bx + bw * 0.5f - 0.24f}) {
        addBatchedBox(sx, 0.08f, 0, 0.22f, 0.16f, 2.58f, 0x5f3e29, true);
      }
      for (float rx : {bx - bw * 0.5f + 0.1f, bx + bw * 0.5f - 0.1f}) {
        addBatchedBox(rx, 0.49f, 0, 0.09f, 0.07f, 2.48f, 0x334155, true);
        addBatchedBox(rx, 0.34f, 0, 0.06f, 0.04f, 2.44f, 0x475569, true);
        for (float bz = -1.12f; bz <= 1.13f; bz += 0.28f) {
          float t = bz / 2.52f;
          float archLift = (1.0f - 4.0f * t * t) * 0.14f;
          addBatchedBox(rx, 0.32f + archLift, bz, 0.07f, 0.28f, 0.07f, 0x1e293b, true);
        }
        for (float bz : {-1.24f, 1.24f}) {
          addBatchedBox(rx, 0.30f, bz, 0.24f, 0.34f, 0.24f, 0xd6ccb6, true);
          addBatchedBox(rx, 0.50f, bz, 0.28f, 0.08f, 0.28f, 0xf4efe2, true);
          addBatchedBox(rx, 0.64f, bz, 0.18f, 0.20f, 0.18f, 0xfef08a, false, 0xfef08a);
          addBatchedBox(rx, 0.77f, bz, 0.24f, 0.06f, 0.24f, 0x1e293b, true);
        }
      }
    }
    StaticChunk chunk;
    if (uploadMesh(bridges.verts, bridges.indices, chunk.mesh)) {
      chunk.surfaceMode = 4;
      chunk.roughness = 0.86f;
      chunk.metallic = 0.02f;
      chunk.castShadow = true;
      campusChunks_.push_back(std::move(chunk));
    }
  }

  // Soft radial contact shadow batch under trees (split core vs backdrop)
  MeshBuilder treeShadowsCore;
  MeshBuilder treeShadowsBackdrop;
  auto addTree = [&](float cx, float cz, bool sakura, float sc, bool isBackdrop = false) {
    if (isBackdrop) treeShadowsBackdrop.addHorizontalPlane(cx, 0.052f, cz, 2.2f * sc, 2.2f * sc);
    else treeShadowsCore.addHorizontalPlane(cx, 0.052f, cz, 2.2f * sc, 2.2f * sc);
    addBatchedBox(cx, 0.55f * sc, cz, 0.24f * sc, 1.1f * sc, 0.24f * sc, 0x7c5338, true, 0, isBackdrop);
    uint32_t cA = sakura ? 0xe982a9 : 0x2d6d2e;
    uint32_t cB = sakura ? 0xf59ec0 : 0x48a243;
    uint32_t cC = sakura ? 0xfde2ec : 0x5ec052;
    addBatchedBox(cx, 1.38f * sc, cz, 0.96f * sc, 0.55f * sc, 0.96f * sc, cA, true, 0, isBackdrop);
    addBatchedBox(cx, 1.72f * sc, cz, 0.78f * sc, 0.46f * sc, 0.78f * sc, cB, true, 0, isBackdrop);
    addBatchedBox(cx, 2.02f * sc, cz, 0.48f * sc, 0.34f * sc, 0.48f * sc, cC, true, 0, isBackdrop);
  };
  auto addLamp = [&](float x, float z, float yBase = 0.0f, bool isBackdrop = false) {
    addBatchedBox(x, yBase + 0.12f, z, 0.24f, 0.24f, 0.24f, 0x1e293b, true, 0, isBackdrop);
    addBatchedBox(x, yBase + 0.86f, z, 0.09f, 1.24f, 0.09f, 0x1e293b, true, 0, isBackdrop);
    addBatchedBox(x, yBase + 1.63f, z, 0.22f, 0.22f, 0.22f, 0xfef08a, false, 0xfef08a, isBackdrop);
    addBatchedBox(x, yBase + 1.78f, z, 0.30f, 0.07f, 0.30f, 0x1e293b, true, 0, isBackdrop);
  };
  auto addPennant = [&](float x, float z, float yBase, bool isBlue, bool isBackdrop = true) {
    addBatchedBox(x, yBase + 0.16f, z, 0.34f, 0.32f, 0.34f, 0xd6ccb6, true, 0, isBackdrop);
    addBatchedBox(x, yBase + 1.45f, z, 0.10f, 2.35f, 0.10f, 0x334155, true, 0, isBackdrop);
    addBatchedBox(x, yBase + 2.66f, z, 0.22f, 0.20f, 0.22f, 0xfacc15, false, 0xf59e0b, isBackdrop);
    addBatchedBox(x, yBase + 2.38f, z, 0.68f, 0.08f, 0.08f, 0xfacc15, true, 0, isBackdrop);
    uint32_t cloth = isBlue ? 0x2563eb : 0xdc2626;
    uint32_t trim = 0xfacc15;
    addBatchedBox(x, yBase + 1.74f, z + (isBlue ? -0.06f : 0.06f), 0.52f, 1.18f, 0.06f, cloth, true, 0, isBackdrop);
    addBatchedBox(x, yBase + 1.18f, z + (isBlue ? -0.06f : 0.06f), 0.54f, 0.12f, 0.07f, trim, true, 0, isBackdrop);
  };
  auto addBleachers = [&](float x, float z, float facingSign) {
    addBatchedBox(x + facingSign * 0.4f, 0.08f, z, 1.6f, 0.16f, 4.6f, 0xe7dec8, true);
    for (int tier = 0; tier < 4; ++tier) {
      float tx = x + facingSign * (tier * 0.38f);
      float th = 0.22f + tier * 0.22f;
      addBatchedBox(tx, th * 0.5f + 0.1f, z, 0.36f, th, 4.4f, 0xd6ccb6, true);
      uint32_t seatCol = tier == 1 ? 0x2563eb : (tier == 2 ? 0xdc2626 : 0xfacc15);
      addBatchedBox(tx, th + 0.14f, z, 0.26f, 0.07f, 4.2f, seatCol, true);
    }
  };

  for (float sideSign : {-1.0f, 1.0f}) {
    float trackX = sideSign * 10.1f;
    for (float halfZ : {-9.0f, 9.0f}) {
      addBatchedBox(trackX, 0.025f, halfZ, 1.85f, 0.04f, 15.8f, 0xc96241, false);
      addBatchedBox(trackX - 0.86f, 0.052f, halfZ, 0.06f, 0.02f, 15.6f, 0xfaf6ec, false);
      addBatchedBox(trackX + 0.86f, 0.052f, halfZ, 0.06f, 0.02f, 15.6f, 0xfaf6ec, false);
      for (float dz = -7.2f; dz <= 7.2f; dz += 1.0f) {
        addBatchedBox(trackX, 0.054f, halfZ + dz, 0.06f, 0.02f, 0.48f, 0xfaf6ec, false);
      }
    }
    for (float hz = -15.2f; hz <= 15.2f; hz += 1.45f) {
      if (std::fabs(hz) < 1.9f) continue;
      float hx = sideSign * 9.12f;
      addBatchedBox(hx, 0.14f, hz, 0.38f, 0.26f, 1.15f, 0x2d6d2e, true);
      addBatchedBox(hx, 0.30f, hz, 0.26f, 0.16f, 0.95f, 0x347c36, true);
    }
    addBleachers(sideSign * 11.15f, -7.2f, sideSign);
    addBleachers(sideSign * 11.15f, 7.2f, sideSign);

    const float treeSpots[] = {-14.4f, -11.2f, -3.7f, 3.7f, 11.2f, 14.4f};
    for (int i = 0; i < 6; ++i) {
      addTree(sideSign * 11.35f, treeSpots[i], (i % 2) == 1, 0.92f + (i % 2) * 0.14f);
    }
    addLamp(sideSign * 9.25f, -2.1f);
    addLamp(sideSign * 9.25f, 2.1f);
    addLamp(sideSign * 9.25f, -11.0f);
    addLamp(sideSign * 9.25f, 11.0f);
  }

  for (float zSign : {-1.0f, 1.0f}) {
    float wz = zSign * 16.35f;
    // Split perimeter walls around a grand 8.2m ceremonial gateway opening
    for (float wxSide : {-1.0f, 1.0f}) {
      addBatchedBox(wxSide * 6.6f, 0.14f, wz, 5.0f, 0.28f, 0.44f, 0xd6ccb6, true);
      addBatchedBox(wxSide * 6.6f, 0.34f, wz, 5.15f, 0.10f, 0.50f, 0xf4efe2, true);
      for (float px = 4.2f; px <= 8.8f; px += 1.5f) {
        addBatchedBox(wxSide * px, 0.32f, wz, 0.34f, 0.44f, 0.56f, 0xe7dec8, true);
      }
      // Ceremonial stone gate piers flanking central gateway
      addBatchedBox(wxSide * 4.08f, 0.44f, wz, 0.62f, 0.88f, 0.66f, 0xe7dec8, true);
      addBatchedBox(wxSide * 4.08f, 0.92f, wz, 0.72f, 0.14f, 0.76f, 0xf4efe2, true);
      addBatchedBox(wxSide * 4.08f, 1.08f, wz, 0.28f, 0.22f, 0.28f, 0xfacc15, false, 0xf59e0b);
    }
    for (float tx : {-8.0f, -5.6f, 5.6f, 8.0f}) {
      addTree(tx, zSign * 17.65f, std::fabs(tx) > 6.5f, 0.95f);
    }
    addLamp(-3.45f, zSign * 16.55f);
    addLamp(3.45f, zSign * 16.55f);
  }

  // ==================== BATTLE STADIUM PANORAMA (isBackdropChunk = true) ====================
  // 1. Seamless surrounding campus turf & stadium floor (zero empty sky gaps!)
  {
    MeshBuilder bgGrass;
    bgGrass.addHorizontalPlane(0.0f, 0.036f, -27.0f, 58.0f, 16.6f);          // North forest apron
    bgGrass.addHorizontalPlane(-17.0f, 0.036f, 27.0f, 24.4f, 16.6f);        // South-West apron
    bgGrass.addHorizontalPlane(17.0f, 0.036f, 27.0f, 24.4f, 16.6f);         // South-East apron
    bgGrass.addHorizontalPlane(-20.2f, 0.036f, -9.9f, 16.2f, 17.6f);        // West North wing
    bgGrass.addHorizontalPlane(-20.2f, 0.036f, 9.9f, 16.2f, 17.6f);         // West South wing
    bgGrass.addHorizontalPlane(20.2f, 0.036f, -9.9f, 16.2f, 17.6f);         // East North wing
    bgGrass.addHorizontalPlane(20.2f, 0.036f, 9.9f, 16.2f, 17.6f);          // East South wing
    StaticChunk chunk;
    if (uploadMesh(bgGrass.verts, bgGrass.indices, chunk.mesh)) {
      chunk.surfaceMode = 1;
      chunk.roughness = 0.95f;
      chunk.metallic = 0.0f;
      chunk.castShadow = false;
      chunk.isBackdropChunk = true;
      campusChunks_.push_back(std::move(chunk));
    }
    // Lower sunken South courtyard floor beneath/beyond Grand Staircase
    addBatchedBox(0.0f, -1.96f, 29.5f, 11.0f, 0.36f, 12.0f, 0x334155, false, 0, true);
    addBatchedBox(0.0f, -1.78f, 29.5f, 9.8f, 0.12f, 11.4f, 0xd6ccb6, false, 0, true);
  }

  // 2. North Clocktower Gatehouse (Z = -16.8 .. -26.5)
  {
    // Stepped limestone terrace rising toward the gatehouse
    addBatchedBox(0.0f, 0.06f, -17.35f, 8.6f, 0.16f, 1.3f, 0xe7dec8, true, 0, true);
    addBatchedBox(0.0f, 0.18f, -18.35f, 9.4f, 0.24f, 1.1f, 0xf4efe2, true, 0, true);
    addBatchedBox(0.0f, 0.30f, -19.35f, 10.6f, 0.32f, 1.2f, 0xe7dec8, true, 0, true);
    addBatchedBox(0.0f, 0.28f, -22.9f, 17.8f, 0.58f, 6.4f, 0xd6ccb6, true, 0, true);
    addBatchedBox(0.0f, 0.58f, -22.9f, 17.6f, 0.10f, 6.2f, 0xf4efe2, false, 0, true);

    // Central Campus Main Hall & Clocktower Archway (X = 0, Z = -22.6)
    addBatchedBox(0.0f, 0.95f, -22.8f, 6.6f, 0.65f, 3.8f, 0x334155, true, 0, true);
    addBatchedBox(-2.1f, 2.65f, -22.8f, 2.2f, 2.95f, 3.4f, 0xe7dec8, true, 0, true);
    addBatchedBox(2.1f, 2.65f, -22.8f, 2.2f, 2.95f, 3.4f, 0xe7dec8, true, 0, true);
    addBatchedBox(0.0f, 3.65f, -22.8f, 6.4f, 1.05f, 3.4f, 0xe7dec8, true, 0, true);
    addBatchedBox(0.0f, 2.05f, -23.1f, 2.1f, 2.35f, 2.6f, 0x1e293b, false, 0, true);
    addBatchedBox(0.0f, 1.95f, -22.2f, 1.45f, 1.85f, 0.3f, 0xfef08a, false, 0xf59e0b, true);
    // Stone pilasters & cornice trim
    for (float px : {-3.05f, -1.15f, 1.15f, 3.05f}) {
      addBatchedBox(px, 2.65f, -21.02f, 0.42f, 3.15f, 0.28f, 0xf4efe2, true, 0, true);
    }
    addBatchedBox(0.0f, 4.22f, -22.8f, 6.85f, 0.24f, 3.85f, 0xf4efe2, true, 0, true);
    // Multi-tiered pitched crimson roof + clocktower belfry
    addBatchedTiltedBox(0.0f, 4.68f, -21.75f, 7.2f, 0.34f, 2.3f, 0.42f, 0.0f, 0.0f, 0xb91c1c, true, 0, true);
    addBatchedTiltedBox(0.0f, 4.68f, -23.85f, 7.2f, 0.34f, 2.3f, -0.42f, 0.0f, 0.0f, 0x991b1b, true, 0, true);
    addBatchedBox(0.0f, 5.25f, -22.8f, 2.9f, 1.55f, 2.6f, 0xe7dec8, true, 0, true);
    addBatchedBox(0.0f, 6.12f, -22.8f, 3.25f, 0.22f, 2.95f, 0xf4efe2, true, 0, true);
    addBatchedTiltedBox(0.0f, 6.62f, -22.05f, 3.45f, 0.28f, 1.85f, 0.56f, 0.0f, 0.0f, 0xdc2626, true, 0, true);
    addBatchedTiltedBox(0.0f, 6.62f, -23.55f, 3.45f, 0.28f, 1.85f, -0.56f, 0.0f, 0.0f, 0x991b1b, true, 0, true);
    addBatchedBox(0.0f, 7.35f, -22.8f, 0.26f, 0.95f, 0.26f, 0xfacc15, false, 0xf59e0b, true);
    // Golden Clock Crest on main tower facade with stone bezel ring & brass hands
    addBatchedBox(0.0f, 5.22f, -21.44f, 1.56f, 1.56f, 0.22f, 0xf4efe2, true, 0, true);
    addBatchedBox(0.0f, 5.22f, -21.35f, 1.38f, 1.38f, 0.18f, 0xd97706, true, 0, true);
    addBatchedBox(0.0f, 5.22f, -21.27f, 1.06f, 1.06f, 0.14f, 0x0f172a, false, 0, true);
    addBatchedBox(0.0f, 5.40f, -21.18f, 0.10f, 0.42f, 0.08f, 0xfef08a, false, 0xfacc15, true);
    addBatchedBox(0.18f, 5.22f, -21.18f, 0.36f, 0.10f, 0.08f, 0xfef08a, false, 0xfacc15, true);

    // Flanking Gatehouse Pavilions + Framed Arched Windows + Colonnade Wings
    for (float sx : {-1.0f, 1.0f}) {
      float fx = sx * 5.65f;
      addBatchedBox(fx, 0.95f, -22.0f, 3.4f, 0.65f, 3.2f, 0x334155, true, 0, true);
      addBatchedBox(fx, 2.45f, -22.0f, 3.1f, 2.55f, 2.9f, 0xe7dec8, true, 0, true);
      addBatchedBox(fx, 3.82f, -22.0f, 3.45f, 0.22f, 3.25f, 0xf4efe2, true, 0, true);
      addBatchedTiltedBox(fx, 4.30f, -21.2f, 3.65f, 0.28f, 1.95f, 0.48f, 0.0f, 0.0f, 0xb91c1c, true, 0, true);
      addBatchedTiltedBox(fx, 4.30f, -22.8f, 3.65f, 0.28f, 1.95f, -0.48f, 0.0f, 0.0f, 0x991b1b, true, 0, true);
      // Stone window surround, sill, dark frame & warm glowing multi-pane window
      addBatchedBox(fx, 2.52f, -20.53f, 1.24f, 1.66f, 0.16f, 0xcabfa8, true, 0, true);
      addBatchedBox(fx, 1.64f, -20.47f, 1.34f, 0.16f, 0.22f, 0xf4efe2, true, 0, true);
      addBatchedBox(fx, 2.54f, -20.49f, 1.02f, 1.40f, 0.16f, 0x1e293b, false, 0, true);
      addBatchedBox(fx, 2.52f, -20.45f, 0.80f, 1.16f, 0.16f, 0xfde047, false, 0xd97706, true);
      addBatchedBox(fx, 2.52f, -20.41f, 0.10f, 1.18f, 0.10f, 0x334155, false, 0, true);
      addBatchedBox(fx, 2.52f, -20.41f, 0.82f, 0.10f, 0.10f, 0x334155, false, 0, true);
      // Outer colonnade wing wall
      addBatchedBox(sx * 8.4f, 1.45f, -22.4f, 2.8f, 1.9f, 1.2f, 0xd6ccb6, true, 0, true);
      addBatchedBox(sx * 8.4f, 2.48f, -22.4f, 3.0f, 0.24f, 1.4f, 0xb91c1c, true, 0, true);
      // Swaying Red Team Pennants + Terrace Lanterns
      addPennant(sx * 3.55f, -19.2f, 0.55f, false, true);
      addPennant(sx * 7.65f, -19.2f, 0.55f, false, true);
      addLamp(sx * 2.25f, -18.75f, 0.32f, true);
    }

    // Lush Outer Forest Backdrop behind North Clocktower & Wings
    const float northTrees[][3] = {
        {-16.5f, -20.8f, 1.28f}, {-13.6f, -22.5f, 1.35f}, {-11.0f, -20.4f, 1.15f},
        {11.0f, -20.4f, 1.15f},  {13.6f, -22.5f, 1.35f},  {16.5f, -20.8f, 1.28f},
        {-15.2f, -26.2f, 1.45f}, {-10.4f, -26.8f, 1.40f}, {-6.2f, -27.8f, 1.38f},
        {6.2f, -27.8f, 1.38f},   {10.4f, -26.8f, 1.40f},  {15.2f, -26.2f, 1.45f},
        {-19.5f, -24.0f, 1.45f}, {19.5f, -24.0f, 1.45f},  {0.0f, -28.8f, 1.48f},
    };
    for (int i = 0; i < 15; ++i) {
      addTree(northTrees[i][0], northTrees[i][1], (i % 3) == 1, northTrees[i][2], true);
    }
  }

  // 3. South Ceremonial Grand Staircase (Z = +16.5 .. +24.8, cr_ref_action.png bottom!)
  {
    for (int step = 0; step < 9; ++step) {
      float sz = 16.65f + static_cast<float>(step) * 0.88f;
      float sy = -0.04f - static_cast<float>(step) * 0.20f;
      addBatchedBox(0.0f, sy - 0.14f, sz, 8.4f, 0.28f, 0.92f, 0xc7bca4, true, 0, true);
      addBatchedBox(0.0f, sy + 0.02f, sz, 8.48f, 0.08f, 0.94f, 0xf4efe2, true, 0, true);
    }
    // Flanking Stepped Balustrade Walls + Bronze Lamps + Blue Pennants
    for (float sx : {-1.0f, 1.0f}) {
      float bx = sx * 4.58f;
      for (int b = 0; b < 3; ++b) {
        float bz = 17.5f + static_cast<float>(b) * 2.75f;
        float by = 0.22f - static_cast<float>(b) * 0.56f;
        addBatchedBox(bx, by, bz, 0.68f, 0.95f, 2.75f, 0xd6ccb6, true, 0, true);
        addBatchedBox(bx, by + 0.52f, bz, 0.78f, 0.14f, 2.85f, 0xf4efe2, true, 0, true);
        addLamp(bx, bz - 0.5f, by + 0.58f, true);
      }
      addPennant(sx * 5.6f, 17.4f, 0.04f, true, true);
      // Flanking south garden terraces & trees
      addBatchedBox(sx * 9.5f, 0.22f, 19.6f, 6.8f, 0.44f, 4.2f, 0xd6ccb6, true, 0, true);
      addTree(sx * 7.8f, 19.8f, false, 1.18f, true);
      addTree(sx * 11.4f, 20.6f, true, 1.25f, true);
      addTree(sx * 8.8f, 24.4f, false, 1.30f, true);
      addTree(sx * 14.2f, 22.8f, true, 1.35f, true);
    }
  }

  // 4. East/West Stadium Bleacher Pavilions, Floodlight Masts & River Culvert Waterfalls
  for (float sideSign : {-1.0f, 1.0f}) {
    for (float halfZ : {-8.5f, 8.5f}) {
      bool isBlueHalf = (halfZ > 0.0f);
      float sxBase = sideSign * 13.6f;
      // Grandstand platform & 5-tier stepped seating
      addBatchedBox(sxBase + sideSign * 1.1f, 0.14f, halfZ, 3.6f, 0.28f, 9.2f, 0xd6ccb6, true, 0, true);
      for (int tier = 0; tier < 5; ++tier) {
        float tx = sxBase + sideSign * (tier * 0.52f);
        float th = 0.42f + tier * 0.38f;
        addBatchedBox(tx, th * 0.5f + 0.18f, halfZ, 0.50f, th, 8.8f, 0xe7dec8, true, 0, true);
        uint32_t seatC = isBlueHalf ? ((tier % 2 == 0) ? 0x2563eb : 0xfacc15)
                                    : ((tier % 2 == 0) ? 0xdc2626 : 0xfacc15);
        addBatchedBox(tx, th + 0.22f, halfZ, 0.36f, 0.10f, 8.6f, seatC, true, 0, true);
      }
      // Steel canopy columns + sloped pitched pavilion canopy roof
      for (float pz : {halfZ - 4.0f, halfZ, halfZ + 4.0f}) {
        addBatchedBox(sxBase + sideSign * 2.25f, 1.95f, pz, 0.22f, 3.5f, 0.22f, 0x334155, true, 0, true);
      }
      float canopyTilt = sideSign * -0.22f;
      addBatchedTiltedBox(
          sxBase + sideSign * 1.25f, 3.65f, halfZ,
          3.55f, 0.20f, 9.4f,
          0.0f, 0.0f, canopyTilt,
          isBlueHalf ? 0x1d4ed8 : 0xb91c1c, true, 0, true);
      addBatchedBox(sxBase - sideSign * 0.42f, 3.26f, halfZ, 0.16f, 0.20f, 9.45f, 0xfacc15, true, 0, true);
    }

    // Tall Stadium Floodlight Masts
    for (float fz : {-13.8f, -4.2f, 4.2f, 13.8f}) {
      float fx = sideSign * 16.0f;
      addBatchedBox(fx, 0.35f, fz, 0.65f, 0.70f, 0.65f, 0x334155, true, 0, true);
      addBatchedBox(fx, 3.25f, fz, 0.22f, 5.4f, 0.22f, 0x475569, true, 0, true);
      addBatchedTiltedBox(fx - sideSign * 0.28f, 6.05f, fz, 0.48f, 0.65f, 1.35f, 0.0f, 0.0f, sideSign * 0.38f, 0x1e293b, true, 0, true);
      addBatchedTiltedBox(fx - sideSign * 0.42f, 5.95f, fz, 0.14f, 0.52f, 1.18f, 0.0f, 0.0f, sideSign * 0.38f, 0xfef9c3, false, 0xfef08a, true);
    }

    // Outer stadium pine/sakura ring
    for (float oz : {-16.5f, -12.0f, -4.5f, 4.5f, 12.0f, 16.5f}) {
      addTree(sideSign * 18.8f, oz, (std::fabs(oz) > 10.0f), 1.32f, true);
    }

    // River Culvert Stone Arch Portals & Cascading Waterfall Chutes (X = ±12.0, Z = 0)
    float cx = sideSign * 12.05f;
    for (float cz : {-1.16f, 1.16f}) {
      addBatchedBox(cx, 0.42f, cz, 0.95f, 1.48f, 0.42f, 0xd6ccb6, true, 0, true);
      addBatchedBox(cx, 1.22f, cz, 1.05f, 0.16f, 0.48f, 0xf4efe2, true, 0, true);
    }
    addBatchedBox(cx, 0.88f, 0.0f, 0.92f, 0.46f, 2.75f, 0xe7dec8, true, 0, true);
    addBatchedBox(cx, 1.16f, 0.0f, 1.02f, 0.14f, 2.86f, 0xf4efe2, true, 0, true);
    addBatchedBox(cx + sideSign * 0.55f, -0.35f, 0.0f, 0.72f, 1.25f, 1.92f, 0x0f172a, false, 0, true);
    // Waterfall rocky chute & splash basin
    addBatchedBox(cx + sideSign * 1.45f, -1.95f, 0.0f, 2.8f, 0.45f, 3.2f, 0x0e7490, false, 0, true);
    addBatchedTiltedBox(cx + sideSign * 1.05f, -0.95f, 0.0f, 1.65f, 0.22f, 1.88f, 0.0f, 0.0f, sideSign * -0.78f, 0x38bdf8, false, 0x0284c7, true);
    addBatchedBox(cx + sideSign * 1.68f, -1.68f, 0.0f, 0.95f, 0.22f, 2.10f, 0xe0f7fa, false, 0xbae6fd, true);
  }

  if (!treeShadowsCore.verts.empty()) {
    StaticChunk aoChunk;
    if (uploadMesh(treeShadowsCore.verts, treeShadowsCore.indices, aoChunk.mesh)) {
      aoChunk.baseColor = {0, 0, 0, 0.42f};
      aoChunk.surfaceMode = 5;
      aoChunk.alphaBlend = true;
      aoChunk.castShadow = false;
      aoChunk.doubleSided = true;
      campusChunks_.push_back(std::move(aoChunk));
    }
  }
  if (!treeShadowsBackdrop.verts.empty()) {
    StaticChunk aoChunk;
    if (uploadMesh(treeShadowsBackdrop.verts, treeShadowsBackdrop.indices, aoChunk.mesh)) {
      aoChunk.baseColor = {0, 0, 0, 0.42f};
      aoChunk.surfaceMode = 5;
      aoChunk.alphaBlend = true;
      aoChunk.castShadow = false;
      aoChunk.doubleSided = true;
      aoChunk.isBackdropChunk = true;
      campusChunks_.push_back(std::move(aoChunk));
    }
  }

  for (auto& b : buckets) {
    StaticChunk chunk;
    if (uploadMesh(b.mb.verts, b.mb.indices, chunk.mesh)) {
      XMFLOAT3 col = srgbHexToLinear(b.key.hex);
      chunk.baseColor = {col.x, col.y, col.z, 1.0f};
      if (b.key.emHex != 0) {
        XMFLOAT3 em = srgbHexToLinear(b.key.emHex);
        chunk.emissive = {em.x * 0.85f, em.y * 0.85f, em.z * 0.85f};
        chunk.roughness = 0.25f;
      }
      chunk.castShadow = b.key.castShadow;
      chunk.isBackdropChunk = b.key.isBackdrop;
      campusChunks_.push_back(std::move(chunk));
    }
  }
}

void Renderer3D::uploadParsedGlbModel(const std::string& id, GlbModel&& cpuModel) {
  auto gpuModel = std::make_unique<GpuGlbModel>();
  gpuModel->cpu = std::move(cpuModel);
  gpuModel->meshPrims.resize(gpuModel->cpu.meshes.size());
  bool ok = true;
  for (size_t mi = 0; mi < gpuModel->cpu.meshes.size(); ++mi) {
    const auto& cm = gpuModel->cpu.meshes[mi];
    gpuModel->meshPrims[mi].reserve(cm.primitives.size());
    for (const auto& cp : cm.primitives) {
      GpuPrimitive gp;
      gp.materialIndex = cp.materialIndex;
      if (uploadMesh(cp.vertices, cp.indices, gp.mesh)) {
        gpuModel->meshPrims[mi].push_back(std::move(gp));
      } else {
        ok = false;
      }
    }
  }
  if (ok) {
    modelSummary_.loadedCount++;
    modelSummary_.totalTriangles += gpuModel->cpu.totalTriangles;
    glbModels_[id] = std::move(gpuModel);
  } else {
    modelSummary_.failedModels.push_back(id + ": GPU upload failed");
  }
}

void Renderer3D::loadAllGlbModels(const std::filesystem::path& assetsDir) {
  stopAsyncGlbLoad();
  glbModels_.clear();
  modelSummary_ = ModelLoadSummary{};
  modelSummary_.totalExpected = static_cast<int>(ALL_MODEL_IDS.size());
  modelLoaderDone_.store(true);

  for (const char* id : ALL_MODEL_IDS) {
    std::filesystem::path p = assetsDir / "models" / (std::string(id) + ".glb");
    GlbModel cpu;
    std::string err;
    if (!loadGlbFromFile(p, id, cpu, &err)) {
      modelSummary_.failedModels.push_back(std::string(id) + ": " + err);
      continue;
    }
    uploadParsedGlbModel(id, std::move(cpu));
  }
}

void Renderer3D::startAsyncGlbLoad(const std::filesystem::path& assetsDir) {
  stopAsyncGlbLoad();
  glbModels_.clear();
  modelSummary_ = ModelLoadSummary{};
  modelSummary_.totalExpected = static_cast<int>(ALL_MODEL_IDS.size());
  {
    std::lock_guard<std::mutex> lock(pendingGlbMutex_);
    pendingGlbQueue_.clear();
  }
  modelLoaderStop_.store(false);
  modelLoaderDone_.store(false);

  modelLoaderThread_ = std::thread([this, assetsDir]() {
    for (const char* id : ALL_MODEL_IDS) {
      if (modelLoaderStop_.load()) break;
      PendingGlbItem item;
      item.id = id;
      std::filesystem::path p = assetsDir / "models" / (std::string(id) + ".glb");
      item.ok = loadGlbFromFile(p, id, item.cpu, &item.err);
      if (modelLoaderStop_.load()) break;
      {
        std::lock_guard<std::mutex> lock(pendingGlbMutex_);
        pendingGlbQueue_.push_back(std::move(item));
      }
    }
    modelLoaderDone_.store(true);
  });
}

void Renderer3D::stopAsyncGlbLoad() {
  modelLoaderStop_.store(true);
  if (modelLoaderThread_.joinable()) {
    modelLoaderThread_.join();
  }
  {
    std::lock_guard<std::mutex> lock(pendingGlbMutex_);
    pendingGlbQueue_.clear();
  }
  modelLoaderDone_.store(true);
}

int Renderer3D::stepProgressiveModelUpload(int maxPerFrame) {
  if (!device_ || maxPerFrame <= 0) return 0;
  int uploaded = 0;
  for (int i = 0; i < maxPerFrame; ++i) {
    PendingGlbItem item;
    {
      std::lock_guard<std::mutex> lock(pendingGlbMutex_);
      if (pendingGlbQueue_.empty()) break;
      item = std::move(pendingGlbQueue_.front());
      pendingGlbQueue_.pop_front();
    }
    if (item.ok) {
      uploadParsedGlbModel(item.id, std::move(item.cpu));
    } else {
      modelSummary_.failedModels.push_back(item.id + ": " + item.err);
    }
    ++uploaded;
  }
  return uploaded;
}

bool Renderer3D::allModelsReady() const {
  if (!modelLoaderDone_.load()) return false;
  std::lock_guard<std::mutex> lock(pendingGlbMutex_);
  return pendingGlbQueue_.empty();
}

void Renderer3D::resetMatchVisuals() {
  towerStates_.clear();
  unitStates_.clear();
  trapStates_.clear();
  for (auto& p : particles_) p.active = false;
  ringVfx_.clear();
  dyingGhosts_.clear();
  launchingCrowns_.clear();
  puffVfx_.clear();
  sphereBlastVfx_.clear();
  lightningBoltVfx_.clear();
  projOrigins_.clear();
  seenVfxIds_.clear();
  seenVfxOrder_.clear();
  startSwoopTimer_ = 0.0f;
  shakeTimer_ = 0.0f;
  shakeDuration_ = 0.25f;
  shakeIntensity_ = 0.0f;
}

void Renderer3D::triggerMatchStartSwoop() {
  startSwoopTimer_ = 0.90f;
}

void Renderer3D::triggerTowerDestroyedVfx(float wx, float wy, bool isKing) {
  float tx = wx - 9.0f;
  float tz = wy - 16.0f;
  XMFLOAT3 pos = {tx, 0.9f, tz};
  // Tiered impact shake: Princess (0.42 world units) vs King (0.68 world units)
  triggerShake(isKing ? 8.5f : 5.25f, isKing ? 0.48f : 0.34f);
  spawnParticleBurst(pos, isKing ? 38 : 26, 0xfacc15, isKing ? 0.36f : 0.30f, isKing ? 6.8f : 5.6f, isKing ? 1.05f : 0.85f);
  spawnParticleBurst(pos, isKing ? 24 : 16, 0xd6ccb6, isKing ? 0.38f : 0.32f, isKing ? 5.8f : 4.6f, isKing ? 0.95f : 0.78f);
  spawnParticleBurst({tx, 1.3f, tz}, isKing ? 16 : 10, 0xfef3c7, 0.42f, 4.4f, 0.45f, 3.0f);
  XMFLOAT3 flash = srgbHexToLinear(0xfff7ed);
  ringVfx_.push_back({{tx, 0.28f, tz}, {flash.x, flash.y, flash.z, 0.98f}, 0.4f, isKing ? 4.2f : 3.0f, 0.28f, 0.28f});
  XMFLOAT3 gold = srgbHexToLinear(0xfacc15);
  ringVfx_.push_back({{tx, 0.18f, tz}, {gold.x, gold.y, gold.z, 0.96f}, 0.5f, isKing ? 5.2f : 3.8f, 0.62f, 0.62f});
  if (isKing) {
    XMFLOAT3 amber = srgbHexToLinear(0xf97316);
    ringVfx_.push_back({{tx, 0.24f, tz}, {amber.x, amber.y, amber.z, 0.92f}, 0.3f, 6.4f, 0.78f, 0.78f});
  }
  launchingCrowns_.push_back({tx, tz, 0.92f, 0.92f, isKing});
}

void Renderer3D::triggerShake(float intensity, float duration) {
  if (intensity >= shakeIntensity_ || shakeTimer_ <= 0.01f) {
    shakeIntensity_ = std::max(shakeIntensity_, intensity);
    shakeDuration_ = std::max(0.08f, std::max(shakeDuration_, duration));
  }
  shakeTimer_ = std::max(shakeTimer_, duration);
}

void Renderer3D::seedTrailHpForSmokeTest(const std::string& id, bool isTower, float trailHp) {
  if (isTower) {
    auto it = towerStates_.find(id);
    if (it != towerStates_.end()) {
      it->second.trailHp = trailHp;
      it->second.drainHoldTimer = 0.12f;
    }
  } else {
    auto it = unitStates_.find(id);
    if (it != unitStates_.end()) {
      it->second.trailHp = trailHp;
      it->second.drainHoldTimer = 0.12f;
    }
  }
}

void Renderer3D::addOptimisticDeployRing(float wx, float wy, float radius, bool isMine) {
  XMFLOAT3 col = srgbHexToLinear(isMine ? 0x5ac8fa : 0xf87171);
  float gy = getTerrainHeight(wx, wy);
  ringVfx_.push_back({{wx - 9.0f, gy + 0.08f, wy - 16.0f}, {col.x, col.y, col.z, 0.92f}, 0.25f, std::max(1.1f, radius), 0.26f, 0.26f});
}

void Renderer3D::updateCamera(int mySide, float dt) {
  float aspect = static_cast<float>(width_) / static_cast<float>(std::max(1u, height_));

  if (lobbyShowcase_) {
    const float fovDeg = 32.0f;
    const float fovRad = XMConvertToRadians(fovDeg);
    const float tanHalfY = std::tan(fovRad * 0.5f);
    const float tanHalfX = tanHalfY * std::max(0.35f, aspect);

    const float yaw = 0.48f + std::sin(lastTimeSec_ * 0.32f) * 0.14f;
    const float pitch = 0.56f;
    const float cp = std::cos(pitch);
    const float sp = std::sin(pitch);
    const float cy = std::cos(yaw);
    const float sy = std::sin(yaw);

    // Direction from diorama center toward camera eye
    XMVECTOR dir = XMVector3Normalize(XMVectorSet(sy * cp, sp, cy * cp, 0.0f));
    XMVECTOR fwd = XMVectorNegate(dir);
    XMVECTOR worldUp = XMVectorSet(0.0f, 1.0f, 0.0f, 0.0f);
    XMVECTOR camRight = XMVector3Normalize(XMVector3Cross(fwd, worldUp));
    XMVECTOR camUp = XMVector3Cross(camRight, fwd);

    // Fit diorama cleanly between top progress cards and bottom arena_pedestal scroll ribbon
    float distW = 21.4f / (0.91f * tanHalfX);
    float distH = 14.8f / (0.39f * tanHalfY);
    float dist = std::max(distW, distH);

    // Shift look-at target down along camUp so diorama projects cleanly centered in showcase bay
    float verticalBias = (aspect < 0.85f) ? 0.235f : 0.05f;
    XMVECTOR target = XMVectorScale(camUp, -verticalBias * dist * tanHalfY);
    XMVECTOR eye = XMVectorAdd(target, XMVectorScale(dir, dist));

    XMStoreFloat3(&camPos_, eye);
    XMMATRIX view = XMMatrixLookAtRH(eye, target, worldUp);
    XMMATRIX proj = XMMatrixPerspectiveFovRH(fovRad, aspect, 0.5f, 340.0f);
    XMMATRIX vp = XMMatrixMultiply(view, proj);
    XMStoreFloat4x4(&viewMat_, view);
    XMStoreFloat4x4(&projMat_, proj);
    XMStoreFloat4x4(&viewProjMat_, vp);
    return;
  }

  float sign = (mySide == 0) ? 1.0f : -1.0f;

  // 33-deg Clash Royale perspective framing: towers & buildings show strong vertical facades
  // while both Blue King Tower (incl. HP bar above tray) and Red King Tower (below top HUD) stay unclipped.
  float distScale = 1.0f;
  float targetZ = 1.75f * sign;
  if (aspect <= 0.82f) {
    distScale = std::max(1.28f, 0.75f / std::max(0.38f, aspect));
    targetZ = 1.75f * sign;
  } else {
    float t = std::clamp((aspect - 0.82f) / 0.48f, 0.0f, 1.0f);
    distScale = 1.28f + (1.02f - 1.28f) * t;
    targetZ = (1.75f + (1.35f - 1.75f) * t) * sign;
  }

  // 0.9s Clash Royale Match-Start Camera Swoop (non-blocking easeOutCubic into standard portrait framing)
  float swoopInv = 0.0f;
  if (startSwoopTimer_ > 0.0f) {
    startSwoopTimer_ = std::max(0.0f, startSwoopTimer_ - dt);
    float u = 1.0f - (startSwoopTimer_ / 0.90f);
    float ease = 1.0f - (1.0f - u) * (1.0f - u) * (1.0f - u);
    swoopInv = 1.0f - ease;
    distScale *= (1.0f + 0.22f * swoopInv);
    targetZ -= 2.2f * sign * swoopInv;
  }

  camPos_ = {0.0f, (37.8f + 9.0f * swoopInv) * distScale, (32.2f + 5.5f * swoopInv) * sign * distScale};

  if (shakeTimer_ > 0.0f) {
    shakeTimer_ = std::max(0.0f, shakeTimer_ - dt);
    float ratio = shakeTimer_ / std::max(0.08f, shakeDuration_);
    float mag = shakeIntensity_ * 0.08f * ratio;
    camPos_.x += (rand01() - 0.5f) * mag;
    camPos_.y += (rand01() - 0.5f) * mag;
    if (shakeTimer_ == 0.0f) {
      shakeIntensity_ = 0.0f;
      shakeDuration_ = 0.25f;
    }
  }

  XMVECTOR eye = XMLoadFloat3(&camPos_);
  XMVECTOR target = XMVectorSet(0.0f, 0.0f, targetZ, 1.0f);
  XMVECTOR up = XMVectorSet(0.0f, 1.0f, 0.0f, 0.0f);
  XMMATRIX view = XMMatrixLookAtRH(eye, target, up);
  XMMATRIX proj = XMMatrixPerspectiveFovRH(XMConvertToRadians(33.0f), aspect, 0.5f, 280.0f);
  XMMATRIX vp = XMMatrixMultiply(view, proj);

  XMStoreFloat4x4(&viewMat_, view);
  XMStoreFloat4x4(&projMat_, proj);
  XMStoreFloat4x4(&viewProjMat_, vp);
}

ScreenPoint Renderer3D::worldToScreen(float wx, float wy, float elevation) const {
  XMVECTOR wp = XMVectorSet(wx - 9.0f, elevation, wy - 16.0f, 1.0f);
  XMMATRIX vp = XMLoadFloat4x4(&viewProjMat_);
  XMVECTOR clip = XMVector4Transform(wp, vp);
  XMFLOAT4 c;
  XMStoreFloat4(&c, clip);
  if (c.w <= 0.0001f) return {0, 0, false};
  float ndcX = c.x / c.w;
  float ndcY = c.y / c.w;
  float ndcZ = c.z / c.w;
  if (ndcZ < 0.0f || ndcZ > 1.0f) return {0, 0, false};
  return {
      (ndcX * 0.5f + 0.5f) * static_cast<float>(width_),
      (-ndcY * 0.5f + 0.5f) * static_cast<float>(height_),
      true,
  };
}

ScreenPoint Renderer3D::getTowerScreenPos(const std::string& towerId) const {
  auto it = towerStates_.find(towerId);
  if (it == towerStates_.end()) return {static_cast<float>(width_) * 0.5f, static_cast<float>(height_) * 0.35f, false};
  float elev = (it->second.isKing ? 2.4f : 2.1f) * TOWER_VISUAL_SCALE;
  return worldToScreen(it->second.worldX, it->second.worldY, elev);
}

WorldPoint Renderer3D::screenToWorld(float sx, float sy) const {
  float ndcX = (sx / static_cast<float>(std::max(1u, width_))) * 2.0f - 1.0f;
  float ndcY = -(sy / static_cast<float>(std::max(1u, height_))) * 2.0f + 1.0f;
  XMMATRIX invVp = XMMatrixInverse(nullptr, XMLoadFloat4x4(&viewProjMat_));

  XMVECTOR pNear = XMVector3TransformCoord(XMVectorSet(ndcX, ndcY, 0.0f, 1.0f), invVp);
  XMVECTOR pFar = XMVector3TransformCoord(XMVectorSet(ndcX, ndcY, 1.0f, 1.0f), invVp);
  XMVECTOR dir = XMVectorSubtract(pFar, pNear);

  XMFLOAT3 o, d;
  XMStoreFloat3(&o, pNear);
  XMStoreFloat3(&d, dir);
  if (std::fabs(d.y) < 1e-5f) return {9.0f, 20.0f, false};

  float t = -o.y / d.y;
  if (t < 0.0f) return {9.0f, 20.0f, false};

  float hitX = o.x + d.x * t;
  float hitZ = o.z + d.z * t;
  return {
      std::clamp(hitX + 9.0f, 0.7f, ARENA_WIDTH - 0.7f),
      std::clamp(hitZ + 16.0f, 1.0f, ARENA_HEIGHT - 1.0f),
      true,
  };
}

float Renderer3D::getUnitTrailHp(const std::string& id, float fallback) const {
  auto it = unitStates_.find(id);
  return it != unitStates_.end() ? it->second.trailHp : fallback;
}

float Renderer3D::getTowerTrailHp(const std::string& id, float fallback) const {
  auto it = towerStates_.find(id);
  return it != towerStates_.end() ? it->second.trailHp : fallback;
}

void Renderer3D::getUnitVisualPos(const std::string& id, float fallbackX, float fallbackY, float& outX, float& outY) const {
  auto it = unitStates_.find(id);
  if (it != unitStates_.end()) {
    outX = it->second.visX;
    outY = it->second.visY;
  } else {
    outX = fallbackX;
    outY = fallbackY;
  }
}

void Renderer3D::emitGlbModel(
    const GpuGlbModel& model,
    bool isMine,
    const XMMATRIX& rootWorld,
    const JointPose& pose,
    float alphaOverride,
    bool castShadow,
    float hitFlash,
    int surfaceModeOverride,
    uint32_t emissiveTintHex,
    float emissiveIntensity) {
  const auto& mats = isMine ? model.cpu.materials : model.cpu.enemyMaterials;
  for (int rootIdx : model.cpu.rootNodes) {
    emitGlbNodeRecursive(
        model, mats, rootIdx, rootWorld, pose, alphaOverride, castShadow, hitFlash,
        surfaceModeOverride, emissiveTintHex, emissiveIntensity, 0);
  }
}

void Renderer3D::emitGlbNodeRecursive(
    const GpuGlbModel& model,
    const std::vector<GlbMaterial>& mats,
    int nodeIdx,
    const XMMATRIX& parentWorld,
    const JointPose& pose,
    float alphaOverride,
    bool castShadow,
    float hitFlash,
    int surfaceModeOverride,
    uint32_t emissiveTintHex,
    float emissiveIntensity,
    int depth) {
  constexpr int kMaxNodeDepth = 64;
  if (depth > kMaxNodeDepth || nodeIdx < 0 || static_cast<size_t>(nodeIdx) >= model.cpu.nodes.size()) return;
  const auto& node = model.cpu.nodes[static_cast<size_t>(nodeIdx)];

  XMMATRIX local = XMLoadFloat4x4(&node.localMatrix);
  if (node.jointIndex >= 0 && static_cast<size_t>(node.jointIndex) < kJointCount) {
    const auto& ov = pose[static_cast<size_t>(node.jointIndex)];
    if (ov.active) {
      if (!ov.visible) return;
      XMMATRIX ms = XMMatrixScaling(
          node.restScale.x * ov.scaleMul.x,
          node.restScale.y * ov.scaleMul.y,
          node.restScale.z * ov.scaleMul.z);
      XMMATRIX rAnim = eulerXYZRowMatrix(ov.eulerXYZ.x, ov.eulerXYZ.y, ov.eulerXYZ.z);
      XMMATRIX mr = ov.replaceRotation ? rAnim : XMMatrixMultiply(XMMatrixRotationQuaternion(XMLoadFloat4(&node.restQuat)), rAnim);
      XMMATRIX mt = XMMatrixTranslation(
          node.restPos.x + ov.posOffset.x,
          node.restPos.y + ov.posOffset.y,
          node.restPos.z + ov.posOffset.z);
      local = XMMatrixMultiply(XMMatrixMultiply(ms, mr), mt);
    }
  }

  XMMATRIX world = XMMatrixMultiply(local, parentWorld);

  if (node.meshIndex >= 0 && static_cast<size_t>(node.meshIndex) < model.meshPrims.size()) {
    for (const auto& prim : model.meshPrims[static_cast<size_t>(node.meshIndex)]) {
      const GlbMaterial& mat =
          (prim.materialIndex >= 0 && static_cast<size_t>(prim.materialIndex) < mats.size())
              ? mats[static_cast<size_t>(prim.materialIndex)]
              : mats[0];

      DrawItem item;
      item.mesh = &prim.mesh;
      XMStoreFloat4x4(&item.world, world);
      item.baseColor = mat.baseColor;
      item.baseColor.w *= alphaOverride;
      item.emissive = mat.emissive;
      if (emissiveTintHex != 0 && emissiveIntensity > 0.0f) {
        XMFLOAT3 tc = srgbHexToLinear(emissiveTintHex);
        item.baseColor.x = item.baseColor.x * 0.45f + tc.x * 0.55f;
        item.baseColor.y = item.baseColor.y * 0.45f + tc.y * 0.55f;
        item.baseColor.z = item.baseColor.z * 0.45f + tc.z * 0.55f;
        item.emissive.x += tc.x * emissiveIntensity;
        item.emissive.y += tc.y * emissiveIntensity;
        item.emissive.z += tc.z * emissiveIntensity;
      }
      item.roughness = mat.roughness;
      item.metallic = mat.metallic;
      item.surfaceMode = surfaceModeOverride;
      item.hitFlash = hitFlash;
      item.alphaBlend = mat.alphaBlend || (item.baseColor.w < 0.99f) || (surfaceModeOverride == 6);
      item.doubleSided = mat.doubleSided;
      item.castShadow = castShadow && !item.alphaBlend;

      if (item.alphaBlend) alphaQueue_.push_back(item);
      else opaqueQueue_.push_back(item);
    }
  }

  for (int child : node.children) {
    emitGlbNodeRecursive(
        model, mats, child, world, pose, alphaOverride, castShadow, hitFlash,
        surfaceModeOverride, emissiveTintHex, emissiveIntensity, depth + 1);
  }
}

void Renderer3D::emitBox(
    const XMMATRIX& world,
    uint32_t srgbHex,
    float alpha,
    uint32_t emissiveHex,
    float emissiveIntensity,
    bool castShadow,
    bool unlit,
    float hitFlash) {
  DrawItem item;
  item.mesh = &unitBoxMesh_;
  XMStoreFloat4x4(&item.world, world);
  XMFLOAT3 c = srgbHexToLinear(srgbHex);
  item.baseColor = {c.x, c.y, c.z, alpha};
  if (emissiveHex != 0 && emissiveIntensity > 0.0f) {
    XMFLOAT3 e = srgbHexToLinear(emissiveHex);
    item.emissive = {e.x * emissiveIntensity, e.y * emissiveIntensity, e.z * emissiveIntensity};
  }
  item.hitFlash = hitFlash;
  item.alphaBlend = (alpha < 0.99f);
  item.castShadow = castShadow && !item.alphaBlend;
  item.unlit = unlit;
  if (item.alphaBlend) alphaQueue_.push_back(item);
  else opaqueQueue_.push_back(item);
}

void Renderer3D::emitSphere(
    const XMMATRIX& world,
    uint32_t srgbHex,
    float alpha,
    uint32_t emissiveHex,
    float emissiveIntensity,
    int surfaceMode,
    bool castShadow,
    bool unlit) {
  DrawItem item;
  item.mesh = &unitSphereMesh_;
  XMStoreFloat4x4(&item.world, world);
  XMFLOAT3 c = srgbHexToLinear(srgbHex);
  item.baseColor = {c.x, c.y, c.z, alpha};
  if (emissiveHex != 0 && emissiveIntensity > 0.0f) {
    XMFLOAT3 e = srgbHexToLinear(emissiveHex);
    item.emissive = {e.x * emissiveIntensity, e.y * emissiveIntensity, e.z * emissiveIntensity};
  }
  item.surfaceMode = surfaceMode;
  item.alphaBlend = (alpha < 0.99f) || (surfaceMode == 6);
  item.castShadow = castShadow && !item.alphaBlend;
  item.unlit = unlit;
  if (item.alphaBlend) alphaQueue_.push_back(item);
  else opaqueQueue_.push_back(item);
}

void Renderer3D::emitCone(
    const XMMATRIX& world,
    uint32_t srgbHex,
    float alpha,
    uint32_t emissiveHex,
    float emissiveIntensity,
    float metallic,
    float roughness,
    bool castShadow) {
  DrawItem item;
  item.mesh = &unitConeMesh_;
  XMStoreFloat4x4(&item.world, world);
  XMFLOAT3 c = srgbHexToLinear(srgbHex);
  item.baseColor = {c.x, c.y, c.z, alpha};
  if (emissiveHex != 0 && emissiveIntensity > 0.0f) {
    XMFLOAT3 e = srgbHexToLinear(emissiveHex);
    item.emissive = {e.x * emissiveIntensity, e.y * emissiveIntensity, e.z * emissiveIntensity};
  }
  item.metallic = metallic;
  item.roughness = roughness;
  item.alphaBlend = (alpha < 0.99f);
  item.castShadow = castShadow && !item.alphaBlend;
  if (item.alphaBlend) alphaQueue_.push_back(item);
  else opaqueQueue_.push_back(item);
}

void Renderer3D::emitAlignedSegment(
    XMFLOAT3 p0,
    XMFLOAT3 p1,
    float thickness,
    uint32_t srgbHex,
    float alpha,
    uint32_t emissiveHex,
    float emissiveIntensity,
    bool unlit) {
  XMVECTOR v0 = XMLoadFloat3(&p0);
  XMVECTOR v1 = XMLoadFloat3(&p1);
  XMVECTOR diff = XMVectorSubtract(v1, v0);
  float len = XMVectorGetX(XMVector3Length(diff));
  if (len < 1e-4f) return;
  XMVECTOR dir = XMVectorScale(diff, 1.0f / len);
  XMVECTOR upRef = (std::fabs(XMVectorGetY(dir)) > 0.92f)
                       ? XMVectorSet(1.0f, 0.0f, 0.0f, 0.0f)
                       : XMVectorSet(0.0f, 1.0f, 0.0f, 0.0f);
  XMVECTOR right = XMVector3Normalize(XMVector3Cross(upRef, dir));
  XMVECTOR up = XMVector3Cross(dir, right);

  XMFLOAT3 rF, uF, dF;
  XMStoreFloat3(&rF, right);
  XMStoreFloat3(&uF, up);
  XMStoreFloat3(&dF, dir);

  XMMATRIX w(
      rF.x * thickness, rF.y * thickness, rF.z * thickness, 0.0f,
      uF.x * thickness, uF.y * thickness, uF.z * thickness, 0.0f,
      dF.x * len,       dF.y * len,       dF.z * len,       0.0f,
      (p0.x + p1.x) * 0.5f, (p0.y + p1.y) * 0.5f, (p0.z + p1.z) * 0.5f, 1.0f);
  emitBox(w, srgbHex, alpha, emissiveHex, emissiveIntensity, false, unlit);
}

void Renderer3D::emitJaggedLightning(
    XMFLOAT3 p0,
    XMFLOAT3 p1,
    int segments,
    float jitter,
    uint32_t seed,
    float coreThickness,
    float glowThickness,
    float alpha) {
  if (segments < 1) return;
  XMVECTOR v0 = XMLoadFloat3(&p0);
  XMVECTOR v1 = XMLoadFloat3(&p1);
  XMVECTOR diff = XMVectorSubtract(v1, v0);
  float len = XMVectorGetX(XMVector3Length(diff));
  if (len < 1e-3f) return;
  XMVECTOR dir = XMVectorScale(diff, 1.0f / len);
  XMVECTOR upRef = (std::fabs(XMVectorGetY(dir)) > 0.92f)
                       ? XMVectorSet(1.0f, 0.0f, 0.0f, 0.0f)
                       : XMVectorSet(0.0f, 1.0f, 0.0f, 0.0f);
  XMVECTOR right = XMVector3Normalize(XMVector3Cross(upRef, dir));
  XMVECTOR up = XMVector3Cross(dir, right);

  XMFLOAT3 prev = p0;
  for (int k = 1; k <= segments; ++k) {
    float t = static_cast<float>(k) / static_cast<float>(segments);
    XMFLOAT3 cur = p1;
    if (k < segments) {
      float env = std::sin(t * kPi);
      float j1 = (hash2(static_cast<float>(seed) * 1.73f, static_cast<float>(k) * 13.7f) - 0.5f) * 2.0f * jitter * env;
      float j2 = (hash2(static_cast<float>(seed) * 3.11f, static_cast<float>(k) * 29.3f) - 0.5f) * 2.0f * jitter * env;
      XMVECTOR pt = XMVectorAdd(
          XMVectorLerp(v0, v1, t),
          XMVectorAdd(XMVectorScale(right, j1), XMVectorScale(up, j2)));
      XMStoreFloat3(&cur, pt);
    }
    emitAlignedSegment(prev, cur, glowThickness, 0x22d3ee, alpha * 0.56f, 0x38bdf8, 1.75f, true);
    emitAlignedSegment(prev, cur, coreThickness, 0xffffff, alpha, 0xe0f2fe, 2.4f, true);
    prev = cur;
  }
}

void Renderer3D::emitRing(float x, float y, float z, float radius, uint32_t srgbHex, float alpha, float scaleY) {
  DrawItem item;
  item.mesh = &unitRingMesh_;
  XMMATRIX w = XMMatrixMultiply(XMMatrixScaling(radius, scaleY, radius), XMMatrixTranslation(x, y, z));
  XMStoreFloat4x4(&item.world, w);
  XMFLOAT3 c = srgbHexToLinear(srgbHex);
  item.baseColor = {c.x, c.y, c.z, alpha};
  item.alphaBlend = true;
  item.castShadow = false;
  item.doubleSided = true;
  item.unlit = true;
  alphaQueue_.push_back(item);
}

void Renderer3D::emitContactShadow(float x, float y, float z, float radius, float alpha) {
  DrawItem item;
  item.mesh = &unitPlaneMesh_;
  XMMATRIX w = XMMatrixMultiply(XMMatrixScaling(radius * 2.0f, 1.0f, radius * 2.0f), XMMatrixTranslation(x, y, z));
  XMStoreFloat4x4(&item.world, w);
  item.baseColor = {0.0f, 0.0f, 0.0f, alpha};
  item.surfaceMode = 5;
  item.alphaBlend = true;
  item.castShadow = false;
  item.doubleSided = true;
  alphaQueue_.push_back(item);
}

void Renderer3D::emitPlane(float x, float y, float z, float width, float depth, uint32_t srgbHex, float alpha) {
  DrawItem item;
  item.mesh = &unitPlaneMesh_;
  XMMATRIX w = XMMatrixMultiply(XMMatrixScaling(width, 1.0f, depth), XMMatrixTranslation(x, y, z));
  XMStoreFloat4x4(&item.world, w);
  XMFLOAT3 c = srgbHexToLinear(srgbHex);
  item.baseColor = {c.x, c.y, c.z, alpha};
  item.alphaBlend = true;
  item.castShadow = false;
  item.doubleSided = true;
  item.unlit = true;
  alphaQueue_.push_back(item);
}

void Renderer3D::spawnParticleBurst(
    XMFLOAT3 origin,
    int count,
    uint32_t srgbHex,
    float size,
    float speed,
    float life,
    float gravity) {
  int scaledCount = gfx_.fullParticles ? count : std::max(1, count / 3);
  XMFLOAT3 lin = srgbHexToLinear(srgbHex);
  int spawned = 0;
  for (auto& pt : particles_) {
    if (pt.active) continue;
    pt.active = true;
    pt.pos = origin;
    float angle = rand01() * kTwoPi;
    float spd = speed * (0.45f + rand01() * 0.7f);
    pt.vel = {std::cos(angle) * spd, 1.5f + rand01() * speed * 0.7f, std::sin(angle) * spd};
    pt.color = {lin.x, lin.y, lin.z, 1.0f};
    pt.size = size;
    pt.gravity = gravity;
    pt.life = life;
    pt.maxLife = life;
    pt.rot = 0.0f;
    pt.vRot = (rand01() - 0.5f) * 10.0f;
    if (++spawned >= scaledCount) break;
  }
}

void Renderer3D::updateParticlesAndVfx(float dt) {
  for (auto& pt : particles_) {
    if (!pt.active) continue;
    pt.life -= dt;
    if (pt.life <= 0.0f) {
      pt.active = false;
      continue;
    }
    pt.vel.y -= pt.gravity * dt;
    pt.pos.x += pt.vel.x * dt;
    pt.pos.y = std::max(0.08f, pt.pos.y + pt.vel.y * dt);
    pt.pos.z += pt.vel.z * dt;
    pt.rot += pt.vRot * dt;
    float sc = pt.size * std::max(0.05f, pt.life / pt.maxLife);
    XMMATRIX w = XMMatrixMultiply(
        XMMatrixMultiply(XMMatrixScaling(sc, sc, sc), XMMatrixRotationRollPitchYaw(pt.rot, pt.rot, 0)),
        XMMatrixTranslation(pt.pos.x, pt.pos.y, pt.pos.z));
    DrawItem item;
    item.mesh = &unitBoxMesh_;
    XMStoreFloat4x4(&item.world, w);
    item.baseColor = pt.color;
    item.castShadow = false;
    opaqueQueue_.push_back(item);
  }

  // Unit death 0.25s shrink-out ghosts with crisp white flash
  for (size_t i = 0; i < dyingGhosts_.size();) {
    auto& g = dyingGhosts_[i];
    g.life -= dt;
    if (g.life <= 0.0f) {
      dyingGhosts_.erase(dyingGhosts_.begin() + static_cast<ptrdiff_t>(i));
      continue;
    }
    float t = std::clamp(g.life / std::max(0.01f, g.maxLife), 0.0f, 1.0f);
    float sc = 0.12f + 0.88f * t * t;
    float flash = 0.55f + 0.45f * (1.0f - t);
    XMMATRIX w = XMMatrixMultiply(
        XMMatrixMultiply(XMMatrixScaling(sc, sc, sc), XMMatrixRotationY(g.yaw + (1.0f - t) * 1.2f)),
        XMMatrixTranslation(g.x, g.y - (1.0f - t) * 0.18f, g.z));
    auto it = glbModels_.find(g.kind);
    if (it != glbModels_.end()) {
      JointPose emptyPose;
      emitGlbModel(*it->second, g.isMine, w, emptyPose, t, false, flash);
    } else {
      emitBox(XMMatrixMultiply(XMMatrixScaling(g.radius * 1.2f, 0.9f, g.radius * 1.2f), w),
              g.isMine ? 0x60a5fa : 0xf87171, t, 0, 0, false, false, flash);
    }
    ++i;
  }

  for (size_t i = 0; i < ringVfx_.size();) {
    auto& r = ringVfx_[i];
    r.life -= dt;
    if (r.life <= 0.0f) {
      ringVfx_.erase(ringVfx_.begin() + static_cast<ptrdiff_t>(i));
      continue;
    }
    float t = 1.0f - (r.life / std::max(0.05f, r.maxLife));
    float rad = r.startRadius + (r.endRadius - r.startRadius) * t;
    float alpha = (1.0f - t) * r.color.w;

    DrawItem item;
    item.mesh = &unitRingMesh_;
    XMMATRIX w = XMMatrixMultiply(XMMatrixScaling(rad, 1.0f, rad), XMMatrixTranslation(r.pos.x, r.pos.y, r.pos.z));
    XMStoreFloat4x4(&item.world, w);
    item.baseColor = {r.color.x, r.color.y, r.color.z, alpha};
    item.alphaBlend = true;
    item.castShadow = false;
    item.doubleSided = true;
    item.unlit = true;
    alphaQueue_.push_back(item);
    ++i;
  }

  // 3D Giant Spinning Golden Crown launching skyward from collapsed towers
  for (size_t i = 0; i < launchingCrowns_.size();) {
    auto& c = launchingCrowns_[i];
    c.life -= dt;
    if (c.life <= 0.0f) {
      launchingCrowns_.erase(launchingCrowns_.begin() + static_cast<ptrdiff_t>(i));
      continue;
    }
    float u = 1.0f - std::clamp(c.life / std::max(0.05f, c.maxLife), 0.0f, 1.0f);
    float cy = 1.6f + std::sin(u * kPi) * (c.isKing ? 6.8f : 5.2f) + u * 2.4f;
    float sc = (c.isKing ? 1.38f : 1.12f) * (1.0f - std::max(0.0f, u - 0.72f) / 0.28f);
    float yaw = u * kTwoPi * 2.5f;
    XMMATRIX baseXform = XMMatrixMultiply(
        XMMatrixMultiply(XMMatrixScaling(sc, sc, sc), XMMatrixRotationY(yaw)),
        XMMatrixTranslation(c.x, cy, c.z));
    // Sculpted voxel golden crown base + 4 gleaming crown prongs + cyan jewel band
    emitBox(XMMatrixMultiply(XMMatrixScaling(1.25f, 0.42f, 1.25f), baseXform), 0xfbbf24, 1.0f, 0xfacc15, 0.65f, false);
    emitBox(XMMatrixMultiply(XMMatrixScaling(1.30f, 0.16f, 1.30f), XMMatrixMultiply(XMMatrixTranslation(0, -0.08f, 0), baseXform)),
            0x0ea5e9, 1.0f, 0x38bdf8, 0.75f, false);
    const float pxOff[4] = {-0.48f, 0.48f, -0.48f, 0.48f};
    const float pzOff[4] = {-0.48f, -0.48f, 0.48f, 0.48f};
    for (int k = 0; k < 4; ++k) {
      emitBox(XMMatrixMultiply(XMMatrixScaling(0.28f, 0.56f, 0.28f),
                               XMMatrixMultiply(XMMatrixTranslation(pxOff[k], 0.36f, pzOff[k]), baseXform)),
              0xfef08a, 1.0f, 0xfacc15, 0.80f, false);
    }
    ++i;
  }

  // Translucent rising/expanding sphere puffs (Unit Death Elixir Puffs & Tower Rubble Smoke)
  for (size_t i = 0; i < puffVfx_.size();) {
    auto& pf = puffVfx_[i];
    pf.life -= dt;
    if (pf.life <= 0.0f) {
      puffVfx_.erase(puffVfx_.begin() + static_cast<ptrdiff_t>(i));
      continue;
    }
    pf.pos.x += pf.vel.x * dt;
    pf.pos.y += pf.vel.y * dt;
    pf.pos.z += pf.vel.z * dt;
    float u = 1.0f - std::clamp(pf.life / std::max(0.01f, pf.maxLife), 0.0f, 1.0f);
    float ease = 1.0f - (1.0f - u) * (1.0f - u);
    float rad = pf.startRadius + (pf.endRadius - pf.startRadius) * ease;
    float alpha = pf.color.w * (1.0f - u * u);
    if (alpha > 0.01f) {
      DrawItem item;
      item.mesh = &unitSphereMesh_;
      XMStoreFloat4x4(&item.world, XMMatrixMultiply(XMMatrixScaling(rad, rad, rad), XMMatrixTranslation(pf.pos.x, pf.pos.y, pf.pos.z)));
      item.baseColor = {pf.color.x, pf.color.y, pf.color.z, alpha};
      item.emissive = {pf.color.x * 0.45f, pf.color.y * 0.45f, pf.color.z * 0.45f};
      item.alphaBlend = true;
      item.castShadow = false;
      item.unlit = true;
      alphaQueue_.push_back(item);
    }
    ++i;
  }

  // Expanding EMP holographic energy blast spheres
  for (size_t i = 0; i < sphereBlastVfx_.size();) {
    auto& sb = sphereBlastVfx_[i];
    sb.life -= dt;
    if (sb.life <= 0.0f) {
      sphereBlastVfx_.erase(sphereBlastVfx_.begin() + static_cast<ptrdiff_t>(i));
      continue;
    }
    float u = 1.0f - std::clamp(sb.life / std::max(0.01f, sb.maxLife), 0.0f, 1.0f);
    float ease = 1.0f - (1.0f - u) * (1.0f - u) * (1.0f - u);
    float rad = sb.startRadius + (sb.endRadius - sb.startRadius) * ease;
    float alpha = sb.color.w * (1.0f - u);
    XMMATRIX w = XMMatrixMultiply(XMMatrixScaling(rad, rad * 0.78f, rad), XMMatrixTranslation(sb.pos.x, sb.pos.y, sb.pos.z));
    emitSphere(w, 0x38bdf8, alpha, 0x22d3ee, 1.8f, 6, false, false);
    if (u < 0.45f) {
      float coreR = rad * 0.52f;
      XMMATRIX wc = XMMatrixMultiply(XMMatrixScaling(coreR, coreR, coreR), XMMatrixTranslation(sb.pos.x, sb.pos.y + 0.15f, sb.pos.z));
      emitSphere(wc, 0xe0f2fe, (1.0f - u / 0.45f) * 0.72f, 0xffffff, 2.2f, 0, false, true);
    }
    ++i;
  }

  // Radial crackling lightning bolts from EMP detonations
  for (size_t i = 0; i < lightningBoltVfx_.size();) {
    auto& lb = lightningBoltVfx_[i];
    lb.life -= dt;
    if (lb.life <= 0.0f) {
      lightningBoltVfx_.erase(lightningBoltVfx_.begin() + static_cast<ptrdiff_t>(i));
      continue;
    }
    float alpha = std::clamp(lb.life / std::max(0.01f, lb.maxLife), 0.0f, 1.0f);
    uint32_t animSeed = lb.seed + static_cast<uint32_t>(lastTimeSec_ * 20.0f);
    emitJaggedLightning(lb.start, lb.end, 4, 0.24f, animSeed, 0.055f, 0.125f, alpha);
    ++i;
  }
}

void Renderer3D::syncAndEmitEntities(const GameStateSnapshot& snap, float dt, float timeSec) {
  // 1. Towers
  std::unordered_set<std::string> activeTowers;
  for (const auto& t : snap.towers) {
    activeTowers.insert(t.id);
    bool isMine = (t.owner == snap.mySide);
    float baseYaw = (t.owner == 0) ? kPi : 0.0f;

    auto& st = towerStates_[t.id];
    st.worldX = t.x;
    st.worldY = t.y;
    st.isKing = (t.role == "king");
    if (!st.initialized) {
      st.initialized = true;
      st.lastHp = t.hp;
      st.trailHp = t.hp;
      st.drainHoldTimer = 0.0f;
      st.prevAwake = t.awake;
      st.wakeBounceTimer = 0.0f;
      st.turretYaw = baseYaw;
      st.turretDropY = (t.role == "king" && !t.awake) ? -0.72f : 0.0f;
    }

    float tx = t.x - 9.0f;
    float tz = t.y - 16.0f;

    // King Tower Wakeup: golden spark burst + spring turret lift overshoot!
    if (t.role == "king" && !st.prevAwake && t.awake) {
      st.wakeBounceTimer = 0.55f;
      spawnParticleBurst({tx, 0.70f, tz}, 22, 0xfacc15, 0.24f, 5.2f, 0.72f, 4.2f);
      spawnParticleBurst({tx, 1.90f, tz}, 12, 0xfef08a, 0.18f, 3.6f, 0.52f, 2.5f);
      XMFLOAT3 gold = srgbHexToLinear(0xfacc15);
      ringVfx_.push_back({{tx, 0.16f, tz}, {gold.x, gold.y, gold.z, 0.95f}, 0.9f, 3.4f, 0.52f, 0.52f});
    }
    st.prevAwake = t.awake;
    if (st.wakeBounceTimer > 0.0f) {
      st.wakeBounceTimer = std::max(0.0f, st.wakeBounceTimer - dt);
    }

    if (t.hp < st.lastHp) {
      st.hitFlash = 0.085f;
      st.recoil = 1.0f;
      if (st.trailHp < st.lastHp) st.trailHp = st.lastHp;
      st.drainHoldTimer = 0.12f;  // CR 120ms White Damage Drain hold!
    } else if (t.hp > st.trailHp) {
      st.trailHp = t.hp;
    }
    st.lastHp = t.hp;
    if (st.drainHoldTimer > 0.0f) {
      st.drainHoldTimer = std::max(0.0f, st.drainHoldTimer - dt);
    } else {
      st.trailHp += (t.hp - st.trailHp) * (1.0f - std::exp(-5.5f * dt));
    }
    st.hitFlash = std::max(0.0f, st.hitFlash - dt);
    st.recoil = std::max(0.0f, st.recoil - dt * 5.0f);

    if (t.destroyed) {
      uint32_t teamMain = isMine ? 0x2563eb : 0xdc2626;
      float rScale = (t.role == "king") ? 1.25f : 1.0f;
      emitContactShadow(tx, 0.052f, tz, 1.75f * rScale, 0.58f);
      // Charred scorch crater & voxel rubble pile
      emitBox(XMMatrixMultiply(XMMatrixScaling(2.35f * rScale, 0.12f, 2.35f * rScale), XMMatrixTranslation(tx, 0.08f, tz)), 0x2b313c, 1.0f, 0, 0, false);
      emitBox(XMMatrixMultiply(XMMatrixScaling(1.75f * rScale, 0.20f, 1.65f * rScale), XMMatrixTranslation(tx + 0.08f, 0.16f, tz - 0.06f)), 0x475569);
      emitBox(XMMatrixMultiply(XMMatrixScaling(0.56f * rScale, 0.38f, 0.48f * rScale), XMMatrixMultiply(XMMatrixRotationY(0.45f), XMMatrixTranslation(tx - 0.58f * rScale, 0.28f, tz - 0.38f * rScale))), 0xd6ccb6);
      emitBox(XMMatrixMultiply(XMMatrixScaling(0.44f * rScale, 0.30f, 0.52f * rScale), XMMatrixMultiply(XMMatrixRotationY(-0.62f), XMMatrixTranslation(tx + 0.52f * rScale, 0.24f, tz + 0.36f * rScale))), teamMain);
      emitBox(XMMatrixMultiply(XMMatrixScaling(0.38f * rScale, 0.24f, 0.38f * rScale), XMMatrixMultiply(XMMatrixRotationY(0.82f), XMMatrixTranslation(tx + 0.42f * rScale, 0.20f, tz - 0.54f * rScale))), 0xbcb29d);
      emitBox(XMMatrixMultiply(XMMatrixScaling(0.32f * rScale, 0.22f, 0.36f * rScale), XMMatrixMultiply(XMMatrixRotationY(-0.25f), XMMatrixTranslation(tx - 0.44f * rScale, 0.19f, tz + 0.50f * rScale))), 0x64748b);

      // Lingering rising smoke puffs over destroyed tower rubble
      if (!st.rubbleSmokeSeeded) {
        st.rubbleSmokeSeeded = true;
        XMFLOAT3 smokeCol = srgbHexToLinear(0x334155);
        for (int sIdx = 0; sIdx < 3; ++sIdx) {
          puffVfx_.push_back({
              {tx + (rand01() - 0.5f) * 0.75f, 0.35f + sIdx * 0.42f, tz + (rand01() - 0.5f) * 0.75f},
              {(rand01() - 0.5f) * 0.25f, 0.85f + rand01() * 0.45f, (rand01() - 0.5f) * 0.25f},
              {smokeCol.x, smokeCol.y, smokeCol.z, 0.56f},
              0.24f * rScale, 0.62f * rScale, 0.55f + sIdx * 0.25f, 1.15f});
        }
      }
      st.smokeTimer -= dt;
      if (st.smokeTimer <= 0.0f && puffVfx_.size() < 96) {
        st.smokeTimer = 0.28f;
        XMFLOAT3 smokeCol = srgbHexToLinear((rand01() > 0.35f) ? 0x334155 : 0x475569);
        puffVfx_.push_back({
            {tx + (rand01() - 0.5f) * 0.8f, 0.26f, tz + (rand01() - 0.5f) * 0.8f},
            {(rand01() - 0.5f) * 0.28f, 0.95f + rand01() * 0.55f, (rand01() - 0.5f) * 0.28f},
            {smokeCol.x, smokeCol.y, smokeCol.z, 0.54f},
            0.22f * rScale, 0.64f * rScale, 1.15f, 1.15f});
        if (rand01() > 0.6f) {
          spawnParticleBurst({tx + (rand01() - 0.5f) * 0.5f, 0.25f, tz + (rand01() - 0.5f) * 0.5f}, 1, 0xf97316, 0.11f, 1.2f, 0.45f, -1.5f);
        }
      }
      continue;
    }

    // Soft contact AO + stone pad + elevated team & awake rings
    emitContactShadow(tx, 0.052f, tz, (t.role == "king") ? 2.15f : 1.75f, 0.52f);
    float padSz = (t.role == "king") ? 2.75f : 2.26f;
    emitBox(XMMatrixMultiply(XMMatrixScaling(padSz, 0.06f, padSz), XMMatrixTranslation(tx, 0.055f, tz)), 0xbcb29d, 1.0f, 0, 0, false);
    float ringRad = (t.role == "king") ? 1.72f : 1.38f;
    emitRing(tx, 0.098f, tz, ringRad, isMine ? 0x60a5fa : 0xf87171, 0.62f);

    if (t.role == "king" && t.awake) {
      float pulse = 1.0f + std::sin(timeSec * 5.0f) * 0.045f;
      emitRing(tx, 0.105f, tz, 1.92f * pulse, 0xfacc15, 0.78f);
    }

    if (t.awake && t.hasTarget) {
      float dx = (t.targetX - 9.0f) - tx;
      float dz = (t.targetY - 16.0f) - tz;
      st.turretYaw = lerpAngle(st.turretYaw, std::atan2(dx, dz), std::min(1.0f, dt * 12.0f));
    } else if (t.awake || lobbyShowcase_) {
      float idleScan = baseYaw + std::sin(timeSec * 1.1f + (isMine ? 0.0f : 1.5f)) * 0.25f;
      st.turretYaw = lerpAngle(st.turretYaw, idleScan, std::min(1.0f, dt * 3.0f));
    }

    float shake = st.recoil * 0.055f;
    float shakeX = (rand01() - 0.5f) * shake;
    float shakeZ = (rand01() - 0.5f) * shake;
    float flashAmt = std::clamp(st.hitFlash / 0.085f, 0.0f, 1.0f);
    XMMATRIX rootW = XMMatrixMultiply(
        XMMatrixMultiply(XMMatrixScaling(TOWER_VISUAL_SCALE, TOWER_VISUAL_SCALE, TOWER_VISUAL_SCALE), XMMatrixRotationY(baseYaw)),
        XMMatrixTranslation(tx + shakeX, 0.042f - st.recoil * 0.04f, tz + shakeZ));

    const std::string modelId = (t.role == "king") ? "tower_king" : "tower_princess";
    auto it = glbModels_.find(modelId);
    if (it != glbModels_.end()) {
      JointPose pose;
      float targetDrop = (t.role == "king" && !t.awake && !lobbyShowcase_) ? -0.72f : 0.0f;
      st.turretDropY += (targetDrop - st.turretDropY) * std::min(1.0f, dt * 10.0f);
      float wakeSpring = 0.0f;
      if (t.role == "king" && st.wakeBounceTimer > 0.0f) {
        float wu = 1.0f - (st.wakeBounceTimer / 0.55f);
        wakeSpring = std::sin(wu * kPi * 2.2f) * std::exp(-wu * 3.0f) * 0.24f;
      }

      auto& tur = pose[static_cast<size_t>(JointId::Turret)];
      tur.active = true;
      tur.visible = (t.role != "king") || t.awake || lobbyShowcase_ || (st.turretDropY > -0.62f);
      tur.posOffset = {0.0f, st.turretDropY + wakeSpring, 0.0f};
      tur.replaceRotation = true;
      tur.eulerXYZ = {0.0f, st.turretYaw - baseYaw, 0.0f};

      float kick = (t.attackAnim > 0.0f) ? std::sin((t.attackAnim / 0.22f) * kPi) * 0.26f : 0.0f;
      auto& bar = pose[static_cast<size_t>(JointId::Barrel)];
      bar.active = true;
      bar.posOffset = {0.0f, 0.0f, -kick};

      emitGlbModel(*it->second, isMine, rootW, pose, 1.0f, true, flashAmt);
    } else {
      uint32_t teamCol = isMine ? 0x2563eb : 0xdc2626;
      float th = (t.role == "king") ? 2.6f : 2.2f;
      float tw = (t.role == "king") ? 2.3f : 1.8f;
      emitBox(XMMatrixMultiply(XMMatrixScaling(tw, th, tw), XMMatrixTranslation(tx, th * 0.5f, tz)), 0xf6f1e4, 1.0f, 0, 0, true, false, flashAmt);
      emitBox(XMMatrixMultiply(XMMatrixScaling(tw * 1.08f, 0.45f, tw * 1.08f), XMMatrixTranslation(tx, th + 0.15f, tz)), teamCol, 1.0f, 0, 0, true, false, flashAmt);
    }

    if (t.attackAnim > 0.12f && t.awake) {
      float muzzleY = (t.role == "king" ? 2.75f : 2.55f) * TOWER_VISUAL_SCALE;
      float fx = tx + std::sin(st.turretYaw) * 0.95f;
      float fz = tz + std::cos(st.turretYaw) * 0.95f;
      emitBox(XMMatrixMultiply(XMMatrixScaling(0.36f, 0.36f, 0.36f), XMMatrixTranslation(fx, muzzleY, fz)),
              0xfef08a, 1.0f, 0xfacc15, 1.6f, false, true);
    }

    if (t.hp < t.maxHp * 0.5f) {
      st.smokeTimer -= dt;
      if (st.smokeTimer <= 0.0f) {
        st.smokeTimer = 0.24f;
        spawnParticleBurst({tx + (rand01() - 0.5f) * 0.6f, 2.2f, tz + (rand01() - 0.5f) * 0.6f}, 1, 0x475569, 0.32f, 1.1f, 0.8f, -0.5f);
      }
    }
  }
  for (auto it = towerStates_.begin(); it != towerStates_.end();) {
    if (!activeTowers.count(it->first)) it = towerStates_.erase(it);
    else ++it;
  }

  // 2. Units & Buildings
  std::unordered_set<std::string> activeUnits;
  for (const auto& u : snap.units) {
    activeUnits.insert(u.id);
    bool isMine = (u.owner == snap.mySide);
    auto& st = unitStates_[u.id];
    float targetYaw = (u.layer == "building")
                          ? ((u.owner == 0) ? kPi : 0.0f)
                          : std::atan2(std::cos(u.facing), std::sin(u.facing));
    st.kind = u.kind;
    st.layer = u.layer;
    st.isMine = isMine;
    st.radius = u.radius;
    if (!st.initialized) {
      st.initialized = true;
      st.visX = u.x;
      st.visY = u.y;
      st.visYaw = targetYaw;
      st.turretYaw = (u.owner == 0) ? kPi : 0.0f;
      st.lastHp = u.hp;
      st.trailHp = u.hp;
      st.drainHoldTimer = 0.0f;
      st.walkPhase = rand01() * kTwoPi;
      st.dropActive = (u.deployTimer > 0.05f);
      st.dropElapsed = 0.0f;
      st.landedDustSpawned = false;
    }

    float lerpAlpha = 1.0f - std::exp(-18.0f * dt);
    float jump = std::hypot(u.x - st.visX, u.y - st.visY);
    if (jump > 4.0f) {
      st.visX = u.x;
      st.visY = u.y;
    } else {
      st.visX += (u.x - st.visX) * lerpAlpha;
      st.visY += (u.y - st.visY) * lerpAlpha;
      if (jump > 0.012f && u.deployTimer <= 0.0f && u.stunTimer <= 0.0f) {
        st.walkPhase += dt * (u.charging ? 18.0f : 11.0f);
      }
    }
    st.visYaw = (u.layer == "building") ? targetYaw : lerpAngle(st.visYaw, targetYaw, std::min(1.0f, dt * 16.0f));

    if (u.hp < st.lastHp) {
      st.hitFlash = 0.08f;
      if (st.trailHp < st.lastHp) st.trailHp = st.lastHp;
      st.drainHoldTimer = 0.12f;  // CR 120ms White Damage Drain hold!
    } else if (u.hp > st.trailHp) {
      st.trailHp = u.hp;
    }
    st.lastHp = u.hp;
    if (st.drainHoldTimer > 0.0f) {
      st.drainHoldTimer = std::max(0.0f, st.drainHoldTimer - dt);
    } else {
      st.trailHp += (u.hp - st.trailHp) * (1.0f - std::exp(-5.5f * dt));
    }
    st.hitFlash = std::max(0.0f, st.hitFlash - dt);

    float ux = st.visX - 9.0f;
    float uz = st.visY - 16.0f;
    float groundY = (u.layer == "air") ? 0.045f : getTerrainHeight(st.visX, st.visY);

    // Supercell CR Air-Drop Slam + Squash-and-Stretch Bounce + Expanding Shadow + Landing Dust
    float dropYOff = 0.0f;
    float dropLatOff = 0.0f;
    float squashY = 1.0f;
    float squashXZ = 1.0f;
    float shadowScale = 1.0f;
    float shadowAlphaMul = 1.0f;
    if (st.dropActive) {
      st.dropElapsed += dt;
      constexpr float kDropTotal = 0.36f;
      float t = std::clamp(st.dropElapsed / kDropTotal, 0.0f, 1.0f);
      if (u.layer == "air") {
        float ease = 1.0f - (1.0f - t) * (1.0f - t) * (1.0f - t);
        dropYOff = 1.85f * (1.0f - ease);
        dropLatOff = -1.35f * (1.0f - ease);
        shadowScale = 0.45f + 0.55f * ease;
        shadowAlphaMul = 0.42f + 0.58f * ease;
      } else {
        if (t < 0.52f) {
          float p = t / 0.52f;
          dropYOff = 1.85f * (1.0f - p * p);
          shadowScale = 0.42f + 0.58f * p;
          shadowAlphaMul = 0.38f + 0.62f * p;
        } else {
          if (!st.landedDustSpawned) {
            st.landedDustSpawned = true;
            bool isHeavy = (u.kind == "pe_juggernaut" || u.kind == "disco_zombie" || u.kind == "buyi_kennel");
            spawnParticleBurst({ux, groundY + 0.14f, uz}, isHeavy ? 14 : 8, 0xe7dec8,
                               isHeavy ? 0.21f : 0.15f, isHeavy ? 3.8f : 2.5f, 0.42f, 5.5f);
            XMFLOAT3 dust = srgbHexToLinear(0xe7dec8);
            ringVfx_.push_back({{ux, groundY + 0.06f, uz}, {dust.x, dust.y, dust.z, isHeavy ? 0.72f : 0.50f},
                                u.radius * 0.45f, u.radius * (isHeavy ? 2.4f : 1.7f), 0.30f, 0.30f});
            if (isHeavy) {
              triggerShake(2.0f, 0.18f);  // 0.16 world-unit heavy stomp shake!
            }
          }
          if (t < 0.72f) {
            float p = (t - 0.52f) / 0.20f;
            float e = 1.0f - (1.0f - p) * (1.0f - p);
            squashY = 1.0f + (0.84f - 1.0f) * e;
            squashXZ = 1.0f + (1.12f - 1.0f) * e;
          } else if (t < 0.88f) {
            float p = (t - 0.72f) / 0.16f;
            squashY = 0.84f + (1.06f - 0.84f) * p;
            squashXZ = 1.12f + (0.97f - 1.12f) * p;
          } else {
            float p = (t - 0.88f) / 0.12f;
            squashY = 1.06f + (1.0f - 1.06f) * p;
            squashXZ = 0.97f + (1.0f - 0.97f) * p;
          }
        }
      }
      if (st.dropElapsed >= kDropTotal) {
        st.dropActive = false;
      }
    }

    // Soft contact shadow AO + team ring + charge aura hugging terrain/bridge
    if (u.layer == "air" || u.kind == "club_drone") {
      emitContactShadow(ux + 0.55f, groundY + 0.016f, uz + 0.45f, u.radius * 1.32f * shadowScale, 0.52f * shadowAlphaMul);
    } else {
      emitContactShadow(ux, groundY + 0.014f, uz, u.radius * 1.28f * shadowScale, 0.46f * shadowAlphaMul);
    }
    emitRing(ux, groundY + 0.024f, uz, u.radius * 1.02f, isMine ? 0x60a5fa : 0xf87171, 0.65f);
    if (u.charging) {
      emitRing(ux, groundY + 0.036f, uz, u.radius * 1.28f, 0xfacc15, 0.90f);
    }
    if (u.kind == "club_drone" && u.deployTimer <= 0.0f) {
      float dr = (u.detectRadius > 0.1f) ? u.detectRadius : 4.5f;
      float pulse = 0.96f + std::sin(timeSec * 4.0f) * 0.04f;
      emitRing(ux, 0.068f, uz, dr * pulse, 0x22d3ee, 0.36f);
    }

    float hitScale = (st.hitFlash > 0.0f) ? 1.08f : 1.0f;
    float flashAmt = std::clamp(st.hitFlash / 0.08f, 0.0f, 1.0f);
    float scXZ = hitScale * squashXZ;
    float scY = hitScale * squashY;
    float bodyY = groundY + dropYOff;
    float bodyX = ux + std::sin(st.visYaw) * dropLatOff;
    float bodyZ = uz + std::cos(st.visYaw) * dropLatOff;
    if (u.kind == "club_drone") {
      bodyY = 2.0f + std::sin(timeSec * 4.5f) * 0.14f + dropYOff;
    }

    float atkWave = (u.attackAnim > 0.0f) ? std::sin((u.attackAnim / 0.25f) * kPi) : 0.0f;
    bool isMoving = (jump > 0.01f && u.deployTimer <= 0.0f && u.stunTimer <= 0.0f && u.attackAnim <= 0.0f);
    float legSwing = isMoving ? std::sin(st.walkPhase) * 0.65f : 0.0f;

    XMMATRIX rootW = XMMatrixMultiply(
        XMMatrixMultiply(XMMatrixScaling(scXZ, scY, scXZ), XMMatrixRotationY(st.visYaw)),
        XMMatrixTranslation(bodyX, bodyY, bodyZ));

    auto it = glbModels_.find(u.kind);
    if (it != glbModels_.end()) {
      JointPose pose;
      if (u.kind == "wild_dog" || u.kind == "weak_wild_dog" || u.kind == "buyi_wild_dog") {
        auto setRotX = [&](JointId j, float rx) {
          auto& o = pose[static_cast<size_t>(j)];
          o.active = true;
          o.eulerXYZ.x = rx;
        };
        setRotX(JointId::LegFL, legSwing);
        setRotX(JointId::LegBR, legSwing);
        setRotX(JointId::LegFR, -legSwing);
        setRotX(JointId::LegBL, -legSwing);

        auto& b = pose[static_cast<size_t>(JointId::Body)];
        b.active = true;
        b.posOffset.y = isMoving ? std::fabs(std::sin(st.walkPhase)) * 0.11f : 0.0f;
        if (u.kind == "buyi_wild_dog" && u.charging) b.eulerXYZ.x = 0.14f;

        auto& jaw = pose[static_cast<size_t>(JointId::Jaw)];
        jaw.active = true;
        jaw.eulerXYZ.x = (u.attackAnim > 0.0f) ? (atkWave * 0.8f) : (0.1f + std::fabs(std::sin(u.bitePhase)) * 0.14f);

        auto& head = pose[static_cast<size_t>(JointId::Head)];
        head.active = true;
        head.eulerXYZ.x = -atkWave * 0.12f;

        auto& tail = pose[static_cast<size_t>(JointId::Tail)];
        tail.active = true;
        tail.eulerXYZ.y = std::sin(timeSec * 12.0f) * 0.45f;
      } else if (u.kind == "buyi_kennel") {
        float breath = 1.0f + std::sin(timeSec * 3.5f) * 0.025f;
        if (u.summonTimer > 0.0f && u.summonTimer < 0.7f) {
          breath += std::sin((0.7f - u.summonTimer) / 0.7f * kPi) * 0.08f;
        }
        auto& b = pose[static_cast<size_t>(JointId::Body)];
        b.active = true;
        b.scaleMul = {breath, 1.0f + (breath - 1.0f) * 0.8f, breath};
      } else if (u.kind == "disco_zombie") {
        auto& lL = pose[static_cast<size_t>(JointId::LegL)];
        auto& lR = pose[static_cast<size_t>(JointId::LegR)];
        lL.active = true; lL.eulerXYZ.x = legSwing;
        lR.active = true; lR.eulerXYZ.x = -legSwing;

        float sway = std::sin(u.dancePhase) * 0.14f;
        auto& aL = pose[static_cast<size_t>(JointId::ArmL)];
        auto& aR = pose[static_cast<size_t>(JointId::ArmR)];
        aL.active = true; aL.eulerXYZ.z = sway;
        aR.active = true; aR.eulerXYZ.z = sway;

        auto& h = pose[static_cast<size_t>(JointId::Head)];
        h.active = true; h.eulerXYZ.z = -sway * 0.7f;

        auto& b = pose[static_cast<size_t>(JointId::Body)];
        b.active = true;
        b.posOffset.y = std::fabs(std::cos(u.dancePhase)) * 0.08f;
        b.eulerXYZ.x = atkWave * 0.22f;
      } else if (u.kind == "club_drone") {
        float spin = timeSec * (u.attackAnim > 0.0f ? 34.0f : 22.0f);
        for (JointId rj : {JointId::RotorFL, JointId::RotorFR, JointId::RotorBL, JointId::RotorBR}) {
          auto& r = pose[static_cast<size_t>(rj)];
          r.active = true;
          r.replaceRotation = true;
          r.eulerXYZ.y = spin;
        }
        auto& tur = pose[static_cast<size_t>(JointId::Turret)];
        tur.active = true;
        tur.replaceRotation = true;
        tur.eulerXYZ.y = std::sin(timeSec * 1.8f) * 0.55f;
      } else if (u.kind == "campus_tesla") {
        float bodyYaw = (u.owner == 0) ? kPi : 0.0f;
        float desiredWorldYaw = std::atan2(std::cos(u.facing), std::sin(u.facing));
        st.turretYaw = lerpAngle(st.turretYaw, desiredWorldYaw, std::min(1.0f, dt * 12.0f));

        auto& tur = pose[static_cast<size_t>(JointId::Turret)];
        tur.active = true;
        tur.replaceRotation = true;
        tur.eulerXYZ.y = st.turretYaw - bodyYaw;

        auto& bar = pose[static_cast<size_t>(JointId::Barrel)];
        bar.active = true;
        bar.posOffset.z = -atkWave * 0.22f;

        for (int a = 0; a < 3; ++a) {
          float ang = timeSec * 7.0f + a * 2.1f;
          emitBox(
              XMMatrixMultiply(
                  XMMatrixScaling(0.13f, 0.13f, 0.13f),
                  XMMatrixTranslation(ux + std::cos(ang) * 0.42f, bodyY + 2.05f + std::sin(ang * 2.0f) * 0.1f, uz + std::sin(ang) * 0.42f)),
              0x22d3ee, 1.0f, 0x22d3ee, 1.3f, false, true);
        }
      } else {
        auto& lL = pose[static_cast<size_t>(JointId::LegL)];
        auto& lR = pose[static_cast<size_t>(JointId::LegR)];
        lL.active = true; lL.eulerXYZ.x = legSwing;
        lR.active = true; lR.eulerXYZ.x = -legSwing;

        auto& b = pose[static_cast<size_t>(JointId::Body)];
        b.active = true;
        b.posOffset.y = isMoving ? std::fabs(std::sin(st.walkPhase)) * 0.07f : 0.0f;
        if (u.kind == "roller_charger" && u.charging) b.eulerXYZ.x = 0.16f;

        auto& aL = pose[static_cast<size_t>(JointId::ArmL)];
        auto& aR = pose[static_cast<size_t>(JointId::ArmR)];
        aL.active = true;
        aR.active = true;
        if (u.attackAnim > 0.0f) {
          if (u.kind == "archery_senior") {
            aR.eulerXYZ.x = -(0.8f + atkWave * 0.5f);
            aL.eulerXYZ.x = -0.18f;
          } else {
            aR.eulerXYZ.x = -atkWave * 1.4f;
            aL.eulerXYZ.x = -atkWave * 0.85f;
          }
        } else {
          aR.eulerXYZ.x = -legSwing * 0.55f;
          if (u.kind != "archery_senior") aL.eulerXYZ.x = legSwing * 0.55f;
        }
      }

      emitGlbModel(*it->second, isMine, rootW, pose, 1.0f, true, flashAmt);
    } else {
      uint32_t col = isMine ? 0x2563eb : 0xdc2626;
      emitBox(XMMatrixMultiply(XMMatrixScaling(u.radius * 1.4f, 1.1f, u.radius * 1.4f), XMMatrixTranslation(ux, bodyY + 0.55f, uz)),
              col, 1.0f, 0, 0, true, false, flashAmt);
    }

    if (u.stunTimer > 0.0f) {
      float stunH = (u.kind == "club_drone") ? (bodyY + 0.65f) : (bodyY + 1.55f);
      emitRing(ux, stunH, uz, u.radius * 0.85f, 0x818cf8, 0.92f);
    }
  }
  // Spawn unit death Elixir Puff (magenta-violet spheres + golden sparkles) & 0.25s shrink-out ghost
  for (auto it = unitStates_.begin(); it != unitStates_.end();) {
    if (!activeUnits.count(it->first)) {
      const auto& dead = it->second;
      if (dead.initialized) {
        float dx = dead.visX - 9.0f;
        float dz = dead.visY - 16.0f;
        float dy = (dead.layer == "air") ? 2.0f : getTerrainHeight(dead.visX, dead.visY);
        spawnParticleBurst({dx, dy + 0.55f, dz}, 8, 0xfef08a, 0.14f, 3.2f, 0.42f, 3.2f);
        spawnParticleBurst({dx, dy + 0.48f, dz}, 6, 0xe879f9, 0.16f, 2.8f, 0.38f, 2.5f);
        const uint32_t elixirCols[3] = {0xe879f9, 0xc026d3, 0xa855f7};
        for (int pIdx = 0; pIdx < 5 && puffVfx_.size() < 96; ++pIdx) {
          XMFLOAT3 pCol = srgbHexToLinear(elixirCols[pIdx % 3]);
          float ang = kTwoPi * (static_cast<float>(pIdx) / 5.0f) + rand01() * 0.4f;
          float spd = 0.55f + rand01() * 0.55f;
          puffVfx_.push_back({
              {dx + std::cos(ang) * 0.18f, dy + 0.42f + rand01() * 0.25f, dz + std::sin(ang) * 0.18f},
              {std::cos(ang) * spd, 1.45f + rand01() * 0.85f, std::sin(ang) * spd},
              {pCol.x, pCol.y, pCol.z, 0.78f},
              0.18f, 0.48f + rand01() * 0.22f, 0.52f + rand01() * 0.12f, 0.60f});
        }
        if (dyingGhosts_.size() < 24) {
          dyingGhosts_.push_back({dead.kind, dead.isMine, dx, dy, dz, dead.visYaw, dead.radius, 0.25f, 0.25f});
        }
      }
      it = unitStates_.erase(it);
    } else {
      ++it;
    }
  }

  // 3. Traps
  std::unordered_set<std::string> activeTraps;
  for (const auto& tr : snap.traps) {
    activeTraps.insert(tr.id);
    bool isMine = (tr.owner == snap.mySide);
    auto& st = trapStates_[tr.id];
    float targetSpikeY = tr.revealed ? (tr.triggeredFlash > 0.0f ? 0.08f : 0.02f) : -0.36f;
    if (!st.initialized) {
      st.initialized = true;
      st.spikeOffsetY = targetSpikeY;
    } else {
      st.spikeOffsetY += (targetSpikeY - st.spikeOffsetY) * std::min(1.0f, dt * 16.0f);
    }

    float tx = tr.x - 9.0f;
    float tz = tr.y - 16.0f;
    float ty = getTerrainHeight(tr.x, tr.y);
    emitRing(tx, ty + 0.02f, tz, tr.triggerRadius, isMine ? 0x22d3ee : 0xf87171, 0.52f);

    float alpha = (isMine && !tr.revealed) ? 0.52f : 1.0f;
    auto it = glbModels_.find("hidden_spikes");
    if (it != glbModels_.end()) {
      JointPose pose;
      auto& sp = pose[static_cast<size_t>(JointId::Spikes)];
      sp.active = true;
      sp.visible = tr.revealed || st.spikeOffsetY > -0.32f;
      sp.posOffset.y = st.spikeOffsetY;
      emitGlbModel(*it->second, isMine, XMMatrixTranslation(tx, ty, tz), pose, alpha, tr.revealed);
    } else {
      emitBox(XMMatrixMultiply(XMMatrixScaling(1.2f, 0.08f, 1.2f), XMMatrixTranslation(tx, ty + 0.04f, tz)), 0x475569, alpha);
    }
  }
  for (auto it = trapStates_.begin(); it != trapStates_.end();) {
    if (!activeTraps.count(it->first)) it = trapStates_.erase(it);
    else ++it;
  }

  // 4. Projectiles (Real 3D arrows, cannonballs, jagged lightning bolts & EMP sphere)
  std::unordered_set<std::string> activeProj;
  for (const auto& p : snap.projectiles) {
    activeProj.insert(p.id);
    bool isMine = (p.owner == snap.mySide);
    float px = p.x - 9.0f;
    float pz = p.y - 16.0f;
    float tx = p.targetX - 9.0f;
    float tz = p.targetY - 16.0f;
    if (!projOrigins_.count(p.id)) {
      float dx = tx - px;
      float dz = tz - pz;
      float backFrac = std::min(3.5f, p.progress / std::max(0.08f, 1.0f - p.progress));
      projOrigins_[p.id] = {px - dx * backFrac, (p.style == "tower_shot") ? (2.45f * TOWER_VISUAL_SCALE) : 1.55f, pz - dz * backFrac};
    }

    float arc = 1.0f + std::sin(p.progress * kPi) * 0.8f;
    if (p.style == "emp_pulse") {
      arc = std::sin(p.progress * kPi) * 5.2f + 1.2f;
      // Glowing violet-cyan trail particles along backward arc
      XMVECTOR toT = XMVectorSet(tx - px, -0.35f, tz - pz, 0.0f);
      float tLen = XMVectorGetX(XMVector3Length(toT));
      if (tLen > 0.05f) {
        XMVECTOR dir = XMVectorScale(toT, 1.0f / tLen);
        XMFLOAT3 dF;
        XMStoreFloat3(&dF, dir);
        for (int k = 1; k <= 4; ++k) {
          float back = static_cast<float>(k) * 0.34f;
          float sc = 0.22f - static_cast<float>(k) * 0.036f;
          float alp = 0.72f - static_cast<float>(k) * 0.14f;
          uint32_t tc = (k % 2 == 0) ? 0x818cf8 : 0x22d3ee;
          emitSphere(XMMatrixMultiply(XMMatrixScaling(sc, sc, sc),
                                      XMMatrixTranslation(px - dF.x * back, arc - dF.y * back * 0.4f, pz - dF.z * back)),
                     tc, alp, tc, 1.6f, 0, false, true);
        }
      }
      emitSphere(XMMatrixMultiply(XMMatrixScaling(0.72f, 0.72f, 0.72f), XMMatrixTranslation(px, arc, pz)),
                 0x818cf8, 0.26f, 0x22d3ee, 1.4f, 6, false, false);
      auto it = glbModels_.find("emp_pulse");
      if (it != glbModels_.end()) {
        JointPose pose;
        auto& rA = pose[static_cast<size_t>(JointId::RingA)];
        rA.active = true; rA.replaceRotation = true;
        rA.eulerXYZ = {0.0f, timeSec * 4.5f, timeSec * 2.4f};
        auto& rB = pose[static_cast<size_t>(JointId::RingB)];
        rB.active = true; rB.replaceRotation = true;
        rB.eulerXYZ = {-timeSec * 4.0f, -timeSec * 3.0f, 0.0f};
        emitGlbModel(*it->second, isMine, XMMatrixTranslation(px, arc - 0.42f, pz), pose, 1.0f, true);
      } else {
        emitSphere(XMMatrixMultiply(XMMatrixScaling(0.38f, 0.38f, 0.38f), XMMatrixTranslation(px, arc, pz)),
                   0x818cf8, 1.0f, 0x22d3ee, 1.5f, 0, false, false);
      }
    } else if (p.style == "tower_shot") {
      arc = 2.45f * TOWER_VISUAL_SCALE - p.progress * (2.45f * TOWER_VISUAL_SCALE - 0.95f);
      XMMATRIX w = XMMatrixMultiply(XMMatrixScaling(0.20f, 0.20f, 0.20f), XMMatrixTranslation(px, arc, pz));
      // Beveled metallic cannonball + orange-gold spark trail
      DrawItem cbItem;
      cbItem.mesh = &unitSphereMesh_;
      XMStoreFloat4x4(&cbItem.world, w);
      XMFLOAT3 gunCol = srgbHexToLinear(0x334155);
      XMFLOAT3 emCol = srgbHexToLinear(0xf59e0b);
      cbItem.baseColor = {gunCol.x, gunCol.y, gunCol.z, 1.0f};
      cbItem.emissive = {emCol.x * 0.45f, emCol.y * 0.45f, emCol.z * 0.45f};
      cbItem.metallic = 0.88f;
      cbItem.roughness = 0.24f;
      cbItem.castShadow = true;
      opaqueQueue_.push_back(cbItem);

      XMVECTOR dVec = XMVectorSet(tx - px, 0.95f - arc, tz - pz, 0.0f);
      float dLen = XMVectorGetX(XMVector3Length(dVec));
      if (dLen > 0.04f) {
        XMFLOAT3 dF;
        XMStoreFloat3(&dF, XMVectorScale(dVec, 1.0f / dLen));
        for (int k = 1; k <= 4; ++k) {
          float back = static_cast<float>(k) * 0.22f;
          float sc = 0.14f - static_cast<float>(k) * 0.025f;
          emitBox(XMMatrixMultiply(XMMatrixScaling(sc, sc, sc),
                                   XMMatrixTranslation(px - dF.x * back, arc - dF.y * back, pz - dF.z * back)),
                  (k == 1) ? 0xfef08a : 0xf97316, 0.92f - k * 0.16f, 0xfacc15, 1.6f, false, true);
        }
      }
    } else if (p.style == "emp_bolt") {
      // Jagged multi-segment 3D glowing lightning bolt between caster and target
      XMFLOAT3 pStart = projOrigins_[p.id];
      XMFLOAT3 pEnd = {tx, 0.95f, tz};
      uint32_t seed = static_cast<uint32_t>(std::hash<std::string>{}(p.id) & 0xFFFFu) + static_cast<uint32_t>(timeSec * 18.0f);
      emitJaggedLightning(pStart, pEnd, 5, 0.28f, seed, 0.055f, 0.13f, 0.96f);
    } else if (p.style == "soccer") {
      XMMATRIX w = XMMatrixMultiply(
          XMMatrixMultiply(XMMatrixScaling(0.22f, 0.22f, 0.22f), XMMatrixRotationRollPitchYaw(timeSec * 8.0f, timeSec * 12.0f, 0)),
          XMMatrixTranslation(px, arc, pz));
      emitSphere(w, 0xffffff, 1.0f, 0, 0, 0, true, false);
    } else {
      // Tangent-aligned 3D arrow (elongated shaft + metallic arrowhead cone + team fletching + bright trail sparks)
      float dx = tx - px;
      float dz = tz - pz;
      float distRem = std::hypot(dx, dz);
      float totalPath = std::max(1.5f, distRem / std::max(0.08f, 1.0f - p.progress));
      float dArc = kPi * std::cos(p.progress * kPi) * 0.80f / totalPath;
      float hScale = (distRem > 0.02f) ? (1.0f / distRem) : 1.0f;
      XMVECTOR dir = XMVector3Normalize(XMVectorSet(dx * hScale, dArc, dz * hScale, 0.0f));
      XMVECTOR upRef = XMVectorSet(0.0f, 1.0f, 0.0f, 0.0f);
      XMVECTOR right = XMVector3Normalize(XMVector3Cross(upRef, dir));
      XMVECTOR up = XMVector3Cross(dir, right);

      XMFLOAT3 rF, uF, dF;
      XMStoreFloat3(&rF, right);
      XMStoreFloat3(&uF, up);
      XMStoreFloat3(&dF, dir);

      // Arrow shaft
      XMMATRIX shaftW(
          rF.x * 0.048f, rF.y * 0.048f, rF.z * 0.048f, 0.0f,
          uF.x * 0.048f, uF.y * 0.048f, uF.z * 0.048f, 0.0f,
          dF.x * 0.56f,  dF.y * 0.56f,  dF.z * 0.56f,  0.0f,
          px, arc, pz, 1.0f);
      emitBox(shaftW, 0xfef3c7, 1.0f, 0, 0, false, false);

      // Metallic arrowhead cone
      XMMATRIX tipW(
          rF.x * 0.082f, rF.y * 0.082f, rF.z * 0.082f, 0.0f,
          uF.x * 0.082f, uF.y * 0.082f, uF.z * 0.082f, 0.0f,
          dF.x * 0.18f,  dF.y * 0.18f,  dF.z * 0.18f,  0.0f,
          px + dF.x * 0.27f, arc + dF.y * 0.27f, pz + dF.z * 0.27f, 1.0f);
      emitCone(tipW, 0xe2e8f0, 1.0f, isMine ? 0x38bdf8 : 0xfb7185, 0.45f, 0.88f, 0.22f, false);

      // Team fletching feathers at tail
      XMMATRIX fletchW(
          rF.x * 0.14f, rF.y * 0.14f, rF.z * 0.14f, 0.0f,
          uF.x * 0.14f, uF.y * 0.14f, uF.z * 0.14f, 0.0f,
          dF.x * 0.14f, dF.y * 0.14f, dF.z * 0.14f, 0.0f,
          px - dF.x * 0.24f, arc - dF.y * 0.24f, pz - dF.z * 0.24f, 1.0f);
      emitBox(fletchW, isMine ? 0x38bdf8 : 0xfb7185, 1.0f, isMine ? 0x38bdf8 : 0xfb7185, 0.65f, false, true);

      // Bright trail sparks
      for (int k = 1; k <= 3; ++k) {
        float back = 0.34f + static_cast<float>(k) * 0.20f;
        float sc = 0.075f - static_cast<float>(k) * 0.015f;
        emitBox(XMMatrixMultiply(XMMatrixScaling(sc, sc, sc),
                                 XMMatrixTranslation(px - dF.x * back, arc - dF.y * back, pz - dF.z * back)),
                0xfef9c3, 0.85f - k * 0.20f, isMine ? 0x7dd3fc : 0xfda4af, 1.4f, false, true);
      }
    }
  }
  for (auto it = projOrigins_.begin(); it != projOrigins_.end();) {
    if (!activeProj.count(it->first)) it = projOrigins_.erase(it);
    else ++it;
  }

  // 5. Process new VFX events
  for (const auto& v : snap.vfx) {
    if (seenVfxIds_.count(v.id)) continue;
    seenVfxIds_.insert(v.id);
    seenVfxOrder_.push_back(v.id);
    while (seenVfxOrder_.size() > 600) {
      seenVfxIds_.erase(seenVfxOrder_.front());
      seenVfxOrder_.erase(seenVfxOrder_.begin());
    }

    float vx = v.x - 9.0f;
    float vz = v.y - 16.0f;
    XMFLOAT3 pos = {vx, 0.6f, vz};

    if (v.kind == "crown_explosion") {
      triggerShake(6.0f, 0.35f);
      spawnParticleBurst(pos, 18, 0xfacc15, 0.32f, 5.5f, 0.9f);
      spawnParticleBurst(pos, 12, 0xd6ccb6, 0.34f, 4.5f, 0.8f);
      XMFLOAT3 gold = srgbHexToLinear(0xfacc15);
      ringVfx_.push_back({{vx, 0.18f, vz}, {gold.x, gold.y, gold.z, 0.95f}, 0.5f, 3.6f, 0.55f, 0.55f});
    } else if (v.kind == "emp_blast") {
      triggerShake(4.0f, 0.22f);
      float rad = std::max(2.6f, v.radius);
      spawnParticleBurst(pos, 14, 0x22d3ee, 0.24f, 5.2f, 0.55f, 2.0f);
      XMFLOAT3 cyan = srgbHexToLinear(0x38bdf8);
      ringVfx_.push_back({{vx, 0.15f, vz}, {cyan.x, cyan.y, cyan.z, 0.9f}, 0.4f, rad, 0.48f, 0.48f});
      sphereBlastVfx_.push_back({{vx, 0.25f, vz}, {cyan.x, cyan.y, cyan.z, 0.78f}, 0.35f, rad, 0.46f, 0.46f});
      for (int bi = 0; bi < 6; ++bi) {
        float ang = kTwoPi * (static_cast<float>(bi) / 6.0f) + rand01() * 0.35f;
        float rOut = rad * (0.85f + rand01() * 0.22f);
        lightningBoltVfx_.push_back({
            {vx, 0.45f, vz},
            {vx + std::cos(ang) * rOut, 0.20f + rand01() * 0.55f, vz + std::sin(ang) * rOut},
            static_cast<uint32_t>(bi * 97 + 13), 0.36f, 0.36f});
      }
    } else if (v.kind == "spike_pop") {
      triggerShake(2.5f, 0.14f);
      spawnParticleBurst(pos, 10, 0xcbd5e1, 0.18f, 3.8f, 0.45f);
    } else if (v.kind == "summon_burst") {
      uint32_t col = parseHexColor(v.color, 0x34d399);
      spawnParticleBurst(pos, 12, col, 0.22f, 3.4f, 0.6f, 1.5f);
    } else if (v.kind == "reveal_ping") {
      XMFLOAT3 c = srgbHexToLinear(0x22d3ee);
      ringVfx_.push_back({{vx, 0.12f, vz}, {c.x, c.y, c.z, 0.85f}, 0.3f, std::max(2.2f, v.radius), 0.5f, 0.5f});
    } else if (v.kind == "deploy_ring") {
      XMFLOAT3 c = srgbHexToLinear(parseHexColor(v.color, 0x60a5fa));
      ringVfx_.push_back({{vx, 0.11f, vz}, {c.x, c.y, c.z, 0.8f}, 0.25f, 1.35f, 0.35f, 0.35f});
    } else if (v.kind == "bite_slash") {
      spawnParticleBurst(pos, 5, 0xfef08a, 0.14f, 2.6f, 0.28f, 4.0f);
    }
  }
}

void Renderer3D::emitDeployOverlays(
    const GameStateSnapshot& snap,
    const std::string& selectedCardId,
    const DeployPreviewState& preview,
    float timeSec) {
  // 1. Authentic Clash Royale Crimson Spawn-Restriction Membrane + Bright Red Border + Dynamic Pocket Carving!
  if (!selectedCardId.empty()) {
    if (const CardDef* card = findCard(selectedCardId)) {
      if (card->kind != CardKind::Spell) {
        int enemySide = (snap.mySide == 0) ? 1 : 0;
        bool leftDown = false, rightDown = false;
        for (const auto& t : snap.towers) {
          if (t.owner == enemySide && t.destroyed && t.role != "king") {
            if (t.x < ARENA_WIDTH * 0.5f) leftDown = true;
            if (t.x > ARENA_WIDTH * 0.5f) rightDown = true;
          }
        }

        const float pulseBorder = 0.84f + 0.12f * std::sin(timeSec * 6.5f);
        constexpr uint32_t kCrimsonFill = 0xe12436;
        constexpr uint32_t kCrimsonEdge = 0xff3b4e;
        constexpr float kFillAlpha = 0.30f;
        constexpr float kEdgeW = 0.24f;
        constexpr float kFillY = 0.082f;
        constexpr float kEdgeY = 0.092f;
        constexpr float xMin = -8.3f;
        constexpr float xMax = 8.3f;
        constexpr float xMid = 0.0f;

        auto emitRectFill = [&](float x0, float x1, float z0, float z1) {
          float cx = (x0 + x1) * 0.5f;
          float cz = (z0 + z1) * 0.5f;
          emitPlane(cx, kFillY, cz, std::fabs(x1 - x0), std::fabs(z1 - z0), kCrimsonFill, kFillAlpha);
        };
        auto emitEdgeH = [&](float x0, float x1, float z) {
          emitPlane((x0 + x1) * 0.5f, kEdgeY, z, std::fabs(x1 - x0) + kEdgeW, kEdgeW, kCrimsonEdge, pulseBorder);
        };
        auto emitEdgeV = [&](float x, float z0, float z1) {
          emitPlane(x, kEdgeY, (z0 + z1) * 0.5f, kEdgeW, std::fabs(z1 - z0) + kEdgeW, kCrimsonEdge, pulseBorder);
        };

        // Mirror Z cleanly for Blue (mySide == 0, enemy at z < 0) vs Red (mySide == 1, enemy at z > 0)
        float s = (snap.mySide == 0) ? 1.0f : -1.0f;
        float zFar = -15.0f * s;      // Back wall of enemy side
        float zPocket = -7.0f * s;    // Pocket unlock depth (wy = 9 for Blue, wy = 23 for Red)
        float zRiverNear = -1.0f * s; // Enemy riverbank
        float zRiverFar = 1.0f * s;   // Friendly riverbank

        if (!leftDown && !rightDown) {
          // Full enemy half + river restricted (exact match to cr_ref_battle_hud.png!)
          emitRectFill(xMin, xMax, zFar, zRiverFar);
          emitEdgeH(xMin, xMax, zFar);
          emitEdgeH(xMin, xMax, zRiverFar);
          emitEdgeV(xMin, zFar, zRiverFar);
          emitEdgeV(xMax, zFar, zRiverFar);
        } else if (leftDown && rightDown) {
          // Both pockets unlocked! Back zone restricted + river strip restricted
          emitRectFill(xMin, xMax, zFar, zPocket);
          emitEdgeH(xMin, xMax, zFar);
          emitEdgeH(xMin, xMax, zPocket);
          emitEdgeV(xMin, zFar, zPocket);
          emitEdgeV(xMax, zFar, zPocket);
          // River strip remains non-deployable
          emitRectFill(xMin, xMax, zRiverNear, zRiverFar);
          emitEdgeH(xMin, xMax, zRiverNear);
          emitEdgeH(xMin, xMax, zRiverFar);
        } else if (leftDown) {
          // Left enemy pocket carved out! Back band + right lane + river strip
          emitRectFill(xMin, xMax, zFar, zPocket);
          emitRectFill(xMid, xMax, zPocket, zRiverNear);
          emitRectFill(xMin, xMax, zRiverNear, zRiverFar);
          // Crisp bright red outline tracing the exact notched boundary!
          emitEdgeH(xMin, xMax, zFar);
          emitEdgeV(xMin, zFar, zPocket);
          emitEdgeH(xMin, xMid, zPocket);
          emitEdgeV(xMid, zPocket, zRiverNear);
          emitEdgeH(xMin, xMid, zRiverNear);
          emitEdgeV(xMin, zRiverNear, zRiverFar);
          emitEdgeH(xMin, xMax, zRiverFar);
          emitEdgeV(xMax, zFar, zRiverFar);
        } else {
          // Right enemy pocket carved out! Back band + left lane + river strip
          emitRectFill(xMin, xMax, zFar, zPocket);
          emitRectFill(xMin, xMid, zPocket, zRiverNear);
          emitRectFill(xMin, xMax, zRiverNear, zRiverFar);
          emitEdgeH(xMin, xMax, zFar);
          emitEdgeV(xMax, zFar, zPocket);
          emitEdgeH(xMid, xMax, zPocket);
          emitEdgeV(xMid, zPocket, zRiverNear);
          emitEdgeH(xMid, xMax, zRiverNear);
          emitEdgeV(xMax, zRiverNear, zRiverFar);
          emitEdgeH(xMin, xMax, zRiverFar);
          emitEdgeV(xMin, zFar, zRiverFar);
        }

        // Subtle 1x1 tactical grid lines on player's own half (plus any unlocked pockets!)
        auto emitTacticalGrid = [&](float gx0, float gx1, float gz0, float gz1) {
          float gMinZ = std::min(gz0, gz1);
          float gMaxZ = std::max(gz0, gz1);
          float gMidZ = (gMinZ + gMaxZ) * 0.5f;
          float gSpanZ = gMaxZ - gMinZ;
          float gMidX = (gx0 + gx1) * 0.5f;
          float gSpanX = gx1 - gx0;
          for (float gx = std::ceil(gx0); gx <= gx1 + 0.01f; gx += 1.0f) {
            emitPlane(gx, 0.064f, gMidZ, 0.032f, gSpanZ, 0xffffff, 0.13f);
          }
          for (float gz = std::ceil(gMinZ); gz <= gMaxZ + 0.01f; gz += 1.0f) {
            emitPlane(gMidX, 0.064f, gz, gSpanX, 0.032f, 0xffffff, 0.13f);
          }
        };
        float ownZ0 = (snap.mySide == 0) ? 1.0f : -15.0f;
        float ownZ1 = (snap.mySide == 0) ? 15.0f : -1.0f;
        emitTacticalGrid(-8.0f, 8.0f, ownZ0, ownZ1);
        if (leftDown) emitTacticalGrid(-8.0f, 0.0f, zPocket, zRiverNear);
        if (rightDown) emitTacticalGrid(0.0f, 8.0f, zPocket, zRiverNear);
      }
    }
  }

  // 2. Active hover/drag deploy preview (3D holographic GLB unit/building or EMP energy dome)
  if (preview.active && !preview.cardId.empty()) {
    if (const CardDef* card = findCard(preview.cardId)) {
      auto check = isValidDeployPosition(
          snap.mySide, preview.worldX, preview.worldY, *card, snap.towers, &snap.units, &snap.traps);
      uint32_t col = check.ok ? 0x5ac8fa : 0xff453a;
      float px = preview.worldX - 9.0f;
      float pz = preview.worldY - 16.0f;
      float tileX = std::floor(preview.worldX) + 0.5f - 9.0f;
      float tileZ = std::floor(preview.worldY) + 0.5f - 16.0f;
      float gy = getTerrainHeight(preview.worldX, preview.worldY);
      float pulse = 0.85f + 0.15f * std::sin(timeSec * 6.5f);

      emitPlane(tileX, gy + 0.058f, tileZ, 1.0f, 1.0f, col, 0.30f);
      emitRing(px, gy + 0.068f, pz, card->previewRadius, col, 0.85f);

      if (card->kind == CardKind::Spell) {
        // EMP Pulse translucent energy dome sphere + inner pulse ring + hovering holographic orb
        float blastR = card->previewRadius;
        float domePulse = 1.0f + std::sin(timeSec * 5.5f) * 0.04f;
        emitSphere(
            XMMatrixMultiply(XMMatrixScaling(blastR * domePulse, blastR * 0.62f * domePulse, blastR * domePulse),
                             XMMatrixTranslation(px, gy + 0.08f, pz)),
            col, 0.42f, col, 1.35f * pulse, 6, false, false);
        emitRing(px, gy + 0.085f, pz, blastR * (0.48f + 0.14f * std::sin(timeSec * 6.0f)), col, 0.92f);

        auto it = glbModels_.find(preview.cardId);
        if (it != glbModels_.end()) {
          JointPose pose;
          auto& rA = pose[static_cast<size_t>(JointId::RingA)];
          rA.active = true; rA.replaceRotation = true; rA.eulerXYZ = {0.0f, timeSec * 3.0f, timeSec * 1.5f};
          auto& rB = pose[static_cast<size_t>(JointId::RingB)];
          rB.active = true; rB.replaceRotation = true; rB.eulerXYZ = {-timeSec * 2.5f, -timeSec * 2.0f, 0.0f};
          XMMATRIX w = XMMatrixTranslation(px, gy + 0.95f + std::sin(timeSec * 4.0f) * 0.12f, pz);
          emitGlbModel(*it->second, true, w, pose, 0.68f, false, 0.0f, 6, col, 1.25f * pulse);
        }
      } else {
        auto it = glbModels_.find(preview.cardId);
        if (it != glbModels_.end()) {
          JointPose pose;
          float yaw = (snap.mySide == 0) ? kPi : 0.0f;
          float baseY = (preview.cardId == "club_drone") ? 1.85f : gy;
          float bobY = baseY + 0.06f + std::sin(timeSec * 5.0f) * 0.06f;
          if (preview.cardId == "hidden_spikes") {
            auto& sp = pose[static_cast<size_t>(JointId::Spikes)];
            sp.active = true; sp.visible = true; sp.posOffset.y = 0.04f;
          }
          XMMATRIX w = XMMatrixMultiply(XMMatrixRotationY(yaw), XMMatrixTranslation(px, bobY, pz));
          emitGlbModel(*it->second, true, w, pose, 0.56f, false, 0.0f, 6, col, 1.15f * pulse);
        } else {
          XMMATRIX pinW = XMMatrixMultiply(
              XMMatrixMultiply(XMMatrixScaling(0.32f, 0.55f, 0.32f), XMMatrixRotationY(timeSec * 3.5f)),
              XMMatrixTranslation(px, gy + 0.45f + std::sin(timeSec * 5.0f) * 0.08f, pz));
          emitBox(pinW, col, 0.56f, col, 0.95f, false);
        }
      }

      // EMP spell preview: highlight every enemy unit, building, and intact tower inside blast radius!
      if (card->kind == CardKind::Spell) {
        float targetPulse = 1.0f + std::sin(timeSec * 12.0f) * 0.10f;
        float blastR = card->previewRadius;
        for (const auto& u : snap.units) {
          if (u.owner == snap.mySide) continue;
          float ux = u.x, uy = u.y;
          getUnitVisualPos(u.id, u.x, u.y, ux, uy);
          if (std::hypot(ux - preview.worldX, uy - preview.worldY) <= blastR + u.radius) {
            float egy = (u.layer == "air") ? 0.09f : (getTerrainHeight(ux, uy) + 0.06f);
            emitRing(ux - 9.0f, egy, uy - 16.0f, (u.radius + 0.32f) * targetPulse, 0xff3b30, 0.95f);
          }
        }
        for (const auto& t : snap.towers) {
          if (t.owner == snap.mySide || t.destroyed) continue;
          if (std::hypot(t.x - preview.worldX, t.y - preview.worldY) <= blastR + t.radius) {
            emitRing(t.x - 9.0f, 0.12f, t.y - 16.0f, (t.radius + 0.35f) * targetPulse, 0xff3b30, 0.95f);
          }
        }
      }
    }
  }
}

void Renderer3D::emitLobbyPatrolUnits(float timeSec) {
  // 1. Friendly wild_dog patrolling near front half
  {
    float u = timeSec * 0.52f;
    float wx = 9.0f + std::sin(u) * 4.2f;
    float wy = 21.5f + std::sin(u * 2.0f) * 1.35f;
    float vx = std::cos(u) * 4.2f * 0.52f;
    float vz = std::cos(u * 2.0f) * 2.0f * 1.35f * 0.52f;
    float yaw = std::atan2(vx, vz);
    float ux = wx - 9.0f;
    float uz = wy - 16.0f;
    float gy = getTerrainHeight(wx, wy);
    emitContactShadow(ux, gy + 0.014f, uz, 0.56f, 0.45f);
    if (auto it = glbModels_.find("wild_dog"); it != glbModels_.end()) {
      float walkP = timeSec * 10.5f;
      float swing = std::sin(walkP) * 0.62f;
      JointPose pose;
      auto setRotX = [&](JointId j, float rx) {
        auto& o = pose[static_cast<size_t>(j)];
        o.active = true;
        o.eulerXYZ.x = rx;
      };
      setRotX(JointId::LegFL, swing);
      setRotX(JointId::LegBR, swing);
      setRotX(JointId::LegFR, -swing);
      setRotX(JointId::LegBL, -swing);
      auto& b = pose[static_cast<size_t>(JointId::Body)];
      b.active = true;
      b.posOffset.y = std::fabs(std::sin(walkP)) * 0.11f;
      auto& jaw = pose[static_cast<size_t>(JointId::Jaw)];
      jaw.active = true;
      jaw.eulerXYZ.x = 0.12f + std::fabs(std::sin(timeSec * 6.0f)) * 0.14f;
      auto& tail = pose[static_cast<size_t>(JointId::Tail)];
      tail.active = true;
      tail.eulerXYZ.y = std::sin(timeSec * 12.0f) * 0.45f;
      XMMATRIX w = XMMatrixMultiply(XMMatrixRotationY(yaw), XMMatrixTranslation(ux, gy, uz));
      emitGlbModel(*it->second, true, w, pose, 1.0f, true);
    }
  }
  // 2. Friendly club_drone hovering over the river with offset contact shadow
  {
    float u = timeSec * 0.58f;
    float wx = 9.0f + std::cos(u) * 4.5f;
    float wy = 16.0f + std::sin(u * 2.0f) * 0.55f;
    float vx = -std::sin(u) * 4.5f * 0.58f;
    float vz = std::cos(u * 2.0f) * 2.0f * 0.55f * 0.58f;
    float yaw = std::atan2(vx, vz);
    float ux = wx - 9.0f;
    float uz = wy - 16.0f;
    float gy = getTerrainHeight(wx, wy);
    float hoverY = 2.02f + std::sin(timeSec * 4.5f) * 0.14f;
    emitContactShadow(ux + 0.55f, gy + 0.016f, uz + 0.45f, 0.62f, 0.52f);
    if (auto it = glbModels_.find("club_drone"); it != glbModels_.end()) {
      JointPose pose;
      float spin = timeSec * 24.0f;
      for (JointId rj : {JointId::RotorFL, JointId::RotorFR, JointId::RotorBL, JointId::RotorBR}) {
        auto& r = pose[static_cast<size_t>(rj)];
        r.active = true;
        r.replaceRotation = true;
        r.eulerXYZ.y = spin;
      }
      auto& tur = pose[static_cast<size_t>(JointId::Turret)];
      tur.active = true;
      tur.replaceRotation = true;
      tur.eulerXYZ.y = std::sin(timeSec * 1.8f) * 0.55f;
      XMMATRIX w = XMMatrixMultiply(XMMatrixRotationY(yaw), XMMatrixTranslation(ux, hoverY, uz));
      emitGlbModel(*it->second, true, w, pose, 1.0f, true);
    }
  }
}

void Renderer3D::drawQueueInstanced(std::vector<DrawItem>& items, bool shadowPass) {
  if (items.empty()) return;

  // Group opaque/shadow draws by (mesh, doubleSided) for maximum DrawIndexedInstanced batching
  if (!shadowPass && !items[0].alphaBlend) {
    std::sort(items.begin(), items.end(), [](const DrawItem& a, const DrawItem& b) {
      if (a.mesh != b.mesh) return a.mesh < b.mesh;
      return a.doubleSided < b.doubleSided;
    });
  } else if (shadowPass) {
    std::sort(items.begin(), items.end(), [](const DrawItem& a, const DrawItem& b) {
      return a.mesh < b.mesh;
    });
  }

  instanceScratch_.clear();
  instanceScratch_.reserve(items.size());

  struct BatchRange {
    const GpuMesh* mesh;
    bool doubleSided;
    uint32_t start;
    uint32_t count;
  };
  std::vector<BatchRange> batches;
  batches.reserve(128);

  for (const auto& item : items) {
    if (!item.mesh || !item.mesh->vb || !item.mesh->ib || item.mesh->indexCount == 0) continue;
    if (shadowPass && !item.castShadow) continue;

    InstanceData inst;
    inst.worldRow0 = {item.world._11, item.world._12, item.world._13, item.world._14};
    inst.worldRow1 = {item.world._21, item.world._22, item.world._23, item.world._24};
    inst.worldRow2 = {item.world._31, item.world._32, item.world._33, item.world._34};
    inst.worldRow3 = {item.world._41, item.world._42, item.world._43, item.world._44};
    inst.baseColor = item.baseColor;
    inst.emissiveAndRough = {item.emissive.x, item.emissive.y, item.emissive.z, item.roughness};
    inst.metalSurfUnlitHit = {item.metallic, static_cast<float>(item.surfaceMode), item.unlit ? 1.0f : 0.0f, item.hitFlash};

    uint32_t idx = static_cast<uint32_t>(instanceScratch_.size());
    instanceScratch_.push_back(inst);

    bool sameBatch = !batches.empty() &&
                     batches.back().mesh == item.mesh &&
                     (shadowPass || batches.back().doubleSided == item.doubleSided);
    if (sameBatch) {
      batches.back().count++;
    } else {
      batches.push_back({item.mesh, item.doubleSided, idx, 1});
    }
  }

  if (instanceScratch_.empty() || !ensureInstanceBuffer(instanceScratch_.size())) return;

  // Single dynamic vertex buffer upload for the entire pass!
  D3D11_MAPPED_SUBRESOURCE mapped = {};
  if (SUCCEEDED(ctx_->Map(instanceVb_.Get(), 0, D3D11_MAP_WRITE_DISCARD, 0, &mapped))) {
    std::memcpy(mapped.pData, instanceScratch_.data(), instanceScratch_.size() * sizeof(InstanceData));
    ctx_->Unmap(instanceVb_.Get(), 0);
  } else {
    return;
  }

  UINT instStride = sizeof(InstanceData);
  UINT instOffset = 0;
  ID3D11Buffer* instBuf = instanceVb_.Get();
  ctx_->IASetVertexBuffers(1, 1, &instBuf, &instStride, &instOffset);

  const GpuMesh* boundMesh = nullptr;
  int boundCull = -1;
  for (const auto& b : batches) {
    if (!shadowPass) {
      int wantCull = b.doubleSided ? 1 : 0;
      if (wantCull != boundCull) {
        ctx_->RSSetState(b.doubleSided ? rsCullNone_.Get() : rsCullBack_.Get());
        boundCull = wantCull;
      }
    }
    if (b.mesh != boundMesh) {
      UINT stride = sizeof(Vertex3D);
      UINT offset = 0;
      ID3D11Buffer* vb = b.mesh->vb.Get();
      ctx_->IASetVertexBuffers(0, 1, &vb, &stride, &offset);
      ctx_->IASetIndexBuffer(b.mesh->ib.Get(), DXGI_FORMAT_R32_UINT, 0);
      boundMesh = b.mesh;
    }
    ctx_->DrawIndexedInstanced(b.mesh->indexCount, b.count, 0, 0, b.start);
    if (!shadowPass) {
      ++lastFrameDrawCalls_;
      lastFrameInstances_ += b.count;
    }
  }
}

void Renderer3D::renderScene(
    const GameStateSnapshot* snap,
    const std::string& selectedCardId,
    const DeployPreviewState& preview,
    float dt,
    float timeSec) {
  if (!device_ || !ctx_ || !sceneRtv_) return;

  lastTimeSec_ = timeSec;
  opaqueQueue_.clear();
  alphaQueue_.clear();
  lastFrameDrawCalls_ = 0;
  lastFrameInstances_ = 0;

  for (const auto& c : campusChunks_) {
    if (lobbyShowcase_ && c.isBackdropChunk) continue;
    DrawItem item;
    item.mesh = &c.mesh;
    XMStoreFloat4x4(&item.world, XMMatrixIdentity());
    item.baseColor = c.baseColor;
    item.emissive = c.emissive;
    item.roughness = c.roughness;
    item.metallic = c.metallic;
    item.surfaceMode = c.surfaceMode;
    item.alphaBlend = c.alphaBlend;
    item.castShadow = c.castShadow;
    item.doubleSided = c.doubleSided;
    item.unlit = c.unlit;
    if (item.alphaBlend) alphaQueue_.push_back(item);
    else opaqueQueue_.push_back(item);
  }

  for (int i = 0; i < 12; ++i) {
    float span = 22.0f;
    float baseX = -10.5f + i * 1.85f;
    float spd = 0.55f + (i % 4) * 0.14f;
    float sx = std::fmod(baseX + 11.0f + timeSec * spd, span) - 11.0f;
    float sz = ((i % 5) - 2) * 0.28f;
    float sy = -0.175f + std::sin(timeSec * 3.4f + i * 0.9f) * 0.015f;
    emitBox(XMMatrixMultiply(XMMatrixScaling(0.28f, 0.02f, 0.06f), XMMatrixTranslation(sx, sy, sz)),
            0xe0f7fa, 0.45f, 0, 0, false, true);
  }

  // Animated cascading waterfall foam streaks at East/West river culverts
  if (!lobbyShowcase_) {
    for (float sideSign : {-1.0f, 1.0f}) {
      for (int wi = 0; wi < 6; ++wi) {
        float phase = std::fmod(timeSec * 1.35f + static_cast<float>(wi) * 0.19f + (sideSign > 0.0f ? 0.4f : 0.0f), 1.0f);
        float wx = sideSign * (12.42f + phase * 1.18f);
        float wy = -0.22f - phase * 1.48f;
        float wz = ((wi % 5) - 2) * 0.34f;
        emitBox(XMMatrixMultiply(XMMatrixScaling(0.22f, 0.26f, 0.24f), XMMatrixTranslation(wx, wy, wz)),
                0xf0fdfa, 0.72f * (1.0f - phase * 0.4f), 0xbae6fd, 0.65f, false, true);
      }
    }
  }

  int mySide = snap ? snap->mySide : 0;
  if (snap) {
    syncAndEmitEntities(*snap, dt, timeSec);
    if (lobbyShowcase_) {
      emitLobbyPatrolUnits(timeSec);
    } else {
      emitDeployOverlays(*snap, selectedCardId, preview, timeSec);
    }
  }
  updateParticlesAndVfx(dt);
  updateCamera(mySide, dt);

  {
    D3D11_MAPPED_SUBRESOURCE mapped = {};
    if (SUCCEEDED(ctx_->Map(frameCb_.Get(), 0, D3D11_MAP_WRITE_DISCARD, 0, &mapped))) {
      auto* fb = static_cast<FrameCB*>(mapped.pData);
      XMStoreFloat4x4(&fb->viewProj, XMMatrixTranspose(XMLoadFloat4x4(&viewProjMat_)));
      XMStoreFloat4x4(&fb->lightViewProj, XMMatrixTranspose(XMLoadFloat4x4(&lightViewProjMat_)));
      fb->camPosAndTime = {camPos_.x, camPos_.y, camPos_.z, timeSec};
      fb->sunDirAndIntensity = {22.0f, 26.0f, 14.0f, 2.30f};
      XMFLOAT3 sunC = srgbHexToLinear(0xffecc9);
      XMFLOAT3 skyC = srgbHexToLinear(0xfff5dc);
      XMFLOAT3 grdC = srgbHexToLinear(0x264136);
      XMFLOAT3 rimC = srgbHexToLinear(0x7db3e8);
      XMFLOAT3 fogC = srgbHexToLinear(0xbcdaf0);
      fb->sunColor = {sunC.x, sunC.y, sunC.z, 1.0f};
      fb->skyColor = {skyC.x, skyC.y, skyC.z, 1.0f};
      fb->groundColor = {grdC.x, grdC.y, grdC.z, 1.0f};
      fb->rimDir = {-14.0f, 12.0f, -16.0f, 0.0f};
      fb->rimColor = {rimC.x, rimC.y, rimC.z, 1.0f};
      // Push fog well beyond the portrait camera distance so zero milky haze ever coats the arena!
      float camDist = std::sqrt(camPos_.y * camPos_.y + camPos_.z * camPos_.z);
      fb->fogColorAndRange = {fogC.x, fogC.y, fogC.z, camDist + 46.0f};
      fb->fogEndAndShadow = {
          camDist + 135.0f,
          activeShadowSize_ > 0 ? (1.0f / static_cast<float>(activeShadowSize_)) : 0.0f,
          activeShadowSize_ > 0 ? 1.0f : 0.0f,
          0.0f,
      };
      fb->screenParams = {
          static_cast<float>(renderWidth_),
          static_cast<float>(renderHeight_),
          timeSec,
          lobbyShowcase_ ? 1.0f : 0.0f,
      };
      ctx_->Unmap(frameCb_.Get(), 0);
    }
  }

  ctx_->IASetInputLayout(inputLayout_.Get());
  ctx_->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
  ID3D11Buffer* fcb = frameCb_.Get();
  ctx_->VSSetConstantBuffers(0, 1, &fcb);
  ctx_->PSSetConstantBuffers(0, 1, &fcb);

  // PASS 1: Directional Shadow Map (skipped cleanly when shadows = Off)
  if (activeShadowSize_ > 0 && shadowDsv_) {
    ID3D11ShaderResourceView* nullSrv = nullptr;
    ctx_->PSSetShaderResources(0, 1, &nullSrv);
    D3D11_VIEWPORT svp = {0.0f, 0.0f, static_cast<float>(activeShadowSize_), static_cast<float>(activeShadowSize_), 0.0f, 1.0f};
    ctx_->RSSetViewports(1, &svp);
    ctx_->RSSetState(rsShadow_.Get());
    ctx_->OMSetRenderTargets(0, nullptr, shadowDsv_.Get());
    ctx_->ClearDepthStencilView(shadowDsv_.Get(), D3D11_CLEAR_DEPTH, 1.0f, 0);
    ctx_->OMSetDepthStencilState(dsDefault_.Get(), 0);
    ctx_->VSSetShader(shadowVs_.Get(), nullptr, 0);
    ctx_->PSSetShader(nullptr, nullptr, 0);
    drawQueueInstanced(opaqueQueue_, true);
  }

  // PASS 2: Main 3D Pass (at configured renderWidth_ x renderHeight_ & MSAA)
  {
    D3D11_VIEWPORT vp = {0.0f, 0.0f, static_cast<float>(renderWidth_), static_cast<float>(renderHeight_), 0.0f, 1.0f};
    ctx_->RSSetViewports(1, &vp);
    ID3D11RenderTargetView* rtv = sceneRtv_.Get();
    ctx_->OMSetRenderTargets(1, &rtv, depthDsv_.Get());

    const float clearColor[4] = {0.557f, 0.773f, 0.910f, 1.0f};
    ctx_->ClearRenderTargetView(rtv, clearColor);
    ctx_->ClearDepthStencilView(depthDsv_.Get(), D3D11_CLEAR_DEPTH | D3D11_CLEAR_STENCIL, 1.0f, 0);

    const float blendFactor[4] = {0, 0, 0, 0};
    if (lobbyShowcase_ && lobbyBgVs_ && lobbyBgPs_) {
      ctx_->OMSetBlendState(bsOpaque_.Get(), blendFactor, 0xFFFFFFFFu);
      ctx_->OMSetDepthStencilState(dsDisabled_.Get(), 0);
      ctx_->RSSetState(rsCullNone_.Get());
      ctx_->IASetInputLayout(nullptr);
      ctx_->VSSetShader(lobbyBgVs_.Get(), nullptr, 0);
      ctx_->PSSetShader(lobbyBgPs_.Get(), nullptr, 0);
      ctx_->Draw(3, 0);
      ctx_->IASetInputLayout(inputLayout_.Get());
    }

    ctx_->VSSetShader(mainVs_.Get(), nullptr, 0);
    ctx_->PSSetShader(mainPs_.Get(), nullptr, 0);
    ID3D11ShaderResourceView* srv = shadowSrv_.Get();
    ID3D11SamplerState* smp = shadowSampler_.Get();
    ctx_->PSSetShaderResources(0, 1, &srv);
    ctx_->PSSetSamplers(0, 1, &smp);

    ctx_->OMSetBlendState(bsOpaque_.Get(), blendFactor, 0xFFFFFFFFu);
    ctx_->OMSetDepthStencilState(dsDefault_.Get(), 0);
    drawQueueInstanced(opaqueQueue_, false);

    ctx_->OMSetBlendState(bsAlpha_.Get(), blendFactor, 0xFFFFFFFFu);
    ctx_->OMSetDepthStencilState(dsReadOnly_.Get(), 0);
    drawQueueInstanced(alphaQueue_, false);

    ID3D11ShaderResourceView* nullSrv = nullptr;
    ctx_->PSSetShaderResources(0, 1, &nullSrv);
    ctx_->OMSetRenderTargets(0, nullptr, nullptr);
  }

  // Resolve / upscale to native full-res SwapChain backbuffer (ready for 100%-DPI Direct2D HUD)
  bool scaled = (renderWidth_ != width_ || renderHeight_ != height_);
  if (scaled && sceneResolvedTex_ && sceneResolvedSrv_) {
    if (msaaSamples_ > 1 && sceneColorTex_) {
      ctx_->ResolveSubresource(sceneResolvedTex_.Get(), 0, sceneColorTex_.Get(), 0, DXGI_FORMAT_B8G8R8A8_UNORM);
    }
    D3D11_VIEWPORT fullVp = {0.0f, 0.0f, static_cast<float>(width_), static_cast<float>(height_), 0.0f, 1.0f};
    ctx_->RSSetViewports(1, &fullVp);
    ID3D11RenderTargetView* bbRtv = backBufferRtv_.Get();
    ctx_->OMSetRenderTargets(1, &bbRtv, nullptr);
    ctx_->OMSetDepthStencilState(dsDisabled_.Get(), 0);
    const float blendFactor[4] = {0, 0, 0, 0};
    ctx_->OMSetBlendState(bsOpaque_.Get(), blendFactor, 0xFFFFFFFFu);
    ctx_->RSSetState(rsCullNone_.Get());
    ctx_->IASetInputLayout(nullptr);
    ctx_->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
    ctx_->VSSetShader(blitVs_.Get(), nullptr, 0);
    ctx_->PSSetShader(blitPs_.Get(), nullptr, 0);
    ID3D11ShaderResourceView* blitSrv = sceneResolvedSrv_.Get();
    ID3D11SamplerState* linSmp = linearSampler_.Get();
    ctx_->PSSetShaderResources(1, 1, &blitSrv);
    ctx_->PSSetSamplers(1, 1, &linSmp);
    ctx_->Draw(3, 0);
    ID3D11ShaderResourceView* nullSrv = nullptr;
    ctx_->PSSetShaderResources(1, 1, &nullSrv);
    ctx_->OMSetRenderTargets(0, nullptr, nullptr);
  } else if (msaaSamples_ > 1 && sceneColorTex_ && backBuffer_) {
    ctx_->ResolveSubresource(backBuffer_.Get(), 0, sceneColorTex_.Get(), 0, DXGI_FORMAT_B8G8R8A8_UNORM);
  }
}

void Renderer3D::present(bool vsync) {
  if (swapChain_) {
    swapChain_->Present(vsync ? 1 : 0, 0);
  }
}

bool Renderer3D::saveScreenshotPng(const std::filesystem::path& outPath, std::string* outErr) {
  if (!device_ || !ctx_ || !backBuffer_) {
    if (outErr) *outErr = "Backbuffer not ready";
    return false;
  }

  D3D11_TEXTURE2D_DESC desc = {};
  backBuffer_->GetDesc(&desc);
  desc.Usage = D3D11_USAGE_STAGING;
  desc.BindFlags = 0;
  desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
  desc.MiscFlags = 0;

  ComPtr<ID3D11Texture2D> staging;
  if (FAILED(device_->CreateTexture2D(&desc, nullptr, &staging))) {
    if (outErr) *outErr = "Failed to create staging texture";
    return false;
  }
  ctx_->CopyResource(staging.Get(), backBuffer_.Get());

  D3D11_MAPPED_SUBRESOURCE mapped = {};
  if (FAILED(ctx_->Map(staging.Get(), 0, D3D11_MAP_READ, 0, &mapped))) {
    if (outErr) *outErr = "Failed to map staging texture";
    return false;
  }

  std::vector<uint8_t> pixels(static_cast<size_t>(desc.Width) * desc.Height * 4);
  for (uint32_t y = 0; y < desc.Height; ++y) {
    const uint8_t* srcRow = static_cast<const uint8_t*>(mapped.pData) + static_cast<size_t>(y) * mapped.RowPitch;
    uint8_t* dstRow = pixels.data() + static_cast<size_t>(y) * desc.Width * 4;
    std::memcpy(dstRow, srcRow, static_cast<size_t>(desc.Width) * 4);
    for (uint32_t x = 0; x < desc.Width; ++x) dstRow[x * 4 + 3] = 255;
  }
  ctx_->Unmap(staging.Get(), 0);

  if (outPath.has_parent_path()) {
    std::error_code ec;
    std::filesystem::create_directories(outPath.parent_path(), ec);
  }

  ComPtr<IWICImagingFactory> wic;
  if (FAILED(CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&wic)))) {
    if (outErr) *outErr = "WIC factory unavailable";
    return false;
  }
  ComPtr<IWICStream> stream;
  if (FAILED(wic->CreateStream(&stream))) return false;
  if (FAILED(stream->InitializeFromFilename(outPath.wstring().c_str(), GENERIC_WRITE))) {
    if (outErr) *outErr = "Failed to open screenshot file for writing";
    return false;
  }
  ComPtr<IWICBitmapEncoder> encoder;
  if (FAILED(wic->CreateEncoder(GUID_ContainerFormatPng, nullptr, &encoder))) return false;
  if (FAILED(encoder->Initialize(stream.Get(), WICBitmapEncoderNoCache))) return false;

  ComPtr<IWICBitmapFrameEncode> frame;
  if (FAILED(encoder->CreateNewFrame(&frame, nullptr))) return false;
  if (FAILED(frame->Initialize(nullptr))) return false;
  if (FAILED(frame->SetSize(desc.Width, desc.Height))) return false;
  WICPixelFormatGUID fmt = GUID_WICPixelFormat32bppBGRA;
  if (FAILED(frame->SetPixelFormat(&fmt))) return false;
  if (FAILED(frame->WritePixels(desc.Height, desc.Width * 4, static_cast<UINT>(pixels.size()), pixels.data()))) return false;
  if (FAILED(frame->Commit())) return false;
  if (FAILED(encoder->Commit())) return false;
  return true;
}

}  // namespace qr
