#include "ui_d2d.hpp"

#include <d3d11.h>

#include <algorithm>
#include <cmath>
#include <cstdio>

#include "../backend/assets.hpp"
#include "../quad_ui_gen.hpp"

using Microsoft::WRL::ComPtr;

namespace qr {
using backend::ClientViewState;
using backend::ProjectedUiState;
using backend::ScreenMode;
using backend::SplashStage;
namespace {

constexpr float kPi = 3.14159265359f;
constexpr float kTwoPi = 6.28318530718f;

D2D1_RECT_F makeRect(float l, float t, float r, float b) {
  return D2D1::RectF(l, t, r, b);
}

}  // namespace

UiD2D::~UiD2D() { shutdown(); }

bool UiD2D::init(
    ID3D11Device* d3dDevice,
    IDXGISwapChain* swapChain,
    const std::filesystem::path& assetsDir,
    std::string* outErr,
    bool deferCardArt) {
  if (!d3dDevice || !swapChain) return false;

  D2D1_FACTORY_OPTIONS opts = {};
  if (FAILED(D2D1CreateFactory(D2D1_FACTORY_TYPE_SINGLE_THREADED, __uuidof(ID2D1Factory1), &opts, &d2dFactory_))) {
    if (outErr) *outErr = "D2D1CreateFactory failed";
    return false;
  }

  ComPtr<IDXGIDevice> dxgiDevice;
  if (FAILED(d3dDevice->QueryInterface(IID_PPV_ARGS(&dxgiDevice)))) {
    if (outErr) *outErr = "QueryInterface IDXGIDevice failed";
    return false;
  }
  if (FAILED(d2dFactory_->CreateDevice(dxgiDevice.Get(), &d2dDevice_))) {
    if (outErr) *outErr = "D2D1 CreateDevice failed";
    return false;
  }
  if (FAILED(d2dDevice_->CreateDeviceContext(D2D1_DEVICE_CONTEXT_OPTIONS_NONE, &dc_))) {
    if (outErr) *outErr = "D2D1 CreateDeviceContext failed";
    return false;
  }
  dc_->SetTextAntialiasMode(D2D1_TEXT_ANTIALIAS_MODE_GRAYSCALE);
  dc_->SetUnitMode(D2D1_UNIT_MODE_PIXELS);

  if (FAILED(dc_->CreateSolidColorBrush(D2D1::ColorF(1, 1, 1, 1), &brush_))) return false;

  if (FAILED(DWriteCreateFactory(DWRITE_FACTORY_TYPE_SHARED, __uuidof(IDWriteFactory), &dwrite_))) {
    if (outErr) *outErr = "DWriteCreateFactory failed";
    return false;
  }

  // Zero-dependency offline WOFF2 load of ZCOOL KuaiLe via Windows 10/11 DirectWrite 3 (dwrite_3.h)
  customFontLoaded_ = loadCustomWoff2Font(assetsDir / "fonts" / "zcool-kuaile.woff2");

  auto makeFmt = [&](float size, DWRITE_FONT_WEIGHT weight, ComPtr<IDWriteTextFormat>& out, bool useDisplayFont = false) -> bool {
    const wchar_t* family = (useDisplayFont && customFontLoaded_) ? customFontFamily_.c_str() : L"Microsoft YaHei UI";
    IDWriteFontCollection* coll = (useDisplayFont && customFontLoaded_) ? customFontCollection_.Get() : nullptr;
    DWRITE_FONT_WEIGHT useWeight = (useDisplayFont && customFontLoaded_) ? DWRITE_FONT_WEIGHT_NORMAL : weight;
    HRESULT hr = dwrite_->CreateTextFormat(
        family, coll, useWeight, DWRITE_FONT_STYLE_NORMAL,
        DWRITE_FONT_STRETCH_NORMAL, size, L"zh-CN", &out);
    if (FAILED(hr) && useDisplayFont) {
      hr = dwrite_->CreateTextFormat(
          L"Microsoft YaHei UI", nullptr, weight, DWRITE_FONT_STYLE_NORMAL,
          DWRITE_FONT_STRETCH_NORMAL, size, L"zh-CN", &out);
    }
    if (SUCCEEDED(hr)) {
      out->SetParagraphAlignment(DWRITE_PARAGRAPH_ALIGNMENT_CENTER);
      out->SetWordWrapping(DWRITE_WORD_WRAPPING_WRAP);
    }
    return SUCCEEDED(hr);
  };

  makeFmt(19.5f, DWRITE_FONT_WEIGHT_BOLD, fmtTitle_);
  makeFmt(14.8f, DWRITE_FONT_WEIGHT_BOLD, fmtHeading_);
  makeFmt(13.0f, DWRITE_FONT_WEIGHT_SEMI_BOLD, fmtBody_);
  makeFmt(11.5f, DWRITE_FONT_WEIGHT_SEMI_BOLD, fmtSmall_);
  makeFmt(10.0f, DWRITE_FONT_WEIGHT_BOLD, fmtTiny_);
  makeFmt(24.0f, DWRITE_FONT_WEIGHT_EXTRA_BOLD, fmtBigNum_, true);
  makeFmt(64.0f, DWRITE_FONT_WEIGHT_BLACK, fmtGiantCountdown_, true);
  makeFmt(88.0f, DWRITE_FONT_WEIGHT_BLACK, fmtSplashChar_);
  makeFmt(29.5f, DWRITE_FONT_WEIGHT_BLACK, fmtHeroTitle_, true);
  makeFmt(23.5f, DWRITE_FONT_WEIGHT_BLACK, fmtCtaTitle_, true);
  makeFmt(17.5f, DWRITE_FONT_WEIGHT_EXTRA_BOLD, fmtDisplayNum_, true);
  makeFmt(13.0f, DWRITE_FONT_WEIGHT_EXTRA_BOLD, fmtDisplayCost_, true);
  makeFmt(11.8f, DWRITE_FONT_WEIGHT_EXTRA_BOLD, fmtDisplayHp_, true);
  if (fmtSplashChar_) fmtSplashChar_->SetWordWrapping(DWRITE_WORD_WRAPPING_NO_WRAP);
  if (fmtHeroTitle_) fmtHeroTitle_->SetWordWrapping(DWRITE_WORD_WRAPPING_NO_WRAP);
  if (fmtCtaTitle_) fmtCtaTitle_->SetWordWrapping(DWRITE_WORD_WRAPPING_NO_WRAP);
  if (fmtDisplayNum_) fmtDisplayNum_->SetWordWrapping(DWRITE_WORD_WRAPPING_NO_WRAP);
  if (fmtDisplayCost_) fmtDisplayCost_->SetWordWrapping(DWRITE_WORD_WRAPPING_NO_WRAP);
  if (fmtDisplayHp_) fmtDisplayHp_->SetWordWrapping(DWRITE_WORD_WRAPPING_NO_WRAP);

  CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&wic_));

  if (!attachBackBufferTarget(swapChain)) {
    if (outErr) *outErr = "Failed to bind DXGI backbuffer to Direct2D";
    return false;
  }

  ensureEmblemMaskBitmap();

  artCache_.clear();
  pendingArtQueue_.clear();
  uniqueArtCount_ = 0;
  assetsDir_ = assetsDir;
  if (!quadEngine_.loadFromFile(assetsDir / quad_ui::gen::kBundleRelativePath, outErr)) {
    return false;
  }

  hasSplashArt_ = loadImageBitmap(assetsDir / "art" / "loading-splash.jpg", "loading_splash", {}, false);
  hasArenaBannerArt_ = loadImageBitmap(assetsDir / "art" / "arena-campus.png", "arena_campus", {}, false);
  queueAllArt(assetsDir);
  if (!deferCardArt) {
    stepProgressiveArtLoad(64);
  }
  return true;
}

void UiD2D::shutdown() {
  quadFmtCache_.clear();
  lastQuadLayout_ = {};
  artCache_.clear();
  pendingArtQueue_.clear();
  uniqueArtCount_ = 0;
  hasSplashArt_ = false;
  hasArenaBannerArt_ = false;
  releaseBackBufferTarget();
  fmtTitle_.Reset();
  fmtHeading_.Reset();
  fmtBody_.Reset();
  fmtSmall_.Reset();
  fmtTiny_.Reset();
  fmtBigNum_.Reset();
  fmtGiantCountdown_.Reset();
  fmtSplashChar_.Reset();
  fmtHeroTitle_.Reset();
  fmtCtaTitle_.Reset();
  fmtDisplayNum_.Reset();
  fmtDisplayCost_.Reset();
  fmtDisplayHp_.Reset();
  customFontCollection_.Reset();
  if (dwrite_ && memFontLoader_) {
    dwrite_->UnregisterFontFileLoader(memFontLoader_.Get());
  }
  memFontLoader_.Reset();
  customFontTtfBytes_.clear();
  customFontFamily_ = L"Microsoft YaHei UI";
  customFontLoaded_ = false;
  emblemMaskBmp_.Reset();
  brush_.Reset();
  wic_.Reset();
  dwrite_.Reset();
  dc_.Reset();
  d2dDevice_.Reset();
  d2dFactory_.Reset();
}

bool UiD2D::loadCustomWoff2Font(const std::filesystem::path& woff2Path) {
  if (!dwrite_) return false;
  std::vector<uint8_t> woff2Bytes;
  if (!readFileBytesWithRetry(woff2Path, woff2Bytes) || woff2Bytes.empty()) return false;

  ComPtr<IDWriteFactory5> factory5;
  if (FAILED(dwrite_.As(&factory5))) return false;

  ComPtr<IDWriteFontFileStream> unpackedStream;
  if (FAILED(factory5->UnpackFontFile(
          DWRITE_CONTAINER_TYPE_WOFF2,
          woff2Bytes.data(),
          static_cast<UINT32>(woff2Bytes.size()),
          &unpackedStream)) ||
      !unpackedStream) {
    return false;
  }

  UINT64 unpackedSize = 0;
  if (FAILED(unpackedStream->GetFileSize(&unpackedSize)) || unpackedSize == 0 || unpackedSize > 32ULL * 1024ULL * 1024ULL) {
    return false;
  }

  const void* fragStart = nullptr;
  void* fragCtx = nullptr;
  if (FAILED(unpackedStream->ReadFileFragment(&fragStart, 0, unpackedSize, &fragCtx)) || !fragStart) {
    return false;
  }
  customFontTtfBytes_.assign(
      static_cast<const uint8_t*>(fragStart),
      static_cast<const uint8_t*>(fragStart) + static_cast<size_t>(unpackedSize));
  unpackedStream->ReleaseFileFragment(fragCtx);

  if (FAILED(factory5->CreateInMemoryFontFileLoader(&memFontLoader_)) || !memFontLoader_) {
    customFontTtfBytes_.clear();
    return false;
  }
  if (FAILED(factory5->RegisterFontFileLoader(memFontLoader_.Get()))) {
    memFontLoader_.Reset();
    customFontTtfBytes_.clear();
    return false;
  }

  ComPtr<IDWriteFontFile> fontFile;
  if (FAILED(memFontLoader_->CreateInMemoryFontFileReference(
          factory5.Get(),
          customFontTtfBytes_.data(),
          static_cast<UINT32>(customFontTtfBytes_.size()),
          nullptr,
          &fontFile)) ||
      !fontFile) {
    factory5->UnregisterFontFileLoader(memFontLoader_.Get());
    memFontLoader_.Reset();
    customFontTtfBytes_.clear();
    return false;
  }

  // Extract exact embedded family name from the unpacked WOFF2 font file
  std::wstring detectedFamily = L"ZCOOL KuaiLe";
  {
    ComPtr<IDWriteFontSetBuilder1> soloBuilder;
    if (SUCCEEDED(factory5->CreateFontSetBuilder(&soloBuilder)) &&
        SUCCEEDED(soloBuilder->AddFontFile(fontFile.Get()))) {
      ComPtr<IDWriteFontSet> soloSet;
      if (SUCCEEDED(soloBuilder->CreateFontSet(&soloSet))) {
        ComPtr<IDWriteStringList> names;
        if (SUCCEEDED(soloSet->GetPropertyValues(DWRITE_FONT_PROPERTY_ID_FAMILY_NAME, &names)) &&
            names && names->GetCount() > 0) {
          UINT32 len = 0;
          if (SUCCEEDED(names->GetStringLength(0, &len)) && len > 0) {
            std::wstring buf(len + 1, L'\0');
            if (SUCCEEDED(names->GetString(0, buf.data(), len + 1))) {
              buf.resize(len);
              detectedFamily = std::move(buf);
            }
          }
        }
      }
    }
  }

  // Merge unpacked WOFF2 font with the Windows system font set so any character outside
  // the subsetted WOFF2 falls back cleanly to system CJK fonts without tofu boxes.
  ComPtr<IDWriteFontSetBuilder1> mergedBuilder;
  if (FAILED(factory5->CreateFontSetBuilder(&mergedBuilder)) ||
      FAILED(mergedBuilder->AddFontFile(fontFile.Get()))) {
    factory5->UnregisterFontFileLoader(memFontLoader_.Get());
    memFontLoader_.Reset();
    customFontTtfBytes_.clear();
    return false;
  }
  ComPtr<IDWriteFontSet> sysFontSet;
  if (SUCCEEDED(factory5->GetSystemFontSet(&sysFontSet)) && sysFontSet) {
    mergedBuilder->AddFontSet(sysFontSet.Get());
  }

  ComPtr<IDWriteFontSet> mergedSet;
  if (FAILED(mergedBuilder->CreateFontSet(&mergedSet)) || !mergedSet ||
      FAILED(factory5->CreateFontCollectionFromFontSet(mergedSet.Get(), &customFontCollection_)) ||
      !customFontCollection_) {
    factory5->UnregisterFontFileLoader(memFontLoader_.Get());
    memFontLoader_.Reset();
    customFontTtfBytes_.clear();
    return false;
  }

  customFontFamily_ = std::move(detectedFamily);
  return true;
}

void UiD2D::releaseBackBufferTarget() {
  if (dc_) dc_->SetTarget(nullptr);
  targetBitmap_.Reset();
}

bool UiD2D::attachBackBufferTarget(IDXGISwapChain* swapChain) {
  if (!dc_ || !swapChain) return false;
  releaseBackBufferTarget();
  ComPtr<IDXGISurface> surface;
  if (FAILED(swapChain->GetBuffer(0, IID_PPV_ARGS(&surface)))) return false;

  D2D1_BITMAP_PROPERTIES1 props = D2D1::BitmapProperties1(
      D2D1_BITMAP_OPTIONS_TARGET | D2D1_BITMAP_OPTIONS_CANNOT_DRAW,
      D2D1::PixelFormat(DXGI_FORMAT_B8G8R8A8_UNORM, D2D1_ALPHA_MODE_PREMULTIPLIED),
      96.0f, 96.0f);
  if (FAILED(dc_->CreateBitmapFromDxgiSurface(surface.Get(), &props, &targetBitmap_))) return false;
  dc_->SetTarget(targetBitmap_.Get());
  return true;
}

bool UiD2D::loadImageBitmap(
    const std::filesystem::path& path,
    const std::string& key,
    const std::string& aliasKey,
    bool countTowardsDeckArt) {
  if (!wic_ || !dc_) return false;
  std::vector<uint8_t> bytes;
  if (!readFileBytesWithRetry(path, bytes)) return false;

  ComPtr<IWICStream> stream;
  if (FAILED(wic_->CreateStream(&stream))) return false;
  if (FAILED(stream->InitializeFromMemory(bytes.data(), static_cast<DWORD>(bytes.size())))) return false;

  ComPtr<IWICBitmapDecoder> decoder;
  if (FAILED(wic_->CreateDecoderFromStream(stream.Get(), nullptr, WICDecodeMetadataCacheOnDemand, &decoder))) return false;

  ComPtr<IWICBitmapFrameDecode> frame;
  if (FAILED(decoder->GetFrame(0, &frame))) return false;

  ComPtr<IWICFormatConverter> conv;
  if (FAILED(wic_->CreateFormatConverter(&conv))) return false;
  if (FAILED(conv->Initialize(
          frame.Get(), GUID_WICPixelFormat32bppPBGRA, WICBitmapDitherTypeNone,
          nullptr, 0.0, WICBitmapPaletteTypeCustom))) {
    return false;
  }

  ComPtr<ID2D1Bitmap1> bmp;
  if (FAILED(dc_->CreateBitmapFromWicBitmap(conv.Get(), nullptr, &bmp))) return false;
  artCache_[key] = bmp;
  if (!aliasKey.empty()) artCache_[aliasKey] = bmp;
  if (countTowardsDeckArt) ++uniqueArtCount_;
  return true;
}

