#include "ui_d2d.hpp"

#include <d3d11.h>

#include <algorithm>
#include <cmath>
#include <cstdio>

#include "assets.hpp"

using Microsoft::WRL::ComPtr;

namespace qr {
namespace {

constexpr float kPi = 3.14159265359f;
constexpr float kTwoPi = 6.28318530718f;

D2D1_RECT_F makeRect(float l, float t, float r, float b) {
  return D2D1::RectF(l, t, r, b);
}

bool containsPoint(const D2D1_RECT_F& r, float x, float y) {
  return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
}

uint32_t rarityHex(CardRarity r) {
  switch (r) {
    case CardRarity::Common: return 0x94a3b8;
    case CardRarity::Rare: return 0x38bdf8;
    case CardRarity::Epic: return 0xc084fc;
    case CardRarity::Legendary: return 0xfacc15;
  }
  return 0x94a3b8;
}

std::string formatTimer(float seconds) {
  int sec = std::max(0, static_cast<int>(std::ceil(seconds)));
  char buf[16];
  std::snprintf(buf, sizeof(buf), "%02d:%02d", sec / 60, sec % 60);
  return buf;
}

std::string formatNumberCommas(int value) {
  std::string raw = std::to_string(std::max(0, value));
  std::string out;
  int n = static_cast<int>(raw.size());
  for (int i = 0; i < n; ++i) {
    if (i > 0 && (n - i) % 3 == 0) out.push_back(',');
    out.push_back(raw[static_cast<size_t>(i)]);
  }
  return out;
}

const char* difficultyShortLabel(const std::string& diff) {
  if (diff == "easy") return "简单";
  if (diff == "hard") return "困难";
  return "普通";
}

float calcAvgCost(const std::vector<std::string>& deck) {
  if (deck.empty()) return 0.0f;
  float sum = 0.0f;
  int cnt = 0;
  for (const auto& id : deck) {
    if (const auto* c = findCard(id)) {
      sum += static_cast<float>(c->cost);
      ++cnt;
    }
  }
  return cnt > 0 ? sum / static_cast<float>(cnt) : 0.0f;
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
  hasSplashArt_ = loadImageBitmap(assetsDir / "art" / "loading-splash.jpg", "loading_splash", {}, false);
  hasArenaBannerArt_ = loadImageBitmap(assetsDir / "art" / "arena-campus.png", "arena_campus", {}, false);
  queueAllArt(assetsDir);
  if (!deferCardArt) {
    stepProgressiveArtLoad(64);
  }
  return true;
}

void UiD2D::shutdown() {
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

void UiD2D::addHit(const D2D1_RECT_F& r, UiAction action, std::string param, int index) {
  hitRects_.push_back({r, action, std::move(param), index});
}

HitRect UiD2D::hitTest(float x, float y) const {
  for (auto it = hitRects_.rbegin(); it != hitRects_.rend(); ++it) {
    if (containsPoint(it->rect, x, y)) return *it;
  }
  return {};
}

bool UiD2D::isPointOverBattleHud(float x, float y, float /*width*/, float height) const {
  if (y < 60.0f) return true;
  if (y > height - 164.0f) return true;
  (void)x;
  return false;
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

void UiD2D::drawElixirDropBadge(float cx, float cy, float size, const std::string& label, bool active) {
  if (!d2dFactory_ || !dc_) return;
  float r = size * 0.44f;
  float tipY = cy - size * 0.64f;
  float botY = cy + size * 0.46f;
  float sideX = r * 1.08f;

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
      dc_->SetTransform(D2D1::Matrix3x2F::Translation(0.0f, 1.8f));
      brush_->SetColor(D2D1::ColorF(0.02f, 0.02f, 0.05f, 0.62f));
      dc_->FillGeometry(geo.Get(), brush_.Get());
      dc_->SetTransform(D2D1::Matrix3x2F::Identity());

      // Rich vertical glossy elixir gradient (magenta-purple when active, slate-charcoal when unaffordable)
      D2D1_GRADIENT_STOP stops[3] = {
          {0.00f, active ? colorFromHex(0xf5a3ff) : colorFromHex(0x64748b)},
          {0.42f, active ? colorFromHex(0xd946ef) : colorFromHex(0x334155)},
          {1.00f, active ? colorFromHex(0x7e22ce) : colorFromHex(0x1e293b)},
      };
      ComPtr<ID2D1GradientStopCollection> gsc;
      ComPtr<ID2D1LinearGradientBrush> lg;
      if (SUCCEEDED(dc_->CreateGradientStopCollection(stops, 3, &gsc)) &&
          SUCCEEDED(dc_->CreateLinearGradientBrush(
              D2D1::LinearGradientBrushProperties(D2D1::Point2F(cx, tipY), D2D1::Point2F(cx, botY)),
              gsc.Get(), &lg))) {
        dc_->FillGeometry(geo.Get(), lg.Get());
      } else {
        brush_->SetColor(active ? colorFromHex(0xc026d3) : colorFromHex(0x334155));
        dc_->FillGeometry(geo.Get(), brush_.Get());
      }

      // Crisp dark outer outline + inner glossy crescent highlight
      brush_->SetColor(active ? colorFromHex(0x3b0764, 0.92f) : colorFromHex(0x0f172a, 0.92f));
      dc_->DrawGeometry(geo.Get(), brush_.Get(), 1.5f);

      brush_->SetColor(D2D1::ColorF(1.0f, 1.0f, 1.0f, active ? 0.50f : 0.22f));
      dc_->FillEllipse(D2D1::Ellipse(D2D1::Point2F(cx - r * 0.28f, cy - r * 0.14f), r * 0.20f, r * 0.34f), brush_.Get());
    }
  }

  if (!label.empty()) {
    D2D1_RECT_F tr = makeRect(cx - size * 0.65f, cy - size * 0.22f, cx + size * 0.65f, cy + size * 0.56f);
    drawTextShadowed(label, tr, fmtDisplayCost_.Get(),
                     active ? D2D1::ColorF(1, 1, 1, 1) : colorFromHex(0xcbd5e1),
                     D2D1::ColorF(0.05f, 0.02f, 0.12f, 0.90f), DWRITE_TEXT_ALIGNMENT_CENTER, 1.2f);
  }
}

void UiD2D::drawElixirOrb(float cx, float cy, float radius, const std::string& label, bool infinite) {
  if (!dc_) return;
  D2D1_POINT_2F center = D2D1::Point2F(cx, cy);

  // Soft purple/gold outer halo
  {
    D2D1_GRADIENT_STOP hStops[2] = {
        {0.0f, infinite ? colorFromHex(0xfacc15, 0.42f) : colorFromHex(0xd946ef, 0.44f)},
        {1.0f, D2D1::ColorF(0, 0, 0, 0)},
    };
    ComPtr<ID2D1GradientStopCollection> hgsc;
    ComPtr<ID2D1RadialGradientBrush> hRad;
    if (SUCCEEDED(dc_->CreateGradientStopCollection(hStops, 2, &hgsc)) &&
        SUCCEEDED(dc_->CreateRadialGradientBrush(
            D2D1::RadialGradientBrushProperties(center, D2D1::Point2F(0, 0), radius * 1.48f, radius * 1.48f),
            hgsc.Get(), &hRad))) {
      dc_->FillEllipse(D2D1::Ellipse(center, radius * 1.48f, radius * 1.48f), hRad.Get());
    }
  }

  // Glossy 3D sphere gradient
  {
    D2D1_GRADIENT_STOP sStops[3] = {
        {0.00f, infinite ? colorFromHex(0xfef08a) : colorFromHex(0xf5d0fe)},
        {0.46f, infinite ? colorFromHex(0xf59e0b) : colorFromHex(0xc026d3)},
        {1.00f, infinite ? colorFromHex(0x92400e) : colorFromHex(0x6b21a8)},
    };
    ComPtr<ID2D1GradientStopCollection> sgsc;
    ComPtr<ID2D1RadialGradientBrush> sRad;
    if (SUCCEEDED(dc_->CreateGradientStopCollection(sStops, 3, &sgsc)) &&
        SUCCEEDED(dc_->CreateRadialGradientBrush(
            D2D1::RadialGradientBrushProperties(center, D2D1::Point2F(-radius * 0.28f, -radius * 0.32f), radius, radius),
            sgsc.Get(), &sRad))) {
      dc_->FillEllipse(D2D1::Ellipse(center, radius, radius), sRad.Get());
    } else {
      brush_->SetColor(infinite ? colorFromHex(0xd97706) : colorFromHex(0xa21caf));
      dc_->FillEllipse(D2D1::Ellipse(center, radius, radius), brush_.Get());
    }
  }

  // Specular top-left highlight & crisp rim
  brush_->SetColor(D2D1::ColorF(1.0f, 1.0f, 1.0f, 0.42f));
  dc_->FillEllipse(D2D1::Ellipse(D2D1::Point2F(cx - radius * 0.24f, cy - radius * 0.36f), radius * 0.42f, radius * 0.22f), brush_.Get());
  brush_->SetColor(infinite ? colorFromHex(0xfef08a, 0.85f) : colorFromHex(0xf0abfc, 0.80f));
  dc_->DrawEllipse(D2D1::Ellipse(center, radius, radius), brush_.Get(), 1.6f);

  D2D1_RECT_F tr = makeRect(cx - radius, cy - radius, cx + radius, cy + radius);
  drawTextShadowed(label, tr, fmtDisplayNum_.Get(), D2D1::ColorF(1, 1, 1, 1),
                   D2D1::ColorF(0.15f, 0.02f, 0.25f, 0.88f), DWRITE_TEXT_ALIGNMENT_CENTER, 1.5f);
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
    dc_->SetTransform(D2D1::Matrix3x2F::Rotation(-12.0f, D2D1::Point2F(cx - s * 0.25f, cy)));
    fillRoundRect(makeRect(cx - s * 0.68f, cy - s * 0.78f, cx + s * 0.34f, cy + s * 0.72f), 3.0f,
                  colorFromHex(0x6d28d9), colorFromHex(0xc4b5fd), 1.1f);
    dc_->SetTransform(D2D1::Matrix3x2F::Rotation(8.0f, D2D1::Point2F(cx + s * 0.15f, cy)));
    fillRoundRect(makeRect(cx - s * 0.36f, cy - s * 0.80f, cx + s * 0.68f, cy + s * 0.76f), 3.0f,
                  colorFromHex(0x9333ea), colorFromHex(0xe9d5ff), 1.2f);
    dc_->SetTransform(D2D1::Matrix3x2F::Identity());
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
    bool showNumber) {
  float ratio = std::clamp(hp / std::max(1.0f, maxHp), 0.0f, 1.0f);
  float trailRatio = std::clamp(std::max(ratio, trailHp / std::max(1.0f, maxHp)), 0.0f, 1.0f);
  float x = cx - w * 0.5f;
  float rad = showNumber ? 4.5f : 2.2f;

  // Crisp Clash Royale dark outer shell & shadow
  fillRoundRect(
      makeRect(x - 2.0f, y - 1.5f, x + w + 2.0f, y + h + 2.5f),
      rad + 1.5f,
      D2D1::ColorF(0.03f, 0.04f, 0.07f, 0.94f),
      D2D1::ColorF(1, 1, 1, showNumber ? 0.18f : 0.10f), 0.8f);
  fillRoundRect(makeRect(x, y, x + w, y + h), rad, D2D1::ColorF(0.08f, 0.10f, 0.14f, 0.96f));

  if (trailRatio > ratio) {
    fillRoundRect(makeRect(x, y, x + w * trailRatio, y + h), rad, D2D1::ColorF(1.0f, 0.95f, 0.84f, 0.92f));
  }
  if (ratio > 0.0f) {
    float fillW = std::max(3.0f, w * ratio);
    D2D1_RECT_F fillR = makeRect(x, y, x + fillW, y + h);
    D2D1_GRADIENT_STOP stops[3] = {
        {0.00f, isMine ? colorFromHex(0x60a5fa) : colorFromHex(0xf87171)},
        {0.48f, isMine ? colorFromHex(0x2563eb) : colorFromHex(0xef4444)},
        {1.00f, isMine ? colorFromHex(0x1d4ed8) : colorFromHex(0xb91c1c)},
    };
    ComPtr<ID2D1GradientStopCollection> gsc;
    ComPtr<ID2D1LinearGradientBrush> lg;
    if (SUCCEEDED(dc_->CreateGradientStopCollection(stops, 3, &gsc)) &&
        SUCCEEDED(dc_->CreateLinearGradientBrush(
            D2D1::LinearGradientBrushProperties(D2D1::Point2F(x, y), D2D1::Point2F(x, y + h)),
            gsc.Get(), &lg))) {
      dc_->FillRoundedRectangle(D2D1::RoundedRect(fillR, rad, rad), lg.Get());
    } else {
      fillRoundRect(fillR, rad, isMine ? colorFromHex(0x2563eb) : colorFromHex(0xef4444));
    }
    // Glossy upper specular band (1:1 stageA_battle_cr.png)
    fillRoundRect(makeRect(x + 1.5f, y + 1.0f, x + std::max(2.0f, fillW - 1.5f), y + std::max(2.0f, h * 0.42f)),
                  rad * 0.55f, D2D1::ColorF(1, 1, 1, 0.28f));
  }
  if (showNumber) {
    std::string num = std::to_string(std::max(0, static_cast<int>(std::lround(hp))));
    drawTextShadowed(num, makeRect(x, y - 1.5f, x + w, y + h + 1.0f),
                     fmtDisplayHp_.Get(), D2D1::ColorF(1, 1, 1, 1),
                     D2D1::ColorF(0.02f, 0.03f, 0.06f, 0.92f), DWRITE_TEXT_ALIGNMENT_CENTER, 1.1f);
  }
}

void UiD2D::drawDeployClock(float cx, float cy, float radius, float progressRemaining) {
  float frac = std::clamp(progressRemaining, 0.0f, 1.0f);
  if (frac <= 0.01f || !d2dFactory_) return;

  // Dark translucent clock face + white rim
  brush_->SetColor(D2D1::ColorF(0.05f, 0.07f, 0.12f, 0.82f));
  dc_->FillEllipse(D2D1::Ellipse(D2D1::Point2F(cx, cy), radius + 1.5f, radius + 1.5f), brush_.Get());

  // Pie wedge showing remaining deploy countdown (sweeping clockwise from 12 o'clock)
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
      brush_->SetColor(colorFromHex(0x38bdf8, 0.92f));
      dc_->FillGeometry(geo.Get(), brush_.Get());
    }
  }

  brush_->SetColor(D2D1::ColorF(1, 1, 1, 0.85f));
  dc_->DrawEllipse(D2D1::Ellipse(D2D1::Point2F(cx, cy), radius + 1.0f, radius + 1.0f), brush_.Get(), 1.5f);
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

void UiD2D::drawWorldHud(const UiViewState& ui, const GameStateSnapshot& snap, const Renderer3D& renderer) {
  // 1. Towers HP & King Zzz
  for (const auto& t : snap.towers) {
    if (t.destroyed) continue;
    bool isMine = (t.owner == snap.mySide);
    float elev = (t.role == "king" ? 3.62f : 3.55f) * TOWER_VISUAL_SCALE + 0.14f;
    auto pt = renderer.worldToScreen(t.x, t.y, elev);
    if (!pt.visible) continue;

    float trail = renderer.getTowerTrailHp(t.id, t.hp);
    float barW = t.role == "king" ? 66.0f : 56.0f;
    drawHpBar(pt.x, pt.y - 7.0f, barW, 14.5f, t.hp, trail, t.maxHp, isMine, true);

    if (t.role == "king" && !t.awake) {
      float zY = pt.y - 10.0f + std::sin(ui.timeSec * 3.0f) * 2.0f;
      drawGlassPill(pt.x + barW * 0.5f + 12.0f, zY, "Zzz", D2D1::ColorF(1, 1, 1, 0.96f),
                    D2D1::ColorF(0.05f, 0.06f, 0.10f, 0.92f), D2D1::ColorF(1, 1, 1, 0.24f), 9.5f, 15.0f);
    }
  }

  // 2. Units HP, CR 1-Second Deploy Clock & Slow status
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
    float trail = renderer.getUnitTrailHp(u.id, u.hp);
    drawHpBar(pt.x, pt.y, 34.0f, 5.5f, u.hp, trail, u.maxHp, isMine, false);

    if (u.deployTimer > 0.01f) {
      drawDeployClock(pt.x, pt.y - 14.0f, 9.5f, u.deployTimer / std::max(0.1f, u.maxDeployTime));
    }

    if (u.slowTimer > 0.0f) {
      drawGlassPill(pt.x, pt.y + 15.0f, "减速", colorFromHex(0xa5f3fc), D2D1::ColorF(0.05f, 0.09f, 0.13f, 0.75f), colorFromHex(0x5ac8fa, 0.45f), 9.5f, 15.0f);
    }
  }