void UiD2D::queueAllArt(const std::filesystem::path& assetsDir) {
  pendingArtQueue_.clear();
  std::unordered_map<std::string, bool> queuedKeys;
  for (const char* id : ALL_CARD_IDS) {
    std::string rel = std::string("art/cards/") + id + ".png";
    pendingArtQueue_.push_back({assetsDir / rel, id, rel});
    queuedKeys[id] = true;
    queuedKeys[rel] = true;
  }
  for (const auto& entry : allEncyclopediaEntries()) {
    if (!queuedKeys.count(entry.artRelPath)) {
      pendingArtQueue_.push_back({assetsDir / entry.artRelPath, entry.artRelPath, {}});
      queuedKeys[entry.artRelPath] = true;
    }
  }
  totalArtExpected_ = static_cast<int>(pendingArtQueue_.size());
}

int UiD2D::stepProgressiveArtLoad(int maxPerFrame) {
  int loaded = 0;
  for (int i = 0; i < maxPerFrame && !pendingArtQueue_.empty(); ++i) {
    PendingArtItem item = std::move(pendingArtQueue_.front());
    pendingArtQueue_.pop_front();
    loadImageBitmap(item.path, item.key, item.aliasKey, true);
    ++loaded;
  }
  return loaded;
}

ID2D1Bitmap1* UiD2D::getArt(const std::string& key) const {
  auto it = artCache_.find(key);
  return it != artCache_.end() ? it->second.Get() : nullptr;
}

D2D1_COLOR_F UiD2D::colorFromHex(uint32_t hex, float alpha) const {
  return D2D1::ColorF(
      static_cast<float>((hex >> 16) & 0xFFu) / 255.0f,
      static_cast<float>((hex >> 8) & 0xFFu) / 255.0f,
      static_cast<float>(hex & 0xFFu) / 255.0f,
      alpha);
}

void UiD2D::fillRoundRect(
    const D2D1_RECT_F& r,
    float radius,
    D2D1_COLOR_F fill,
    D2D1_COLOR_F border,
    float strokeW) {
  D2D1_ROUNDED_RECT rr = D2D1::RoundedRect(r, radius, radius);
  if (fill.a > 0.001f) {
    brush_->SetColor(fill);
    dc_->FillRoundedRectangle(rr, brush_.Get());
  }
  if (border.a > 0.001f && strokeW > 0.0f) {
    brush_->SetColor(border);
    dc_->DrawRoundedRectangle(rr, brush_.Get(), strokeW);
  }
}

void UiD2D::drawText(
    const std::string& utf8,
    const D2D1_RECT_F& r,
    IDWriteTextFormat* fmt,
    D2D1_COLOR_F col,
    DWRITE_TEXT_ALIGNMENT align) {
  if (utf8.empty() || !fmt) return;
  std::wstring w = utf8ToWide(utf8);
  fmt->SetTextAlignment(align);
  brush_->SetColor(col);
  dc_->DrawTextW(w.c_str(), static_cast<UINT32>(w.size()), fmt, r, brush_.Get(), D2D1_DRAW_TEXT_OPTIONS_CLIP);
}

void UiD2D::drawTextShadowed(
    const std::string& utf8,
    const D2D1_RECT_F& r,
    IDWriteTextFormat* fmt,
    D2D1_COLOR_F col,
    D2D1_COLOR_F shadowCol,
    DWRITE_TEXT_ALIGNMENT align,
    float dy) {
  if (utf8.empty() || !fmt) return;
  drawText(utf8, makeRect(r.left, r.top + dy, r.right, r.bottom + dy), fmt, shadowCol, align);
  drawText(utf8, makeRect(r.left - 1.1f, r.top + dy * 0.55f, r.right - 1.1f, r.bottom + dy * 0.55f), fmt,
           D2D1::ColorF(shadowCol.r, shadowCol.g, shadowCol.b, shadowCol.a * 0.72f), align);
  drawText(utf8, makeRect(r.left + 1.1f, r.top + dy * 0.55f, r.right + 1.1f, r.bottom + dy * 0.55f), fmt,
           D2D1::ColorF(shadowCol.r, shadowCol.g, shadowCol.b, shadowCol.a * 0.72f), align);
  drawText(utf8, makeRect(r.left, r.top - 0.8f, r.right, r.bottom - 0.8f), fmt,
           D2D1::ColorF(shadowCol.r, shadowCol.g, shadowCol.b, shadowCol.a * 0.55f), align);
  drawText(utf8, r, fmt, col, align);
  // Crisp subtle faux-bold pass on display titles/HP matching Web CSS text-stroke/bold ZCOOL KuaiLe
  if (fmt == fmtHeroTitle_.Get() || fmt == fmtCtaTitle_.Get() || fmt == fmtDisplayHp_.Get()) {
    drawText(utf8, makeRect(r.left + 0.55f, r.top, r.right + 0.55f, r.bottom), fmt, col, align);
  }
}

void UiD2D::drawTextOutlined(
    const std::string& utf8,
    const D2D1_RECT_F& r,
    IDWriteTextFormat* fmt,
    D2D1_COLOR_F col,
    D2D1_COLOR_F outlineCol,
    DWRITE_TEXT_ALIGNMENT align,
    float thickness) {
  if (utf8.empty() || !fmt) return;
  const float d = std::max(1.0f, thickness);
  const float diag = d * 0.72f;
  // Crisp bottom drop shadow for 3D Supercell punch
  drawText(utf8, makeRect(r.left, r.top + d * 1.45f, r.right, r.bottom + d * 1.45f), fmt,
           D2D1::ColorF(outlineCol.r, outlineCol.g, outlineCol.b, outlineCol.a * 0.72f), align);
  // 8-direction thick black contour
  const D2D1_POINT_2F offs[8] = {
      {-d, 0}, {d, 0}, {0, -d}, {0, d},
      {-diag, -diag}, {diag, -diag}, {-diag, diag}, {diag, diag},
  };
  for (const auto& o : offs) {
    drawText(utf8, makeRect(r.left + o.x, r.top + o.y, r.right + o.x, r.bottom + o.y), fmt, outlineCol, align);
  }
  drawText(utf8, r, fmt, col, align);
  drawText(utf8, makeRect(r.left + 0.45f, r.top, r.right + 0.45f, r.bottom), fmt, col, align);
}

void UiD2D::drawElixirDropBadge(float cx, float cy, float size, const std::string& label, bool active, bool goldenGlow) {
  if (!d2dFactory_ || !dc_) return;
  float r = size * 0.45f;
  float tipY = cy - size * 0.64f;
  float botY = cy + size * 0.46f;
  float sideX = r * 1.10f;

  if (goldenGlow) {
    D2D1_GRADIENT_STOP gStops[2] = {
        {0.0f, colorFromHex(0xf472b6, 0.65f)},
        {1.0f, D2D1::ColorF(0, 0, 0, 0)},
    };
    ComPtr<ID2D1GradientStopCollection> ggsc;
    ComPtr<ID2D1RadialGradientBrush> gRad;
    if (SUCCEEDED(dc_->CreateGradientStopCollection(gStops, 2, &ggsc)) &&
        SUCCEEDED(dc_->CreateRadialGradientBrush(
            D2D1::RadialGradientBrushProperties(D2D1::Point2F(cx, cy), D2D1::Point2F(0, 0), size * 0.92f, size * 0.92f),
            ggsc.Get(), &gRad))) {
      dc_->FillEllipse(D2D1::Ellipse(D2D1::Point2F(cx, cy), size * 0.92f, size * 0.92f), gRad.Get());
    }
  }

  ComPtr<ID2D1PathGeometry> geo;
  if (SUCCEEDED(d2dFactory_->CreatePathGeometry(&geo))) {
    ComPtr<ID2D1GeometrySink> sink;
    if (SUCCEEDED(geo->Open(&sink))) {
      sink->BeginFigure(D2D1::Point2F(cx, tipY), D2D1_FIGURE_BEGIN_FILLED);
      sink->AddBezier(D2D1::BezierSegment(
          D2D1::Point2F(cx + sideX * 0.65f, cy - size * 0.20f),
          D2D1::Point2F(cx + sideX, cy + size * 0.08f),
          D2D1::Point2F(cx + r * 0.85f, cy + size * 0.28f)));
      sink->AddBezier(D2D1::BezierSegment(
          D2D1::Point2F(cx + r * 0.58f, botY),
          D2D1::Point2F(cx - r * 0.58f, botY),
          D2D1::Point2F(cx - r * 0.85f, cy + size * 0.28f)));
      sink->AddBezier(D2D1::BezierSegment(
          D2D1::Point2F(cx - sideX, cy + size * 0.08f),
          D2D1::Point2F(cx - sideX * 0.65f, cy - size * 0.20f),
          D2D1::Point2F(cx, tipY)));
      sink->EndFigure(D2D1_FIGURE_END_CLOSED);
      sink->Close();

      // Subtle dark drop shadow beneath teardrop
      D2D1_MATRIX_3X2_F prevXform{};
      dc_->GetTransform(&prevXform);
      dc_->SetTransform(D2D1::Matrix3x2F::Translation(0.0f, 1.8f) * prevXform);
      brush_->SetColor(D2D1::ColorF(0.02f, 0.02f, 0.05f, 0.68f));
      dc_->FillGeometry(geo.Get(), brush_.Get());
      dc_->SetTransform(prevXform);

      // Vivid Clash Royale magenta-purple teardrop gradient (#FF7BFF -> #EC3AE8 -> #9E14B2)
      D2D1_GRADIENT_STOP stops[3] = {
          {0.00f, active ? colorFromHex(0xff8cff) : colorFromHex(0x64748b)},
          {0.42f, active ? colorFromHex(0xec3ae8) : colorFromHex(0x3b4454)},
          {1.00f, active ? colorFromHex(0x9e14b2) : colorFromHex(0x1f2533)},
      };
      ComPtr<ID2D1GradientStopCollection> gsc;
      ComPtr<ID2D1LinearGradientBrush> lg;
      if (SUCCEEDED(dc_->CreateGradientStopCollection(stops, 3, &gsc)) &&
          SUCCEEDED(dc_->CreateLinearGradientBrush(
              D2D1::LinearGradientBrushProperties(D2D1::Point2F(cx, tipY), D2D1::Point2F(cx, botY)),
              gsc.Get(), &lg))) {
        dc_->FillGeometry(geo.Get(), lg.Get());
      } else {
        brush_->SetColor(active ? colorFromHex(0xd946ef) : colorFromHex(0x334155));
        dc_->FillGeometry(geo.Get(), brush_.Get());
      }

      // Crisp dark outer outline + inner glossy crescent highlight
      brush_->SetColor(goldenGlow ? colorFromHex(0xfef08a, 0.92f)
                                  : (active ? colorFromHex(0x3b0764, 0.96f) : colorFromHex(0x0f172a, 0.94f)));
      dc_->DrawGeometry(geo.Get(), brush_.Get(), goldenGlow ? 2.0f : 1.7f);

      brush_->SetColor(D2D1::ColorF(1.0f, 1.0f, 1.0f, active ? 0.56f : 0.24f));
      dc_->FillEllipse(D2D1::Ellipse(D2D1::Point2F(cx - r * 0.28f, cy - r * 0.14f), r * 0.21f, r * 0.35f), brush_.Get());
    }
  }

  if (!label.empty()) {
    D2D1_RECT_F tr = makeRect(cx - size * 0.72f, cy - size * 0.30f, cx + size * 0.72f, cy + size * 0.46f);
    IDWriteTextFormat* useFmt = (size >= 26.0f) ? fmtDisplayNum_.Get() : fmtDisplayCost_.Get();
    drawTextOutlined(label, tr, useFmt,
                     active ? D2D1::ColorF(1, 1, 1, 1) : colorFromHex(0xcbd5e1),
                     D2D1::ColorF(0.06f, 0.02f, 0.12f, 0.96f), DWRITE_TEXT_ALIGNMENT_CENTER, (size >= 26.0f) ? 1.8f : 1.3f);
  }
}