  // 3. Traps pills
  for (const auto& tr : snap.traps) {
    auto pt = renderer.worldToScreen(tr.x, tr.y, 0.25f);
    if (!pt.visible) continue;
    std::string label = tr.revealed ? "已显形地刺" : ("隐形地刺 · " + std::to_string(tr.charges));
    drawGlassPill(
        pt.x, pt.y + 16.0f, label,
        tr.revealed ? colorFromHex(0xfda4af) : colorFromHex(0xbae6fd),
        D2D1::ColorF(0.05f, 0.06f, 0.09f, 0.72f),
        tr.revealed ? colorFromHex(0xff6961, 0.45f) : colorFromHex(0x5ac8fa, 0.40f),
        9.5f, 16.0f);
  }

  // 4. Deploy preview dot & label (with 1:1 overlap validation!)
  if (ui.screen == ScreenMode::Battle && ui.preview.active && !ui.preview.cardId.empty()) {
    if (const CardDef* card = findCard(ui.preview.cardId)) {
      auto chk = isValidDeployPosition(
          snap.mySide, ui.preview.worldX, ui.preview.worldY, *card, snap.towers, &snap.units, &snap.traps);
      auto pt = renderer.worldToScreen(ui.preview.worldX, ui.preview.worldY, 0.14f);
      if (pt.visible) {
        D2D1_COLOR_F pinCol = chk.ok ? colorFromHex(0x5ac8fa) : colorFromHex(0xff453a);
        brush_->SetColor(D2D1::ColorF(0.05f, 0.06f, 0.08f, 0.85f));
        dc_->FillEllipse(D2D1::Ellipse(D2D1::Point2F(pt.x, pt.y), 8.0f, 8.0f), brush_.Get());
        brush_->SetColor(pinCol);
        dc_->FillEllipse(D2D1::Ellipse(D2D1::Point2F(pt.x, pt.y), 6.0f, 6.0f), brush_.Get());
        std::string msg = chk.ok ? (std::string("落点 · ") + card->name) : (chk.reason.empty() ? "不可部署" : chk.reason);
        drawGlassPill(pt.x, pt.y - 22.0f, msg, chk.ok ? D2D1::ColorF(1, 1, 1, 1) : colorFromHex(0xfecaca),
                      D2D1::ColorF(0.06f, 0.07f, 0.10f, 0.84f), pinCol, 11.0f, 20.0f);
      }
    }
  }

  // 5. Floating Callouts
  for (const auto& v : snap.vfx) {
    if (v.kind != "callout" || v.text.empty()) continue;
    auto pt = renderer.worldToScreen(v.x, v.y, 1.95f);
    if (!pt.visible) continue;
    float prog = 1.0f - std::clamp(v.ttl / std::max(0.05f, v.maxTtl), 0.0f, 1.0f);
    float alpha = std::clamp(1.0f - std::max(0.0f, prog - 0.55f) / 0.45f, 0.0f, 1.0f);
    uint32_t hex = parseHexColor(v.color, 0xfef08a);
    drawGlassPill(
        pt.x, pt.y - prog * 28.0f, v.text,
        colorFromHex(hex, alpha),
        D2D1::ColorF(0.06f, 0.06f, 0.09f, 0.82f * alpha),
        colorFromHex(hex, 0.55f * alpha),
        11.5f, 22.0f);
  }
}

void UiD2D::drawBattleChrome(const UiViewState& ui, const GameStateSnapshot& snap, float W, float H) {
  auto drawRoundedArt = [&](ID2D1Bitmap1* bmp, const D2D1_RECT_F& dst, float radius, float opacity) {
    if (!bmp || !d2dFactory_) return;
    ComPtr<ID2D1RoundedRectangleGeometry> rrGeo;
    if (SUCCEEDED(d2dFactory_->CreateRoundedRectangleGeometry(D2D1::RoundedRect(dst, radius, radius), &rrGeo))) {
      dc_->PushLayer(
          D2D1::LayerParameters1(dst, rrGeo.Get(), D2D1_ANTIALIAS_MODE_PER_PRIMITIVE),
          nullptr);
      dc_->DrawBitmap(bmp, dst, opacity, D2D1_INTERPOLATION_MODE_HIGH_QUALITY_CUBIC);
      dc_->PopLayer();
    } else {
      dc_->DrawBitmap(bmp, dst, opacity, D2D1_INTERPOLATION_MODE_HIGH_QUALITY_CUBIC);
    }
  };

  // --- OVERTIME GOLDEN PULSING BORDER ---
  if (snap.phase == "overtime") {
    float pulse = 0.45f + 0.45f * std::sin(ui.timeSec * 5.0f);
    brush_->SetColor(colorFromHex(0xfacc15, pulse));
    dc_->DrawRoundedRectangle(D2D1::RoundedRect(makeRect(4.0f, 4.0f, W - 4.0f, H - 4.0f), 16.0f, 16.0f), brush_.Get(), 5.0f);
    brush_->SetColor(colorFromHex(0xf59e0b, pulse * 0.40f));
    dc_->DrawRoundedRectangle(D2D1::RoundedRect(makeRect(9.0f, 9.0f, W - 9.0f, H - 9.0f), 14.0f, 14.0f), brush_.Get(), 2.5f);
  }

  // --- FLOATING FROSTED TOP CAPSULE (1:1 stageA_battle_cr.png) ---
  float topL = 12.0f;
  float topT = 10.0f;
  float topH = 48.0f;
  float topR = W - 12.0f;
  float topCy = topT + topH * 0.5f;

  // Soft drop shadow behind top pill
  fillRoundRect(makeRect(topL, topT + 3.0f, topR, topT + topH + 3.0f), 24.0f, D2D1::ColorF(0.01f, 0.02f, 0.05f, 0.44f));
  fillRoundRect(makeRect(topL, topT, topR, topT + topH), 24.0f,
                D2D1::ColorF(0.08f, 0.12f, 0.20f, 0.80f),
                snap.phase == "overtime" ? colorFromHex(0xfacc15, 0.72f) : D2D1::ColorF(1, 1, 1, 0.20f), 1.2f);
  // Subtle upper inner sheen
  brush_->SetColor(D2D1::ColorF(1, 1, 1, 0.10f));
  dc_->DrawLine(D2D1::Point2F(topL + 22.0f, topT + 1.5f), D2D1::Point2F(topR - 22.0f, topT + 1.5f), brush_.Get(), 1.0f);

  // Left circular translucent buttons: [🔊] [∞ (bot only)] [✕]
  float btnD = 34.0f;
  float btnGap = 7.0f;
  float bx = topL + 8.0f;

  // 1. Mute circle button
  D2D1_RECT_F muteR = makeRect(bx, topCy - btnD * 0.5f, bx + btnD, topCy + btnD * 0.5f);
  fillRoundRect(muteR, btnD * 0.5f,
                ui.muted ? colorFromHex(0x475569, 0.78f) : D2D1::ColorF(1, 1, 1, 0.10f),
                D2D1::ColorF(1, 1, 1, 0.22f), 1.0f);
  drawSpeakerIcon(bx + btnD * 0.5f, topCy, 16.0f, ui.muted, D2D1::ColorF(1, 1, 1, 0.94f));
  addHit(muteR, UiAction::ToggleMute);
  bx += btnD + btnGap;

  // 2. Infinite Elixir circle button (Bot matches only)
  if (ui.matchMode == "bot") {
    bool inf = snap.infiniteElixir;
    D2D1_RECT_F infR = makeRect(bx, topCy - btnD * 0.5f, bx + btnD, topCy + btnD * 0.5f);
    fillRoundRect(infR, btnD * 0.5f,
                  inf ? colorFromHex(0x7c3aed, 0.92f) : D2D1::ColorF(1, 1, 1, 0.10f),
                  inf ? colorFromHex(0xd8b4fe, 0.90f) : D2D1::ColorF(1, 1, 1, 0.22f), inf ? 1.5f : 1.0f);
    drawText("∞", infR, fmtHeading_.Get(), D2D1::ColorF(1, 1, 1, 0.96f), DWRITE_TEXT_ALIGNMENT_CENTER);
    addHit(infR, UiAction::ToggleInfiniteBattle);
    bx += btnD + btnGap;
  }

  // 3. Exit circle button (crisp vector X)
  D2D1_RECT_F leaveR = makeRect(bx, topCy - btnD * 0.5f, bx + btnD, topCy + btnD * 0.5f);
  fillRoundRect(leaveR, btnD * 0.5f, D2D1::ColorF(1, 1, 1, 0.10f), D2D1::ColorF(1, 1, 1, 0.22f), 1.0f);
  {
    float lx = bx + btnD * 0.5f;
    float arm = 5.5f;
    brush_->SetColor(D2D1::ColorF(1, 1, 1, 0.92f));
    dc_->DrawLine(D2D1::Point2F(lx - arm, topCy - arm), D2D1::Point2F(lx + arm, topCy + arm), brush_.Get(), 1.8f);
    dc_->DrawLine(D2D1::Point2F(lx + arm, topCy - arm), D2D1::Point2F(lx - arm, topCy + arm), brush_.Get(), 1.8f);
  }
  addHit(leaveR, UiAction::LeaveMatch);
  float leftEnd = leaveR.right + 8.0f;

  // Right: Arena Label / Phase Tag + ZCOOL KuaiLe Timer ("02:58")
  float timerW = 62.0f;
  D2D1_RECT_F timerR = makeRect(topR - 14.0f - timerW, topT + 6.0f, topR - 12.0f, topT + topH - 6.0f);
  D2D1_COLOR_F timerCol = (snap.timeRemaining <= 10.0f && snap.phase != "ended")
                              ? colorFromHex(0xfca5a5)
                              : D2D1::ColorF(1, 1, 1, 1);
  drawTextShadowed(formatTimer(snap.timeRemaining), timerR, fmtDisplayNum_.Get(), timerCol,
                   D2D1::ColorF(0.02f, 0.03f, 0.08f, 0.85f), DWRITE_TEXT_ALIGNMENT_TRAILING, 1.4f);

  float rightStart = timerR.left - 6.0f;
  bool compactTop = (W < 455.0f);
  if (snap.phase == "overtime") {
    float tagW = compactTop ? 48.0f : 62.0f;
    D2D1_RECT_F tagR = makeRect(timerR.left - tagW - 6.0f, topCy - 11.0f, timerR.left - 6.0f, topCy + 11.0f);
    fillRoundRect(tagR, 11.0f, colorFromHex(0xb45309, 0.88f), colorFromHex(0xfde047, 0.85f), 1.1f);
    drawText(compactTop ? "⚡加时" : "⚡ 加时赛", tagR, fmtTiny_.Get(), colorFromHex(0xfef08a), DWRITE_TEXT_ALIGNMENT_CENTER);
    rightStart = tagR.left - 6.0f;
  } else if (snap.doubleElixir) {
    float tagW = compactTop ? 46.0f : 56.0f;
    D2D1_RECT_F tagR = makeRect(timerR.left - tagW - 6.0f, topCy - 11.0f, timerR.left - 6.0f, topCy + 11.0f);
    fillRoundRect(tagR, 11.0f, colorFromHex(0x7e22ce, 0.86f), colorFromHex(0xe879f9, 0.85f), 1.1f);
    drawText(compactTop ? "2×圣水" : "2× 双倍", tagR, fmtTiny_.Get(), colorFromHex(0xfef08a), DWRITE_TEXT_ALIGNMENT_CENTER);
    rightStart = tagR.left - 6.0f;
  } else if (!compactTop) {
    float lblW = 78.0f;
    D2D1_RECT_F lblR = makeRect(timerR.left - lblW - 4.0f, topCy - 10.0f, timerR.left - 4.0f, topCy + 10.0f);
    drawText("摩登都市校园", lblR, fmtSmall_.Get(), colorFromHex(0xcbd5e1, 0.82f), DWRITE_TEXT_ALIGNMENT_TRAILING);
    rightStart = lblR.left - 6.0f;
  }

  // Center Dark Crown Score Capsule: ● myCrowns : enemyCrowns ●
  int myCrowns = snap.crowns[snap.mySide == 0 ? 0 : 1];
  int enemyCrowns = snap.crowns[snap.mySide == 0 ? 1 : 0];
  float crCapW = std::min(104.0f, std::max(78.0f, rightStart - leftEnd - 8.0f));
  float crCapH = 30.0f;
  float midCx = (leftEnd + rightStart) * 0.5f;
  D2D1_RECT_F capR = makeRect(midCx - crCapW * 0.5f, topCy - crCapH * 0.5f, midCx + crCapW * 0.5f, topCy + crCapH * 0.5f);
  fillRoundRect(capR, 15.0f, D2D1::ColorF(0.05f, 0.08f, 0.15f, 0.80f),
                (ui.myCrownBounce > 0.05f || ui.enemyCrownBounce > 0.05f) ? colorFromHex(0xfacc15, 0.90f)
                                                                          : D2D1::ColorF(1, 1, 1, 0.14f),
                1.1f);

  // Blue dot + Blue crown count
  float blueDotX = capR.left + 13.0f;
  float redDotX = capR.right - 13.0f;
  brush_->SetColor(colorFromHex(0x3b82f6));
  dc_->FillEllipse(D2D1::Ellipse(D2D1::Point2F(blueDotX, topCy), 4.2f, 4.2f), brush_.Get());
  brush_->SetColor(colorFromHex(0xef4444));
  dc_->FillEllipse(D2D1::Ellipse(D2D1::Point2F(redDotX, topCy), 4.2f, 4.2f), brush_.Get());

  float myScale = 1.0f + ui.myCrownBounce * 0.30f;
  float myNumX = midCx - 16.0f;
  dc_->SetTransform(D2D1::Matrix3x2F::Scale(myScale, myScale, D2D1::Point2F(myNumX, topCy)));
  drawTextShadowed(std::to_string(myCrowns), makeRect(myNumX - 16.0f, topCy - 14.0f, myNumX + 16.0f, topCy + 14.0f),
                   fmtDisplayNum_.Get(), colorFromHex(0x60a5fa), D2D1::ColorF(0.03f, 0.06f, 0.14f, 0.90f),
                   DWRITE_TEXT_ALIGNMENT_CENTER, 1.2f);
  dc_->SetTransform(D2D1::Matrix3x2F::Identity());

  drawText(":", makeRect(midCx - 8.0f, topCy - 13.0f, midCx + 8.0f, topCy + 13.0f),
           fmtHeading_.Get(), colorFromHex(0x94a3b8), DWRITE_TEXT_ALIGNMENT_CENTER);

  float enScale = 1.0f + ui.enemyCrownBounce * 0.30f;
  float enNumX = midCx + 16.0f;
  dc_->SetTransform(D2D1::Matrix3x2F::Scale(enScale, enScale, D2D1::Point2F(enNumX, topCy)));
  drawTextShadowed(std::to_string(enemyCrowns), makeRect(enNumX - 16.0f, topCy - 14.0f, enNumX + 16.0f, topCy + 14.0f),
                   fmtDisplayNum_.Get(), colorFromHex(0xf87171), D2D1::ColorF(0.14f, 0.03f, 0.03f, 0.90f),
                   DWRITE_TEXT_ALIGNMENT_CENTER, 1.2f);
  dc_->SetTransform(D2D1::Matrix3x2F::Identity());

  // --- LAST 10 SECONDS CENTER BIG COUNTDOWN (10..1) ---
  if (ui.screen == ScreenMode::Battle && snap.phase != "ended" && snap.timeRemaining > 0.0f && snap.timeRemaining <= 10.0f) {
    int sec = std::clamp(static_cast<int>(std::ceil(snap.timeRemaining)), 1, 10);
    float pop = 1.0f + ui.countdownPop * 0.28f;
    float alpha = 0.78f + ui.countdownPop * 0.22f;
    dc_->SetTransform(D2D1::Matrix3x2F::Scale(pop, pop, D2D1::Point2F(W * 0.5f, H * 0.36f)));
    D2D1_RECT_F cdR = makeRect(W * 0.5f - 90.0f, H * 0.36f - 48.0f, W * 0.5f + 90.0f, H * 0.36f + 48.0f);
    drawText(std::to_string(sec), makeRect(cdR.left + 3, cdR.top + 4, cdR.right + 3, cdR.bottom + 4),
             fmtGiantCountdown_.Get(), D2D1::ColorF(0, 0, 0, 0.65f * alpha), DWRITE_TEXT_ALIGNMENT_CENTER);
    D2D1_COLOR_F cdCol = (sec <= 3) ? colorFromHex(0xff453a, alpha) : colorFromHex(0xfacc15, alpha);
    drawText(std::to_string(sec), cdR, fmtGiantCountdown_.Get(), cdCol, DWRITE_TEXT_ALIGNMENT_CENTER);
    dc_->SetTransform(D2D1::Matrix3x2F::Identity());
  }

  // --- FLYING CROWNS FROM DESTROYED TOWERS TO SCOREBOARD ---
  for (const auto& fc : ui.flyingCrowns) {
    float t = std::clamp(fc.progress, 0.0f, 1.0f);
    float ease = 1.0f - (1.0f - t) * (1.0f - t) * (1.0f - t);
    float dstX = fc.forMine ? myNumX : enNumX;
    float dstY = topCy;
    float midX = (fc.startX + dstX) * 0.5f + (fc.forMine ? -34.0f : 34.0f);
    float midY = std::min(fc.startY, dstY) - 70.0f;
    float inv = 1.0f - ease;
    float px = inv * inv * fc.startX + 2.0f * inv * ease * midX + ease * ease * dstX;
    float py = inv * inv * fc.startY + 2.0f * inv * ease * midY + ease * ease * dstY;
    float sc = 1.35f - ease * 0.50f;

    dc_->SetTransform(D2D1::Matrix3x2F::Scale(sc, sc, D2D1::Point2F(px, py)));
    D2D1_RECT_F crBox = makeRect(px - 24.0f, py - 21.0f, px + 24.0f, py + 21.0f);
    fillRoundRect(crBox, 12.0f, fc.forMine ? colorFromHex(0x1d4ed8, 0.92f) : colorFromHex(0xb91c1c, 0.92f),
                  colorFromHex(0xfacc15, 0.95f), 2.0f);
    drawText("👑", crBox, fmtBigNum_.Get(), colorFromHex(0xfef08a), DWRITE_TEXT_ALIGNMENT_CENTER);
    dc_->SetTransform(D2D1::Matrix3x2F::Identity());
  }

  // --- FLOATING DARK GLASS BOTTOM DOCK (1:1 stageA_battle_cr.png) ---
  float dockW = std::min(W - 20.0f, 520.0f);
  float dockH = 152.0f;
  float dockL = (W - dockW) * 0.5f;
  float dockR = dockL + dockW;
  float dockT = H - dockH - 10.0f;
  float dockB = dockT + dockH;

  // Dark gradient backing behind dock so bottom terrain blends cleanly into HUD
  {
    D2D1_GRADIENT_STOP bkStops[2] = {
        {0.0f, D2D1::ColorF(0.03f, 0.04f, 0.08f, 0.0f)},
        {1.0f, D2D1::ColorF(0.03f, 0.04f, 0.08f, 0.88f)},
    };
    ComPtr<ID2D1GradientStopCollection> bkgsc;
    ComPtr<ID2D1LinearGradientBrush> bkBrush;
    if (SUCCEEDED(dc_->CreateGradientStopCollection(bkStops, 2, &bkgsc)) &&
        SUCCEEDED(dc_->CreateLinearGradientBrush(
            D2D1::LinearGradientBrushProperties(D2D1::Point2F(0, dockT - 26.0f), D2D1::Point2F(0, H)),
            bkgsc.Get(), &bkBrush))) {
      dc_->FillRectangle(makeRect(0, dockT - 26.0f, W, H), bkBrush.Get());
    }
  }

  fillRoundRect(makeRect(dockL, dockT, dockR, dockB), 18.0f,
                D2D1::ColorF(0.055f, 0.072f, 0.120f, 0.92f), D2D1::ColorF(1, 1, 1, 0.16f), 1.3f);

  // Top Row: [3D Purple Elixir Orb] + [10-Segment Glossy Bar] + [下一张 mini PNG 卡名 Pill]
  float row1Cy = dockT + 24.0f;
  float nextPillW = (dockW >= 440.0f) ? 148.0f : 122.0f;
  D2D1_RECT_F nextR = makeRect(dockR - 10.0f - nextPillW, row1Cy - 15.0f, dockR - 10.0f, row1Cy + 15.0f);
  fillRoundRect(nextR, 15.0f, D2D1::ColorF(0.085f, 0.105f, 0.170f, 0.94f), D2D1::ColorF(1, 1, 1, 0.14f), 1.0f);
  if (const CardDef* nc = findCard(snap.nextCard)) {
    drawText("下一张", makeRect(nextR.left + 8.0f, nextR.top, nextR.left + 44.0f, nextR.bottom),
             fmtTiny_.Get(), colorFromHex(0x94a3b8));
    D2D1_RECT_F nImg = makeRect(nextR.left + 45.0f, nextR.top + 4.0f, nextR.left + 67.0f, nextR.bottom - 4.0f);
    if (auto* bmp = getArt(snap.nextCard)) {
      drawRoundedArt(bmp, nImg, 6.0f, 0.96f);
    } else {
      fillRoundRect(nImg, 6.0f, colorFromHex(nc->accentHex, 0.72f));
    }
    fillRoundRect(nImg, 6.0f, D2D1::ColorF(0, 0, 0, 0), D2D1::ColorF(1, 1, 1, 0.22f), 0.9f);
    drawText(nc->name, makeRect(nImg.right + 6.0f, nextR.top, nextR.right - 6.0f, nextR.bottom),
             fmtSmall_.Get(), colorFromHex(0xf1f5f9));
  }

  // 10-Segment Glossy Purple Elixir Bar
  float elxL = dockL + 50.0f;
  float elxR = nextR.left - 10.0f;
  float elxH = 12.0f;
  float elxT = row1Cy - elxH * 0.5f;
  D2D1_RECT_F elxTrack = makeRect(elxL, elxT, elxR, elxT + elxH);
  fillRoundRect(elxTrack, 6.0f, D2D1::ColorF(0.09f, 0.11f, 0.18f, 0.96f), D2D1::ColorF(1, 1, 1, 0.12f), 1.0f);

  float ratio = snap.infiniteElixir ? 1.0f : std::clamp(snap.elixir / std::max(1.0f, snap.maxElixir), 0.0f, 1.0f);
  if (ratio > 0.004f) {
    float fw = std::max(8.0f, (elxR - elxL) * ratio);
    D2D1_RECT_F fillR = makeRect(elxL, elxT, std::min(elxR, elxL + fw), elxT + elxH);
    D2D1_GRADIENT_STOP eStops[3] = {
        {0.00f, snap.infiniteElixir ? colorFromHex(0xfef08a) : colorFromHex(0xf5a3ff)},
        {0.48f, snap.infiniteElixir ? colorFromHex(0xf59e0b) : (snap.doubleElixir ? colorFromHex(0xe879f9) : colorFromHex(0xc026d3))},
        {1.00f, snap.infiniteElixir ? colorFromHex(0xb45309) : colorFromHex(0x7e22ce)},
    };
    ComPtr<ID2D1GradientStopCollection> egsc;
    ComPtr<ID2D1LinearGradientBrush> elg;
    if (SUCCEEDED(dc_->CreateGradientStopCollection(eStops, 3, &egsc)) &&
        SUCCEEDED(dc_->CreateLinearGradientBrush(
            D2D1::LinearGradientBrushProperties(D2D1::Point2F(elxL, elxT), D2D1::Point2F(elxL, elxT + elxH)),
            egsc.Get(), &elg))) {
      dc_->FillRoundedRectangle(D2D1::RoundedRect(fillR, 6.0f, 6.0f), elg.Get());
    } else {
      fillRoundRect(fillR, 6.0f, colorFromHex(0xc026d3));
    }
    // Crisp white specular top shine
    fillRoundRect(makeRect(fillR.left + 2.0f, fillR.top + 1.2f, std::max(fillR.left + 4.0f, fillR.right - 2.0f), fillR.top + 4.2f),
                  2.0f, D2D1::ColorF(1, 1, 1, 0.34f));
  }
  brush_->SetColor(D2D1::ColorF(0.03f, 0.04f, 0.08f, 0.55f));
  for (int i = 1; i < 10; ++i) {
    float tx = elxL + (elxR - elxL) * (static_cast<float>(i) / 10.0f);
    dc_->DrawLine(D2D1::Point2F(tx, elxT + 1.0f), D2D1::Point2F(tx, elxT + elxH - 1.0f), brush_.Get(), 1.2f);
  }

  // Left 3D Glossy Purple Elixir Orb
  std::string elxStr = snap.infiniteElixir ? "∞" : std::to_string(static_cast<int>(std::floor(snap.elixir)));
  drawElixirOrb(dockL + 27.0f, row1Cy, 16.5f, elxStr, snap.infiniteElixir);

  // Bottom Row: 4 Polished Hand Cards with CR Pour Curtain + 3D Teardrop Cost Badge
  float cardsTop = dockT + 46.0f;
  float cardH = 98.0f;
  float gap = 8.0f;
  float startX = dockL + 10.0f;
  float cardW = (dockW - 20.0f - gap * 3.0f) / 4.0f;

  for (int i = 0; i < 4; ++i) {
    float cxL = startX + static_cast<float>(i) * (cardW + gap);
    bool selected = (ui.selectedSlot == i);
    float readyFlash = ui.cardReadyFlash[static_cast<size_t>(i)];
    float lift = (selected ? -9.0f : 0.0f) - readyFlash * 5.0f;
    D2D1_RECT_F r = makeRect(cxL, cardsTop + lift, cxL + cardW, cardsTop + cardH + lift);

    std::string cid = (static_cast<size_t>(i) < snap.hand.size()) ? snap.hand[static_cast<size_t>(i)] : "";
    const CardDef* card = findCard(cid);
    bool affordable = card && (snap.infiniteElixir || snap.elixir + 0.001f >= static_cast<float>(card->cost));

    if (selected) {
      fillRoundRect(makeRect(r.left - 2.0f, r.top - 2.0f, r.right + 2.0f, r.bottom + 2.0f), 13.0f,
                    colorFromHex(0x38bdf8, 0.24f));
    }

    D2D1_COLOR_F border = selected
                              ? colorFromHex(0x38bdf8)
                              : (readyFlash > 0.05f
                                     ? colorFromHex(0xfef08a)
                                     : (card ? colorFromHex(rarityHex(card->rarity), affordable ? 0.85f : 0.28f)
                                             : D2D1::ColorF(1, 1, 1, 0.14f)));
    fillRoundRect(r, 11.0f, D2D1::ColorF(0.09f, 0.12f, 0.19f, 0.96f), border, (selected || readyFlash > 0.05f) ? 2.2f : 1.4f);

    if (card) {
      D2D1_RECT_F imgR = makeRect(r.left + 3.0f, r.top + 3.0f, r.right - 3.0f, r.bottom - 22.0f);
      if (auto* bmp = getArt(cid)) {
        drawRoundedArt(bmp, imgR, 8.0f, affordable ? 1.0f : 0.48f);
      } else {
        fillRoundRect(imgR, 8.0f, colorFromHex(card->accentHex, affordable ? 0.65f : 0.25f));
      }

      // Dark bottom nameplate strip
      D2D1_RECT_F nameStrip = makeRect(r.left + 2.0f, r.bottom - 22.0f, r.right - 2.0f, r.bottom - 2.0f);
      fillRoundRect(nameStrip, 8.0f, D2D1::ColorF(0.05f, 0.07f, 0.12f, 0.90f));
      drawText(card->name, nameStrip, fmtSmall_.Get(),
               affordable ? D2D1::ColorF(1, 1, 1, 0.98f) : colorFromHex(0x94a3b8), DWRITE_TEXT_ALIGNMENT_CENTER);

      // CR Elixir Pour Curtain shrinking bottom-to-top as elixir fills up to card->cost
      if (!affordable && card->cost > 0) {
        float fillPct = std::clamp(snap.elixir / static_cast<float>(card->cost), 0.0f, 1.0f);
        float curtainH = (r.bottom - r.top - 4.0f) * (1.0f - fillPct);
        if (curtainH > 1.5f) {
          D2D1_RECT_F curtR = makeRect(r.left + 2.0f, r.top + 2.0f, r.right - 2.0f, r.top + 2.0f + curtainH);
          fillRoundRect(curtR, 9.0f, D2D1::ColorF(0.03f, 0.04f, 0.09f, 0.56f));
          brush_->SetColor(colorFromHex(0xd8b4fe, 0.85f));
          dc_->DrawLine(D2D1::Point2F(curtR.left + 3.0f, curtR.bottom),
                        D2D1::Point2F(curtR.right - 3.0f, curtR.bottom), brush_.Get(), 1.8f);
        }
      }

      if (readyFlash > 0.02f) {
        fillRoundRect(r, 11.0f, D2D1::ColorF(1.0f, 0.98f, 0.80f, readyFlash * 0.26f));
      }

      // 3D Glossy Purple Elixir Teardrop Cost Badge (1:1 stageA_battle_cr.png)
      drawElixirDropBadge(r.left + 12.5f, r.top + 13.5f, 20.5f, std::to_string(card->cost), affordable);

      // Subtle micro hotkey (1-4) top-right
      drawText(std::to_string(i + 1), makeRect(r.right - 18.0f, r.top + 3.0f, r.right - 5.0f, r.top + 17.0f),
               fmtTiny_.Get(), D2D1::ColorF(1, 1, 1, 0.56f), DWRITE_TEXT_ALIGNMENT_TRAILING);

      addHit(r, UiAction::HandSlotDown, cid, i);
    }
  }

  // Drag Ghost Card
  if (ui.draggingCard && !ui.dragCardId.empty()) {
    if (const CardDef* dc = findCard(ui.dragCardId)) {
      float gw = 74.0f, gh = 88.0f;
      D2D1_RECT_F gr = makeRect(ui.mouseX - gw * 0.5f, ui.mouseY - gh - 14.0f, ui.mouseX + gw * 0.5f, ui.mouseY - 14.0f);
      fillRoundRect(gr, 10.0f, D2D1::ColorF(0.08f, 0.12f, 0.22f, 0.88f), colorFromHex(0x5ac8fa), 2.0f);
      if (auto* bmp = getArt(ui.dragCardId)) {
        drawRoundedArt(bmp, makeRect(gr.left + 4, gr.top + 4, gr.right - 4, gr.bottom - 20), 7.0f, 0.92f);
      }
      drawText(dc->name, makeRect(gr.left + 2, gr.bottom - 19, gr.right - 2, gr.bottom - 2),
               fmtTiny_.Get(), D2D1::ColorF(1, 1, 1, 1), DWRITE_TEXT_ALIGNMENT_CENTER);
    }
  }
}