void UiD2D::drawVectorCrown(float cx, float cy, float size, bool earned, float flashAlpha, bool blueBand) {
  if (!dc_ || !d2dFactory_) return;
  float w = size;
  float h = size * 0.78f;
  float l = cx - w * 0.5f;
  float r = cx + w * 0.5f;
  float t = cy - h * 0.52f;
  float b = cy + h * 0.48f;
  float curveDrop = h * 0.08f;
  float bandTop = b - h * 0.30f;

  // Front 5-prong sculpted crown silhouette with curved cylindrical base
  ComPtr<ID2D1PathGeometry> frontGeo;
  if (SUCCEEDED(d2dFactory_->CreatePathGeometry(&frontGeo))) {
    ComPtr<ID2D1GeometrySink> sink;
    if (SUCCEEDED(frontGeo->Open(&sink))) {
      sink->BeginFigure(D2D1::Point2F(l + w * 0.09f, b - curveDrop * 0.5f), D2D1_FIGURE_BEGIN_FILLED);
      sink->AddLine(D2D1::Point2F(l, t + h * 0.24f));
      sink->AddLine(D2D1::Point2F(l + w * 0.18f, t + h * 0.48f));
      sink->AddLine(D2D1::Point2F(l + w * 0.28f, t + h * 0.12f));
      sink->AddLine(D2D1::Point2F(l + w * 0.39f, t + h * 0.44f));
      sink->AddLine(D2D1::Point2F(cx, t));
      sink->AddLine(D2D1::Point2F(r - w * 0.39f, t + h * 0.44f));
      sink->AddLine(D2D1::Point2F(r - w * 0.28f, t + h * 0.12f));
      sink->AddLine(D2D1::Point2F(r - w * 0.18f, t + h * 0.48f));
      sink->AddLine(D2D1::Point2F(r, t + h * 0.24f));
      sink->AddLine(D2D1::Point2F(r - w * 0.09f, b - curveDrop * 0.5f));
      sink->AddQuadraticBezier(D2D1::QuadraticBezierSegment(
          D2D1::Point2F(cx, b + curveDrop),
          D2D1::Point2F(l + w * 0.09f, b - curveDrop * 0.5f)));
      sink->EndFigure(D2D1_FIGURE_END_CLOSED);
      sink->Close();
    }
  }
  if (!frontGeo) return;

  // Drop shadow beneath crown
  {
    D2D1_MATRIX_3X2_F prevXform{};
    dc_->GetTransform(&prevXform);
    dc_->SetTransform(D2D1::Matrix3x2F::Translation(0.0f, std::max(1.5f, size * 0.055f)) * prevXform);
    brush_->SetColor(D2D1::ColorF(0.02f, 0.02f, 0.06f, earned ? 0.58f : 0.35f));
    dc_->FillGeometry(frontGeo.Get(), brush_.Get());
    dc_->SetTransform(prevXform);
  }

  if (!earned) {
    brush_->SetColor(colorFromHex(0x162038, 0.88f));
    dc_->FillGeometry(frontGeo.Get(), brush_.Get());
    brush_->SetColor(colorFromHex(0x475569, 0.55f));
    dc_->DrawGeometry(frontGeo.Get(), brush_.Get(), std::clamp(size * 0.04f, 1.0f, 1.8f));
    return;
  }

  // 1. Dark inner back-wall silhouette visible behind the prong notches for 3D cylindrical depth!
  if (size >= 24.0f) {
    ComPtr<ID2D1PathGeometry> backGeo;
    if (SUCCEEDED(d2dFactory_->CreatePathGeometry(&backGeo))) {
      ComPtr<ID2D1GeometrySink> sink;
      if (SUCCEEDED(backGeo->Open(&sink))) {
        sink->BeginFigure(D2D1::Point2F(l + w * 0.11f, bandTop), D2D1_FIGURE_BEGIN_FILLED);
        sink->AddLine(D2D1::Point2F(l + w * 0.14f, t + h * 0.16f));
        sink->AddLine(D2D1::Point2F(l + w * 0.34f, t + h * 0.30f));
        sink->AddLine(D2D1::Point2F(cx, t + h * 0.14f));
        sink->AddLine(D2D1::Point2F(r - w * 0.34f, t + h * 0.30f));
        sink->AddLine(D2D1::Point2F(r - w * 0.14f, t + h * 0.16f));
        sink->AddLine(D2D1::Point2F(r - w * 0.11f, bandTop));
        sink->EndFigure(D2D1_FIGURE_END_CLOSED);
        sink->Close();

        D2D1_GRADIENT_STOP bkStops[2] = {
            {0.0f, colorFromHex(0x6b2f04)},
            {1.0f, colorFromHex(0x361402)},
        };
        ComPtr<ID2D1GradientStopCollection> bgsc;
        ComPtr<ID2D1LinearGradientBrush> blg;
        if (SUCCEEDED(dc_->CreateGradientStopCollection(bkStops, 2, &bgsc)) &&
            SUCCEEDED(dc_->CreateLinearGradientBrush(
                D2D1::LinearGradientBrushProperties(D2D1::Point2F(cx, t), D2D1::Point2F(cx, bandTop)),
                bgsc.Get(), &blg))) {
          dc_->FillGeometry(backGeo.Get(), blg.Get());
        } else {
          brush_->SetColor(colorFromHex(0x451a03));
          dc_->FillGeometry(backGeo.Get(), brush_.Get());
        }
        brush_->SetColor(colorFromHex(0x2a0f01, 0.92f));
        dc_->DrawGeometry(backGeo.Get(), brush_.Get(), std::clamp(size * 0.032f, 1.0f, 1.8f));
      }
    }
  }

  // 2. Curved cylindrical horizontal gold gradient across front crown body
  {
    D2D1_GRADIENT_STOP stops[4] = {
        {0.00f, colorFromHex(0xc26d08)},
        {0.34f, colorFromHex(0xfef08a)},
        {0.62f, colorFromHex(0xfbbf24)},
        {1.00f, colorFromHex(0x9a4204)},
    };
    ComPtr<ID2D1GradientStopCollection> gsc;
    ComPtr<ID2D1LinearGradientBrush> lg;
    if (SUCCEEDED(dc_->CreateGradientStopCollection(stops, 4, &gsc)) &&
        SUCCEEDED(dc_->CreateLinearGradientBrush(
            D2D1::LinearGradientBrushProperties(D2D1::Point2F(l, cy), D2D1::Point2F(r, cy)),
            gsc.Get(), &lg))) {
      dc_->FillGeometry(frontGeo.Get(), lg.Get());
    } else {
      brush_->SetColor(colorFromHex(0xfbbf24));
      dc_->FillGeometry(frontGeo.Get(), brush_.Get());
    }
  }

  // 3. Beveled prong facet shading (bright left facet + deep bronze right facet on central & mid prongs)
  if (size >= 24.0f) {
    auto drawFacet = [&](D2D1_POINT_2F a, D2D1_POINT_2F p1, D2D1_POINT_2F p2, D2D1_COLOR_F col) {
      ComPtr<ID2D1PathGeometry> fg;
      if (SUCCEEDED(d2dFactory_->CreatePathGeometry(&fg))) {
        ComPtr<ID2D1GeometrySink> s;
        if (SUCCEEDED(fg->Open(&s))) {
          s->BeginFigure(a, D2D1_FIGURE_BEGIN_FILLED);
          s->AddLine(p1);
          s->AddLine(p2);
          s->EndFigure(D2D1_FIGURE_END_CLOSED);
          s->Close();
          brush_->SetColor(col);
          dc_->FillGeometry(fg.Get(), brush_.Get());
        }
      }
    };
    drawFacet(D2D1::Point2F(cx, t), D2D1::Point2F(l + w * 0.39f, t + h * 0.44f),
              D2D1::Point2F(cx, bandTop), D2D1::ColorF(1.0f, 0.98f, 0.80f, 0.34f));
    drawFacet(D2D1::Point2F(cx, t), D2D1::Point2F(cx, bandTop),
              D2D1::Point2F(r - w * 0.39f, t + h * 0.44f), colorFromHex(0x92400e, 0.32f));
    drawFacet(D2D1::Point2F(l + w * 0.28f, t + h * 0.12f), D2D1::Point2F(l + w * 0.18f, t + h * 0.48f),
              D2D1::Point2F(l + w * 0.28f, bandTop), D2D1::ColorF(1.0f, 0.98f, 0.82f, 0.28f));
    drawFacet(D2D1::Point2F(r - w * 0.28f, t + h * 0.12f), D2D1::Point2F(r - w * 0.28f, bandTop),
              D2D1::Point2F(r - w * 0.18f, t + h * 0.48f), colorFromHex(0x92400e, 0.32f));
  }

  // Dark amber crisp outer outline
  brush_->SetColor(colorFromHex(0x5c2402, 0.96f));
  dc_->DrawGeometry(frontGeo.Get(), brush_.Get(), std::clamp(size * 0.044f, 1.1f, 2.4f));

  // 4. Curved cylindrical enamel band (royal-cyan or crimson) + golden trim borders
  ComPtr<ID2D1PathGeometry> bandGeo;
  if (SUCCEEDED(d2dFactory_->CreatePathGeometry(&bandGeo))) {
    ComPtr<ID2D1GeometrySink> sink;
    if (SUCCEEDED(bandGeo->Open(&sink))) {
      sink->BeginFigure(D2D1::Point2F(l + w * 0.07f, bandTop - curveDrop * 0.4f), D2D1_FIGURE_BEGIN_FILLED);
      sink->AddQuadraticBezier(D2D1::QuadraticBezierSegment(
          D2D1::Point2F(cx, bandTop + curveDrop * 0.95f),
          D2D1::Point2F(r - w * 0.07f, bandTop - curveDrop * 0.4f)));
      sink->AddLine(D2D1::Point2F(r - w * 0.09f, b - curveDrop * 0.55f));
      sink->AddQuadraticBezier(D2D1::QuadraticBezierSegment(
          D2D1::Point2F(cx, b + curveDrop * 0.9f),
          D2D1::Point2F(l + w * 0.09f, b - curveDrop * 0.55f)));
      sink->EndFigure(D2D1_FIGURE_END_CLOSED);
      sink->Close();

      D2D1_GRADIENT_STOP bStops[4] = {
          {0.00f, colorFromHex(blueBand ? 0x0369a1 : 0x881337)},
          {0.35f, colorFromHex(blueBand ? 0x38bdf8 : 0xfb7185)},
          {0.62f, colorFromHex(blueBand ? 0x0ea5e9 : 0xe11d48)},
          {1.00f, colorFromHex(blueBand ? 0x075985 : 0x70102d)},
      };
      ComPtr<ID2D1GradientStopCollection> bgsc;
      ComPtr<ID2D1LinearGradientBrush> blg;
      if (SUCCEEDED(dc_->CreateGradientStopCollection(bStops, 4, &bgsc)) &&
          SUCCEEDED(dc_->CreateLinearGradientBrush(
              D2D1::LinearGradientBrushProperties(D2D1::Point2F(l, bandTop), D2D1::Point2F(r, bandTop)),
              bgsc.Get(), &blg))) {
        dc_->FillGeometry(bandGeo.Get(), blg.Get());
      } else {
        brush_->SetColor(colorFromHex(blueBand ? 0x0ea5e9 : 0xbe123c));
        dc_->FillGeometry(bandGeo.Get(), brush_.Get());
      }
      brush_->SetColor(colorFromHex(0xfde047, 0.90f));
      dc_->DrawGeometry(bandGeo.Get(), brush_.Get(), std::clamp(size * 0.032f, 0.9f, 1.7f));
    }
  }

  // 5. Bezel-set faceted center diamond gem + 2 side bezel studs
  float gemY = (bandTop + b) * 0.5f + curveDrop * 0.42f;
  float gemR = std::max(2.3f, size * 0.092f);
  if (size >= 22.0f) {
    // Gold octagonal bezel behind center diamond
    ComPtr<ID2D1PathGeometry> bezGeo;
    if (SUCCEEDED(d2dFactory_->CreatePathGeometry(&bezGeo))) {
      ComPtr<ID2D1GeometrySink> bs;
      if (SUCCEEDED(bezGeo->Open(&bs))) {
        float br = gemR * 1.48f;
        bs->BeginFigure(D2D1::Point2F(cx, gemY - br), D2D1_FIGURE_BEGIN_FILLED);
        bs->AddLine(D2D1::Point2F(cx + br, gemY));
        bs->AddLine(D2D1::Point2F(cx, gemY + br));
        bs->AddLine(D2D1::Point2F(cx - br, gemY));
        bs->EndFigure(D2D1_FIGURE_END_CLOSED);
        bs->Close();
        brush_->SetColor(colorFromHex(0x78350f));
        dc_->FillGeometry(bezGeo.Get(), brush_.Get());
        brush_->SetColor(colorFromHex(0xfef08a));
        dc_->DrawGeometry(bezGeo.Get(), brush_.Get(), 1.4f);
      }
    }
    // Faceted center diamond gem
    ComPtr<ID2D1PathGeometry> gemGeo;
    if (SUCCEEDED(d2dFactory_->CreatePathGeometry(&gemGeo))) {
      ComPtr<ID2D1GeometrySink> gs;
      if (SUCCEEDED(gemGeo->Open(&gs))) {
        gs->BeginFigure(D2D1::Point2F(cx, gemY - gemR), D2D1_FIGURE_BEGIN_FILLED);
        gs->AddLine(D2D1::Point2F(cx + gemR, gemY));
        gs->AddLine(D2D1::Point2F(cx, gemY + gemR));
        gs->AddLine(D2D1::Point2F(cx - gemR, gemY));
        gs->EndFigure(D2D1_FIGURE_END_CLOSED);
        gs->Close();
        brush_->SetColor(blueBand ? colorFromHex(0x38bdf8) : colorFromHex(0xfbbf24));
        dc_->FillGeometry(gemGeo.Get(), brush_.Get());
      }
    }
    // Bright top-left diamond facet glint
    brush_->SetColor(D2D1::ColorF(1.0f, 1.0f, 1.0f, 0.82f));
    dc_->FillEllipse(D2D1::Ellipse(D2D1::Point2F(cx - gemR * 0.25f, gemY - gemR * 0.25f), gemR * 0.26f, gemR * 0.22f), brush_.Get());
  } else {
    brush_->SetColor(blueBand ? colorFromHex(0xfbbf24) : colorFromHex(0xfef08a));
    dc_->FillEllipse(D2D1::Ellipse(D2D1::Point2F(cx, gemY), gemR, gemR), brush_.Get());
  }
  brush_->SetColor(colorFromHex(0xfef08a));
  dc_->FillEllipse(D2D1::Ellipse(D2D1::Point2F(cx - w * 0.25f, gemY - curveDrop * 0.22f), gemR * 0.56f, gemR * 0.56f), brush_.Get());
  dc_->FillEllipse(D2D1::Ellipse(D2D1::Point2F(cx + w * 0.25f, gemY - curveDrop * 0.22f), gemR * 0.56f, gemR * 0.56f), brush_.Get());

  // 6. Sculpted 3D golden spheres on all 5 prong tips
  float tipR = std::max(2.1f, size * 0.058f);
  auto drawPearl = [&](float px, float py, float pr) {
    brush_->SetColor(colorFromHex(0x6b2f04));
    dc_->FillEllipse(D2D1::Ellipse(D2D1::Point2F(px, py), pr + 0.9f, pr + 0.9f), brush_.Get());
    brush_->SetColor(colorFromHex(0xfbbf24));
    dc_->FillEllipse(D2D1::Ellipse(D2D1::Point2F(px, py), pr, pr), brush_.Get());
    brush_->SetColor(colorFromHex(0xfef9c3));
    dc_->FillEllipse(D2D1::Ellipse(D2D1::Point2F(px - pr * 0.28f, py - pr * 0.28f), pr * 0.45f, pr * 0.45f), brush_.Get());
  };
  drawPearl(cx, t, tipR * 1.18f);
  drawPearl(l + w * 0.28f, t + h * 0.12f, tipR * 0.92f);
  drawPearl(r - w * 0.28f, t + h * 0.12f, tipR * 0.92f);
  drawPearl(l, t + h * 0.24f, tipR * 0.95f);
  drawPearl(r, t + h * 0.24f, tipR * 0.95f);

  if (flashAlpha > 0.01f) {
    brush_->SetColor(D2D1::ColorF(1.0f, 0.99f, 0.90f, flashAlpha * 0.74f));
    dc_->FillGeometry(frontGeo.Get(), brush_.Get());
  }
}

void UiD2D::drawSwallowtailRibbon(float cx, float cy, float bodyW, float bodyH, bool isBlue) {
  if (!dc_ || !d2dFactory_) return;
  float l = cx - bodyW * 0.5f;
  float r = cx + bodyW * 0.5f;
  float t = cy - bodyH * 0.5f;
  float b = cy + bodyH * 0.5f;
  float tailW = 28.0f;
  float tailDrop = 6.0f;

  uint32_t tailHex = isBlue ? 0x0e347a : 0x7a0c2c;
  uint32_t foldHex = isBlue ? 0x071d4a : 0x4a0619;
  uint32_t topHex = isBlue ? 0x2f88ff : 0xdc2658;
  uint32_t botHex = isBlue ? 0x1652ba : 0x991138;
  uint32_t rimHex = isBlue ? 0x7dd3fc : 0xfda4af;

  // Folded Swallowtail end-flaps (left & right) tucked behind main ribbon (1:1 cr_ref_victory.png!)
  auto drawTail = [&](bool isLeft) {
    ComPtr<ID2D1PathGeometry> geo;
    if (SUCCEEDED(d2dFactory_->CreatePathGeometry(&geo))) {
      ComPtr<ID2D1GeometrySink> sink;
      if (SUCCEEDED(geo->Open(&sink))) {
        float dir = isLeft ? -1.0f : 1.0f;
        float anchorX = isLeft ? (l + 8.0f) : (r - 8.0f);
        float outerX = anchorX + dir * tailW;
        float notchX = anchorX + dir * (tailW * 0.62f);
        sink->BeginFigure(D2D1::Point2F(anchorX, t + tailDrop), D2D1_FIGURE_BEGIN_FILLED);
        sink->AddLine(D2D1::Point2F(outerX, t + tailDrop));
        sink->AddLine(D2D1::Point2F(notchX, cy + tailDrop));
        sink->AddLine(D2D1::Point2F(outerX, b + tailDrop));
        sink->AddLine(D2D1::Point2F(anchorX, b + tailDrop));
        sink->EndFigure(D2D1_FIGURE_END_CLOSED);
        sink->Close();
        brush_->SetColor(colorFromHex(tailHex));
        dc_->FillGeometry(geo.Get(), brush_.Get());
        brush_->SetColor(D2D1::ColorF(0.03f, 0.04f, 0.08f, 0.72f));
        dc_->DrawGeometry(geo.Get(), brush_.Get(), 1.6f);
      }
    }
    // Dark fold crease triangle beneath main ribbon corner
    ComPtr<ID2D1PathGeometry> fold;
    if (SUCCEEDED(d2dFactory_->CreatePathGeometry(&fold))) {
      ComPtr<ID2D1GeometrySink> sink;
      if (SUCCEEDED(fold->Open(&sink))) {
        float ex = isLeft ? l : r;
        float ix = isLeft ? (l + 10.0f) : (r - 10.0f);
        sink->BeginFigure(D2D1::Point2F(ex, b), D2D1_FIGURE_BEGIN_FILLED);
        sink->AddLine(D2D1::Point2F(ix, b));
        sink->AddLine(D2D1::Point2F(ix, b + tailDrop));
        sink->EndFigure(D2D1_FIGURE_END_CLOSED);
        sink->Close();
        brush_->SetColor(colorFromHex(foldHex));
        dc_->FillGeometry(fold.Get(), brush_.Get());
      }
    }
  };
  drawTail(true);
  drawTail(false);

  // Main ribbon drop shadow
  fillRoundRect(makeRect(l, t + 4.0f, r, b + 4.0f), 6.0f, D2D1::ColorF(0.02f, 0.02f, 0.06f, 0.56f));

  // Main fabric gradient body
  D2D1_RECT_F bodyR = makeRect(l, t, r, b);
  D2D1_GRADIENT_STOP stops[2] = {
      {0.0f, colorFromHex(topHex)},
      {1.0f, colorFromHex(botHex)},
  };
  ComPtr<ID2D1GradientStopCollection> gsc;
  ComPtr<ID2D1LinearGradientBrush> lg;
  if (SUCCEEDED(dc_->CreateGradientStopCollection(stops, 2, &gsc)) &&
      SUCCEEDED(dc_->CreateLinearGradientBrush(
          D2D1::LinearGradientBrushProperties(D2D1::Point2F(cx, t), D2D1::Point2F(cx, b)),
          gsc.Get(), &lg))) {
    dc_->FillRoundedRectangle(D2D1::RoundedRect(bodyR, 6.0f, 6.0f), lg.Get());
  } else {
    fillRoundRect(bodyR, 6.0f, colorFromHex(topHex));
  }
  // Crisp inner fabric stitch trim lines top & bottom + dark outer outline
  brush_->SetColor(colorFromHex(rimHex, 0.55f));
  dc_->DrawLine(D2D1::Point2F(l + 4.0f, t + 3.0f), D2D1::Point2F(r - 4.0f, t + 3.0f), brush_.Get(), 1.4f);
  dc_->DrawLine(D2D1::Point2F(l + 4.0f, b - 3.0f), D2D1::Point2F(r - 4.0f, b - 3.0f), brush_.Get(), 1.2f);
  fillRoundRect(bodyR, 6.0f, D2D1::ColorF(0, 0, 0, 0), D2D1::ColorF(0.04f, 0.04f, 0.10f, 0.88f), 2.0f);
}