void UiD2D::drawReplayHud(const UiViewState& ui, const GameStateSnapshot& snap, float W, float H) {
  // --- OVERTIME GOLDEN PULSING BORDER ---
  if (snap.phase == "overtime") {
    float pulse = 0.45f + 0.45f * std::sin(ui.timeSec * 5.0f);
    brush_->SetColor(colorFromHex(0xfacc15, pulse));
    dc_->DrawRectangle(makeRect(3.0f, 3.0f, W - 3.0f, H - 3.0f), brush_.Get(), 6.0f);
  }

  // --- PORTRAIT TOP BAR (Left [Mute][3D回放] | Mid [Crowns] | Right [Timer]) ---
  float topL = 6.0f;
  float topT = 6.0f;
  float topH = 50.0f;
  float topR = W - 6.0f;
  fillRoundRect(makeRect(topL, topT, topR, topT + topH), 13.0f,
                D2D1::ColorF(0.05f, 0.07f, 0.11f, 0.86f), colorFromHex(0x60a5fa, 0.35f), 1.2f);

  float bx = topL + 6.0f;
  float by = topT + 7.0f;
  float bh = 36.0f;

  D2D1_RECT_F muteR = makeRect(bx, by, bx + 44.0f, by + bh);
  fillRoundRect(muteR, 9.0f, ui.muted ? colorFromHex(0x334155, 0.9f) : colorFromHex(0x1e293b, 0.9f), D2D1::ColorF(1, 1, 1, 0.18f));
  drawText(ui.muted ? "静音" : "音效", muteR, fmtSmall_.Get(), D2D1::ColorF(1, 1, 1, 1), DWRITE_TEXT_ALIGNMENT_CENTER);
  addHit(muteR, UiAction::ToggleMute);
  bx += 48.0f;

  D2D1_RECT_F tagR = makeRect(bx, by, bx + 68.0f, by + bh);
  fillRoundRect(tagR, 9.0f, colorFromHex(0x4338ca, 0.88f), colorFromHex(0xa5b4fc, 0.72f), 1.2f);
  drawText("🎞 回放", tagR, fmtSmall_.Get(), colorFromHex(0xfef08a), DWRITE_TEXT_ALIGNMENT_CENTER);
  float leftEnd = tagR.right + 6.0f;

  float timerW = 86.0f;
  D2D1_RECT_F timerR = makeRect(topR - 6.0f - timerW, by, topR - 6.0f, by + bh);
  fillRoundRect(timerR, 9.0f, D2D1::ColorF(0.08f, 0.10f, 0.16f, 0.92f),
                snap.phase == "overtime" ? colorFromHex(0xf59e0b, 0.85f) : D2D1::ColorF(1, 1, 1, 0.2f));
  drawText(formatTimer(snap.timeRemaining), makeRect(timerR.left, timerR.top, timerR.right, timerR.top + 22.0f),
           fmtHeading_.Get(), D2D1::ColorF(1, 1, 1, 1), DWRITE_TEXT_ALIGNMENT_CENTER);
  std::string phaseLabel = ui.replayEnded ? "回放结束" : (snap.phase == "overtime" ? "⚡ 加时" : (snap.doubleElixir ? "2× 双倍" : "1× 常规"));
  drawText(phaseLabel, makeRect(timerR.left, timerR.top + 19.0f, timerR.right, timerR.bottom),
           fmtTiny_.Get(), (snap.phase == "overtime" || snap.doubleElixir || ui.replayEnded) ? colorFromHex(0xfacc15) : colorFromHex(0x94a3b8),
           DWRITE_TEXT_ALIGNMENT_CENTER);
  float rightStart = timerR.left - 6.0f;

  int myCrowns = snap.crowns[snap.mySide == 0 ? 0 : 1];
  int enemyCrowns = snap.crowns[snap.mySide == 0 ? 1 : 0];
  float midCx = (leftEnd + rightStart) * 0.5f;
  float crW = std::min(58.0f, (rightStart - leftEnd - 12.0f) * 0.5f);

  D2D1_RECT_F myCrR = makeRect(midCx - 4.0f - crW, by, midCx - 4.0f, by + bh);
  fillRoundRect(myCrR, 9.0f, colorFromHex(0x1d4ed8, 0.88f), colorFromHex(0x60a5fa, 0.65f), 1.0f);
  drawText("👑 " + std::to_string(myCrowns), myCrR, fmtHeading_.Get(), D2D1::ColorF(1, 1, 1, 1), DWRITE_TEXT_ALIGNMENT_CENTER);

  D2D1_RECT_F enCrR = makeRect(midCx + 4.0f, by, midCx + 4.0f + crW, by + bh);
  fillRoundRect(enCrR, 9.0f, colorFromHex(0xb91c1c, 0.88f), colorFromHex(0xf87171, 0.65f), 1.0f);
  drawText("👑 " + std::to_string(enemyCrowns), enCrR, fmtHeading_.Get(), D2D1::ColorF(1, 1, 1, 1), DWRITE_TEXT_ALIGNMENT_CENTER);

  // --- COMPACT 2-ROW PORTRAIT 3D REPLAY CONTROL BAR (420..500px+ zero-crowding!) ---
  float dockW = std::min(W - 12.0f, 540.0f);
  float dockH = 92.0f;
  float dockL = (W - dockW) * 0.5f;
  float dockR = dockL + dockW;
  float dockT = H - dockH - 6.0f;
  fillRoundRect(makeRect(dockL, dockT, dockR, dockT + dockH), 15.0f,
                D2D1::ColorF(0.05f, 0.07f, 0.12f, 0.92f), colorFromHex(0x60a5fa, 0.35f), 1.4f);

  // Row 1: 00:46 [Progress Bar] 01:30
  float curSec = static_cast<float>(std::max(0, ui.replayTick)) / 20.0f;
  float totSec = static_cast<float>(std::max(1, ui.replayTotalTicks)) / 20.0f;
  float pct = (ui.replayTotalTicks > 0)
                  ? std::clamp(static_cast<float>(ui.replayTick) / static_cast<float>(ui.replayTotalTicks), 0.0f, 1.0f)
                  : 0.0f;

  auto fmtMmSs = [](float sec) {
    int s = std::max(0, static_cast<int>(std::floor(sec)));
    char b[16];
    std::snprintf(b, sizeof(b), "%02d:%02d", s / 60, s % 60);
    return std::string(b);
  };

  float barY = dockT + 10.0f;
  drawText(fmtMmSs(curSec), makeRect(dockL + 10.0f, barY - 2.0f, dockL + 54.0f, barY + 18.0f),
           fmtSmall_.Get(), colorFromHex(0xe2e8f0));
  drawText(fmtMmSs(totSec), makeRect(dockR - 54.0f, barY - 2.0f, dockR - 10.0f, barY + 18.0f),
           fmtSmall_.Get(), colorFromHex(0x94a3b8), DWRITE_TEXT_ALIGNMENT_TRAILING);

  D2D1_RECT_F trackR = makeRect(dockL + 58.0f, barY + 3.0f, dockR - 58.0f, barY + 13.0f);
  fillRoundRect(trackR, 5.0f, D2D1::ColorF(0.11f, 0.14f, 0.22f, 0.96f), D2D1::ColorF(1, 1, 1, 0.15f));
  if (pct > 0.004f) {
    float fw = std::max(10.0f, (trackR.right - trackR.left) * pct);
    D2D1_RECT_F fillR = makeRect(trackR.left, trackR.top, std::min(trackR.right, trackR.left + fw), trackR.bottom);
    fillRoundRect(fillR, 5.0f, ui.replayEnded ? colorFromHex(0xf59e0b) : colorFromHex(0x38bdf8));
  }

  // Row 2: [暂停][1×][2×][4×][切视角][退出] — clean fit even at 420px!
  float ctrlY = dockT + 38.0f;
  float ctrlH = 42.0f;
  float gap = 5.0f;
  float x = dockL + 10.0f;

  float playW = 68.0f;
  D2D1_RECT_F playR = makeRect(x, ctrlY, x + playW, ctrlY + ctrlH);
  bool showPlayStyle = ui.replayPaused || ui.replayEnded;
  fillRoundRect(playR, 10.0f,
                showPlayStyle ? colorFromHex(0x059669, 0.95f) : colorFromHex(0xd97706, 0.92f),
                showPlayStyle ? colorFromHex(0x6ee7b7, 0.85f) : colorFromHex(0xfde047, 0.85f), 1.3f);
  const char* playLabel = ui.replayEnded ? "↻ 重播" : (ui.replayPaused ? "▶ 播放" : "⏸ 暂停");
  drawText(playLabel, playR, fmtSmall_.Get(), D2D1::ColorF(1, 1, 1, 1), DWRITE_TEXT_ALIGNMENT_CENTER);
  addHit(playR, UiAction::ReplayTogglePause);
  x += playW + gap;

  const int speeds[3] = {1, 2, 4};
  float spW = 38.0f;
  for (int i = 0; i < 3; ++i) {
    int sp = speeds[i];
    bool act = (ui.replaySpeed == sp);
    D2D1_RECT_F spR = makeRect(x, ctrlY, x + spW, ctrlY + ctrlH);
    fillRoundRect(spR, 9.0f,
                  act ? colorFromHex(0x2563eb, 0.96f) : colorFromHex(0x1e293b, 0.88f),
                  act ? colorFromHex(0x93c5fd, 0.92f) : D2D1::ColorF(1, 1, 1, 0.16f),
                  act ? 1.5f : 1.0f);
    drawText(std::to_string(sp) + "×", spR, fmtSmall_.Get(), D2D1::ColorF(1, 1, 1, 1), DWRITE_TEXT_ALIGNMENT_CENTER);
    addHit(spR, UiAction::ReplaySetSpeed, {}, sp);
    x += spW + gap;
  }

  float exitW = 54.0f;
  D2D1_RECT_F sideR = makeRect(x, ctrlY, dockR - 10.0f - exitW - gap, ctrlY + ctrlH);
  bool blueSide = (ui.replayViewSide == 0);
  fillRoundRect(sideR, 10.0f,
                blueSide ? colorFromHex(0x1d4ed8, 0.90f) : colorFromHex(0xb91c1c, 0.90f),
                blueSide ? colorFromHex(0x93c5fd, 0.82f) : colorFromHex(0xfca5a5, 0.82f), 1.2f);
  const char* sideTxt = (sideR.right - sideR.left >= 120.0f)
                            ? (blueSide ? "⇄ 蓝方视角" : "⇄ 红方视角")
                            : (blueSide ? "⇄ 蓝方" : "⇄ 红方");
  drawText(sideTxt, sideR, fmtSmall_.Get(), D2D1::ColorF(1, 1, 1, 1), DWRITE_TEXT_ALIGNMENT_CENTER);
  addHit(sideR, UiAction::ReplayFlipSide);

  D2D1_RECT_F exitR = makeRect(dockR - 10.0f - exitW, ctrlY, dockR - 10.0f, ctrlY + ctrlH);
  fillRoundRect(exitR, 10.0f, colorFromHex(0x991b1b, 0.92f), colorFromHex(0xf87171, 0.72f), 1.2f);
  drawText("退出", exitR, fmtSmall_.Get(), D2D1::ColorF(1, 1, 1, 1), DWRITE_TEXT_ALIGNMENT_CENTER);
  addHit(exitR, UiAction::StopReplay);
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

void UiD2D::drawSplashOverlay(const UiViewState& ui, float W, float H) {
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

void UiD2D::drawLobby(const UiViewState& ui, float W, float H) {
  auto drawRoundedArt = [&](ID2D1Bitmap1* bmp, const D2D1_RECT_F& dst, float radius, float opacity = 1.0f) {
    if (!bmp || !d2dFactory_) return;
    ComPtr<ID2D1RoundedRectangleGeometry> rrGeo;
    if (SUCCEEDED(d2dFactory_->CreateRoundedRectangleGeometry(D2D1::RoundedRect(dst, radius, radius), &rrGeo))) {
      dc_->PushLayer(
          D2D1::LayerParameters1(dst, rrGeo.Get(), D2D1_ANTIALIAS_MODE_PER_PRIMITIVE),
          nullptr);
      dc_->DrawBitmap(bmp, dst, opacity, D2D1_INTERPOLATION_MODE_HIGH_QUALITY_CUBIC);
      dc_->PopLayer();
    } else {
      dc_->DrawBitmap(bmp, dst, opacity, D2D1_INTERPOLATION_MODE_HIGH_QUALITY_CUBIC);
    }
  };

  // 1. Deep Royal-Navy Backdrop (#090f20 -> #111b36 -> #090e1d) matching lobby.png
  {
    D2D1_GRADIENT_STOP bgStops[3] = {
        {0.00f, colorFromHex(0x0b1226)},
        {0.52f, colorFromHex(0x111a34)},
        {1.00f, colorFromHex(0x080d1c)},
    };
    ComPtr<ID2D1GradientStopCollection> bgsc;
    ComPtr<ID2D1LinearGradientBrush> bgBrush;
    if (SUCCEEDED(dc_->CreateGradientStopCollection(bgStops, 3, &bgsc)) &&
        SUCCEEDED(dc_->CreateLinearGradientBrush(
            D2D1::LinearGradientBrushProperties(D2D1::Point2F(0, 0), D2D1::Point2F(0, H)),
            bgsc.Get(), &bgBrush))) {
      dc_->FillRectangle(makeRect(0, 0, W, H), bgBrush.Get());
    } else {
      brush_->SetColor(colorFromHex(0x0d1428));
      dc_->FillRectangle(makeRect(0, 0, W, H), brush_.Get());
    }
  }

  // Portrait Mobile Shell centered if wider than 520px, crisp slim margin on 500x880 native window
  float panelW = std::min(W - 8.0f, 520.0f);
  float panelH = H - 8.0f;
  float pl = (W - panelW) * 0.5f;
  float pt = 4.0f;
  float pr = pl + panelW;
  float pb = pt + panelH;
  D2D1_RECT_F panel = makeRect(pl, pt, pr, pb);

  // Inner royal-navy card with delicate Clash Royale architectural grid + subtle ambient glow
  ComPtr<ID2D1RoundedRectangleGeometry> shellGeo;
  bool pushedShell = false;
  if (d2dFactory_ && SUCCEEDED(d2dFactory_->CreateRoundedRectangleGeometry(D2D1::RoundedRect(panel, 18.0f, 18.0f), &shellGeo))) {
    dc_->PushLayer(D2D1::LayerParameters1(panel, shellGeo.Get(), D2D1_ANTIALIAS_MODE_PER_PRIMITIVE), nullptr);
    pushedShell = true;
  }

  {
    D2D1_GRADIENT_STOP sStops[3] = {
        {0.00f, colorFromHex(0x111b36)},
        {0.48f, colorFromHex(0x0e162e)},
        {1.00f, colorFromHex(0x0a1024)},
    };
    ComPtr<ID2D1GradientStopCollection> sgsc;
    ComPtr<ID2D1LinearGradientBrush> slg;
    if (SUCCEEDED(dc_->CreateGradientStopCollection(sStops, 3, &sgsc)) &&
        SUCCEEDED(dc_->CreateLinearGradientBrush(
            D2D1::LinearGradientBrushProperties(D2D1::Point2F(pl, pt), D2D1::Point2F(pl, pb)),
            sgsc.Get(), &slg))) {
      dc_->FillRectangle(panel, slg.Get());
    }
  }

  // Subtle ambient royal-blue glow top & soft warm gold glow mid-canvas
  {
    D2D1_GRADIENT_STOP gStops[2] = {
        {0.0f, colorFromHex(0x3b82f6, 0.14f)},
        {1.0f, D2D1::ColorF(0, 0, 0, 0)},
    };
    ComPtr<ID2D1GradientStopCollection> ggsc;
    ComPtr<ID2D1RadialGradientBrush> gRad;
    if (SUCCEEDED(dc_->CreateGradientStopCollection(gStops, 2, &ggsc)) &&
        SUCCEEDED(dc_->CreateRadialGradientBrush(
            D2D1::RadialGradientBrushProperties(D2D1::Point2F(pl + panelW * 0.5f, pt + 90.0f), D2D1::Point2F(0, 0), panelW * 0.65f, 220.0f),
            ggsc.Get(), &gRad))) {
      dc_->FillRectangle(panel, gRad.Get());
    }
  }

  // Subtle 26px Clash Royale blueprint grid overlay (1:1 lobby.png)
  brush_->SetColor(D2D1::ColorF(1.0f, 1.0f, 1.0f, 0.026f));
  for (float gx = pl + 24.0f; gx < pr; gx += 26.0f) {
    dc_->DrawLine(D2D1::Point2F(gx, pt), D2D1::Point2F(gx, pb), brush_.Get(), 1.0f);
  }
  for (float gy = pt + 24.0f; gy < pb; gy += 26.0f) {
    dc_->DrawLine(D2D1::Point2F(pl, gy), D2D1::Point2F(pr, gy), brush_.Get(), 1.0f);
  }

  if (pushedShell) dc_->PopLayer();

  // Crisp outer shell border rim
  fillRoundRect(panel, 18.0f, D2D1::ColorF(0, 0, 0, 0), D2D1::ColorF(0.65f, 0.78f, 1.0f, 0.18f), 1.3f);

  // --- 1:1 CLASH ROYALE TOPBAR (Avatar + Lv.X + 校园战术家 + ●在线 | 🏆 1,200 + ⚙) ---
  float padX = 14.0f;
  float topY = pt + 12.0f;

  // Left: Gold-bordered rounded avatar (wild_dog.png) + bottom-right blue Lv.X badge
  float avSz = 44.0f;
  D2D1_RECT_F avOuter = makeRect(pl + padX, topY, pl + padX + avSz, topY + avSz);
  fillRoundRect(makeRect(avOuter.left - 1.5f, avOuter.top - 1.5f, avOuter.right + 1.5f, avOuter.bottom + 1.5f),
                12.5f, colorFromHex(0xf59e0b, 0.24f));
  fillRoundRect(avOuter, 11.0f, colorFromHex(0x1e293b), colorFromHex(0xf59e0b), 2.0f);
  D2D1_RECT_F avImg = makeRect(avOuter.left + 2.0f, avOuter.top + 2.0f, avOuter.right - 2.0f, avOuter.bottom - 2.0f);
  if (auto* avBmp = getArt("wild_dog")) {
    drawRoundedArt(avBmp, avImg, 9.0f, 1.0f);
  } else {
    fillRoundRect(avImg, 9.0f, colorFromHex(0x92400e));
  }

  // Glossy blue Lv.X badge overlapping bottom-right of avatar
  std::string lvTxt = "Lv." + std::to_string(ui.record.level());
  D2D1_RECT_F lvR = makeRect(avOuter.left + 12.0f, avOuter.bottom - 12.0f, avOuter.right + 6.0f, avOuter.bottom + 5.0f);
  fillRoundRect(lvR, 8.5f, colorFromHex(0x2563eb), D2D1::ColorF(1, 1, 1, 0.88f), 1.2f);
  drawText(lvTxt, lvR, fmtTiny_.Get(), D2D1::ColorF(1, 1, 1, 1), DWRITE_TEXT_ALIGNMENT_CENTER);

  // Player Name + Clickable Online Status Pill (opens Settings to edit server address!)
  float nameX = avOuter.right + 11.0f;
  drawText("校园战术家", makeRect(nameX, topY + 1.0f, nameX + 130.0f, topY + 23.0f),
           fmtHeading_.Get(), D2D1::ColorF(1, 1, 1, 1));

  D2D1_COLOR_F dotCol = ui.wsConnected ? colorFromHex(0x22c55e) : (ui.wsConnecting ? colorFromHex(0xf59e0b) : colorFromHex(0xef4444));
  D2D1_RECT_F stR = makeRect(nameX, topY + 24.0f, nameX + 60.0f, topY + 44.0f);
  fillRoundRect(stR, 10.0f,
                ui.wsConnected ? colorFromHex(0x064e3b, 0.55f) : (ui.wsConnecting ? colorFromHex(0x78350f, 0.55f) : colorFromHex(0x7f1d1d, 0.55f)),
                D2D1::ColorF(dotCol.r, dotCol.g, dotCol.b, 0.55f), 1.0f);
  brush_->SetColor(dotCol);
  dc_->FillEllipse(D2D1::Ellipse(D2D1::Point2F(stR.left + 11.0f, (stR.top + stR.bottom) * 0.5f), 3.6f, 3.6f), brush_.Get());
  drawText(ui.wsConnected ? "在线" : (ui.wsConnecting ? "连线" : "离线"),
           makeRect(stR.left + 17.0f, stR.top, stR.right - 4.0f, stR.bottom),
           fmtTiny_.Get(), ui.wsConnected ? colorFromHex(0x6ee7b7) : (ui.wsConnecting ? colorFromHex(0xfde68a) : colorFromHex(0xfca5a5)),
           DWRITE_TEXT_ALIGNMENT_CENTER);
  addHit(stR, UiAction::OpenSettings);

  // Right: Circular/Rounded-Square Gear Button (⚙) + Gold-Bordered Trophy Capsule (🏆 1,200)
  float ctrlH = 38.0f;
  float ctrlY = topY + 3.0f;
  D2D1_RECT_F gearR = makeRect(pr - padX - ctrlH, ctrlY, pr - padX, ctrlY + ctrlH);
  fillRoundRect(gearR, 12.0f, colorFromHex(0x192340, 0.94f), D2D1::ColorF(0.62f, 0.72f, 0.92f, 0.30f), 1.2f);
  drawGearIcon((gearR.left + gearR.right) * 0.5f, (gearR.top + gearR.bottom) * 0.5f, 9.5f, colorFromHex(0xe2e8f0));
  addHit(gearR, UiAction::OpenSettings);

  float trophyW = 104.0f;
  D2D1_RECT_F trR = makeRect(gearR.left - 8.0f - trophyW, ctrlY, gearR.left - 8.0f, ctrlY + ctrlH);
  fillRoundRect(trR, 12.0f, colorFromHex(0x161d34, 0.94f), colorFromHex(0xf59e0b, 0.72f), 1.4f);
  drawTrophyIcon(trR.left + 19.0f, (trR.top + trR.bottom) * 0.5f, 16.0f);
  drawTextShadowed(formatNumberCommas(ui.record.trophies),
                   makeRect(trR.left + 31.0f, trR.top, trR.right - 10.0f, trR.bottom),
                   fmtDisplayNum_.Get(), colorFromHex(0xfbbf24),
                   D2D1::ColorF(0.08f, 0.04f, 0.0f, 0.85f), DWRITE_TEXT_ALIGNMENT_TRAILING, 1.2f);

  // --- FLOATING ROUNDED BOTTOM 4-TAB BAR (Vector Icon ABOVE Label, Glossy Royal-Blue Active Pill!) ---
  float navH = 62.0f;
  float navB = pb - 10.0f;
  float navT = navB - navH;
  D2D1_RECT_F navDock = makeRect(pl + padX, navT, pr - padX, navB);
  fillRoundRect(navDock, 18.0f, D2D1::ColorF(0.07f, 0.10f, 0.19f, 0.95f), D2D1::ColorF(1, 1, 1, 0.14f), 1.2f);

  float navPad = 4.0f;
  float navGap = 4.0f;
  float tabW = (navDock.right - navDock.left - navPad * 2.0f - navGap * 3.0f) / 4.0f;
  const char* tabLabels[4] = {"对战", "卡组", "图鉴", "战报"};

  for (int i = 0; i < 4; ++i) {
    float tx = navDock.left + navPad + static_cast<float>(i) * (tabW + navGap);
    D2D1_RECT_F tr = makeRect(tx, navDock.top + navPad, tx + tabW, navDock.bottom - navPad);
    bool active = (static_cast<int>(ui.lobbyTab) == i);
    if (active) {
      // Soft royal-blue glow + 3D bottom lip + vertical glossy blue gradient (1:1 lobby.png!)
      fillRoundRect(makeRect(tr.left - 1.0f, tr.top + 2.0f, tr.right + 1.0f, tr.bottom + 3.0f),
                    15.0f, colorFromHex(0x2563eb, 0.34f));
      fillRoundRect(makeRect(tr.left, tr.top + 2.0f, tr.right, tr.bottom), 14.0f, colorFromHex(0x1d4ed8));
      D2D1_RECT_F faceR = makeRect(tr.left, tr.top, tr.right, tr.bottom - 2.5f);
      D2D1_GRADIENT_STOP bStops[3] = {
          {0.00f, colorFromHex(0x60a5fa)},
          {0.48f, colorFromHex(0x3b82f6)},
          {1.00f, colorFromHex(0x2563eb)},
      };
      ComPtr<ID2D1GradientStopCollection> bgsc;
      ComPtr<ID2D1LinearGradientBrush> blg;
      if (SUCCEEDED(dc_->CreateGradientStopCollection(bStops, 3, &bgsc)) &&
          SUCCEEDED(dc_->CreateLinearGradientBrush(
              D2D1::LinearGradientBrushProperties(D2D1::Point2F(0, faceR.top), D2D1::Point2F(0, faceR.bottom)),
              bgsc.Get(), &blg))) {
        dc_->FillRoundedRectangle(D2D1::RoundedRect(faceR, 14.0f, 14.0f), blg.Get());
      } else {
        fillRoundRect(faceR, 14.0f, colorFromHex(0x3b82f6));
      }
      // Upper glossy highlight strip
      fillRoundRect(makeRect(faceR.left + 4.0f, faceR.top + 2.0f, faceR.right - 4.0f, faceR.top + 14.0f),
                    8.0f, D2D1::ColorF(1, 1, 1, 0.22f));
      fillRoundRect(faceR, 14.0f, D2D1::ColorF(0, 0, 0, 0), colorFromHex(0x93c5fd, 0.72f), 1.0f);
    }

    float cx = (tr.left + tr.right) * 0.5f;
    drawNavIcon(i, cx, tr.top + 20.0f, 21.0f);
    drawText(tabLabels[i], makeRect(tr.left, tr.bottom - 21.0f, tr.right, tr.bottom - 3.0f),
             fmtSmall_.Get(), active ? D2D1::ColorF(1, 1, 1, 1) : colorFromHex(0x94a3b8), DWRITE_TEXT_ALIGNMENT_CENTER);
    addHit(tr, UiAction::SwitchTab, {}, i);
  }

  D2D1_RECT_F bodyArea = makeRect(pl + padX, topY + avSz + 14.0f, pr - padX, navT - 10.0f);
  if (ui.lobbyTab == LobbyTab::Battle) drawLobbyBattleTab(ui, bodyArea);
  else if (ui.lobbyTab == LobbyTab::Deck) drawLobbyDeckTab(ui, bodyArea);
  else if (ui.lobbyTab == LobbyTab::Encyclopedia) drawLobbyEncyTab(ui, bodyArea);
  else drawLobbyReplaysTab(ui, bodyArea);
}

void UiD2D::drawLobbyBattleTab(const UiViewState& ui, const D2D1_RECT_F& area) {
  auto drawRoundedArt = [&](ID2D1Bitmap1* bmp, const D2D1_RECT_F& dst, float radius, float opacity = 1.0f, const D2D1_RECT_F* src = nullptr) {
    if (!bmp || !d2dFactory_) return;
    ComPtr<ID2D1RoundedRectangleGeometry> rrGeo;
    if (SUCCEEDED(d2dFactory_->CreateRoundedRectangleGeometry(D2D1::RoundedRect(dst, radius, radius), &rrGeo))) {
      dc_->PushLayer(
          D2D1::LayerParameters1(dst, rrGeo.Get(), D2D1_ANTIALIAS_MODE_PER_PRIMITIVE),
          nullptr);
      dc_->DrawBitmap(bmp, dst, opacity, D2D1_INTERPOLATION_MODE_HIGH_QUALITY_CUBIC, src);
      dc_->PopLayer();
    } else {
      dc_->DrawBitmap(bmp, dst, opacity, D2D1_INTERPOLATION_MODE_HIGH_QUALITY_CUBIC, src);
    }
  };

  float y = area.top;
  float w = area.right - area.left;
  float availH = area.bottom - area.top;
  bool compact = (availH < 610.0f);

  // =========================================================================
  // 1. ARENA HERO BANNER (public/art/arena-campus.png — 1:1 lobby.png)
  // =========================================================================
  float heroH = std::clamp(availH * 0.242f, 118.0f, 174.0f);
  D2D1_RECT_F heroR = makeRect(area.left, y, area.right, y + heroH);

  // Draw rounded-clipped arena-campus.png with aspect-preserving cover crop
  ComPtr<ID2D1RoundedRectangleGeometry> heroGeo;
  bool pushedHero = false;
  if (d2dFactory_ && SUCCEEDED(d2dFactory_->CreateRoundedRectangleGeometry(D2D1::RoundedRect(heroR, 16.0f, 16.0f), &heroGeo))) {
    dc_->PushLayer(D2D1::LayerParameters1(heroR, heroGeo.Get(), D2D1_ANTIALIAS_MODE_PER_PRIMITIVE), nullptr);
    pushedHero = true;
  }

  if (auto* heroBmp = getArt("arena_campus")) {
    D2D1_SIZE_F bSz = heroBmp->GetSize();
    float imgAspect = (bSz.height > 1.0f) ? (bSz.width / bSz.height) : 1.77f;
    float boxAspect = (heroH > 1.0f) ? (w / heroH) : 2.5f;
    D2D1_RECT_F srcR = makeRect(0, 0, bSz.width, bSz.height);
    if (boxAspect > imgAspect) {
      float cropH = bSz.width / boxAspect;
      float sy = (bSz.height - cropH) * 0.42f;
      srcR = makeRect(0.0f, sy, bSz.width, sy + cropH);
    } else {
      float cropW = bSz.height * boxAspect;
      float sx = (bSz.width - cropW) * 0.5f;
      srcR = makeRect(sx, 0.0f, sx + cropW, bSz.height);
    }
    dc_->DrawBitmap(heroBmp, heroR, 1.0f, D2D1_INTERPOLATION_MODE_HIGH_QUALITY_CUBIC, &srcR);
  } else {
    fillRoundRect(heroR, 16.0f, colorFromHex(0x162646));
  }

  // Dark bottom gradient scrim so white hero title & subtitle pop with razor contrast
  {
    D2D1_GRADIENT_STOP hStops[4] = {
        {0.00f, D2D1::ColorF(0.04f, 0.07f, 0.14f, 0.16f)},
        {0.40f, D2D1::ColorF(0.04f, 0.07f, 0.14f, 0.22f)},
        {0.76f, D2D1::ColorF(0.04f, 0.07f, 0.15f, 0.78f)},
        {1.00f, D2D1::ColorF(0.04f, 0.07f, 0.15f, 0.94f)},
    };
    ComPtr<ID2D1GradientStopCollection> hgsc;
    ComPtr<ID2D1LinearGradientBrush> hlg;
    if (SUCCEEDED(dc_->CreateGradientStopCollection(hStops, 4, &hgsc)) &&
        SUCCEEDED(dc_->CreateLinearGradientBrush(
            D2D1::LinearGradientBrushProperties(D2D1::Point2F(0, heroR.top), D2D1::Point2F(0, heroR.bottom)),
            hgsc.Get(), &hlg))) {
      dc_->FillRectangle(heroR, hlg.Get());
    }
  }
  if (pushedHero) dc_->PopLayer();

  // Crisp glossy hero frame border
  fillRoundRect(heroR, 16.0f, D2D1::ColorF(0, 0, 0, 0), D2D1::ColorF(0.68f, 0.80f, 1.0f, 0.34f), 1.4f);

  // Top-right floating dark pills: [🔊 音乐] [▷ 重播开机]
  float pillH = 28.0f;
  float pillY = heroR.top + 10.0f;
  D2D1_RECT_F replayBtnR = makeRect(heroR.right - 10.0f - 90.0f, pillY, heroR.right - 10.0f, pillY + pillH);
  fillRoundRect(replayBtnR, 14.0f, D2D1::ColorF(0.06f, 0.09f, 0.16f, 0.82f), D2D1::ColorF(1, 1, 1, 0.24f), 1.0f);
  drawText("▷ 重播开机", replayBtnR, fmtSmall_.Get(), D2D1::ColorF(1, 1, 1, 0.96f), DWRITE_TEXT_ALIGNMENT_CENTER);
  addHit(replayBtnR, UiAction::ReplaySplash);

  D2D1_RECT_F musicBtnR = makeRect(replayBtnR.left - 7.0f - 70.0f, pillY, replayBtnR.left - 7.0f, pillY + pillH);
  fillRoundRect(musicBtnR, 14.0f, D2D1::ColorF(0.06f, 0.09f, 0.16f, 0.82f), D2D1::ColorF(1, 1, 1, 0.24f), 1.0f);
  drawSpeakerIcon(musicBtnR.left + 16.0f, pillY + pillH * 0.5f, 13.5f, ui.muted,
                  ui.muted ? colorFromHex(0x94a3b8) : colorFromHex(0xfde047));
  drawText(ui.muted ? "静音" : "音乐", makeRect(musicBtnR.left + 26.0f, musicBtnR.top, musicBtnR.right - 6.0f, musicBtnR.bottom),
           fmtSmall_.Get(), D2D1::ColorF(1, 1, 1, 0.96f), DWRITE_TEXT_ALIGNMENT_CENTER);
  addHit(musicBtnR, UiAction::ToggleMute);

  // Bottom-left Arena Ribbon ("一阶竞技场") + Big ZCOOL KuaiLe Title ("摩登都市校园") + Subtitle
  float subY = heroR.bottom - 24.0f;
  float titleY = subY - (compact ? 32.0f : 40.0f);
  float ribY = titleY - 24.0f;

  // Slightly tilted golden ribbon badge "一阶竞技场"
  D2D1_RECT_F ribR = makeRect(heroR.left + 16.0f, ribY, heroR.left + 102.0f, ribY + 21.0f);
  dc_->SetTransform(D2D1::Matrix3x2F::Rotation(-3.0f, D2D1::Point2F(ribR.left + 40.0f, ribR.top + 10.0f)));
  fillRoundRect(makeRect(ribR.left, ribR.top + 2.0f, ribR.right, ribR.bottom + 2.0f), 10.5f, colorFromHex(0x92400e, 0.85f));
  fillRoundRect(ribR, 10.5f, colorFromHex(0xfacc15), colorFromHex(0xfef9c3, 0.85f), 1.0f);
  drawText("一阶竞技场", ribR, fmtSmall_.Get(), colorFromHex(0x2a1402), DWRITE_TEXT_ALIGNMENT_CENTER);
  dc_->SetTransform(D2D1::Matrix3x2F::Identity());

  // Large slightly tilted ZCOOL KuaiLe Title "摩登都市校园" with bold dark shadow
  D2D1_RECT_F heroTitleR = makeRect(heroR.left + 16.0f, titleY, heroR.right - 14.0f, subY + 2.0f);
  dc_->SetTransform(D2D1::Matrix3x2F::Rotation(-2.2f, D2D1::Point2F(heroTitleR.left + 90.0f, titleY + 18.0f)));
  drawTextShadowed("摩登都市校园", heroTitleR, fmtHeroTitle_.Get(), D2D1::ColorF(1, 1, 1, 1),
                   D2D1::ColorF(0.02f, 0.03f, 0.08f, 0.96f), DWRITE_TEXT_ALIGNMENT_LEADING, 3.0f);
  dc_->SetTransform(D2D1::Matrix3x2F::Identity());

  drawText("3 分钟快节奏实时推塔 · 8 张精选出战卡",
           makeRect(heroR.left + 16.0f, subY, heroR.right - 14.0f, heroR.bottom - 5.0f),
           fmtSmall_.Get(), colorFromHex(0xcbd5e1, 0.92f));

  y = heroR.bottom + (compact ? 8.0f : 12.0f);

  // =========================================================================
  // 2. 3D GLOSSY GOLD-ORANGE "开始对战" CTA BUTTON + SLIM 3-TIER AI BAR
  // =========================================================================
  float ctaH = std::clamp(availH * 0.088f, 50.0f, 62.0f);
  D2D1_RECT_F ctaOuter = makeRect(area.left, y, area.right, y + ctaH);
  // Warm golden drop glow
  fillRoundRect(makeRect(ctaOuter.left + 2.0f, ctaOuter.top + 6.0f, ctaOuter.right - 2.0f, ctaOuter.bottom + 6.0f),
                16.0f, colorFromHex(0xf59e0b, 0.28f));
  // Deep amber-brown 5px 3D bottom lip (#92400e)
  fillRoundRect(makeRect(ctaOuter.left, ctaOuter.top + 4.0f, ctaOuter.right, ctaOuter.bottom + 3.0f),
                15.0f, colorFromHex(0x92400e));

  // Main vertical gold-orange gradient face (#fde047 -> #fbbf24 -> #f59e0b -> #d97706)
  D2D1_RECT_F ctaFace = makeRect(ctaOuter.left, ctaOuter.top, ctaOuter.right, ctaOuter.bottom - 2.0f);
  {
    D2D1_GRADIENT_STOP gStops[4] = {
        {0.00f, colorFromHex(0xfde047)},
        {0.35f, colorFromHex(0xfbbf24)},
        {0.75f, colorFromHex(0xf59e0b)},
        {1.00f, colorFromHex(0xd97706)},
    };
    ComPtr<ID2D1GradientStopCollection> ggsc;
    ComPtr<ID2D1LinearGradientBrush> glg;
    if (SUCCEEDED(dc_->CreateGradientStopCollection(gStops, 4, &ggsc)) &&
        SUCCEEDED(dc_->CreateLinearGradientBrush(
            D2D1::LinearGradientBrushProperties(D2D1::Point2F(0, ctaFace.top), D2D1::Point2F(0, ctaFace.bottom)),
            ggsc.Get(), &glg))) {
      dc_->FillRoundedRectangle(D2D1::RoundedRect(ctaFace, 15.0f, 15.0f), glg.Get());
    } else {
      fillRoundRect(ctaFace, 15.0f, colorFromHex(0xf59e0b));
    }
  }
  // Upper white glossy reflection pill
  {
    D2D1_RECT_F glossR = makeRect(ctaFace.left + 4.0f, ctaFace.top + 2.5f, ctaFace.right - 4.0f,
                                  ctaFace.top + (ctaFace.bottom - ctaFace.top) * 0.46f);
    D2D1_GRADIENT_STOP wStops[2] = {
        {0.0f, D2D1::ColorF(1.0f, 1.0f, 1.0f, 0.44f)},
        {1.0f, D2D1::ColorF(1.0f, 1.0f, 1.0f, 0.04f)},
    };
    ComPtr<ID2D1GradientStopCollection> wgsc;
    ComPtr<ID2D1LinearGradientBrush> wlg;
    if (SUCCEEDED(dc_->CreateGradientStopCollection(wStops, 2, &wgsc)) &&
        SUCCEEDED(dc_->CreateLinearGradientBrush(
            D2D1::LinearGradientBrushProperties(D2D1::Point2F(0, glossR.top), D2D1::Point2F(0, glossR.bottom)),
            wgsc.Get(), &wlg))) {
      dc_->FillRoundedRectangle(D2D1::RoundedRect(glossR, 12.0f, 12.0f), wlg.Get());
    }
  }
  fillRoundRect(ctaFace, 15.0f, D2D1::ColorF(0, 0, 0, 0), colorFromHex(0xfef9c3, 0.72f), 1.3f);

  // Centered CTA content: [Crossed Swords] + "开始对战" + [人机 · 普通] pill
  float ctaCx = (ctaFace.left + ctaFace.right) * 0.5f;
  float ctaCy = (ctaFace.top + ctaFace.bottom) * 0.5f;
  drawCrossedSwordsIcon(ctaCx - 86.0f, ctaCy, 24.0f, false);
  drawTextShadowed("开始对战", makeRect(ctaCx - 64.0f, ctaFace.top + 2.0f, ctaCx + 42.0f, ctaFace.bottom - 2.0f),
                   fmtCtaTitle_.Get(), D2D1::ColorF(1, 1, 1, 1), colorFromHex(0x78350f, 0.92f),
                   DWRITE_TEXT_ALIGNMENT_CENTER, 2.2f);
  std::string botBadge = std::string("人机·") + difficultyShortLabel(ui.botDifficulty) + (ui.infiniteElixirPref ? " ∞" : "");
  D2D1_RECT_F badgePill = makeRect(ctaCx + 46.0f, ctaCy - 11.5f, ctaCx + 116.0f, ctaCy + 11.5f);
  fillRoundRect(badgePill, 11.5f, colorFromHex(0x78350f, 0.34f), D2D1::ColorF(1, 1, 1, 0.32f), 1.0f);
  drawText(botBadge, badgePill, fmtTiny_.Get(), colorFromHex(0xfef9c3), DWRITE_TEXT_ALIGNMENT_CENTER);
  addHit(ctaOuter, UiAction::StartBot);

  y = ctaOuter.bottom + 7.0f;

  // Ultra-slim dark 3-tier AI difficulty selector (简单 | 普通 | 困难)
  float diffH = compact ? 24.0f : 26.0f;
  D2D1_RECT_F diffBar = makeRect(area.left, y, area.right, y + diffH);
  fillRoundRect(diffBar, 9.0f, D2D1::ColorF(0.055f, 0.082f, 0.155f, 0.88f), D2D1::ColorF(1, 1, 1, 0.09f), 1.0f);
  drawText("AI 难度", makeRect(diffBar.left + 10.0f, diffBar.top, diffBar.left + 60.0f, diffBar.bottom),
           fmtTiny_.Get(), colorFromHex(0x94a3b8));
  struct DiffOpt { const char* id; const char* label; uint32_t activeHex; uint32_t borderHex; };
  const DiffOpt diffOpts[3] = {
      {"easy", "简单", 0x059669, 0x6ee7b7},
      {"normal", "普通", 0x2563eb, 0x93c5fd},
      {"hard", "困难", 0xdc2626, 0xfca5a5},
  };
  float segGap = 5.0f;
  float segStartX = diffBar.left + 64.0f;
  float segW = (diffBar.right - 5.0f - segStartX - segGap * 2.0f) / 3.0f;
  for (int i = 0; i < 3; ++i) {
    float sx = segStartX + static_cast<float>(i) * (segW + segGap);
    D2D1_RECT_F sr = makeRect(sx, diffBar.top + 3.0f, sx + segW, diffBar.bottom - 3.0f);
    bool active = (ui.botDifficulty == diffOpts[i].id);
    fillRoundRect(sr, 6.5f,
                  active ? colorFromHex(diffOpts[i].activeHex, 0.90f) : D2D1::ColorF(1, 1, 1, 0.04f),
                  active ? colorFromHex(diffOpts[i].borderHex, 0.85f) : D2D1::ColorF(0, 0, 0, 0),
                  active ? 1.1f : 0.0f);
    drawText(diffOpts[i].label, sr, fmtTiny_.Get(),
             active ? D2D1::ColorF(1, 1, 1, 1) : colorFromHex(0x94a3b8), DWRITE_TEXT_ALIGNMENT_CENTER);
    addHit(sr, UiAction::SetBotDifficulty, diffOpts[i].id, i);
  }

  y = diffBar.bottom + (compact ? 8.0f : 11.0f);

  // =========================================================================
  // 3. SIDE-BY-SIDE DUAL DARK PVP CARDS (联机快速匹配 | 好友房间 — 1:1 lobby.png)
  // =========================================================================
  float pvpH = std::clamp(availH * 0.128f, 74.0f, 88.0f);
  float cardGap = 10.0f;
  float leftCardW = (w - cardGap) * 0.475f;
  D2D1_RECT_F qmCard = makeRect(area.left, y, area.left + leftCardW, y + pvpH);
  D2D1_RECT_F rmCard = makeRect(qmCard.right + cardGap, y, area.right, y + pvpH);

  // Left Card: 联机快速匹配 (PVP)
  fillRoundRect(qmCard, 14.0f, colorFromHex(0x131d37, 0.94f), colorFromHex(0x60a5fa, 0.30f), 1.2f);
  // Target bullseye vector icon
  {
    float icx = qmCard.left + 20.0f;
    float icy = qmCard.top + 22.0f;
    brush_->SetColor(colorFromHex(0x38bdf8));
    dc_->DrawEllipse(D2D1::Ellipse(D2D1::Point2F(icx, icy), 8.0f, 8.0f), brush_.Get(), 1.8f);
    brush_->SetColor(colorFromHex(0xfef08a));
    dc_->DrawEllipse(D2D1::Ellipse(D2D1::Point2F(icx, icy), 4.2f, 4.2f), brush_.Get(), 1.5f);
    brush_->SetColor(colorFromHex(0xf59e0b));
    dc_->FillEllipse(D2D1::Ellipse(D2D1::Point2F(icx, icy), 1.8f, 1.8f), brush_.Get());
  }
  drawText("联机快速匹配", makeRect(qmCard.left + 33.0f, qmCard.top + 10.0f, qmCard.right - 8.0f, qmCard.top + 34.0f),
           fmtHeading_.Get(), D2D1::ColorF(1, 1, 1, 0.98f));
  drawText("自动匹配局域网对手", makeRect(qmCard.left + 12.0f, qmCard.bottom - 28.0f, qmCard.right - 48.0f, qmCard.bottom - 8.0f),
           fmtTiny_.Get(), colorFromHex(0x94a3b8));
  D2D1_RECT_F pvpBadge = makeRect(qmCard.right - 44.0f, qmCard.bottom - 27.0f, qmCard.right - 10.0f, qmCard.bottom - 9.0f);
  fillRoundRect(pvpBadge, 6.0f, colorFromHex(0x1e3a8a, 0.85f), colorFromHex(0x60a5fa, 0.72f), 1.0f);
  drawText("PVP", pvpBadge, fmtTiny_.Get(), colorFromHex(0xbfdbfe), DWRITE_TEXT_ALIGNMENT_CENTER);
  addHit(qmCard, UiAction::QuickMatch);

  // Right Card: 好友房间 (创建 + 输入房号 + 3D 蓝色加入)
  fillRoundRect(rmCard, 14.0f, colorFromHex(0x151c37, 0.94f), colorFromHex(0xa78bfa, 0.30f), 1.2f);
  // Purple room portal icon
  {
    float icx = rmCard.left + 19.0f;
    float icy = rmCard.top + 22.0f;
    fillRoundRect(makeRect(icx - 7.5f, icy - 7.5f, icx + 7.5f, icy + 7.5f), 4.0f,
                  colorFromHex(0x7c3aed, 0.32f), colorFromHex(0xc084fc), 1.4f);
    fillRoundRect(makeRect(icx - 3.0f, icy - 2.5f, icx + 3.0f, icy + 7.0f), 2.0f,
                  D2D1::ColorF(0, 0, 0, 0), colorFromHex(0xe9d5ff), 1.3f);
  }
  drawText("好友房间", makeRect(rmCard.left + 32.0f, rmCard.top + 10.0f, rmCard.right - 56.0f, rmCard.top + 34.0f),
           fmtHeading_.Get(), D2D1::ColorF(1, 1, 1, 0.98f));

  D2D1_RECT_F createBtn = makeRect(rmCard.right - 54.0f, rmCard.top + 10.0f, rmCard.right - 9.0f, rmCard.top + 33.0f);
  fillRoundRect(createBtn, 8.0f, colorFromHex(0x232f50, 0.92f), D2D1::ColorF(1, 1, 1, 0.22f), 1.0f);
  drawText("创建", createBtn, fmtTiny_.Get(), D2D1::ColorF(1, 1, 1, 0.96f), DWRITE_TEXT_ALIGNMENT_CENTER);
  addHit(createBtn, UiAction::CreateRoom);

  float rowB = rmCard.bottom - 9.0f;
  float rowT = rowB - 30.0f;
  float joinW = 50.0f;
  bool codeFocused = (ui.focusedField == FocusField::RoomCode);
  D2D1_RECT_F codeBox = makeRect(rmCard.left + 9.0f, rowT, rmCard.right - 9.0f - joinW - 6.0f, rowB);
  fillRoundRect(codeBox, 8.0f, colorFromHex(0x0a1020, 0.95f),
                codeFocused ? colorFromHex(0x38bdf8) : D2D1::ColorF(1, 1, 1, 0.16f), codeFocused ? 1.6f : 1.0f);
  std::string codeDisp = ui.roomCodeInput.empty() && !codeFocused
                             ? "输入房号"
                             : (ui.roomCodeInput + (codeFocused && std::fmod(ui.timeSec, 1.0f) < 0.5f ? "|" : ""));
  drawText(codeDisp, codeBox, fmtSmall_.Get(),
           ui.roomCodeInput.empty() && !codeFocused ? colorFromHex(0x64748b) : D2D1::ColorF(1, 1, 1, 1),
           DWRITE_TEXT_ALIGNMENT_CENTER);
  addHit(codeBox, UiAction::FocusRoomCode);

  D2D1_RECT_F joinBtn = makeRect(rmCard.right - 9.0f - joinW, rowT, rmCard.right - 9.0f, rowB);
  fillRoundRect(makeRect(joinBtn.left, joinBtn.top + 2.0f, joinBtn.right, joinBtn.bottom + 1.5f), 8.5f, colorFromHex(0x1d4ed8));
  fillRoundRect(joinBtn, 8.5f, colorFromHex(0x3b82f6), colorFromHex(0x93c5fd, 0.72f), 1.0f);
  drawText("加入", joinBtn, fmtSmall_.Get(), D2D1::ColorF(1, 1, 1, 1), DWRITE_TEXT_ALIGNMENT_CENTER);
  addHit(joinBtn, UiAction::JoinRoom);

  y = rmCard.bottom + (compact ? 8.0f : 12.0f);

  // =========================================================================
  // 4. CURRENT BATTLE DECK CARD (4×2 Grid — 1:1 lobby.png)
  // =========================================================================
  D2D1_RECT_F deckPanel = makeRect(area.left, y, area.right, area.bottom);
  fillRoundRect(deckPanel, 16.0f, colorFromHex(0x121c36, 0.94f), D2D1::ColorF(0.62f, 0.74f, 0.96f, 0.22f), 1.2f);

  float dPad = 12.0f;
  float hdrTop = deckPanel.top + 10.0f;
  float hdrH = 26.0f;

  drawText("当前出战卡组", makeRect(deckPanel.left + dPad, hdrTop, deckPanel.left + dPad + 104.0f, hdrTop + hdrH),
           fmtHeading_.Get(), D2D1::ColorF(1, 1, 1, 1));

  // Purple Average Cost Pill with mini teardrop icon ("均费 3.5")
  char avgVal[32];
  std::snprintf(avgVal, sizeof(avgVal), "均费 %.1f", calcAvgCost(ui.deck));
  D2D1_RECT_F avgPill = makeRect(deckPanel.left + dPad + 102.0f, hdrTop + 1.0f, deckPanel.left + dPad + 184.0f, hdrTop + hdrH - 1.0f);
  fillRoundRect(avgPill, 12.0f, colorFromHex(0x7e22ce, 0.34f), colorFromHex(0xc084fc, 0.62f), 1.1f);
  drawElixirDropBadge(avgPill.left + 13.0f, (avgPill.top + avgPill.bottom) * 0.5f + 0.5f, 12.0f, "", true);
  drawText(avgVal, makeRect(avgPill.left + 21.0f, avgPill.top, avgPill.right - 6.0f, avgPill.bottom),
           fmtSmall_.Get(), colorFromHex(0xf3e8ff), DWRITE_TEXT_ALIGNMENT_CENTER);

  // Gold-bordered "调整卡组 ›" button switching straight to Deck tab
  D2D1_RECT_F editDeckR = makeRect(deckPanel.right - dPad - 82.0f, hdrTop, deckPanel.right - dPad, hdrTop + hdrH);
  fillRoundRect(editDeckR, 10.0f, colorFromHex(0xf59e0b, 0.14f), colorFromHex(0xfbbf24, 0.68f), 1.1f);
  drawText("调整卡组 ›", editDeckR, fmtSmall_.Get(), colorFromHex(0xfde047), DWRITE_TEXT_ALIGNMENT_CENTER);
  addHit(editDeckR, UiAction::SwitchTab, {}, static_cast<int>(LobbyTab::Deck));

  // 4×2 Card Grid with rarity glow, rounded art, dark nameplate & 3D purple teardrop cost badge
  float gridTop = hdrTop + hdrH + 10.0f;
  float gridBot = deckPanel.bottom - 12.0f;
  float gridW = deckPanel.right - deckPanel.left - dPad * 2.0f;
  float gridH = std::max(140.0f, gridBot - gridTop);
  float slotGap = 8.0f;
  float slotW = (gridW - slotGap * 3.0f) / 4.0f;
  float slotH = std::clamp((gridH - slotGap) * 0.5f, 68.0f, 134.0f);

  for (size_t i = 0; i < 8; ++i) {
    int row = static_cast<int>(i / 4);
    int col = static_cast<int>(i % 4);
    float sx = deckPanel.left + dPad + static_cast<float>(col) * (slotW + slotGap);
    float sy = gridTop + static_cast<float>(row) * (slotH + slotGap);
    D2D1_RECT_F sr = makeRect(sx, sy, sx + slotW, sy + slotH);

    const CardDef* c = (i < ui.deck.size()) ? findCard(ui.deck[i]) : nullptr;
    if (c && (c->rarity == CardRarity::Epic || c->rarity == CardRarity::Legendary)) {
      fillRoundRect(makeRect(sr.left - 2.0f, sr.top - 2.0f, sr.right + 2.0f, sr.bottom + 2.0f),
                    13.0f, colorFromHex(rarityHex(c->rarity), 0.22f));
    }
    D2D1_COLOR_F border = c ? colorFromHex(rarityHex(c->rarity), 0.90f) : D2D1::ColorF(1, 1, 1, 0.16f);
    fillRoundRect(sr, 11.0f, colorFromHex(0x0b1020, 0.96f), border, 1.7f);

    if (c) {
      float nameH = compact ? 18.0f : 22.0f;
      D2D1_RECT_F imgR = makeRect(sr.left + 2.5f, sr.top + 2.5f, sr.right - 2.5f, sr.bottom - nameH);
      if (auto* bmp = getArt(c->id)) {
        drawRoundedArt(bmp, imgR, 8.5f, 1.0f);
      } else {
        fillRoundRect(imgR, 8.5f, colorFromHex(c->accentHex, 0.58f));
      }

      D2D1_RECT_F nameR = makeRect(sr.left + 2.0f, sr.bottom - nameH, sr.right - 2.0f, sr.bottom - 2.0f);
      fillRoundRect(nameR, 7.5f, D2D1::ColorF(0.05f, 0.07f, 0.13f, 0.92f));
      drawText(c->name, nameR, compact ? fmtTiny_.Get() : fmtSmall_.Get(), D2D1::ColorF(1, 1, 1, 0.97f), DWRITE_TEXT_ALIGNMENT_CENTER);

      // 3D Glossy Purple Elixir Teardrop Badge overlapping top-left corner (1:1 lobby.png!)
      drawElixirDropBadge(sr.left + 8.5f, sr.top + 9.0f, compact ? 18.0f : 21.0f, std::to_string(c->cost), true);
    }
  }
}

void UiD2D::drawLobbyDeckTab(const UiViewState& ui, const D2D1_RECT_F& area) {
  char hdr[96];
  std::snprintf(hdr, sizeof(hdr), "点卡换装（自动保存）· 已选 %zu/8 · 均费 %.1f · 滚轮滚动",
                ui.deck.size(), calcAvgCost(ui.deck));
  drawText(hdr, makeRect(area.left, area.top, area.right, area.top + 20.0f), fmtSmall_.Get(), colorFromHex(0xcbd5e1));

  // Fixed Bottom Selected Card Inspector Panel
  float inspH = 104.0f;
  float inspTop = area.bottom - inspH;
  D2D1_RECT_F inspR = makeRect(area.left, inspTop, area.right, area.bottom);
  fillRoundRect(inspR, 12.0f, D2D1::ColorF(0.05f, 0.07f, 0.12f, 0.96f), colorFromHex(0x38bdf8, 0.40f), 1.2f);
  if (const CardDef* c = findCard(ui.inspectedCard)) {
    float imgSz = 84.0f;
    D2D1_RECT_F iImg = makeRect(inspR.left + 8.0f, inspR.top + 10.0f, inspR.left + 8.0f + imgSz, inspR.top + 10.0f + imgSz);
    if (auto* bmp = getArt(c->id)) {
      dc_->DrawBitmap(bmp, iImg, 1.0f, D2D1_INTERPOLATION_MODE_HIGH_QUALITY_CUBIC);
    }
    float tx = iImg.right + 10.0f;
    std::string title = std::string(c->name) + " · " + std::to_string(c->cost) + "费 (" + c->miniTag + ")";
    drawText(title, makeRect(tx, inspR.top + 6.0f, inspR.right - 8.0f, inspR.top + 26.0f), fmtBody_.Get(), colorFromHex(0xfef08a));
    drawText(c->extraLine, makeRect(tx, inspR.top + 24.0f, inspR.right - 8.0f, inspR.top + 40.0f), fmtTiny_.Get(), colorFromHex(0x93c5fd));
    drawText(c->summary, makeRect(tx, inspR.top + 40.0f, inspR.right - 8.0f, inspR.top + 74.0f), fmtTiny_.Get(), D2D1::ColorF(0.92f, 0.95f, 1.0f, 1.0f));
    drawText(c->counterTip, makeRect(tx, inspR.top + 74.0f, inspR.right - 8.0f, inspR.bottom - 4.0f), fmtTiny_.Get(), colorFromHex(0x67e8f9));
  }

  // Middle Scrollable Area: 4x2 Active Deck + 4-Column All 10 Card Pool
  D2D1_RECT_F clipR = makeRect(area.left, area.top + 24.0f, area.right, inspTop - 8.0f);
  dc_->PushAxisAlignedClip(clipR, D2D1_ANTIALIAS_MODE_PER_PRIMITIVE);

  float w = clipR.right - clipR.left;
  float gap = 7.0f;
  float cw = (w - gap * 3.0f) / 4.0f;
  float y = clipR.top - ui.deckScroll;

  auto addClippedHit = [&](const D2D1_RECT_F& r, UiAction act, const std::string& param, int idx) {
    D2D1_RECT_F cr = makeRect(r.left, std::max(r.top, clipR.top), r.right, std::min(r.bottom, clipR.bottom));
    if (cr.bottom > cr.top + 4.0f) addHit(cr, act, param, idx);
  };

  // Section 1: 4x2 Active Deck Grid
  drawText("出战卡组 (4×2)", makeRect(clipR.left, y, clipR.right, y + 18.0f), fmtTiny_.Get(), colorFromHex(0xfde68a));
  y += 20.0f;
  float activeCh = 94.0f;
  for (size_t i = 0; i < 8; ++i) {
    int row = static_cast<int>(i / 4);
    int col = static_cast<int>(i % 4);
    float cx = clipR.left + static_cast<float>(col) * (cw + gap);
    float cy = y + static_cast<float>(row) * (activeCh + gap);
    D2D1_RECT_F r = makeRect(cx, cy, cx + cw, cy + activeCh);
    if (r.bottom >= clipR.top && r.top <= clipR.bottom) {
      const CardDef* c = (i < ui.deck.size()) ? findCard(ui.deck[i]) : nullptr;
      bool inspected = (c && ui.inspectedCard == c->id);
      fillRoundRect(r, 9.0f, D2D1::ColorF(0.11f, 0.16f, 0.27f, 0.96f),
                    inspected ? colorFromHex(0x5ac8fa) : (c ? colorFromHex(rarityHex(c->rarity)) : D2D1::ColorF(1, 1, 1, 0.15f)),
                    inspected ? 2.0f : 1.3f);
      if (c) {
        D2D1_RECT_F imgR = makeRect(r.left + 4, r.top + 4, r.right - 4, r.bottom - 22);
        if (auto* bmp = getArt(c->id)) {
          dc_->DrawBitmap(bmp, imgR, 1.0f, D2D1_INTERPOLATION_MODE_HIGH_QUALITY_CUBIC);
        }
        drawElixirDropBadge(r.left + 11.0f, r.top + 11.5f, 18.0f, std::to_string(c->cost), true);
        drawText(c->name, makeRect(r.left + 2, r.bottom - 20, r.right - 2, r.bottom - 2),
                 fmtTiny_.Get(), D2D1::ColorF(1, 1, 1, 1), DWRITE_TEXT_ALIGNMENT_CENTER);
        addClippedHit(r, UiAction::ToggleDeckCard, c->id, static_cast<int>(i));
      }
    }
  }
  y += 2.0f * (activeCh + gap) + 6.0f;

  // Section 2: 4-Column All 10 Cards Pool
  drawText("全部卡牌池 (10 张 · 点击加入/移出)", makeRect(clipR.left, y, clipR.right, y + 18.0f), fmtTiny_.Get(), colorFromHex(0x94a3b8));
  y += 20.0f;
  float poolCh = 108.0f;
  const auto& cards = allCards();
  for (size_t i = 0; i < cards.size(); ++i) {
    int row = static_cast<int>(i / 4);
    int col = static_cast<int>(i % 4);
    float cx = clipR.left + static_cast<float>(col) * (cw + gap);
    float cy = y + static_cast<float>(row) * (poolCh + gap);
    D2D1_RECT_F r = makeRect(cx, cy, cx + cw, cy + poolCh);
    if (r.bottom >= clipR.top && r.top <= clipR.bottom) {
      const auto& c = cards[i];
      bool inDeck = std::find(ui.deck.begin(), ui.deck.end(), c.id) != ui.deck.end();
      bool inspected = (ui.inspectedCard == c.id);

      fillRoundRect(r, 9.0f,
                    inDeck ? D2D1::ColorF(0.11f, 0.16f, 0.27f, 0.96f) : D2D1::ColorF(0.07f, 0.09f, 0.14f, 0.88f),
                    inspected ? colorFromHex(0x5ac8fa) : (inDeck ? colorFromHex(rarityHex(c.rarity)) : D2D1::ColorF(1, 1, 1, 0.15f)),
                    inspected ? 2.0f : (inDeck ? 1.5f : 1.0f));

      D2D1_RECT_F imgR = makeRect(r.left + 4, r.top + 4, r.right - 4, r.bottom - 32);
      if (auto* bmp = getArt(c.id)) {
        dc_->DrawBitmap(bmp, imgR, inDeck ? 1.0f : 0.65f, D2D1_INTERPOLATION_MODE_HIGH_QUALITY_CUBIC);
      }

      drawElixirDropBadge(r.left + 11.0f, r.top + 11.5f, 18.0f, std::to_string(c.cost), inDeck);

      if (inDeck) {
        D2D1_RECT_F chkR = makeRect(r.right - 22, r.top + 4, r.right - 4, r.top + 21);
        fillRoundRect(chkR, 6.0f, colorFromHex(0x22c55e));
        drawText("✓", chkR, fmtTiny_.Get(), D2D1::ColorF(1, 1, 1, 1), DWRITE_TEXT_ALIGNMENT_CENTER);
      }

      drawText(c.name, makeRect(r.left + 2, r.bottom - 30, r.right - 2, r.bottom - 15),
               fmtSmall_.Get(), D2D1::ColorF(1, 1, 1, 1), DWRITE_TEXT_ALIGNMENT_CENTER);
      drawText(c.miniTag, makeRect(r.left + 2, r.bottom - 15, r.right - 2, r.bottom - 2),
               fmtTiny_.Get(), colorFromHex(0x94a3b8), DWRITE_TEXT_ALIGNMENT_CENTER);

      addClippedHit(r, UiAction::ToggleDeckCard, c.id, static_cast<int>(i));
    }
  }

  dc_->PopAxisAlignedClip();
}

void UiD2D::drawLobbyEncyTab(const UiViewState& ui, const D2D1_RECT_F& area) {
  drawText("全部 14 个实体图鉴（滚轮上下滚动浏览）",
           makeRect(area.left, area.top, area.right, area.top + 20.0f), fmtSmall_.Get(), colorFromHex(0x94a3b8));

  D2D1_RECT_F clipR = makeRect(area.left, area.top + 24.0f, area.right, area.bottom);
  dc_->PushAxisAlignedClip(clipR, D2D1_ANTIALIAS_MODE_PER_PRIMITIVE);

  const auto& entries = allEncyclopediaEntries();
  float rowH = 94.0f;
  float gap = 8.0f;
  float y = clipR.top - ui.encyScroll;

  for (const auto& e : entries) {
    D2D1_RECT_F r = makeRect(clipR.left, y, clipR.right - 2.0f, y + rowH);
    if (r.bottom >= clipR.top && r.top <= clipR.bottom) {
      fillRoundRect(r, 11.0f, D2D1::ColorF(0.08f, 0.11f, 0.17f, 0.94f), colorFromHex(e.accentHex, 0.55f), 1.2f);
      D2D1_RECT_F imgR = makeRect(r.left + 8.0f, r.top + 10.0f, r.left + 80.0f, r.top + 82.0f);
      if (auto* bmp = getArt(e.artRelPath)) {
        dc_->DrawBitmap(bmp, imgR, 1.0f, D2D1_INTERPOLATION_MODE_HIGH_QUALITY_CUBIC);
      } else {
        fillRoundRect(imgR, 8.0f, colorFromHex(e.accentHex, 0.45f));
      }
      float tx = imgR.right + 10.0f;
      drawText(e.title + " [" + e.subtitle + "]", makeRect(tx, r.top + 6.0f, r.right - 8.0f, r.top + 25.0f),
               fmtBody_.Get(), D2D1::ColorF(1, 1, 1, 1));
      drawText(e.statsLine, makeRect(tx, r.top + 25.0f, r.right - 8.0f, r.top + 42.0f),
               fmtTiny_.Get(), colorFromHex(0xfacc15));
      drawText(e.desc, makeRect(tx, r.top + 42.0f, r.right - 8.0f, r.bottom - 5.0f),
               fmtTiny_.Get(), colorFromHex(0xcbd5e1));
    }
    y += rowH + gap;
  }

  dc_->PopAxisAlignedClip();
}

void UiD2D::drawLobbyReplaysTab(const UiViewState& ui, const D2D1_RECT_F& area) {
  drawText("服务器对战战报（滚轮浏览）",
           makeRect(area.left, area.top, area.right - 88.0f, area.top + 26.0f), fmtSmall_.Get(), colorFromHex(0x94a3b8));

  D2D1_RECT_F refBtn = makeRect(area.right - 82.0f, area.top - 1.0f, area.right, area.top + 27.0f);
  fillRoundRect(refBtn, 8.0f, colorFromHex(0x0ea5e9, 0.90f), colorFromHex(0x7dd3fc, 0.7f));
  drawText(ui.replaysLoading ? "刷新中..." : "刷新战报", refBtn, fmtSmall_.Get(), D2D1::ColorF(1, 1, 1, 1), DWRITE_TEXT_ALIGNMENT_CENTER);
  addHit(refBtn, UiAction::RefreshReplays);

  D2D1_RECT_F clipR = makeRect(area.left, area.top + 32.0f, area.right, area.bottom);
  if (ui.replays.empty()) {
    std::string msg = ui.replaysLoading
                          ? "正在从服务器拉取对战记录..."
                          : (!ui.replaysError.empty() ? ui.replaysError : "暂无已记录战报（完成一局对战后点刷新即可查看）");
    fillRoundRect(makeRect(clipR.left, clipR.top + 12.0f, clipR.right, clipR.top + 96.0f), 12.0f,
                  D2D1::ColorF(0.08f, 0.11f, 0.17f, 0.90f), D2D1::ColorF(1, 1, 1, 0.14f));
    drawText(msg, makeRect(clipR.left + 14.0f, clipR.top + 12.0f, clipR.right - 14.0f, clipR.top + 96.0f),
             fmtSmall_.Get(), colorFromHex(0x94a3b8), DWRITE_TEXT_ALIGNMENT_CENTER);
    return;
  }

  dc_->PushAxisAlignedClip(clipR, D2D1_ANTIALIAS_MODE_PER_PRIMITIVE);
  float rowH = 114.0f;
  float gap = 8.0f;
  float y = clipR.top - ui.replayScroll;

  for (const auto& r : ui.replays) {
    D2D1_RECT_F box = makeRect(clipR.left, y, clipR.right - 2.0f, y + rowH);
    if (box.bottom >= clipR.top && box.top <= clipR.bottom) {
      bool isDraw = (r.winner == "draw");
      bool blueWon = (r.winner == "0");
      uint32_t accent = isDraw ? 0x94a3b8 : (blueWon ? 0x3b82f6 : 0xef4444);
      fillRoundRect(box, 12.0f, D2D1::ColorF(0.08f, 0.11f, 0.17f, 0.94f), colorFromHex(accent, 0.65f), 1.3f);

      std::string modeLabel = (r.mode == "pvp")
                                  ? "1v1 PVP"
                                  : ("人机(" + (r.botDifficulty == "easy" ? std::string("简单")
                                                   : (r.botDifficulty == "hard" ? std::string("困难") : std::string("普通"))) +
                                     ")");
      std::string resLabel = isDraw ? "平局" : (blueWon ? "蓝方胜" : "红方胜");
      std::string durStr = formatTimer(static_cast<float>(r.durationTicks) / 20.0f);
      std::string title = resLabel + " · 👑 " + std::to_string(r.crowns[0]) + ":" + std::to_string(r.crowns[1]) +
                          " · " + modeLabel + " · " + durStr;
      drawText(title, makeRect(box.left + 10.0f, box.top + 6.0f, box.right - 10.0f, box.top + 27.0f),
               fmtBody_.Get(), colorFromHex(isDraw ? 0xe2e8f0 : (blueWon ? 0x93c5fd : 0xfca5a5)));

      std::string reason = (r.winReason.empty() ? ("战报 " + r.id) : r.winReason) + " · " + std::to_string(r.actionCount) + "次操作";
      drawText(reason, makeRect(box.left + 10.0f, box.top + 27.0f, box.right - 10.0f, box.top + 46.0f),
               fmtSmall_.Get(), colorFromHex(0xfde68a));

      auto fmtDeck = [](const char* prefix, const std::vector<std::string>& dk) {
        std::string s = prefix;
        for (size_t i = 0; i < dk.size() && i < 4; ++i) {
          if (i > 0) s += "/";
          if (const CardDef* c = findCard(dk[i])) s += c->name;
          else s += dk[i];
        }
        if (dk.size() > 4) s += "...";
        return s;
      };
      float leftColRight = box.right - 130.0f;
      drawText(fmtDeck("蓝: ", r.deck0), makeRect(box.left + 10.0f, box.top + 52.0f, leftColRight, box.top + 76.0f),
               fmtTiny_.Get(), colorFromHex(0xbfdbfe));
      drawText(fmtDeck("红: ", r.deck1), makeRect(box.left + 10.0f, box.top + 76.0f, leftColRight, box.bottom - 8.0f),
               fmtTiny_.Get(), colorFromHex(0xfecaca));

      // Portrait Bottom-Right "▶ 观看 3D 回放" Button (clamped to clipR)
      D2D1_RECT_F watchR = makeRect(box.right - 124.0f, box.top + 56.0f, box.right - 10.0f, box.bottom - 12.0f);
      fillRoundRect(watchR, 10.0f, colorFromHex(0x2563eb, 0.95f), colorFromHex(0x93c5fd, 0.85f), 1.3f);
      drawText("▶ 观看 3D 回放", watchR, fmtSmall_.Get(), D2D1::ColorF(1, 1, 1, 1), DWRITE_TEXT_ALIGNMENT_CENTER);
      D2D1_RECT_F clippedWatchR = makeRect(
          watchR.left,
          std::max(watchR.top, clipR.top),
          watchR.right,
          std::min(watchR.bottom, clipR.bottom));
      if (clippedWatchR.bottom > clippedWatchR.top + 4.0f) {
        addHit(clippedWatchR, UiAction::WatchReplay, r.id);
      }
    }
    y += rowH + gap;
  }
  dc_->PopAxisAlignedClip();
}

void UiD2D::drawSettingsModal(const UiViewState& ui, float W, float H) {
  D2D1_RECT_F full = makeRect(0, 0, W, H);
  brush_->SetColor(D2D1::ColorF(0.02f, 0.04f, 0.08f, 0.76f));
  dc_->FillRectangle(full, brush_.Get());
  addHit(full, UiAction::CloseSettings);

  float mw = std::min(W - 22.0f, 444.0f);
  float mh = std::min(H - 28.0f, 448.0f);
  D2D1_RECT_F box = makeRect((W - mw) * 0.5f, (H - mh) * 0.5f, (W + mw) * 0.5f, (H + mh) * 0.5f);
  fillRoundRect(box, 18.0f, colorFromHex(0x0d1428, 0.98f), colorFromHex(0x60a5fa, 0.65f), 1.5f);
  addHit(box, UiAction::ModalBackdrop);

  drawGearIcon(box.left + 26.0f, box.top + 28.0f, 8.5f, colorFromHex(0x93c5fd));
  drawText("游戏与画质设置",
           makeRect(box.left + 40.0f, box.top + 13.0f, box.right - 72.0f, box.top + 43.0f),
           fmtHeading_.Get(), D2D1::ColorF(1, 1, 1, 1));
  D2D1_RECT_F closeR = makeRect(box.right - 64.0f, box.top + 14.0f, box.right - 16.0f, box.top + 40.0f);
  fillRoundRect(closeR, 9.0f, colorFromHex(0x2563eb, 0.92f), colorFromHex(0x93c5fd, 0.65f));
  drawText("完成", closeR, fmtSmall_.Get(), D2D1::ColorF(1, 1, 1, 1), DWRITE_TEXT_ALIGNMENT_CENTER);
  addHit(closeR, UiAction::CloseSettings);

  float y = box.top + 52.0f;
  float left = box.left + 16.0f;
  float right = box.right - 16.0f;
  float rowH = 32.0f;

  // Section 1: Graphics Quality (Real-time)
  drawText("画质预设（默认「高」100% 原画无损 · 实时生效）", makeRect(left, y, right, y + 16.0f), fmtTiny_.Get(), colorFromHex(0x94a3b8));
  y += 20.0f;
  const std::pair<const char*, const char*> presets[5] = {
      {"ultra", "极致"}, {"high", "高"}, {"medium", "中"}, {"low", "低"}, {"custom", "自定义"}};
  float pw = (right - left - 20.0f) / 5.0f;
  for (int i = 0; i < 5; ++i) {
    float px = left + static_cast<float>(i) * (pw + 5.0f);
    D2D1_RECT_F pr = makeRect(px, y, px + pw, y + rowH);
    bool act = (ui.graphics.preset == presets[i].first);
    fillRoundRect(pr, 8.5f, act ? colorFromHex(0x2563eb, 0.95f) : colorFromHex(0x1a2440, 0.88f),
                  act ? colorFromHex(0x93c5fd) : D2D1::ColorF(1, 1, 1, 0.14f), act ? 1.4f : 1.0f);
    drawText(presets[i].second, pr, fmtSmall_.Get(), D2D1::ColorF(1, 1, 1, 1), DWRITE_TEXT_ALIGNMENT_CENTER);
    if (i < 4) addHit(pr, UiAction::SetGfxPreset, presets[i].first, i);
  }
  y += rowH + 12.0f;

  auto drawOptionRow = [&](const char* label, const std::vector<std::tuple<const char*, int, bool>>& opts, UiAction act) {
    drawText(label, makeRect(left, y, left + 74.0f, y + rowH), fmtSmall_.Get(), colorFromHex(0xe2e8f0));
    float startX = left + 78.0f;
    float gap = 6.0f;
    float ow = (right - startX - gap * static_cast<float>(opts.size() - 1)) / static_cast<float>(opts.size());
    for (size_t i = 0; i < opts.size(); ++i) {
      float ox = startX + static_cast<float>(i) * (ow + gap);
      D2D1_RECT_F r = makeRect(ox, y + 1.5f, ox + ow, y + rowH - 1.5f);
      bool sel = std::get<2>(opts[i]);
      fillRoundRect(r, 8.0f, sel ? colorFromHex(0x0ea5e9, 0.92f) : colorFromHex(0x1a2440, 0.86f),
                    sel ? colorFromHex(0x7dd3fc) : D2D1::ColorF(1, 1, 1, 0.14f), sel ? 1.3f : 1.0f);
      drawText(std::get<0>(opts[i]), r, fmtSmall_.Get(), D2D1::ColorF(1, 1, 1, 1), DWRITE_TEXT_ALIGNMENT_CENTER);
      addHit(r, act, {}, std::get<1>(opts[i]));
    }
    y += rowH + 10.0f;
  };

  drawOptionRow("方向阴影",
                {{"2048²", 2048, ui.graphics.shadowSize == 2048},
                 {"1024²", 1024, ui.graphics.shadowSize == 1024},
                 {"关闭", 0, ui.graphics.shadowSize == 0}},
                UiAction::SetGfxShadow);

  drawOptionRow("渲染比例",
                {{"100%", 100, ui.graphics.renderScalePct == 100},
                 {"85%", 85, ui.graphics.renderScalePct == 85},
                 {"70%", 70, ui.graphics.renderScalePct == 70}},
                UiAction::SetGfxScale);

  drawOptionRow("抗锯齿",
                {{"4× MSAA", 1, ui.graphics.msaaEnabled},
                 {"关闭", 0, !ui.graphics.msaaEnabled}},
                UiAction::ToggleGfxMsaa);

  drawOptionRow("战斗粒子",
                {{"完整特效", 1, ui.graphics.fullParticles},
                 {"精简省电", 0, !ui.graphics.fullParticles}},
                UiAction::ToggleGfxParticles);

  // Hairline section separator
  y += 4.0f;
  brush_->SetColor(D2D1::ColorF(1, 1, 1, 0.12f));
  dc_->DrawLine(D2D1::Point2F(left, y), D2D1::Point2F(right, y), brush_.Get(), 1.0f);
  y += 10.0f;

  // Section 2: Server Connection & Practice Debugging (cleanly moved out of Lobby Home!)
  drawText("联机服务器与人机练习选项", makeRect(left, y, right, y + 18.0f), fmtSmall_.Get(), colorFromHex(0x93c5fd));
  y += 22.0f;

  // Server Address Input + Reconnect Button
  drawText("服务器", makeRect(left, y, left + 56.0f, y + 34.0f), fmtSmall_.Get(), colorFromHex(0xe2e8f0));
  bool srvFocused = (ui.focusedField == FocusField::ServerAddress);
  D2D1_RECT_F srvBox = makeRect(left + 60.0f, y, right - 68.0f, y + 34.0f);
  fillRoundRect(srvBox, 8.5f, colorFromHex(0x070c18, 0.96f),
                srvFocused ? colorFromHex(0x38bdf8) : D2D1::ColorF(1, 1, 1, 0.20f), srvFocused ? 1.6f : 1.0f);
  std::string srvText = ui.serverInput + (srvFocused && std::fmod(ui.timeSec, 1.0f) < 0.5f ? "|" : "");
  drawText(srvText, makeRect(srvBox.left + 10.0f, srvBox.top, srvBox.right - 10.0f, srvBox.bottom),
           fmtSmall_.Get(), D2D1::ColorF(1, 1, 1, 1));
  addHit(srvBox, UiAction::FocusServer);

  D2D1_RECT_F connBtn = makeRect(right - 62.0f, y, right, y + 34.0f);
  fillRoundRect(connBtn, 8.5f, colorFromHex(0x0ea5e9, 0.94f), colorFromHex(0x7dd3fc, 0.80f));
  drawText("重连", connBtn, fmtSmall_.Get(), D2D1::ColorF(1, 1, 1, 1), DWRITE_TEXT_ALIGNMENT_CENTER);
  addHit(connBtn, UiAction::ApplyServer);
  y += 42.0f;

  // Infinite Elixir Practice Toggle (Default OFF)
  drawText("人机无限圣水 (∞)", makeRect(left, y, right - 122.0f, y + 34.0f), fmtSmall_.Get(), colorFromHex(0xe2e8f0));
  bool infOn = ui.infiniteElixirPref;
  D2D1_RECT_F infBtn = makeRect(right - 114.0f, y, right, y + 34.0f);
  fillRoundRect(infBtn, 9.0f,
                infOn ? colorFromHex(0x7c3aed, 0.94f) : colorFromHex(0x1a2440, 0.90f),
                infOn ? colorFromHex(0xd8b4fe) : D2D1::ColorF(1, 1, 1, 0.18f), 1.3f);
  drawText(infOn ? "∞ 已开启" : "∞ 已关闭", infBtn, fmtSmall_.Get(), D2D1::ColorF(1, 1, 1, 1), DWRITE_TEXT_ALIGNMENT_CENTER);
  addHit(infBtn, UiAction::ToggleInfiniteLobby);

  drawText("快捷键：1~4 选牌 · 拖拽/点击部署 · 右键/Esc 取消 · M 静音",
           makeRect(left, box.bottom - 28.0f, right, box.bottom - 8.0f),
           fmtTiny_.Get(), colorFromHex(0x94a3b8), DWRITE_TEXT_ALIGNMENT_CENTER);
}

void UiD2D::drawWaitingModal(const UiViewState& ui, float W, float H) {
  D2D1_RECT_F full = makeRect(0, 0, W, H);
  brush_->SetColor(D2D1::ColorF(0.02f, 0.04f, 0.08f, 0.68f));
  dc_->FillRectangle(full, brush_.Get());
  addHit(full, UiAction::ModalBackdrop);

  float mw = std::min(W - 28.0f, 380.0f), mh = 224.0f;
  D2D1_RECT_F box = makeRect((W - mw) * 0.5f, (H - mh) * 0.5f, (W + mw) * 0.5f, (H + mh) * 0.5f);
  fillRoundRect(box, 16.0f, D2D1::ColorF(0.07f, 0.10f, 0.16f, 0.96f), colorFromHex(0x38bdf8, 0.65f), 1.6f);

  std::string title = (ui.waitingMode == "room") ? "好友房间已创建，等待加入..." : "正在快速匹配对手...";
  drawText(title, makeRect(box.left + 14, box.top + 20, box.right - 14, box.top + 54),
           fmtHeading_.Get(), D2D1::ColorF(1, 1, 1, 1), DWRITE_TEXT_ALIGNMENT_CENTER);

  if (!ui.waitingCode.empty()) {
    drawText("房间号：" + ui.waitingCode, makeRect(box.left + 14, box.top + 66, box.right - 14, box.top + 122),
             fmtBigNum_.Get(), colorFromHex(0xfacc15), DWRITE_TEXT_ALIGNMENT_CENTER);
  } else {
    int dots = static_cast<int>(ui.timeSec * 2.5f) % 4;
    std::string anim = "匹配中" + std::string(static_cast<size_t>(dots), '.');
    drawText(anim, makeRect(box.left + 14, box.top + 72, box.right - 14, box.top + 114),
             fmtTitle_.Get(), colorFromHex(0x60a5fa), DWRITE_TEXT_ALIGNMENT_CENTER);
  }

  D2D1_RECT_F cancelR = makeRect(box.left + 72, box.bottom - 60, box.right - 72, box.bottom - 18);
  fillRoundRect(cancelR, 11.0f, colorFromHex(0x991b1b, 0.92f), colorFromHex(0xf87171, 0.7f));
  drawText("取消匹配", cancelR, fmtBody_.Get(), D2D1::ColorF(1, 1, 1, 1), DWRITE_TEXT_ALIGNMENT_CENTER);
  addHit(cancelR, UiAction::CancelWaiting);
}

void UiD2D::drawResultModal(const UiViewState& ui, float W, float H) {
  D2D1_RECT_F full = makeRect(0, 0, W, H);
  brush_->SetColor(D2D1::ColorF(0.02f, 0.04f, 0.08f, 0.70f));
  dc_->FillRectangle(full, brush_.Get());
  addHit(full, UiAction::ModalBackdrop);

  float mw = std::min(W - 28.0f, 396.0f), mh = 254.0f;
  D2D1_RECT_F box = makeRect((W - mw) * 0.5f, (H - mh) * 0.5f, (W + mw) * 0.5f, (H + mh) * 0.5f);

  bool isDraw = (ui.resultWinner == "draw");
  bool isWin = (!isDraw && ui.resultWinner == std::to_string(ui.resultMySide));
  uint32_t accent = isDraw ? 0x94a3b8 : (isWin ? 0xfacc15 : 0xf87171);

  fillRoundRect(box, 18.0f, D2D1::ColorF(0.06f, 0.08f, 0.14f, 0.96f), colorFromHex(accent, 0.85f), 2.0f);
  drawText(isDraw ? "平局！" : (isWin ? "🏆 胜利！" : "惜败"),
           makeRect(box.left + 14, box.top + 18, box.right - 14, box.top + 66),
           fmtBigNum_.Get(), colorFromHex(accent), DWRITE_TEXT_ALIGNMENT_CENTER);

  int myC = ui.resultCrowns[ui.resultMySide == 0 ? 0 : 1];
  int enC = ui.resultCrowns[ui.resultMySide == 0 ? 1 : 0];
  drawText("己方 👑 " + std::to_string(myC) + "  :  " + std::to_string(enC) + " 👑 对手",
           makeRect(box.left + 14, box.top + 74, box.right - 14, box.top + 110),
           fmtTitle_.Get(), D2D1::ColorF(1, 1, 1, 1), DWRITE_TEXT_ALIGNMENT_CENTER);
  drawText(ui.resultReason, makeRect(box.left + 18, box.top + 114, box.right - 18, box.top + 158),
           fmtBody_.Get(), colorFromHex(0xcbd5e1), DWRITE_TEXT_ALIGNMENT_CENTER);

  D2D1_RECT_F againR = makeRect(box.left + 22, box.bottom - 64, box.left + mw * 0.5f - 6, box.bottom - 20);
  fillRoundRect(againR, 11.0f, colorFromHex(0x2563eb, 0.95f), colorFromHex(0x93c5fd, 0.8f));
  drawText("再来一局", againR, fmtBody_.Get(), D2D1::ColorF(1, 1, 1, 1), DWRITE_TEXT_ALIGNMENT_CENTER);
  addHit(againR, UiAction::PlayAgain);

  D2D1_RECT_F lobbyR = makeRect(box.left + mw * 0.5f + 6, box.bottom - 64, box.right - 22, box.bottom - 20);
  fillRoundRect(lobbyR, 11.0f, colorFromHex(0x334155, 0.92f), D2D1::ColorF(1, 1, 1, 0.25f));
  drawText("返回大厅", lobbyR, fmtBody_.Get(), D2D1::ColorF(1, 1, 1, 1), DWRITE_TEXT_ALIGNMENT_CENTER);
  addHit(lobbyR, UiAction::BackToLobby);
}

void UiD2D::drawReconnectBanner(const UiViewState& ui, float W) {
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

void UiD2D::drawToast(const UiViewState& ui, float W) {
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
    const UiViewState& ui,
    const GameStateSnapshot* snap,
    const Renderer3D& renderer,
    float width,
    float height) {
  if (!dc_ || !targetBitmap_) return;
  hitRects_.clear();

  dc_->BeginDraw();
  dc_->SetTransform(D2D1::Matrix3x2F::Identity());

  if (ui.screen == ScreenMode::Splash) {
    if (ui.splashStage == SplashStage::Exiting) {
      drawLobby(ui, width, height);
      hitRects_.clear();  // Ignore stray clicks while splash fades out
    }
    drawSplashOverlay(ui, width, height);
    drawToast(ui, width);
    dc_->EndDraw();
    return;
  }

  if (snap && (ui.screen == ScreenMode::Battle || ui.screen == ScreenMode::Result)) {
    drawWorldHud(ui, *snap, renderer);
    drawBattleChrome(ui, *snap, width, height);
    drawOuterPhoneRim(width, height);
  } else if (snap && ui.screen == ScreenMode::Replay) {
    drawWorldHud(ui, *snap, renderer);
    drawReplayHud(ui, *snap, width, height);
    drawOuterPhoneRim(width, height);
  }

  if (ui.screen == ScreenMode::Lobby) {
    drawLobby(ui, width, height);
  } else if (ui.screen == ScreenMode::Waiting) {
    drawLobby(ui, width, height);
    drawWaitingModal(ui, width, height);
  } else if (ui.screen == ScreenMode::Result) {
    drawResultModal(ui, width, height);
  }

  if (ui.settingsModalOpen) {
    drawSettingsModal(ui, width, height);
  }

  drawReconnectBanner(ui, width);
  // Topmost Toast is ALWAYS drawn dead last so modals never occlude it!
  drawToast(ui, width);

  dc_->EndDraw();
}

}  // namespace qr