void UiD2D::drawVelvetPillow(float cx, float cy, float w, float h, bool isBlue) {
  if (!dc_ || !d2dFactory_) return;
  float hw = w * 0.5f;
  float hh = h * 0.44f;
  float topY = cy - hh - 2.0f;
  float botY = cy + hh - 2.0f;
  float skirtDrop = 6.0f;

  auto buildPillowGeo = [&](float yShift, ComPtr<ID2D1PathGeometry>& outGeo) {
    if (FAILED(d2dFactory_->CreatePathGeometry(&outGeo))) return;
    ComPtr<ID2D1GeometrySink> sink;
    if (FAILED(outGeo->Open(&sink))) return;
    float yt = topY + yShift;
    float yb = botY + yShift;
    float ym = (yt + yb) * 0.5f;
    // Puffy tufted pillow contour: pinched center top dimple, plump wide side cheeks, curved bottom
    sink->BeginFigure(D2D1::Point2F(cx - hw * 0.78f, yt + hh * 0.14f), D2D1_FIGURE_BEGIN_FILLED);
    sink->AddQuadraticBezier(D2D1::QuadraticBezierSegment(
        D2D1::Point2F(cx - hw * 0.36f, yt - hh * 0.14f),
        D2D1::Point2F(cx, yt + hh * 0.12f)));
    sink->AddQuadraticBezier(D2D1::QuadraticBezierSegment(
        D2D1::Point2F(cx + hw * 0.36f, yt - hh * 0.14f),
        D2D1::Point2F(cx + hw * 0.78f, yt + hh * 0.14f)));
    sink->AddBezier(D2D1::BezierSegment(
        D2D1::Point2F(cx + hw * 1.05f, yt + hh * 0.30f),
        D2D1::Point2F(cx + hw * 1.05f, yb - hh * 0.20f),
        D2D1::Point2F(cx + hw * 0.80f, yb)));
    sink->AddQuadraticBezier(D2D1::QuadraticBezierSegment(
        D2D1::Point2F(cx, yb + hh * 0.24f),
        D2D1::Point2F(cx - hw * 0.80f, yb)));
    sink->AddBezier(D2D1::BezierSegment(
        D2D1::Point2F(cx - hw * 1.05f, yb - hh * 0.20f),
        D2D1::Point2F(cx - hw * 1.05f, yt + hh * 0.30f),
        D2D1::Point2F(cx - hw * 0.78f, yt + hh * 0.14f)));
    (void)ym;
    sink->EndFigure(D2D1_FIGURE_END_CLOSED);
    sink->Close();
  };

  ComPtr<ID2D1PathGeometry> skirtGeo, topGeo;
  buildPillowGeo(skirtDrop, skirtGeo);
  buildPillowGeo(0.0f, topGeo);
  if (!skirtGeo || !topGeo) return;

  // 1. Soft drop shadow underneath lower sidewall
  {
    D2D1_MATRIX_3X2_F saved{};
    dc_->GetTransform(&saved);
    dc_->SetTransform(D2D1::Matrix3x2F::Translation(0.0f, 3.5f) * saved);
    brush_->SetColor(D2D1::ColorF(0.02f, 0.02f, 0.06f, 0.56f));
    dc_->FillGeometry(skirtGeo.Get(), brush_.Get());
    dc_->SetTransform(saved);
  }

  // 2. Thick 3D lower sidewall skirt (puffy plush pillow depth)
  {
    D2D1_GRADIENT_STOP skStops[2] = {
        {0.0f, isBlue ? colorFromHex(0x144196) : colorFromHex(0x881034)},
        {1.0f, isBlue ? colorFromHex(0x091f52) : colorFromHex(0x470518)},
    };
    ComPtr<ID2D1GradientStopCollection> sgsc;
    ComPtr<ID2D1LinearGradientBrush> slg;
    if (SUCCEEDED(dc_->CreateGradientStopCollection(skStops, 2, &sgsc)) &&
        SUCCEEDED(dc_->CreateLinearGradientBrush(
            D2D1::LinearGradientBrushProperties(D2D1::Point2F(cx, cy), D2D1::Point2F(cx, botY + skirtDrop + 4.0f)),
            sgsc.Get(), &slg))) {
      dc_->FillGeometry(skirtGeo.Get(), slg.Get());
    } else {
      brush_->SetColor(isBlue ? colorFromHex(0x0d2b6b) : colorFromHex(0x5c0821));
      dc_->FillGeometry(skirtGeo.Get(), brush_.Get());
    }
    brush_->SetColor(isBlue ? colorFromHex(0x061436) : colorFromHex(0x360312));
    dc_->DrawGeometry(skirtGeo.Get(), brush_.Get(), 2.0f);
  }

  // 3. Plush upper velvet cushion face
  {
    D2D1_GRADIENT_STOP stops[3] = {
        {0.00f, isBlue ? colorFromHex(0x7acbff) : colorFromHex(0xff80a8)},
        {0.48f, isBlue ? colorFromHex(0x2878e8) : colorFromHex(0xde265c)},
        {1.00f, isBlue ? colorFromHex(0x1647a6) : colorFromHex(0x941139)},
    };
    ComPtr<ID2D1GradientStopCollection> gsc;
    ComPtr<ID2D1LinearGradientBrush> lg;
    if (SUCCEEDED(dc_->CreateGradientStopCollection(stops, 3, &gsc)) &&
        SUCCEEDED(dc_->CreateLinearGradientBrush(
            D2D1::LinearGradientBrushProperties(D2D1::Point2F(cx, topY), D2D1::Point2F(cx, botY + 3.0f)),
            gsc.Get(), &lg))) {
      dc_->FillGeometry(topGeo.Get(), lg.Get());
    } else {
      brush_->SetColor(isBlue ? colorFromHex(0x2878e8) : colorFromHex(0xde265c));
      dc_->FillGeometry(topGeo.Get(), brush_.Get());
    }
  }

  // 4. Dual-lobe top specular sheen (avoiding sunken center button tuft)
  {
    D2D1_COLOR_F lobeCol = D2D1::ColorF(1.0f, 1.0f, 1.0f, 0.26f);
    brush_->SetColor(lobeCol);
    dc_->FillEllipse(D2D1::Ellipse(D2D1::Point2F(cx - hw * 0.40f, topY + hh * 0.42f), hw * 0.28f, hh * 0.20f), brush_.Get());
    dc_->FillEllipse(D2D1::Ellipse(D2D1::Point2F(cx + hw * 0.40f, topY + hh * 0.42f), hw * 0.28f, hh * 0.20f), brush_.Get());
  }

  // 5. Quilted center button dimple + 6 multi-directional tufted fabric creases
  float tuftY = cy - 2.0f;
  {
    D2D1_GRADIENT_STOP dimpStops[2] = {
        {0.0f, isBlue ? colorFromHex(0x091d4a, 0.72f) : colorFromHex(0x470518, 0.72f)},
        {1.0f, D2D1::ColorF(0.0f, 0.0f, 0.0f, 0.0f)},
    };
    ComPtr<ID2D1GradientStopCollection> dgsc;
    ComPtr<ID2D1RadialGradientBrush> drad;
    if (SUCCEEDED(dc_->CreateGradientStopCollection(dimpStops, 2, &dgsc)) &&
        SUCCEEDED(dc_->CreateRadialGradientBrush(
            D2D1::RadialGradientBrushProperties(D2D1::Point2F(cx, tuftY), D2D1::Point2F(0, 0), hw * 0.36f, hh * 0.56f),
            dgsc.Get(), &drad))) {
      dc_->FillEllipse(D2D1::Ellipse(D2D1::Point2F(cx, tuftY), hw * 0.36f, hh * 0.56f), drad.Get());
    }
  }

  const float creaseDirs[6][2] = {
      {-0.76f, -0.48f}, {0.76f, -0.48f},
      {-0.88f,  0.10f}, {0.88f,  0.10f},
      {-0.62f,  0.54f}, {0.62f,  0.54f},
  };
  D2D1_COLOR_F creaseDark = isBlue ? colorFromHex(0x0b2559, 0.68f) : colorFromHex(0x52081e, 0.68f);
  D2D1_COLOR_F creaseLit = isBlue ? colorFromHex(0x8cd6ff, 0.30f) : colorFromHex(0xff9ebe, 0.30f);
  for (const auto& d : creaseDirs) {
    float ex = cx + d[0] * hw * 0.42f;
    float ey = tuftY + d[1] * hh * 0.62f;
    brush_->SetColor(creaseLit);
    dc_->DrawLine(D2D1::Point2F(cx, tuftY - 1.1f), D2D1::Point2F(ex, ey - 1.1f), brush_.Get(), 1.1f);
    brush_->SetColor(creaseDark);
    dc_->DrawLine(D2D1::Point2F(cx, tuftY), D2D1::Point2F(ex, ey), brush_.Get(), 1.4f);
  }

  // Tufted velvet center button
  brush_->SetColor(isBlue ? colorFromHex(0x091d4a, 0.90f) : colorFromHex(0x470518, 0.90f));
  dc_->FillEllipse(D2D1::Ellipse(D2D1::Point2F(cx, tuftY + 0.5f), 5.6f, 3.8f), brush_.Get());
  brush_->SetColor(isBlue ? colorFromHex(0x3b92ff) : colorFromHex(0xf43f75));
  dc_->FillEllipse(D2D1::Ellipse(D2D1::Point2F(cx, tuftY - 0.4f), 4.0f, 2.6f), brush_.Get());
  brush_->SetColor(D2D1::ColorF(1.0f, 1.0f, 1.0f, 0.48f));
  dc_->FillEllipse(D2D1::Ellipse(D2D1::Point2F(cx - 0.8f, tuftY - 1.2f), 1.8f, 1.0f), brush_.Get());

  // Velvet piping outline around pillow top
  brush_->SetColor(isBlue ? colorFromHex(0x0b2559, 0.92f) : colorFromHex(0x52081e, 0.92f));
  dc_->DrawGeometry(topGeo.Get(), brush_.Get(), 1.8f);
}

void UiD2D::drawCrestShield(float cx, float cy, float size, bool isBlue) {
  if (!dc_ || !d2dFactory_) return;
  float hw = size * 0.45f;
  float hh = size * 0.52f;
  ComPtr<ID2D1PathGeometry> geo;
  if (SUCCEEDED(d2dFactory_->CreatePathGeometry(&geo))) {
    ComPtr<ID2D1GeometrySink> sink;
    if (SUCCEEDED(geo->Open(&sink))) {
      sink->BeginFigure(D2D1::Point2F(cx - hw, cy - hh * 0.82f), D2D1_FIGURE_BEGIN_FILLED);
      sink->AddLine(D2D1::Point2F(cx + hw, cy - hh * 0.82f));
      sink->AddLine(D2D1::Point2F(cx + hw, cy + hh * 0.15f));
      sink->AddLine(D2D1::Point2F(cx, cy + hh));
      sink->AddLine(D2D1::Point2F(cx - hw, cy + hh * 0.15f));
      sink->EndFigure(D2D1_FIGURE_END_CLOSED);
      sink->Close();

      brush_->SetColor(isBlue ? colorFromHex(0x1d4ed8) : colorFromHex(0xb91c1c));
      dc_->FillGeometry(geo.Get(), brush_.Get());
      brush_->SetColor(colorFromHex(0xfbbf24));
      dc_->DrawGeometry(geo.Get(), brush_.Get(), 2.0f);
      // Inner emblem diamond
      brush_->SetColor(isBlue ? colorFromHex(0x7dd3fc) : colorFromHex(0xfef08a));
      dc_->FillEllipse(D2D1::Ellipse(D2D1::Point2F(cx, cy - hh * 0.06f), hw * 0.38f, hw * 0.38f), brush_.Get());
    }
  }
}

void UiD2D::drawCrossedSwordsIcon(float cx, float cy, float size, bool colored) {
  if (!dc_) return;
  float h = size * 0.46f;
  D2D1_COLOR_F outline = colorFromHex(0x451a03, 0.90f);
  D2D1_COLOR_F blade = colored ? colorFromHex(0xf8fafc) : D2D1::ColorF(1, 1, 1, 0.98f);
  D2D1_COLOR_F hilt = colored ? colorFromHex(0xf59e0b) : colorFromHex(0xfde047);

  auto drawSword = [&](float dir) {
    D2D1_POINT_2F tip = D2D1::Point2F(cx + dir * h, cy - h);
    D2D1_POINT_2F pommel = D2D1::Point2F(cx - dir * h * 0.92f, cy + h * 0.92f);
    D2D1_POINT_2F guardC = D2D1::Point2F(cx - dir * h * 0.36f, cy + h * 0.36f);
    D2D1_POINT_2F guardA = D2D1::Point2F(guardC.x - dir * h * 0.30f, guardC.y - h * 0.30f);
    D2D1_POINT_2F guardB = D2D1::Point2F(guardC.x + dir * h * 0.30f, guardC.y + h * 0.30f);

    // Dark stroke shadow/outline
    brush_->SetColor(outline);
    dc_->DrawLine(tip, pommel, brush_.Get(), size * 0.23f);
    dc_->DrawLine(guardA, guardB, brush_.Get(), size * 0.21f);
    // Blade & hilt
    brush_->SetColor(blade);
    dc_->DrawLine(tip, guardC, brush_.Get(), size * 0.13f);
    brush_->SetColor(hilt);
    dc_->DrawLine(guardC, pommel, brush_.Get(), size * 0.12f);
    dc_->DrawLine(guardA, guardB, brush_.Get(), size * 0.12f);
  };
  drawSword(1.0f);
  drawSword(-1.0f);
}

void UiD2D::drawTrophyIcon(float cx, float cy, float size) {
  if (!dc_) return;
  float s = size * 0.5f;
  D2D1_COLOR_F gold = colorFromHex(0xfbbf24);
  D2D1_COLOR_F goldHi = colorFromHex(0xfef08a);
  D2D1_COLOR_F goldDark = colorFromHex(0xb45309);

  // Handles
  brush_->SetColor(gold);
  dc_->DrawEllipse(D2D1::Ellipse(D2D1::Point2F(cx - s * 0.62f, cy - s * 0.24f), s * 0.26f, s * 0.32f), brush_.Get(), 1.6f);
  dc_->DrawEllipse(D2D1::Ellipse(D2D1::Point2F(cx + s * 0.62f, cy - s * 0.24f), s * 0.26f, s * 0.32f), brush_.Get(), 1.6f);
  // Cup body
  D2D1_RECT_F cup = makeRect(cx - s * 0.56f, cy - s * 0.72f, cx + s * 0.56f, cy + s * 0.18f);
  fillRoundRect(cup, s * 0.44f, gold, goldDark, 1.0f);
  // Cup specular highlight
  brush_->SetColor(goldHi);
  dc_->FillRectangle(makeRect(cx - s * 0.30f, cy - s * 0.58f, cx - s * 0.12f, cy - s * 0.04f), brush_.Get());
  // Stem & Pedestal
  brush_->SetColor(gold);
  dc_->FillRectangle(makeRect(cx - s * 0.16f, cy + s * 0.16f, cx + s * 0.16f, cy + s * 0.60f), brush_.Get());
  fillRoundRect(makeRect(cx - s * 0.52f, cy + s * 0.54f, cx + s * 0.52f, cy + s * 0.82f), 2.0f, gold, goldDark, 0.8f);
}

void UiD2D::drawGearIcon(float cx, float cy, float radius, D2D1_COLOR_F col) {
  if (!dc_) return;
  brush_->SetColor(col);
  for (int i = 0; i < 8; ++i) {
    float ang = static_cast<float>(i) * (kPi * 0.25f);
    float x0 = cx + std::cos(ang) * (radius * 0.66f);
    float y0 = cy + std::sin(ang) * (radius * 0.66f);
    float x1 = cx + std::cos(ang) * (radius * 1.02f);
    float y1 = cy + std::sin(ang) * (radius * 1.02f);
    dc_->DrawLine(D2D1::Point2F(x0, y0), D2D1::Point2F(x1, y1), brush_.Get(), 2.4f);
  }
  dc_->DrawEllipse(D2D1::Ellipse(D2D1::Point2F(cx, cy), radius * 0.64f, radius * 0.64f), brush_.Get(), 2.1f);
  dc_->DrawEllipse(D2D1::Ellipse(D2D1::Point2F(cx, cy), radius * 0.24f, radius * 0.24f), brush_.Get(), 1.5f);
}

void UiD2D::drawSpeakerIcon(float cx, float cy, float size, bool muted, D2D1_COLOR_F col) {
  if (!dc_ || !d2dFactory_) return;
  float s = size * 0.5f;
  brush_->SetColor(col);
  // Speaker cone trapezoid via PathGeometry
  ComPtr<ID2D1PathGeometry> geo;
  if (SUCCEEDED(d2dFactory_->CreatePathGeometry(&geo))) {
    ComPtr<ID2D1GeometrySink> sink;
    if (SUCCEEDED(geo->Open(&sink))) {
      sink->BeginFigure(D2D1::Point2F(cx - s * 0.78f, cy - s * 0.28f), D2D1_FIGURE_BEGIN_FILLED);
      sink->AddLine(D2D1::Point2F(cx - s * 0.34f, cy - s * 0.28f));
      sink->AddLine(D2D1::Point2F(cx + s * 0.14f, cy - s * 0.70f));
      sink->AddLine(D2D1::Point2F(cx + s * 0.14f, cy + s * 0.70f));
      sink->AddLine(D2D1::Point2F(cx - s * 0.34f, cy + s * 0.28f));
      sink->AddLine(D2D1::Point2F(cx - s * 0.78f, cy + s * 0.28f));
      sink->EndFigure(D2D1_FIGURE_END_CLOSED);
      sink->Close();
      dc_->FillGeometry(geo.Get(), brush_.Get());
    }
  }
  if (muted) {
    brush_->SetColor(colorFromHex(0xf87171));
    dc_->DrawLine(D2D1::Point2F(cx + s * 0.36f, cy - s * 0.34f), D2D1::Point2F(cx + s * 0.88f, cy + s * 0.34f), brush_.Get(), 1.8f);
    dc_->DrawLine(D2D1::Point2F(cx + s * 0.88f, cy - s * 0.34f), D2D1::Point2F(cx + s * 0.36f, cy + s * 0.34f), brush_.Get(), 1.8f);
  } else {
    // Two crisp soundwave arcs
    const float wr[2] = {s * 0.44f, s * 0.76f};
    for (float r : wr) {
      ComPtr<ID2D1PathGeometry> arc;
      if (SUCCEEDED(d2dFactory_->CreatePathGeometry(&arc))) {
        ComPtr<ID2D1GeometrySink> sink;
        if (SUCCEEDED(arc->Open(&sink))) {
          float a0 = -0.68f, a1 = 0.68f;
          sink->BeginFigure(D2D1::Point2F(cx + s * 0.16f + std::cos(a0) * r, cy + std::sin(a0) * r), D2D1_FIGURE_BEGIN_HOLLOW);
          sink->AddArc(D2D1::ArcSegment(
              D2D1::Point2F(cx + s * 0.16f + std::cos(a1) * r, cy + std::sin(a1) * r),
              D2D1::SizeF(r, r), 0.0f, D2D1_SWEEP_DIRECTION_CLOCKWISE, D2D1_ARC_SIZE_SMALL));
          sink->EndFigure(D2D1_FIGURE_END_OPEN);
          sink->Close();
          dc_->DrawGeometry(arc.Get(), brush_.Get(), 1.6f);
        }
      }
    }
  }
}

void UiD2D::drawNavIcon(int tabIndex, float cx, float cy, float size) {
  if (!dc_) return;
  float s = size * 0.5f;
  if (tabIndex == 0) {
    // Battle: Crossed Steel/Gold Swords
    drawCrossedSwordsIcon(cx, cy, size * 0.96f, true);
  } else if (tabIndex == 1) {
    // Deck: Stacked Purple Cards with Gold Star
    D2D1_MATRIX_3X2_F prevXform{};
    dc_->GetTransform(&prevXform);
    dc_->SetTransform(D2D1::Matrix3x2F::Rotation(-12.0f, D2D1::Point2F(cx - s * 0.25f, cy)) * prevXform);
    fillRoundRect(makeRect(cx - s * 0.68f, cy - s * 0.78f, cx + s * 0.34f, cy + s * 0.72f), 3.0f,
                  colorFromHex(0x6d28d9), colorFromHex(0xc4b5fd), 1.1f);
    dc_->SetTransform(D2D1::Matrix3x2F::Rotation(8.0f, D2D1::Point2F(cx + s * 0.15f, cy)) * prevXform);
    fillRoundRect(makeRect(cx - s * 0.36f, cy - s * 0.80f, cx + s * 0.68f, cy + s * 0.76f), 3.0f,
                  colorFromHex(0x9333ea), colorFromHex(0xe9d5ff), 1.2f);
    dc_->SetTransform(prevXform);
    brush_->SetColor(colorFromHex(0xfde047));
    dc_->FillEllipse(D2D1::Ellipse(D2D1::Point2F(cx + s * 0.15f, cy - s * 0.02f), s * 0.22f, s * 0.22f), brush_.Get());
  } else if (tabIndex == 2) {
    // Encyclopedia: Emerald Hardcover Book with Gold Ribbon
    fillRoundRect(makeRect(cx - s * 0.68f, cy - s * 0.80f, cx + s * 0.68f, cy + s * 0.80f), 3.5f,
                  colorFromHex(0x10b981), colorFromHex(0x6ee7b7), 1.2f);
    brush_->SetColor(colorFromHex(0x047857));
    dc_->FillRectangle(makeRect(cx - s * 0.68f, cy - s * 0.74f, cx - s * 0.36f, cy + s * 0.74f), brush_.Get());
    brush_->SetColor(colorFromHex(0xfde047));
    dc_->FillRectangle(makeRect(cx + s * 0.18f, cy - s * 0.80f, cx + s * 0.44f, cy - s * 0.10f), brush_.Get());
    brush_->SetColor(D2D1::ColorF(1, 1, 1, 0.80f));
    dc_->DrawLine(D2D1::Point2F(cx - s * 0.18f, cy + s * 0.15f), D2D1::Point2F(cx + s * 0.46f, cy + s * 0.15f), brush_.Get(), 1.5f);
    dc_->DrawLine(D2D1::Point2F(cx - s * 0.18f, cy + s * 0.44f), D2D1::Point2F(cx + s * 0.34f, cy + s * 0.44f), brush_.Get(), 1.5f);
  } else {
    // Replays: Sky-Amber Filmstrip / Play Clapper
    fillRoundRect(makeRect(cx - s * 0.78f, cy - s * 0.66f, cx + s * 0.78f, cy + s * 0.66f), 4.0f,
                  colorFromHex(0x0284c7), colorFromHex(0x7dd3fc), 1.2f);
    // Crisp white Play triangle in center
    if (d2dFactory_) {
      ComPtr<ID2D1PathGeometry> tri;
      if (SUCCEEDED(d2dFactory_->CreatePathGeometry(&tri))) {
        ComPtr<ID2D1GeometrySink> sink;
        if (SUCCEEDED(tri->Open(&sink))) {
          sink->BeginFigure(D2D1::Point2F(cx - s * 0.24f, cy - s * 0.36f), D2D1_FIGURE_BEGIN_FILLED);
          sink->AddLine(D2D1::Point2F(cx + s * 0.40f, cy));
          sink->AddLine(D2D1::Point2F(cx - s * 0.24f, cy + s * 0.36f));
          sink->EndFigure(D2D1_FIGURE_END_CLOSED);
          sink->Close();
          brush_->SetColor(colorFromHex(0xfef08a));
          dc_->FillGeometry(tri.Get(), brush_.Get());
        }
      }
    }
  }
}

void UiD2D::drawOuterPhoneRim(float W, float H) {
  if (!dc_) return;
  // Crisp subtle dark inner frame rim matching the Clash Royale portrait shell in stageA_battle_cr.png
  D2D1_ROUNDED_RECT outer = D2D1::RoundedRect(makeRect(1.5f, 1.5f, W - 1.5f, H - 1.5f), 16.0f, 16.0f);
  brush_->SetColor(D2D1::ColorF(0.03f, 0.05f, 0.10f, 0.85f));
  dc_->DrawRoundedRectangle(outer, brush_.Get(), 3.0f);
  D2D1_ROUNDED_RECT inner = D2D1::RoundedRect(makeRect(3.0f, 3.0f, W - 3.0f, H - 3.0f), 15.0f, 15.0f);
  brush_->SetColor(D2D1::ColorF(0.75f, 0.85f, 1.0f, 0.18f));
  dc_->DrawRoundedRectangle(inner, brush_.Get(), 1.0f);
}

void UiD2D::drawGlassPill(
    float cx,
    float cy,
    const std::string& text,
    D2D1_COLOR_F textCol,
    D2D1_COLOR_F bg,
    D2D1_COLOR_F border,
    float fontSize,
    float height) {
  std::wstring w = utf8ToWide(text);
  IDWriteTextFormat* fmt = (fontSize <= 10.5f) ? fmtTiny_.Get() : fmtSmall_.Get();
  ComPtr<IDWriteTextLayout> layout;
  float textW = static_cast<float>(w.size()) * fontSize * 0.85f;
  if (dwrite_ && SUCCEEDED(dwrite_->CreateTextLayout(w.c_str(), static_cast<UINT32>(w.size()), fmt, 400.0f, height, &layout))) {
    DWRITE_TEXT_METRICS m = {};
    if (SUCCEEDED(layout->GetMetrics(&m))) textW = m.widthIncludingTrailingWhitespace;
  }
  float totalW = textW + 16.0f;
  D2D1_RECT_F r = makeRect(cx - totalW * 0.5f, cy - height * 0.5f, cx + totalW * 0.5f, cy + height * 0.5f);
  fillRoundRect(r, height * 0.5f, bg, border, 1.0f);
  drawText(text, r, fmt, textCol, DWRITE_TEXT_ALIGNMENT_CENTER);
}

void UiD2D::drawHpBar(
    float cx,
    float y,
    float w,
    float h,
    float hp,
    float trailHp,
    float maxHp,
    bool isMine,
    bool showNumber,
    int badgeLevel) {
  float ratio = std::clamp(hp / std::max(1.0f, maxHp), 0.0f, 1.0f);
  float trailRatio = std::clamp(std::max(ratio, trailHp / std::max(1.0f, maxHp)), 0.0f, 1.0f);
  float x = cx - w * 0.5f;
  float rad = showNumber ? 3.2f : 1.8f;

  // Authentic Clash Royale slender dark-framed HP bar (cr_ref_action.png / cr_ref_start.png!)
  fillRoundRect(
      makeRect(x - 1.6f, y - 1.5f, x + w + 1.6f, y + h + 1.8f),
      rad + 1.2f,
      D2D1::ColorF(0.03f, 0.04f, 0.08f, 0.95f),
      D2D1::ColorF(0.01f, 0.02f, 0.04f, 0.92f), 1.0f);
  fillRoundRect(makeRect(x, y, x + w, y + h), rad, D2D1::ColorF(0.09f, 0.11f, 0.17f, 0.96f));

  // Pure white 120ms White Damage Drain segment!
  if (trailRatio > ratio + 0.004f) {
    float trailW = std::max(2.0f, w * trailRatio);
    fillRoundRect(makeRect(x, y, x + trailW, y + h), rad, D2D1::ColorF(1.0f, 1.0f, 1.0f, 0.98f));
  }
  if (ratio > 0.0f) {
    float fillW = std::max(2.5f, w * ratio);
    D2D1_RECT_F fillR = makeRect(x, y, x + fillW, y + h);
    D2D1_GRADIENT_STOP stops[3] = {
        {0.00f, isMine ? colorFromHex(0x52c2ff) : colorFromHex(0xff627e)},
        {0.50f, isMine ? colorFromHex(0x269bff) : colorFromHex(0xeb3858)},
        {1.00f, isMine ? colorFromHex(0x136ad6) : colorFromHex(0xb81837)},
    };
    ComPtr<ID2D1GradientStopCollection> gsc;
    ComPtr<ID2D1LinearGradientBrush> lg;
    if (SUCCEEDED(dc_->CreateGradientStopCollection(stops, 3, &gsc)) &&
        SUCCEEDED(dc_->CreateLinearGradientBrush(
            D2D1::LinearGradientBrushProperties(D2D1::Point2F(x, y), D2D1::Point2F(x, y + h)),
            gsc.Get(), &lg))) {
      dc_->FillRoundedRectangle(D2D1::RoundedRect(fillR, rad, rad), lg.Get());
    } else {
      fillRoundRect(fillR, rad, isMine ? colorFromHex(0x269bff) : colorFromHex(0xeb3858));
    }
    // Crisp white specular upper gloss strip
    fillRoundRect(makeRect(x + 1.0f, y + 0.8f, x + std::max(2.0f, fillW - 1.0f), y + std::max(1.8f, h * 0.38f)),
                  rad * 0.5f, D2D1::ColorF(1, 1, 1, 0.38f));
  }

  if (showNumber) {
    // Small golden-trimmed crown/level badge anchored at LEFT end of tower HP bar (cr_ref_start.png!)
    float bx = x - 7.5f;
    float by = y + h * 0.5f - 1.5f;
    drawVectorCrown(bx, by, 17.0f, true, 0.0f, isMine);
    drawTextOutlined(std::to_string(std::max(1, badgeLevel)),
                     makeRect(bx - 10.0f, by - 7.0f, bx + 10.0f, by + 9.0f),
                     fmtTiny_.Get(), D2D1::ColorF(1, 1, 1, 1),
                     D2D1::ColorF(0.05f, 0.03f, 0.01f, 0.96f), DWRITE_TEXT_ALIGNMENT_CENTER, 1.1f);

    // Bold black-outlined white HP digits FLOATING DIRECTLY ABOVE the slender bar (cr_ref_action.png!)
    std::string num = std::to_string(std::max(0, static_cast<int>(std::lround(hp))));
    drawTextOutlined(num, makeRect(x - 4.0f, y - 16.0f, x + w + 4.0f, y - 0.5f),
                     fmtDisplayHp_.Get(), D2D1::ColorF(1, 1, 1, 1),
                     D2D1::ColorF(0.02f, 0.03f, 0.07f, 0.96f), DWRITE_TEXT_ALIGNMENT_CENTER, 1.4f);
  } else {
    // Tiny left team-colored badge block for unit HP bars (cr_ref_action.png!)
    D2D1_RECT_F sq = makeRect(x - 6.5f, y - 1.5f, x - 0.5f, y + h + 1.5f);
    fillRoundRect(sq, 1.8f, isMine ? colorFromHex(0x269bff) : colorFromHex(0xeb3858),
                  D2D1::ColorF(0.03f, 0.04f, 0.08f, 0.95f), 1.0f);
  }
}

void UiD2D::drawDeployClock(float cx, float cy, float radius, float progressRemaining, bool isMine) {
  float frac = std::clamp(progressRemaining, 0.0f, 1.0f);
  if (frac <= 0.01f || !d2dFactory_) return;

  // Soft outer aura
  brush_->SetColor(isMine ? colorFromHex(0x38bdf8, 0.28f) : colorFromHex(0xf87171, 0.28f));
  dc_->FillEllipse(D2D1::Ellipse(D2D1::Point2F(cx, cy), radius + 4.5f, radius + 4.5f), brush_.Get());

  // Tiny stopwatch golden crown nub at 12 o'clock (cr_ref_action.png!)
  fillRoundRect(makeRect(cx - 2.6f, cy - radius - 4.2f, cx + 2.6f, cy - radius - 0.8f), 1.2f,
                colorFromHex(0xfacc15), colorFromHex(0x451a03), 0.9f);

  // Dark metallic clock face
  brush_->SetColor(D2D1::ColorF(0.05f, 0.07f, 0.13f, 0.92f));
  dc_->FillEllipse(D2D1::Ellipse(D2D1::Point2F(cx, cy), radius + 1.2f, radius + 1.2f), brush_.Get());

  // High-contrast blue/red sweeping pie wedge
  ComPtr<ID2D1PathGeometry> geo;
  if (SUCCEEDED(d2dFactory_->CreatePathGeometry(&geo))) {
    ComPtr<ID2D1GeometrySink> sink;
    if (SUCCEEDED(geo->Open(&sink))) {
      float startAng = -kPi * 0.5f;
      float sweep = kTwoPi * std::min(0.995f, frac);
      float endAng = startAng + sweep;
      D2D1_POINT_2F pStart = D2D1::Point2F(cx + std::cos(startAng) * radius, cy + std::sin(startAng) * radius);
      D2D1_POINT_2F pEnd = D2D1::Point2F(cx + std::cos(endAng) * radius, cy + std::sin(endAng) * radius);
      sink->BeginFigure(D2D1::Point2F(cx, cy), D2D1_FIGURE_BEGIN_FILLED);
      sink->AddLine(pStart);
      sink->AddArc(D2D1::ArcSegment(
          pEnd, D2D1::SizeF(radius, radius), 0.0f,
          D2D1_SWEEP_DIRECTION_CLOCKWISE,
          sweep > kPi ? D2D1_ARC_SIZE_LARGE : D2D1_ARC_SIZE_SMALL));
      sink->EndFigure(D2D1_FIGURE_END_CLOSED);
      sink->Close();
      brush_->SetColor(isMine ? colorFromHex(0x269bff, 0.96f) : colorFromHex(0xeb3858, 0.96f));
      dc_->FillGeometry(geo.Get(), brush_.Get());
    }
  }

  // Golden outer clock bezel + crisp dark rim
  brush_->SetColor(colorFromHex(0x451a03, 0.92f));
  dc_->DrawEllipse(D2D1::Ellipse(D2D1::Point2F(cx, cy), radius + 2.0f, radius + 2.0f), brush_.Get(), 1.4f);
  brush_->SetColor(colorFromHex(0xfde047, 0.96f));
  dc_->DrawEllipse(D2D1::Ellipse(D2D1::Point2F(cx, cy), radius + 0.8f, radius + 0.8f), brush_.Get(), 1.8f);
}

void UiD2D::drawWifiDisconnectIcon(float cx, float cy, float timeSec) {
  if (!d2dFactory_) return;
  float pulse = 0.55f + 0.45f * std::fabs(std::sin(timeSec * 5.2f));
  fillRoundRect(
      makeRect(cx - 32.0f, cy - 28.0f, cx + 32.0f, cy + 28.0f), 16.0f,
      D2D1::ColorF(0.28f, 0.04f, 0.05f, 0.86f * pulse),
      colorFromHex(0xff3b30, 0.95f * pulse), 2.0f);

  D2D1_COLOR_F redCol = colorFromHex(0xff453a, pulse);
  brush_->SetColor(redCol);
  // Three concentric Wi-Fi arcs
  const float radii[3] = {18.0f, 12.5f, 7.0f};
  for (float r : radii) {
    ComPtr<ID2D1PathGeometry> arc;
    if (SUCCEEDED(d2dFactory_->CreatePathGeometry(&arc))) {
      ComPtr<ID2D1GeometrySink> sink;
      if (SUCCEEDED(arc->Open(&sink))) {
        float a0 = -kPi * 0.78f;
        float a1 = -kPi * 0.22f;
        sink->BeginFigure(D2D1::Point2F(cx + std::cos(a0) * r, cy + 12.0f + std::sin(a0) * r), D2D1_FIGURE_BEGIN_HOLLOW);
        sink->AddArc(D2D1::ArcSegment(
            D2D1::Point2F(cx + std::cos(a1) * r, cy + 12.0f + std::sin(a1) * r),
            D2D1::SizeF(r, r), 0.0f, D2D1_SWEEP_DIRECTION_CLOCKWISE, D2D1_ARC_SIZE_SMALL));
        sink->EndFigure(D2D1_FIGURE_END_OPEN);
        sink->Close();
        dc_->DrawGeometry(arc.Get(), brush_.Get(), 2.6f);
      }
    }
  }
  dc_->FillEllipse(D2D1::Ellipse(D2D1::Point2F(cx, cy + 13.0f), 3.0f, 3.0f), brush_.Get());
  // Diagonal disconnect slash
  brush_->SetColor(D2D1::ColorF(1, 1, 1, 0.95f * pulse));
  dc_->DrawLine(D2D1::Point2F(cx - 18.0f, cy - 16.0f), D2D1::Point2F(cx + 18.0f, cy + 18.0f), brush_.Get(), 2.8f);
}

void UiD2D::drawWorldHud(const ClientViewState& ui, const GameStateSnapshot& snap, const Renderer3D& renderer) {
  // 1. Towers HP & King Zzz
  for (const auto& t : snap.towers) {
    if (t.destroyed) continue;
    bool isMine = (t.owner == snap.mySide);
    float elev = (t.role == "king" ? 3.62f : 3.55f) * TOWER_VISUAL_SCALE + 0.14f;
    auto pt = renderer.worldToScreen(t.x, t.y, elev);
    if (!pt.visible) continue;

    float trail = renderer.getTowerTrailHp(t.id, t.hp);
    float barW = t.role == "king" ? 58.0f : 50.0f;
    int lv = isMine ? ui.record.level() : std::max(1, ui.record.level());
    drawHpBar(pt.x + 3.0f, pt.y + 1.0f, barW, 7.5f, t.hp, trail, t.maxHp, isMine, true, lv);

    if (t.role == "king" && !t.awake) {
      float zY = pt.y - 6.0f + std::sin(ui.timeSec * 3.0f) * 2.0f;
      drawTextOutlined("Zzz",
                       makeRect(pt.x + barW * 0.5f - 2.0f, zY - 10.0f, pt.x + barW * 0.5f + 34.0f, zY + 10.0f),
                       fmtSmall_.Get(), D2D1::ColorF(0.92f, 0.97f, 1.0f, 0.98f),
                       D2D1::ColorF(0.03f, 0.04f, 0.08f, 0.96f), DWRITE_TEXT_ALIGNMENT_CENTER, 1.5f);
    }
  }

  // 2. Units HP (hidden when full HP + deployed + non-building), CR Golden Deploy Clock & Slow status
  for (const auto& u : snap.units) {
    float vx = u.x, vy = u.y;
    renderer.getUnitVisualPos(u.id, u.x, u.y, vx, vy);
    float elev = 1.85f;
    if (u.kind == "club_drone") elev = 2.85f;
    else if (u.kind == "disco_zombie") elev = 2.30f;
    else if (u.kind == "campus_tesla") elev = 2.40f;
    else if (u.kind == "buyi_kennel") elev = 2.35f;
    else if (u.kind == "pe_juggernaut") elev = 2.00f;
    else if (u.kind == "wild_dog" || u.kind == "weak_wild_dog" || u.kind == "buyi_wild_dog") elev = 1.40f;

    auto pt = renderer.worldToScreen(vx, vy, elev);
    if (!pt.visible) continue;
    bool isMine = (u.owner == snap.mySide);
    bool isBuilding = (u.layer == "building");
    if (isBuilding || u.hp < u.maxHp - 0.5f || u.deployTimer > 0.01f) {
      float trail = renderer.getUnitTrailHp(u.id, u.hp);
      drawHpBar(pt.x + 2.0f, pt.y, 32.0f, 4.5f, u.hp, trail, u.maxHp, isMine, false);
    }

    if (u.deployTimer > 0.01f) {
      drawDeployClock(pt.x, pt.y - 14.0f, 9.5f, u.deployTimer / std::max(0.1f, u.maxDeployTime), isMine);
    }

    if (u.slowTimer > 0.0f) {
      drawTextOutlined("减速", makeRect(pt.x - 28.0f, pt.y + 6.0f, pt.x + 28.0f, pt.y + 24.0f),
                       fmtTiny_.Get(), colorFromHex(0x7dd3fc),
                       D2D1::ColorF(0.03f, 0.06f, 0.12f, 0.96f), DWRITE_TEXT_ALIGNMENT_CENTER, 1.5f);
    }
  }

  // 3. Traps frameless Supercell labels
  for (const auto& tr : snap.traps) {
    auto pt = renderer.worldToScreen(tr.x, tr.y, 0.25f);
    if (!pt.visible) continue;
    std::string label = tr.revealed ? "已显形地刺" : ("隐形地刺 · " + std::to_string(tr.charges));
    drawTextOutlined(label, makeRect(pt.x - 54.0f, pt.y + 6.0f, pt.x + 54.0f, pt.y + 26.0f),
                     fmtTiny_.Get(),
                     tr.revealed ? colorFromHex(0xfda4af) : colorFromHex(0xbae6fd),
                     D2D1::ColorF(0.02f, 0.04f, 0.08f, 0.96f), DWRITE_TEXT_ALIGNMENT_CENTER, 1.5f);
  }

  // 4. Deploy preview dot & frameless label (tiny red warning if invalid)
  if (ui.screen == ScreenMode::Battle && ui.preview.active && !ui.preview.cardId.empty()) {
    if (const CardDef* card = findCard(ui.preview.cardId)) {
      auto chk = isValidDeployPosition(
          snap.mySide, ui.preview.worldX, ui.preview.worldY, *card, snap.towers, &snap.units, &snap.traps);
      auto pt = renderer.worldToScreen(ui.preview.worldX, ui.preview.worldY, 0.14f);
      if (pt.visible) {
        D2D1_COLOR_F pinCol = chk.ok ? colorFromHex(0x5ac8fa) : colorFromHex(0xff453a);
        brush_->SetColor(D2D1::ColorF(0.05f, 0.06f, 0.08f, 0.85f));
        dc_->FillEllipse(D2D1::Ellipse(D2D1::Point2F(pt.x, pt.y), 7.0f, 7.0f), brush_.Get());
        brush_->SetColor(pinCol);
        dc_->FillEllipse(D2D1::Ellipse(D2D1::Point2F(pt.x, pt.y), 5.0f, 5.0f), brush_.Get());
        if (chk.ok) {
          drawTextOutlined(card->name, makeRect(pt.x - 74.0f, pt.y - 34.0f, pt.x + 74.0f, pt.y - 12.0f),
                           fmtBody_.Get(), D2D1::ColorF(1, 1, 1, 1),
                           D2D1::ColorF(0.02f, 0.04f, 0.09f, 0.98f), DWRITE_TEXT_ALIGNMENT_CENTER, 1.8f);
        } else {
          std::string warn = chk.reason.empty() ? "不可部署" : chk.reason;
          drawTextOutlined(warn, makeRect(pt.x - 84.0f, pt.y - 30.0f, pt.x + 84.0f, pt.y - 10.0f),
                           fmtSmall_.Get(), colorFromHex(0xff7b7b),
                           D2D1::ColorF(0.09f, 0.01f, 0.02f, 0.98f), DWRITE_TEXT_ALIGNMENT_CENTER, 1.6f);
        }
      }
    }
  }

  // 5. Floating Callouts (Frameless thick-black-outlined Supercell typography)
  for (const auto& v : snap.vfx) {
    if (v.kind != "callout" || v.text.empty()) continue;
    auto pt = renderer.worldToScreen(v.x, v.y, 1.95f);
    if (!pt.visible) continue;
    float prog = 1.0f - std::clamp(v.ttl / std::max(0.05f, v.maxTtl), 0.0f, 1.0f);
    float alpha = std::clamp(1.0f - std::max(0.0f, prog - 0.55f) / 0.45f, 0.0f, 1.0f);
    if (alpha <= 0.01f) continue;
    uint32_t hex = parseHexColor(v.color, 0xfef08a);
    float cy = pt.y - prog * 28.0f;
    drawTextOutlined(v.text, makeRect(pt.x - 90.0f, cy - 12.0f, pt.x + 90.0f, cy + 12.0f),
                     fmtBody_.Get(), colorFromHex(hex, alpha),
                     D2D1::ColorF(0.03f, 0.02f, 0.06f, 0.96f * alpha), DWRITE_TEXT_ALIGNMENT_CENTER, 1.9f);
  }
  for (const auto& lc : ui.localCallouts) {
    if (lc.ttl <= 0.0f || lc.text.empty()) continue;
    auto pt = renderer.worldToScreen(lc.worldX, lc.worldY, 3.62f * TOWER_VISUAL_SCALE + 0.14f);
    if (!pt.visible) continue;
    float prog = 1.0f - std::clamp(lc.ttl / std::max(0.05f, lc.maxTtl), 0.0f, 1.0f);
    float alpha = std::clamp(1.0f - std::max(0.0f, prog - 0.60f) / 0.40f, 0.0f, 1.0f);
    if (alpha <= 0.01f) continue;
    float cy = pt.y - 26.0f - prog * 24.0f;
    drawTextOutlined(lc.text, makeRect(pt.x - 104.0f, cy - 14.0f, pt.x + 104.0f, cy + 14.0f),
                     fmtHeading_.Get(), colorFromHex(lc.colorHex, alpha),
                     D2D1::ColorF(0.03f, 0.02f, 0.06f, 0.98f * alpha), DWRITE_TEXT_ALIGNMENT_CENTER, 2.0f);
  }

  // 6. Authentic CR Deploy Floats: borderless bold Card Name + glowing purple "-N" teardrop (cr_live_match1.mp4 00:28!)
  for (const auto& df : ui.deployFloats) {
    if (df.age >= df.maxAge || df.cardName.empty()) continue;
    auto pt = renderer.worldToScreen(df.worldX, df.worldY, df.elev);
    if (!pt.visible) continue;
    float u = std::clamp(df.age / std::max(0.1f, df.maxAge), 0.0f, 1.0f);
    float rise = 28.0f * (1.0f - (1.0f - u) * (1.0f - u));
    float alpha = (u < 0.66f) ? std::clamp(u / 0.10f, 0.0f, 1.0f) : std::clamp((1.0f - u) / 0.34f, 0.0f, 1.0f);
    if (alpha <= 0.01f) continue;

    float popScale = 1.0f;
    if (df.age < 0.18f) {
      float p = df.age / 0.18f;
      popScale = (p < 0.62f) ? (0.72f + (1.10f - 0.72f) * (p / 0.62f))
                             : (1.10f + (1.00f - 1.10f) * ((p - 0.62f) / 0.38f));
    }

    float fx = pt.x;
    float fy = pt.y - 32.0f - rise;
    D2D1_RECT_F layerBounds = makeRect(fx - 96.0f, fy - 34.0f, fx + 96.0f, fy + 38.0f);
    dc_->PushLayer(
        D2D1::LayerParameters1(layerBounds, nullptr, D2D1_ANTIALIAS_MODE_PER_PRIMITIVE, D2D1::IdentityMatrix(), alpha),
        nullptr);
    dc_->SetTransform(D2D1::Matrix3x2F::Scale(popScale, popScale, D2D1::Point2F(fx, fy)));

    // Crisp Supercell thick-black-outlined white card name
    drawTextOutlined(df.cardName, makeRect(fx - 84.0f, fy - 24.0f, fx + 84.0f, fy - 3.0f),
                     fmtBody_.Get(), D2D1::ColorF(1, 1, 1, 1),
                     D2D1::ColorF(0.03f, 0.02f, 0.07f, 0.98f), DWRITE_TEXT_ALIGNMENT_CENTER, 1.9f);

    // Soft magenta halo + glowing purple "-N" elixir teardrop directly beneath card name!
    if (df.cost > 0) {
      float dropY = fy + 10.5f;
      D2D1_GRADIENT_STOP hStops[2] = {
          {0.0f, colorFromHex(0xec3ae8, 0.56f)},
          {1.0f, D2D1::ColorF(0.92f, 0.23f, 0.91f, 0.0f)},
      };
      ComPtr<ID2D1GradientStopCollection> hgsc;
      ComPtr<ID2D1RadialGradientBrush> hRad;
      if (SUCCEEDED(dc_->CreateGradientStopCollection(hStops, 2, &hgsc)) &&
          SUCCEEDED(dc_->CreateRadialGradientBrush(
              D2D1::RadialGradientBrushProperties(D2D1::Point2F(fx, dropY), D2D1::Point2F(0, 0), 20.0f, 18.0f),
              hgsc.Get(), &hRad))) {
        dc_->FillEllipse(D2D1::Ellipse(D2D1::Point2F(fx, dropY), 20.0f, 18.0f), hRad.Get());
      }
      drawElixirDropBadge(fx, dropY, 21.0f, "-" + std::to_string(df.cost), true, false);
    }

    dc_->SetTransform(D2D1::Matrix3x2F::Identity());
    dc_->PopLayer();
  }
}

void UiD2D::ensureEmblemMaskBitmap() {
  if (!dc_ || !fmtSplashChar_ || !brush_ || emblemMaskBmp_) return;
  D2D1_BITMAP_PROPERTIES1 props = D2D1::BitmapProperties1(
      D2D1_BITMAP_OPTIONS_TARGET,
      D2D1::PixelFormat(DXGI_FORMAT_B8G8R8A8_UNORM, D2D1_ALPHA_MODE_PREMULTIPLIED),
      96.0f, 96.0f);
  ComPtr<ID2D1Bitmap1> maskBmp;
  if (FAILED(dc_->CreateBitmap(D2D1::SizeU(220, 220), nullptr, 0, &props, &maskBmp))) return;

  ComPtr<ID2D1Image> prevTarget;
  dc_->GetTarget(&prevTarget);
  dc_->SetTarget(maskBmp.Get());
  dc_->BeginDraw();
  dc_->SetTransform(D2D1::Matrix3x2F::Identity());
  dc_->Clear(D2D1::ColorF(0, 0, 0, 0));

  struct CharSpec { const char* utf8; float cx; float cy; };
  const CharSpec chars[4] = {
      {"野", 60.0f, 61.0f},
      {"狗", 160.0f, 61.0f},
      {"战", 60.0f, 160.0f},
      {"争", 160.0f, 160.0f},
  };
  const D2D1_POINT_2F boldOffsets[5] = {
      {-2.0f, 0.0f}, {2.0f, 0.0f}, {0.0f, -2.0f}, {0.0f, 2.0f}, {0.0f, 0.0f},
  };
  for (const auto& ch : chars) {
    for (const auto& off : boldOffsets) {
      D2D1_RECT_F r = makeRect(ch.cx - 56.0f + off.x, ch.cy - 56.0f + off.y,
                               ch.cx + 56.0f + off.x, ch.cy + 56.0f + off.y);
      drawText(ch.utf8, r, fmtSplashChar_.Get(), D2D1::ColorF(1, 1, 1, 1), DWRITE_TEXT_ALIGNMENT_CENTER);
    }
  }
  if (SUCCEEDED(dc_->EndDraw())) {
    emblemMaskBmp_ = maskBmp;
  }
  dc_->SetTarget(prevTarget.Get());
}

void UiD2D::drawSplashOverlay(const ClientViewState& ui, float W, float H) {
  // STRICTLY NO SKIP BUTTON! 1:1 faithful port of Web index.html:569-624 & client/styles.css:3791-4160.
  float masterAlpha = (ui.splashStage == SplashStage::Exiting) ? std::clamp(ui.splashExitAlpha, 0.0f, 1.0f) : 1.0f;
  if (masterAlpha <= 0.002f) return;

  if (ui.splashStage == SplashStage::Logo) {
    float t = ui.splashStageElapsed;

    // 1. Pure black studio canvas (#000000) + radial dark vignette (.splash-vignette)
    brush_->SetColor(D2D1::ColorF(0.0f, 0.0f, 0.0f, 1.0f));
    dc_->FillRectangle(makeRect(0, 0, W, H), brush_.Get());

    D2D1_POINT_2F center = D2D1::Point2F(W * 0.5f, H * 0.5f);
    {
      float vigR = std::hypot(W * 0.5f, H * 0.5f);
      D2D1_GRADIENT_STOP vStops[2] = {
          {0.44f, D2D1::ColorF(0.0f, 0.0f, 0.0f, 0.0f)},
          {1.00f, D2D1::ColorF(0.0f, 0.0f, 0.0f, 0.72f)},
      };
      ComPtr<ID2D1GradientStopCollection> vgsc;
      ComPtr<ID2D1RadialGradientBrush> vRad;
      if (SUCCEEDED(dc_->CreateGradientStopCollection(vStops, 2, &vgsc)) &&
          SUCCEEDED(dc_->CreateRadialGradientBrush(
              D2D1::RadialGradientBrushProperties(center, D2D1::Point2F(0, 0), vigR, vigR),
              vgsc.Get(), &vRad))) {
        dc_->FillRectangle(makeRect(0, 0, W, H), vRad.Get());
      }
    }

    // Blackout transition at end of Stage 1 (last 260ms: 1.84s -> 2.10s, matching client/main.ts:1442)
    float blackoutAlpha = (t > 1.84f) ? std::clamp(1.0f - (t - 1.84f) / 0.24f, 0.0f, 1.0f) : 1.0f;
    if (blackoutAlpha <= 0.002f) return;

    // 2. Centered cool-white soft radial aura (.splash-aura: 340px, rgba(255,255,255,0.065), delay 420ms, dur 650ms)
    if (t >= 0.42f) {
      float au = std::clamp((t - 0.42f) / 0.65f, 0.0f, 1.0f);
      float aEase = 1.0f - (1.0f - au) * (1.0f - au);
      float auraScale = 0.75f + 0.25f * aEase;
      float auraRad = 170.0f * auraScale;
      D2D1_GRADIENT_STOP aStops[2] = {
          {0.0f, D2D1::ColorF(1.0f, 1.0f, 1.0f, 0.065f * aEase * blackoutAlpha)},
          {0.70f, D2D1::ColorF(1.0f, 1.0f, 1.0f, 0.0f)},
      };
      ComPtr<ID2D1GradientStopCollection> agsc;
      ComPtr<ID2D1RadialGradientBrush> aRad;
      if (SUCCEEDED(dc_->CreateGradientStopCollection(aStops, 2, &agsc)) &&
          SUCCEEDED(dc_->CreateRadialGradientBrush(
              D2D1::RadialGradientBrushProperties(center, D2D1::Point2F(0, 0), auraRad, auraRad),
              agsc.Get(), &aRad))) {
        dc_->FillEllipse(D2D1::Ellipse(center, auraRad, auraRad), aRad.Get());
      }
    }

    // 3. Sculpted 2x2 Supercell-style Studio Emblem (212x212 box, emblemCinemaDrift 1.0 -> 1.065 over 2.0s)
    float driftU = std::clamp(t / 2.0f, 0.0f, 1.0f);
    float driftEase = driftU * driftU * (3.0f - 2.0f * driftU);
    float driftScale = 1.0f + 0.065f * driftEase;
    float boxScale = (212.0f / 220.0f) * driftScale;
    D2D1::Matrix3x2F emblemToScreen =
        D2D1::Matrix3x2F::Translation(-110.0f, -110.0f) *
        D2D1::Matrix3x2F::Scale(boxScale, boxScale) *
        D2D1::Matrix3x2F::Translation(center.x, center.y);

    struct EmblemCharDef {
      const char* utf8;
      float cx;
      float cy;
      float delay;
    };
    const EmblemCharDef kChars[4] = {
        {"野", 60.0f, 61.0f, 0.02f},
        {"狗", 160.0f, 61.0f, 0.12f},
        {"战", 60.0f, 160.0f, 0.22f},
        {"争", 160.0f, 160.0f, 0.34f},
    };
    const D2D1_POINT_2F boldOffsets[5] = {
        {-2.0f, 0.0f}, {2.0f, 0.0f}, {0.0f, -2.0f}, {0.0f, 2.0f}, {0.0f, 0.0f},
    };

    // Soft white drop-shadow halo behind 2x2 emblem matching filter: drop-shadow(0 0 24px rgba(255,255,255,0.1))
    {
      float haloVis = std::clamp((t - 0.15f) / 0.35f, 0.0f, 1.0f) * blackoutAlpha;
      if (haloVis > 0.01f) {
        D2D1_GRADIENT_STOP hStops[2] = {
            {0.0f, D2D1::ColorF(1.0f, 1.0f, 1.0f, 0.095f * haloVis)},
            {1.0f, D2D1::ColorF(1.0f, 1.0f, 1.0f, 0.0f)},
        };
        ComPtr<ID2D1GradientStopCollection> hgsc;
        ComPtr<ID2D1RadialGradientBrush> hRad;
        if (SUCCEEDED(dc_->CreateGradientStopCollection(hStops, 2, &hgsc)) &&
            SUCCEEDED(dc_->CreateRadialGradientBrush(
                D2D1::RadialGradientBrushProperties(center, D2D1::Point2F(0, 0), 132.0f * driftScale, 132.0f * driftScale),
                hgsc.Get(), &hRad))) {
          dc_->FillEllipse(D2D1::Ellipse(center, 132.0f * driftScale, 132.0f * driftScale), hRad.Get());
        }
      }
    }

    // Per-character elastic punch (emblemCharPunch: 190ms, scale 1.52 -> 0.955 @68% -> 1.0)
    for (const auto& ch : kChars) {
      if (t < ch.delay) continue;
      float u = std::clamp((t - ch.delay) / 0.19f, 0.0f, 1.0f);
      float cScale = 1.0f;
      float cAlpha = 1.0f;
      if (u < 0.68f) {
        float p = u / 0.68f;
        float ease = 1.0f - (1.0f - p) * (1.0f - p) * (1.0f - p);
        cScale = 1.52f + (0.955f - 1.52f) * ease;
        cAlpha = ease;
      } else {
        float p = (u - 0.68f) / 0.32f;
        cScale = 0.955f + (1.0f - 0.955f) * p;
        cAlpha = 1.0f;
      }
      float finalA = cAlpha * blackoutAlpha;
      if (finalA <= 0.002f) continue;

      D2D1::Matrix3x2F charXform =
          D2D1::Matrix3x2F::Scale(cScale, cScale, D2D1::Point2F(ch.cx, ch.cy)) * emblemToScreen;
      dc_->SetTransform(charXform);

      // Vertical monochrome ink gradient (#ffffff -> #f3f5f8 @68% -> #d7dde6 @100%)
      D2D1_GRADIENT_STOP inkStops[3] = {
          {0.00f, colorFromHex(0xffffff, finalA)},
          {0.68f, colorFromHex(0xf3f5f8, finalA)},
          {1.00f, colorFromHex(0xd7dde6, finalA)},
      };
      ComPtr<ID2D1GradientStopCollection> igsc;
      ComPtr<ID2D1LinearGradientBrush> inkBrush;
      bool hasInkBrush =
          SUCCEEDED(dc_->CreateGradientStopCollection(inkStops, 3, &igsc)) &&
          SUCCEEDED(dc_->CreateLinearGradientBrush(
              D2D1::LinearGradientBrushProperties(D2D1::Point2F(0.0f, 0.0f), D2D1::Point2F(0.0f, 220.0f)),
              igsc.Get(), &inkBrush));

      std::wstring wch = utf8ToWide(ch.utf8);
      if (fmtSplashChar_) fmtSplashChar_->SetTextAlignment(DWRITE_TEXT_ALIGNMENT_CENTER);
      ID2D1Brush* useBrush = hasInkBrush ? static_cast<ID2D1Brush*>(inkBrush.Get()) : static_cast<ID2D1Brush*>(brush_.Get());
      if (!hasInkBrush) brush_->SetColor(D2D1::ColorF(0.96f, 0.97f, 0.99f, finalA));

      for (const auto& off : boldOffsets) {
        D2D1_RECT_F r = makeRect(ch.cx - 56.0f + off.x, ch.cy - 56.0f + off.y,
                                 ch.cx + 56.0f + off.x, ch.cy + 56.0f + off.y);
        dc_->DrawTextW(wch.c_str(), static_cast<UINT32>(wch.size()), fmtSplashChar_.Get(), r, useBrush, D2D1_DRAW_TEXT_OPTIONS_NONE);
      }
    }

    // 4. 24-degree Diagonal White Glint Sweep STRICTLY MASKED to the 4 letters (emblemGlintSweep: delay 440ms, dur 540ms)
    if (emblemMaskBmp_ && t >= 0.44f && t <= 0.98f) {
      float gu = std::clamp((t - 0.44f) / 0.54f, 0.0f, 1.0f);
      float gEase = 1.0f - (1.0f - gu) * (1.0f - gu);
      float gOpacity = (gu < 0.20f) ? (gu / 0.20f) : ((gu > 0.80f) ? ((1.0f - gu) / 0.20f) : 1.0f);
      float peakA = 0.90f * gOpacity * blackoutAlpha;
      float tx = -160.0f + gEase * 440.0f;

      D2D1_GRADIENT_STOP gStops[3] = {
          {0.0f, D2D1::ColorF(1.0f, 1.0f, 1.0f, 0.0f)},
          {0.5f, D2D1::ColorF(1.0f, 1.0f, 1.0f, peakA)},
          {1.0f, D2D1::ColorF(1.0f, 1.0f, 1.0f, 0.0f)},
      };
      ComPtr<ID2D1GradientStopCollection> ggsc;
      ComPtr<ID2D1LinearGradientBrush> glintBrush;
      if (SUCCEEDED(dc_->CreateGradientStopCollection(gStops, 3, &ggsc)) &&
          SUCCEEDED(dc_->CreateLinearGradientBrush(
              D2D1::LinearGradientBrushProperties(D2D1::Point2F(0.0f, 0.0f), D2D1::Point2F(90.0f, 0.0f)),
              ggsc.Get(), &glintBrush))) {
        glintBrush->SetTransform(
            D2D1::Matrix3x2F::Translation(tx, 0.0f) *
            D2D1::Matrix3x2F::Rotation(24.0f, D2D1::Point2F(110.0f, 110.0f)));
        dc_->SetTransform(emblemToScreen);
        D2D1_RECT_F maskRect = makeRect(0.0f, 0.0f, 220.0f, 220.0f);
        dc_->SetAntialiasMode(D2D1_ANTIALIAS_MODE_ALIASED);
        dc_->FillOpacityMask(emblemMaskBmp_.Get(), glintBrush.Get(), D2D1_OPACITY_MASK_CONTENT_GRAPHICS, &maskRect, &maskRect);
        dc_->SetAntialiasMode(D2D1_ANTIALIAS_MODE_PER_PRIMITIVE);
      }
    }

    dc_->SetTransform(D2D1::Matrix3x2F::Identity());
    return;
  }

  // --- STAGE 2: CLEAN KEY-ART LOADING SCREEN (1:1 index.html:608-624 & styles.css:3895-4064) ---
  float t = ui.splashStageElapsed;

  // 1. Warm mahogany base gradient (#4b2220 -> #2b1511 -> #110906)
  {
    D2D1_GRADIENT_STOP bgStops[3] = {
        {0.00f, colorFromHex(0x4b2220, masterAlpha)},
        {0.54f, colorFromHex(0x2b1511, masterAlpha)},
        {1.00f, colorFromHex(0x110906, masterAlpha)},
    };
    ComPtr<ID2D1GradientStopCollection> bgsc;
    ComPtr<ID2D1LinearGradientBrush> bgBrush;
    if (SUCCEEDED(dc_->CreateGradientStopCollection(bgStops, 3, &bgsc)) &&
        SUCCEEDED(dc_->CreateLinearGradientBrush(
            D2D1::LinearGradientBrushProperties(D2D1::Point2F(0, 0), D2D1::Point2F(0, H)),
            bgsc.Get(), &bgBrush))) {
      dc_->FillRectangle(makeRect(0, 0, W, H), bgBrush.Get());
    } else {
      brush_->SetColor(colorFromHex(0x110906, masterAlpha));
      dc_->FillRectangle(makeRect(0, 0, W, H), brush_.Get());
    }
  }

  // 2. Full-screen clean loading-splash.jpg poster (NO top badge!) + loadingArtZoom + posterBarkPunch
  float entryScale = 1.0f + 0.045f * std::pow(1.0f - std::clamp(t / 0.32f, 0.0f, 1.0f), 2.0f);
  float artZoom = 1.0f + 0.045f * (1.0f - std::pow(1.0f - std::clamp(t / 2.90f, 0.0f, 1.0f), 2.0f));
  float barkBump = (ui.splashBarkPulse > 0.001f) ? (std::sin(ui.splashBarkPulse * kPi) * 0.028f) : 0.0f;
  float totalZoom = entryScale * artZoom * (1.0f + barkBump);

  if (auto* splashBmp = getArt("loading_splash")) {
    D2D1_SIZE_F bmpSz = splashBmp->GetSize();
    float imgRatio = (bmpSz.height > 1.0f) ? (bmpSz.width / bmpSz.height) : 0.568f;
    float winRatio = (H > 1.0f) ? (W / H) : 0.568f;

    D2D1_RECT_F srcR = makeRect(0.0f, 0.0f, bmpSz.width, bmpSz.height);
    if (winRatio > imgRatio) {
      float cropH = bmpSz.width / winRatio;
      float sy = (bmpSz.height - cropH) * 0.45f;
      srcR = makeRect(0.0f, sy, bmpSz.width, sy + cropH);
    } else {
      float cropW = bmpSz.height * winRatio;
      float sx = (bmpSz.width - cropW) * 0.5f;
      srcR = makeRect(sx, 0.0f, sx + cropW, bmpSz.height);
    }

    dc_->PushAxisAlignedClip(makeRect(0, 0, W, H), D2D1_ANTIALIAS_MODE_PER_PRIMITIVE);
    dc_->SetTransform(D2D1::Matrix3x2F::Scale(totalZoom, totalZoom, D2D1::Point2F(W * 0.5f, H * 0.5f)));
    dc_->DrawBitmap(splashBmp, makeRect(0, 0, W, H), masterAlpha, D2D1_INTERPOLATION_MODE_HIGH_QUALITY_CUBIC, &srcR);
    dc_->SetTransform(D2D1::Matrix3x2F::Identity());
    dc_->PopAxisAlignedClip();
  }

  // 3. Top subtle fade & warm bottom gradient scrim (.splash-loading-bg::after + .splash-progress-wrap)
  {
    D2D1_GRADIENT_STOP sStops[5] = {
        {0.00f, D2D1::ColorF(0.078f, 0.031f, 0.024f, 0.28f * masterAlpha)},
        {0.10f, D2D1::ColorF(0.063f, 0.031f, 0.020f, 0.00f)},
        {0.68f, D2D1::ColorF(0.047f, 0.024f, 0.016f, 0.00f)},
        {0.85f, D2D1::ColorF(0.039f, 0.020f, 0.012f, 0.80f * masterAlpha)},
        {1.00f, D2D1::ColorF(0.031f, 0.016f, 0.012f, 0.96f * masterAlpha)},
    };
    ComPtr<ID2D1GradientStopCollection> sgsc;
    ComPtr<ID2D1LinearGradientBrush> scrim;
    if (SUCCEEDED(dc_->CreateGradientStopCollection(sStops, 5, &sgsc)) &&
        SUCCEEDED(dc_->CreateLinearGradientBrush(
            D2D1::LinearGradientBrushProperties(D2D1::Point2F(0, 0), D2D1::Point2F(0, H)),
            sgsc.Get(), &scrim))) {
      dc_->FillRectangle(makeRect(0, 0, W, H), scrim.Get());
    }
  }

  // 4. Entrance White-Gold Flash Burst (.splash-loading-flash: 420ms ease-out, circle at 50% 34%)
  if (ui.splashStage == SplashStage::Loading && t < 0.42f) {
    float fu = std::clamp(t / 0.42f, 0.0f, 1.0f);
    float fEase = 1.0f - (1.0f - fu) * (1.0f - fu);
    float fAlpha = (1.0f - fEase) * masterAlpha;
    float fScale = 0.92f + 0.24f * fEase;
    float fRad = std::max(W, H) * 0.56f * fScale;
    D2D1_POINT_2F fCenter = D2D1::Point2F(W * 0.5f, H * 0.34f);

    D2D1_GRADIENT_STOP flStops[3] = {
        {0.00f, D2D1::ColorF(1.0f, 0.96f, 0.78f, 0.72f * fAlpha)},
        {0.45f, D2D1::ColorF(0.984f, 0.749f, 0.141f, 0.24f * fAlpha)},
        {0.74f, D2D1::ColorF(0.984f, 0.749f, 0.141f, 0.0f)},
    };
    ComPtr<ID2D1GradientStopCollection> flgsc;
    ComPtr<ID2D1RadialGradientBrush> flBrush;
    if (SUCCEEDED(dc_->CreateGradientStopCollection(flStops, 3, &flgsc)) &&
        SUCCEEDED(dc_->CreateRadialGradientBrush(
            D2D1::RadialGradientBrushProperties(fCenter, D2D1::Point2F(0, 0), fRad, fRad),
            flgsc.Get(), &flBrush))) {
      dc_->FillRectangle(makeRect(0, 0, W, H), flBrush.Get());
    }
  }

  // 5. Bottom Progress Panel (1:1 styles.css:3982-4064 — EXACT original copy "正在载入竞技场")
  {
    float padX = 26.0f;
    float barW = std::min(W - padX * 2.0f, 448.0f);
    float barL = (W - barW) * 0.5f;
    float barR = barL + barW;
    float trackH = 18.0f;
    float trackY = H - 96.0f;

    float pct = std::clamp(ui.splashProgress, 0.0f, 1.0f);
    int pctInt = std::clamp(static_cast<int>(std::lround(pct * 100.0f)), 0, 100);

    // Header Row: Left fixed "正在载入竞技场" (#fff1d6 90%) | Right "XX%" (#fde047)
    D2D1_RECT_F headL = makeRect(barL + 2.0f, trackY - 26.0f, barR - 64.0f, trackY - 5.0f);
    D2D1_RECT_F headR = makeRect(barR - 64.0f, trackY - 26.0f, barR - 2.0f, trackY - 5.0f);
    drawText("正在载入竞技场", makeRect(headL.left, headL.top + 1.0f, headL.right, headL.bottom + 1.0f),
             fmtSmall_.Get(), D2D1::ColorF(0, 0, 0, 0.85f * masterAlpha), DWRITE_TEXT_ALIGNMENT_LEADING);
    drawText("正在载入竞技场", headL,
             fmtSmall_.Get(), colorFromHex(0xfff1d6, 0.92f * masterAlpha), DWRITE_TEXT_ALIGNMENT_LEADING);

    std::string pctText = std::to_string(pctInt) + "%";
    drawText(pctText, makeRect(headR.left, headR.top + 1.0f, headR.right, headR.bottom + 1.0f),
             fmtBody_.Get(), colorFromHex(0xf59e0b, 0.45f * masterAlpha), DWRITE_TEXT_ALIGNMENT_TRAILING);
    drawText(pctText, headR,
             fmtBody_.Get(), colorFromHex(0xfde047, masterAlpha), DWRITE_TEXT_ALIGNMENT_TRAILING);

    // Outer Track (18px tall, 3px inner padding, rgba(16,9,6,0.92), border 1.5px rgba(251,191,36,0.42))
    D2D1_RECT_F trackR = makeRect(barL, trackY, barR, trackY + trackH);
    fillRoundRect(trackR, 9.0f,
                  D2D1::ColorF(0.063f, 0.035f, 0.024f, 0.92f * masterAlpha),
                  colorFromHex(0xfbbf24, 0.42f * masterAlpha), 1.5f);

    // Inner Golden Fill (#fef08a 0% -> #facc15 42% -> #d97706 100%) + top highlight + sheen + bright leading edge
    if (pct > 0.005f) {
      float innerL = barL + 3.0f;
      float innerR = barR - 3.0f;
      float innerT = trackY + 3.0f;
      float innerB = trackY + trackH - 3.0f;
      float fillW = std::max(12.0f, (innerR - innerL) * pct);
      D2D1_RECT_F fillRect = makeRect(innerL, innerT, std::min(innerR, innerL + fillW), innerB);

      // Soft golden outer glow behind fill
      fillRoundRect(makeRect(fillRect.left - 1.0f, fillRect.top - 1.5f, fillRect.right + 1.0f, fillRect.bottom + 1.5f),
                    7.5f, colorFromHex(0xfbbf24, 0.28f * masterAlpha));

      D2D1_GRADIENT_STOP fStops[3] = {
          {0.00f, colorFromHex(0xfef08a, masterAlpha)},
          {0.42f, colorFromHex(0xfacc15, masterAlpha)},
          {1.00f, colorFromHex(0xd97706, masterAlpha)},
      };
      ComPtr<ID2D1GradientStopCollection> fgsc;
      ComPtr<ID2D1LinearGradientBrush> fBrush;
      if (SUCCEEDED(dc_->CreateGradientStopCollection(fStops, 3, &fgsc)) &&
          SUCCEEDED(dc_->CreateLinearGradientBrush(
              D2D1::LinearGradientBrushProperties(D2D1::Point2F(0.0f, innerT), D2D1::Point2F(0.0f, innerB)),
              fgsc.Get(), &fBrush))) {
        dc_->FillRoundedRectangle(D2D1::RoundedRect(fillRect, 6.0f, 6.0f), fBrush.Get());
      } else {
        fillRoundRect(fillRect, 6.0f, colorFromHex(0xfacc15, masterAlpha));
      }

      // Crisp 1px white top rim highlight (inset 0 1px 0 rgba(255,255,255,0.75))
      brush_->SetColor(D2D1::ColorF(1.0f, 1.0f, 1.0f, 0.65f * masterAlpha));
      dc_->DrawLine(D2D1::Point2F(fillRect.left + 4.0f, innerT + 0.8f),
                    D2D1::Point2F(std::max(fillRect.left + 4.0f, fillRect.right - 4.0f), innerT + 0.8f),
                    brush_.Get(), 1.0f);

      // Animated splashBarSheen sweep (1.1s cycle) clipped to fillRect
      dc_->PushAxisAlignedClip(fillRect, D2D1_ANTIALIAS_MODE_PER_PRIMITIVE);
      float sheenPhase = std::fmod(t, 1.1f) / 1.1f;
      float sheenW = std::max(44.0f, (fillRect.right - fillRect.left) * 0.45f);
      float sheenX = (fillRect.left - sheenW) + sheenPhase * ((fillRect.right - fillRect.left) + sheenW * 2.0f);
      D2D1_GRADIENT_STOP shStops[3] = {
          {0.0f, D2D1::ColorF(1.0f, 1.0f, 1.0f, 0.0f)},
          {0.5f, D2D1::ColorF(1.0f, 1.0f, 1.0f, 0.52f * masterAlpha)},
          {1.0f, D2D1::ColorF(1.0f, 1.0f, 1.0f, 0.0f)},
      };
      ComPtr<ID2D1GradientStopCollection> shgsc;
      ComPtr<ID2D1LinearGradientBrush> shBrush;
      if (SUCCEEDED(dc_->CreateGradientStopCollection(shStops, 3, &shgsc)) &&
          SUCCEEDED(dc_->CreateLinearGradientBrush(
              D2D1::LinearGradientBrushProperties(D2D1::Point2F(sheenX, innerT), D2D1::Point2F(sheenX + sheenW, innerT)),
              shgsc.Get(), &shBrush))) {
        dc_->FillRectangle(makeRect(sheenX, innerT, sheenX + sheenW, innerB), shBrush.Get());
      }
      dc_->PopAxisAlignedClip();

      // Bright white highlight cap at leading tip
      if (pct < 0.995f) {
        brush_->SetColor(D2D1::ColorF(1.0f, 0.99f, 0.92f, 0.90f * masterAlpha));
        dc_->FillEllipse(D2D1::Ellipse(D2D1::Point2F(fillRect.right - 3.5f, (innerT + innerB) * 0.5f), 4.5f, 4.5f), brush_.Get());
      }
    }

    // Bottom Tip (100% raw original SPLASH_TIPS copy — NO prefix!)
    if (!ui.splashTipText.empty()) {
      D2D1_RECT_F tipR = makeRect(barL, trackY + 26.0f, barR, trackY + 72.0f);
      drawText(ui.splashTipText, makeRect(tipR.left, tipR.top + 1.0f, tipR.right, tipR.bottom + 1.0f),
               fmtSmall_.Get(), D2D1::ColorF(0, 0, 0, 0.85f * masterAlpha), DWRITE_TEXT_ALIGNMENT_CENTER);
      drawText(ui.splashTipText, tipR,
               fmtSmall_.Get(), colorFromHex(0xf5e8d6, 0.80f * masterAlpha), DWRITE_TEXT_ALIGNMENT_CENTER);
    }
  }
}

void UiD2D::drawReconnectBanner(const ClientViewState& ui, float W) {
  if (ui.screen == ScreenMode::Battle && !ui.wsConnected) {
    // CR classic flashing red Wi-Fi disconnect indicator centered above battlefield!
    drawWifiDisconnectIcon(W * 0.5f, 118.0f, ui.timeSec);
    drawGlassPill(W * 0.5f, 162.0f, "网络连接断开，正在自动重连...",
                  colorFromHex(0xfef08a), D2D1::ColorF(0.45f, 0.10f, 0.08f, 0.92f), colorFromHex(0xf87171, 0.85f), 12.0f, 26.0f);
  } else if (ui.screen == ScreenMode::Battle && ui.opponentDisconnected) {
    std::string msg = "对手暂时掉线，保留战局倒计时 " + std::to_string(ui.opponentGraceSec) + "s";
    drawGlassPill(W * 0.5f, 82.0f, msg, colorFromHex(0xfde68a), D2D1::ColorF(0.20f, 0.14f, 0.04f, 0.90f), colorFromHex(0xf59e0b, 0.8f), 12.0f, 28.0f);
  }
}

void UiD2D::drawToast(const ClientViewState& ui, float W) {
  if (ui.toastTimer <= 0.0f || ui.toastText.empty()) return;
  float alpha = std::clamp(ui.toastTimer / 0.35f, 0.0f, 1.0f);
  drawGlassPill(
      W * 0.5f, 118.0f, ui.toastText,
      D2D1::ColorF(1, 1, 1, alpha),
      D2D1::ColorF(0.06f, 0.08f, 0.14f, 0.94f * alpha),
      colorFromHex(0x5ac8fa, 0.85f * alpha),
      13.0f, 34.0f);
}

void UiD2D::render(
    const ClientViewState& ui,
    const ProjectedUiState& projected,
    const GameStateSnapshot* snap,
    const Renderer3D& renderer,
    float width,
    float height) {
  if (!dc_ || !targetBitmap_) return;

  dc_->BeginDraw();
  dc_->SetTransform(D2D1::Matrix3x2F::Identity());

  if (ui.screen == ScreenMode::Splash) {
    if (ui.splashStage == SplashStage::Exiting) {
      renderQuadScreens(ui, projected, snap, width, height);
      lastQuadLayout_ = {};
    }
    drawSplashOverlay(ui, width, height);
    if (ui.toastTimer > 0.0f && !ui.toastText.empty()) {
      drawToast(ui, width);
    }
    dc_->EndDraw();
    return;
  }

  if (snap && (ui.screen == ScreenMode::Battle || ui.screen == ScreenMode::Result ||
               ui.screen == ScreenMode::Sandbox || ui.screen == ScreenMode::Replay)) {
    drawWorldHud(ui, *snap, renderer);
  }

  renderQuadScreens(ui, projected, snap, width, height);

  if (snap && ui.screen == ScreenMode::Battle) {
    // 3D -> Top-Right / Top-Left Dock Flying Crown VFX
    for (const auto& fc : ui.flyingCrowns) {
      float t = std::clamp(fc.progress, 0.0f, 1.0f);
      float u = 1.0f - std::pow(1.0f - t, 3.0f);
      float dstX = width - 48.0f;
      float dstY = fc.forMine ? 100.0f : 44.0f;
      float cx = fc.startX + (dstX - fc.startX) * u;
      float cy = fc.startY + (dstY - fc.startY) * u - std::sin(t * kPi) * 58.0f;
      float sz = 28.0f + 16.0f * std::sin(t * kPi);
      drawVectorCrown(cx, cy, sz, true, 0.25f, fc.forMine);
    }
  }

  if (ui.screen == ScreenMode::Battle || ui.screen == ScreenMode::Replay ||
      ui.screen == ScreenMode::Sandbox || (ui.screen == ScreenMode::Result && snap)) {
    drawOuterPhoneRim(width, height);
  }

  drawReconnectBanner(ui, width);

  dc_->EndDraw();
}

}  // namespace qr
