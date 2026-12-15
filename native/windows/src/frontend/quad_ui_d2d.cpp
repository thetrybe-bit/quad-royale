#include "ui_d2d.hpp"

#include <algorithm>
#include <cctype>
#include <cmath>
#include <cstdio>

namespace qr {

using Microsoft::WRL::ComPtr;
using namespace qr::quadui;

namespace {

constexpr float kPiQ = 3.1415926535f;

inline float clampf(float v, float lo, float hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

inline D2D1_RECT_F makeRectQ(float l, float t, float r, float b) {
  return D2D1::RectF(l, t, r, b);
}

inline D2D1_RECT_F toD2DRect(const QuadRect& q) {
  return D2D1::RectF(q.x, q.y, q.x + q.w, q.y + q.h);
}

std::wstring utf8ToWideQ(const std::string& utf8) {
  if (utf8.empty()) return {};
  int n = MultiByteToWideChar(CP_UTF8, 0, utf8.data(), static_cast<int>(utf8.size()), nullptr, 0);
  if (n <= 0) return {};
  std::wstring out(static_cast<size_t>(n), L'\0');
  MultiByteToWideChar(CP_UTF8, 0, utf8.data(), static_cast<int>(utf8.size()), out.data(), n);
  return out;
}

bool isPureAsciiDisplay(const std::string& utf8) {
  if (utf8.empty()) return false;
  for (unsigned char c : utf8) {
    if (c >= 0x80) return false;
  }
  return true;
}

int hexValQ(char c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'a' && c <= 'f') return 10 + (c - 'a');
  if (c >= 'A' && c <= 'F') return 10 + (c - 'A');
  return -1;
}

D2D1_COLOR_F parseHexColor(const std::string& raw, float alphaMul = 1.0f, D2D1_COLOR_F fallback = D2D1::ColorF(1, 1, 1, 1)) {
  if (raw.empty()) {
    fallback.a *= alphaMul;
    return fallback;
  }
  std::string s = raw;
  if (s.front() == '#') s = s.substr(1);
  else if (s.size() > 2 && s[0] == '0' && (s[1] == 'x' || s[1] == 'X')) s = s.substr(2);

  if (s.size() == 3) {
    int r = hexValQ(s[0]), g = hexValQ(s[1]), b = hexValQ(s[2]);
    if (r >= 0 && g >= 0 && b >= 0) {
      return D2D1::ColorF((r * 17) / 255.0f, (g * 17) / 255.0f, (b * 17) / 255.0f, alphaMul);
    }
  } else if (s.size() == 6) {
    int r = hexValQ(s[0]) * 16 + hexValQ(s[1]);
    int g = hexValQ(s[2]) * 16 + hexValQ(s[3]);
    int b = hexValQ(s[4]) * 16 + hexValQ(s[5]);
    if (r >= 0 && g >= 0 && b >= 0) {
      return D2D1::ColorF(r / 255.0f, g / 255.0f, b / 255.0f, alphaMul);
    }
  } else if (s.size() == 8) {
    int a = hexValQ(s[0]) * 16 + hexValQ(s[1]);
    int r = hexValQ(s[2]) * 16 + hexValQ(s[3]);
    int g = hexValQ(s[4]) * 16 + hexValQ(s[5]);
    int b = hexValQ(s[6]) * 16 + hexValQ(s[7]);
    if (a >= 0 && r >= 0 && g >= 0 && b >= 0) {
      return D2D1::ColorF(r / 255.0f, g / 255.0f, b / 255.0f, (a / 255.0f) * alphaMul);
    }
  }
  fallback.a *= alphaMul;
  return fallback;
}

D2D1_COLOR_F darkenColor(D2D1_COLOR_F c, float factor) {
  return D2D1::ColorF(c.r * factor, c.g * factor, c.b * factor, c.a);
}

ComPtr<ID2D1LinearGradientBrush> makeVertGrad2(
    ID2D1DeviceContext* dc, float x, float yTop, float yBot,
    D2D1_COLOR_F topC, D2D1_COLOR_F botC) {
  D2D1_GRADIENT_STOP stops[2] = {{0.0f, topC}, {1.0f, botC}};
  ComPtr<ID2D1GradientStopCollection> gsc;
  ComPtr<ID2D1LinearGradientBrush> lg;
  if (SUCCEEDED(dc->CreateGradientStopCollection(stops, 2, &gsc))) {
    dc->CreateLinearGradientBrush(
        D2D1::LinearGradientBrushProperties(D2D1::Point2F(x, yTop), D2D1::Point2F(x, yBot)),
        gsc.Get(), &lg);
  }
  return lg;
}

ComPtr<ID2D1LinearGradientBrush> makeVertGrad3(
    ID2D1DeviceContext* dc, float x, float yTop, float yBot,
    D2D1_COLOR_F c0, D2D1_COLOR_F c1, D2D1_COLOR_F c2) {
  D2D1_GRADIENT_STOP stops[3] = {{0.0f, c0}, {0.5f, c1}, {1.0f, c2}};
  ComPtr<ID2D1GradientStopCollection> gsc;
  ComPtr<ID2D1LinearGradientBrush> lg;
  if (SUCCEEDED(dc->CreateGradientStopCollection(stops, 3, &gsc))) {
    dc->CreateLinearGradientBrush(
        D2D1::LinearGradientBrushProperties(D2D1::Point2F(x, yTop), D2D1::Point2F(x, yBot)),
        gsc.Get(), &lg);
  }
  return lg;
}

void drawBitmapFitQ(
    ID2D1DeviceContext* dc,
    ID2D1Factory1* factory,
    ID2D1Bitmap1* bmp,
    const D2D1_RECT_F& dst,
    float radius,
    float alpha,
    bool cover) {
  if (!dc || !bmp || dst.right <= dst.left || dst.bottom <= dst.top) return;

  D2D1_SIZE_F imgSz = bmp->GetSize();
  D2D1_RECT_F srcR = D2D1::RectF(0.0f, 0.0f, imgSz.width, imgSz.height);
  D2D1_RECT_F drawDst = dst;

  if (imgSz.width > 0.0f && imgSz.height > 0.0f) {
    float dstW = dst.right - dst.left;
    float dstH = dst.bottom - dst.top;
    float srcAspect = imgSz.width / imgSz.height;
    float dstAspect = dstW / std::max(1.0f, dstH);
    if (cover) {
      if (srcAspect > dstAspect) {
        float usedW = imgSz.height * dstAspect;
        float dx = (imgSz.width - usedW) * 0.5f;
        srcR = D2D1::RectF(dx, 0.0f, dx + usedW, imgSz.height);
      } else {
        float usedH = imgSz.width / std::max(0.01f, dstAspect);
        float dy = (imgSz.height - usedH) * 0.5f;
        srcR = D2D1::RectF(0.0f, dy, imgSz.width, dy + usedH);
      }
    } else {
      if (srcAspect > dstAspect) {
        float fitH = dstW / std::max(0.01f, srcAspect);
        float cy = (dst.top + dst.bottom) * 0.5f;
        drawDst = D2D1::RectF(dst.left, cy - fitH * 0.5f, dst.right, cy + fitH * 0.5f);
      } else {
        float fitW = dstH * srcAspect;
        float cx = (dst.left + dst.right) * 0.5f;
        drawDst = D2D1::RectF(cx - fitW * 0.5f, dst.top, cx + fitW * 0.5f, dst.bottom);
      }
    }
  }

  if (radius > 0.25f && factory) {
    ComPtr<ID2D1RoundedRectangleGeometry> rrGeo;
    if (SUCCEEDED(factory->CreateRoundedRectangleGeometry(D2D1::RoundedRect(dst, radius, radius), &rrGeo))) {
      dc->PushLayer(
          D2D1::LayerParameters1(dst, rrGeo.Get(), D2D1_ANTIALIAS_MODE_PER_PRIMITIVE),
          nullptr);
      dc->DrawBitmap(bmp, drawDst, alpha, D2D1_INTERPOLATION_MODE_HIGH_QUALITY_CUBIC, &srcR);
      dc->PopLayer();
      return;
    }
  }
  dc->DrawBitmap(bmp, drawDst, alpha, D2D1_INTERPOLATION_MODE_HIGH_QUALITY_CUBIC, &srcR);
}

DWRITE_TEXT_ALIGNMENT parseTextAlignQ(const std::string& alignStr) {
  if (alignStr == "center") return DWRITE_TEXT_ALIGNMENT_CENTER;
  if (alignStr == "right" || alignStr == "end") return DWRITE_TEXT_ALIGNMENT_TRAILING;
  return DWRITE_TEXT_ALIGNMENT_LEADING;
}

QuadRepeatKey mapRepeatKey(backend::ProjectedRepeatKey pk) {
  switch (pk) {
    case backend::ProjectedRepeatKey::Deck: return QuadRepeatKey::Deck;
    case backend::ProjectedRepeatKey::AllCards: return QuadRepeatKey::AllCards;
    case backend::ProjectedRepeatKey::Hand: return QuadRepeatKey::Hand;
    case backend::ProjectedRepeatKey::Replays: return QuadRepeatKey::Replays;
    case backend::ProjectedRepeatKey::EncySpecs: return QuadRepeatKey::EncySpecs;
    default: return QuadRepeatKey::None;
  }
}

QuadUiState toSolverUiState(const backend::ProjectedUiState& p) {
  QuadUiState out;
  out.flags = p.flags;
  out.strings = p.strings;
  out.numbers = p.numbers;
  out.scrollOffsets = p.scrollOffsets;
  out.pressedId = p.pressedId;
  out.pressAnim = p.pressAnim;
  for (const auto& [k, vec] : p.lists) {
    auto& dst = out.lists[mapRepeatKey(k)];
    dst.reserve(vec.size());
    for (const auto& item : vec) {
      QuadUiRepeatItem qi;
      qi.id = item.id;
      qi.label = item.label;
      qi.sub = item.sub;
      qi.meta = item.meta;
      qi.artKey = item.artKey;
      qi.cost = item.cost;
      qi.rarity = item.rarity;
      qi.tag = item.tag;
      qi.accentHex = item.accentHex;
      qi.badge = item.badge;
      qi.hotkey = item.hotkey;
      qi.selected = item.selected;
      qi.disabled = item.disabled;
      qi.active = item.active;
      qi.ratio = item.ratio;
      qi.curtainRatio = item.curtainRatio;
      qi.cycleSlide = item.cycleSlide;
      qi.dealDelay = item.dealDelay;
      qi.readyFlash = item.readyFlash;
      qi.action = item.action;
      qi.param = item.param;
      dst.push_back(std::move(qi));
    }
  }
  return out;
}

}  // namespace

IDWriteTextFormat* UiD2D::getOrCreateQuadTextFormat(
    float fontSize, bool bold, bool displayFont, DWRITE_TEXT_ALIGNMENT align) {
  if (!dwrite_) return fmtBody_.Get();
  int size10 = std::max(60, static_cast<int>(std::lround(fontSize * 10.0f)));
  uint64_t key = (static_cast<uint64_t>(size10) << 16) |
                 (bold ? 0x100ULL : 0ULL) |
                 (displayFont ? 0x200ULL : 0ULL) |
                 static_cast<uint64_t>(align);
  auto it = quadFmtCache_.find(key);
  if (it != quadFmtCache_.end()) return it->second.Get();

  const bool useZcool = (displayFont && customFontLoaded_);
  const wchar_t* family = useZcool ? customFontFamily_.c_str() : L"Microsoft YaHei UI";
  IDWriteFontCollection* coll = useZcool ? customFontCollection_.Get() : nullptr;
  DWRITE_FONT_WEIGHT weight = useZcool ? DWRITE_FONT_WEIGHT_NORMAL
                                       : (bold ? DWRITE_FONT_WEIGHT_BOLD : DWRITE_FONT_WEIGHT_SEMI_BOLD);

  ComPtr<IDWriteTextFormat> fmt;
  HRESULT hr = dwrite_->CreateTextFormat(
      family, coll, weight, DWRITE_FONT_STYLE_NORMAL, DWRITE_FONT_STRETCH_NORMAL,
      static_cast<float>(size10) * 0.1f, L"zh-CN", &fmt);
  if (FAILED(hr) && useZcool) {
    hr = dwrite_->CreateTextFormat(
        L"Microsoft YaHei UI", nullptr,
        bold ? DWRITE_FONT_WEIGHT_BOLD : DWRITE_FONT_WEIGHT_SEMI_BOLD,
        DWRITE_FONT_STYLE_NORMAL, DWRITE_FONT_STRETCH_NORMAL,
        static_cast<float>(size10) * 0.1f, L"zh-CN", &fmt);
  }
  if (FAILED(hr) || !fmt) return fmtBody_.Get();
  fmt->SetParagraphAlignment(DWRITE_PARAGRAPH_ALIGNMENT_CENTER);
  fmt->SetTextAlignment(align);
  fmt->SetWordWrapping(DWRITE_WORD_WRAPPING_WRAP);
  quadFmtCache_[key] = fmt;
  return fmt.Get();
}

void UiD2D::drawQuadTextString(
    const std::string& utf8, const D2D1_RECT_F& r, float fontSize,
    D2D1_COLOR_F col, D2D1_COLOR_F strokeCol, float strokeW,
    float shadowDy, DWRITE_TEXT_ALIGNMENT align, bool bold, bool shrinkToFit, bool wrap,
    bool allowDisplayFont) {
  if (!dc_ || utf8.empty() || r.right <= r.left || r.bottom <= r.top) return;

  const bool display = allowDisplayFont && (fontSize >= 13.0f && isPureAsciiDisplay(utf8));
  float effectiveSize = std::max(7.5f, fontSize);
  std::wstring w = utf8ToWideQ(utf8);
  if (w.empty()) return;

  IDWriteTextFormat* fmt = getOrCreateQuadTextFormat(effectiveSize, bold, display, align);
  if (!fmt) return;

  if (shrinkToFit && dwrite_) {
    fmt->SetWordWrapping(DWRITE_WORD_WRAPPING_NO_WRAP);
    ComPtr<IDWriteTextLayout> layout;
    float availW = std::max(4.0f, (r.right - r.left) - 2.0f);
    float availH = std::max(8.0f, r.bottom - r.top);
    if (SUCCEEDED(dwrite_->CreateTextLayout(w.c_str(), static_cast<UINT32>(w.size()), fmt, 4096.0f, availH, &layout)) && layout) {
      DWRITE_TEXT_METRICS tm{};
      if (SUCCEEDED(layout->GetMetrics(&tm)) && tm.width > availW && tm.width > 1.0f) {
        effectiveSize = std::max(7.5f, effectiveSize * (availW / tm.width) * 0.96f);
        fmt = getOrCreateQuadTextFormat(effectiveSize, bold, display, align);
      }
    }
  }

  fmt->SetTextAlignment(align);
  fmt->SetParagraphAlignment(DWRITE_PARAGRAPH_ALIGNMENT_CENTER);
  fmt->SetWordWrapping(wrap ? DWRITE_WORD_WRAPPING_WRAP : DWRITE_WORD_WRAPPING_NO_WRAP);

  if (shadowDy > 0.1f) {
    D2D1_COLOR_F shCol = (strokeCol.a > 0.01f)
                             ? D2D1::ColorF(strokeCol.r, strokeCol.g, strokeCol.b, col.a * 0.78f)
                             : D2D1::ColorF(0.0f, 0.0f, 0.0f, col.a * 0.65f);
    brush_->SetColor(shCol);
    dc_->DrawTextW(w.c_str(), static_cast<UINT32>(w.size()), fmt,
                   makeRectQ(r.left, r.top + shadowDy, r.right, r.bottom + shadowDy),
                   brush_.Get(), D2D1_DRAW_TEXT_OPTIONS_CLIP);
  }

  if (strokeW > 0.1f && strokeCol.a > 0.01f) {
    float d = std::max(0.8f, strokeW * 0.56f);
    float diag = d * 0.72f;
    const D2D1_POINT_2F offs[8] = {
        {-d, 0}, {d, 0}, {0, -d}, {0, d},
        {-diag, -diag}, {diag, -diag}, {-diag, diag}, {diag, diag},
    };
    brush_->SetColor(D2D1::ColorF(strokeCol.r, strokeCol.g, strokeCol.b, strokeCol.a * col.a));
    for (const auto& o : offs) {
      dc_->DrawTextW(w.c_str(), static_cast<UINT32>(w.size()), fmt,
                     makeRectQ(r.left + o.x, r.top + o.y, r.right + o.x, r.bottom + o.y),
                     brush_.Get(), D2D1_DRAW_TEXT_OPTIONS_CLIP);
    }
  }

  brush_->SetColor(col);
  dc_->DrawTextW(w.c_str(), static_cast<UINT32>(w.size()), fmt, r, brush_.Get(), D2D1_DRAW_TEXT_OPTIONS_CLIP);
}

void UiD2D::drawQuadIconByName(
    const std::string& iconName, float cx, float cy, float size, D2D1_COLOR_F col, bool borderless) {
  if (!dc_ || iconName.empty() || size <= 0.5f) return;

  if (iconName == "swords") {
    drawCrossedSwordsIcon(cx, cy, size, true);
    return;
  }
  if (iconName == "trophy") {
    drawTrophyIcon(cx, cy, size);
    return;
  }
  if (iconName == "gear") {
    drawGearIcon(cx, cy, size * 0.45f, col);
    return;
  }
  if (iconName == "volume_on") {
    drawSpeakerIcon(cx, cy, size, false, col);
    return;
  }
  if (iconName == "volume_off") {
    drawSpeakerIcon(cx, cy, size, true, col);
    return;
  }
  if (iconName == "crown_mini") {
    drawVectorCrown(cx, cy, size * 1.15f, true, 0.0f, false);
    return;
  }
  if (iconName == "cards") {
    drawNavIcon(1, cx, cy, size);
    return;
  }
  if (iconName == "book") {
    drawNavIcon(2, cx, cy, size);
    return;
  }
  if (iconName == "replay") {
    drawNavIcon(3, cx, cy, size);
    return;
  }
  if (iconName == "shield") {
    if (borderless) {
      // Crisp bright borderless crest shield for button interiors
      float s = size * 0.46f;
      if (d2dFactory_) {
        ComPtr<ID2D1PathGeometry> geo;
        if (SUCCEEDED(d2dFactory_->CreatePathGeometry(&geo))) {
          ComPtr<ID2D1GeometrySink> sink;
          if (SUCCEEDED(geo->Open(&sink))) {
            sink->BeginFigure(D2D1::Point2F(cx - s * 0.72f, cy - s * 0.78f), D2D1_FIGURE_BEGIN_FILLED);
            sink->AddLine(D2D1::Point2F(cx + s * 0.72f, cy - s * 0.78f));
            sink->AddLine(D2D1::Point2F(cx + s * 0.72f, cy + s * 0.08f));
            sink->AddBezier(D2D1::BezierSegment(
                D2D1::Point2F(cx + s * 0.62f, cy + s * 0.56f),
                D2D1::Point2F(cx + s * 0.20f, cy + s * 0.84f),
                D2D1::Point2F(cx, cy + s * 0.94f)));
            sink->AddBezier(D2D1::BezierSegment(
                D2D1::Point2F(cx - s * 0.20f, cy + s * 0.84f),
                D2D1::Point2F(cx - s * 0.62f, cy + s * 0.56f),
                D2D1::Point2F(cx - s * 0.72f, cy + s * 0.08f)));
            sink->EndFigure(D2D1_FIGURE_END_CLOSED);
            sink->Close();
            auto lg = makeVertGrad2(dc_.Get(), cx, cy - s * 0.8f, cy + s * 0.9f,
                                    colorFromHex(0xffe24d), colorFromHex(0xf59e0b));
            if (lg) dc_->FillGeometry(geo.Get(), lg.Get());
            else {
              brush_->SetColor(col);
              dc_->FillGeometry(geo.Get(), brush_.Get());
            }
            brush_->SetColor(colorFromHex(0x0b2554, 0.88f));
            dc_->DrawGeometry(geo.Get(), brush_.Get(), 1.6f);
            fillRoundRect(makeRectQ(cx - s * 0.34f, cy - s * 0.40f, cx + s * 0.34f, cy + s * 0.24f),
                          3.0f, colorFromHex(0x2563eb));
          }
        }
      }
      return;
    }
    drawCrestShield(cx, cy, size, true);
    return;
  }

  float r = size * 0.44f;
  float lw = std::max(1.4f, size * 0.11f);
  if (iconName == "play") {
    if (d2dFactory_) {
      ComPtr<ID2D1PathGeometry> geo;
      if (SUCCEEDED(d2dFactory_->CreatePathGeometry(&geo))) {
        ComPtr<ID2D1GeometrySink> sink;
        if (SUCCEEDED(geo->Open(&sink))) {
          sink->BeginFigure(D2D1::Point2F(cx - r * 0.55f, cy - r * 0.80f), D2D1_FIGURE_BEGIN_FILLED);
          sink->AddLine(D2D1::Point2F(cx + r * 0.88f, cy));
          sink->AddLine(D2D1::Point2F(cx - r * 0.55f, cy + r * 0.80f));
          sink->EndFigure(D2D1_FIGURE_END_CLOSED);
          sink->Close();
          if (!borderless) {
            brush_->SetColor(D2D1::ColorF(0.04f, 0.06f, 0.12f, 0.65f * col.a));
            dc_->DrawGeometry(geo.Get(), brush_.Get(), 1.8f);
          }
          brush_->SetColor(col);
          dc_->FillGeometry(geo.Get(), brush_.Get());
        }
      }
    }
    return;
  }
  if (iconName == "close") {
    float k = r * 0.68f;
    brush_->SetColor(col);
    dc_->DrawLine(D2D1::Point2F(cx - k, cy - k), D2D1::Point2F(cx + k, cy + k), brush_.Get(), lw);
    dc_->DrawLine(D2D1::Point2F(cx + k, cy - k), D2D1::Point2F(cx - k, cy + k), brush_.Get(), lw);
    return;
  }
  if (iconName == "infinity") {
    float rx = r * 0.44f;
    float ry = r * 0.36f;
    float ox = r * 0.46f;
    if (!borderless) {
      brush_->SetColor(D2D1::ColorF(0.05f, 0.04f, 0.10f, 0.65f * col.a));
      dc_->DrawEllipse(D2D1::Ellipse(D2D1::Point2F(cx - ox, cy), rx, ry), brush_.Get(), lw + 1.2f);
      dc_->DrawEllipse(D2D1::Ellipse(D2D1::Point2F(cx + ox, cy), rx, ry), brush_.Get(), lw + 1.2f);
    }
    brush_->SetColor(col);
    dc_->DrawEllipse(D2D1::Ellipse(D2D1::Point2F(cx - ox, cy), rx, ry), brush_.Get(), lw);
    dc_->DrawEllipse(D2D1::Ellipse(D2D1::Point2F(cx + ox, cy), rx, ry), brush_.Get(), lw);
    return;
  }
  if (iconName == "bolt" && d2dFactory_) {
    ComPtr<ID2D1PathGeometry> geo;
    if (SUCCEEDED(d2dFactory_->CreatePathGeometry(&geo))) {
      ComPtr<ID2D1GeometrySink> sink;
      if (SUCCEEDED(geo->Open(&sink))) {
        sink->BeginFigure(D2D1::Point2F(cx + r * 0.12f, cy - r * 0.96f), D2D1_FIGURE_BEGIN_FILLED);
        sink->AddLine(D2D1::Point2F(cx - r * 0.56f, cy + r * 0.08f));
        sink->AddLine(D2D1::Point2F(cx - r * 0.02f, cy + r * 0.08f));
        sink->AddLine(D2D1::Point2F(cx - r * 0.18f, cy + r * 0.96f));
        sink->AddLine(D2D1::Point2F(cx + r * 0.56f, cy - r * 0.10f));
        sink->AddLine(D2D1::Point2F(cx + r * 0.04f, cy - r * 0.10f));
        sink->EndFigure(D2D1_FIGURE_END_CLOSED);
        sink->Close();
        brush_->SetColor(col);
        dc_->FillGeometry(geo.Get(), brush_.Get());
      }
    }
    return;
  }
  if (iconName == "refresh") {
    if (d2dFactory_) {
      ComPtr<ID2D1PathGeometry> arc;
      if (SUCCEEDED(d2dFactory_->CreatePathGeometry(&arc))) {
        ComPtr<ID2D1GeometrySink> sink;
        if (SUCCEEDED(arc->Open(&sink))) {
          float ar = r * 0.78f;
          float a0 = -0.35f;
          float a1 = 4.35f;
          D2D1_POINT_2F p0 = D2D1::Point2F(cx + std::cos(a0) * ar, cy + std::sin(a0) * ar);
          D2D1_POINT_2F p1 = D2D1::Point2F(cx + std::cos(a1) * ar, cy + std::sin(a1) * ar);
          sink->BeginFigure(p0, D2D1_FIGURE_BEGIN_HOLLOW);
          sink->AddArc(D2D1::ArcSegment(p1, D2D1::SizeF(ar, ar), 0.0f,
                                        D2D1_SWEEP_DIRECTION_CLOCKWISE, D2D1_ARC_SIZE_LARGE));
          sink->EndFigure(D2D1_FIGURE_END_OPEN);
          sink->Close();
          brush_->SetColor(col);
          dc_->DrawGeometry(arc.Get(), brush_.Get(), lw);
          dc_->DrawLine(p0, D2D1::Point2F(p0.x - r * 0.36f, p0.y - r * 0.12f), brush_.Get(), lw);
          dc_->DrawLine(p0, D2D1::Point2F(p0.x + r * 0.05f, p0.y - r * 0.42f), brush_.Get(), lw);
        }
      }
    }
    return;
  }
  if (iconName == "search") {
    float gr = r * 0.56f;
    float gx = cx - r * 0.16f;
    float gy = cy - r * 0.16f;
    brush_->SetColor(col);
    dc_->DrawEllipse(D2D1::Ellipse(D2D1::Point2F(gx, gy), gr, gr), brush_.Get(), lw);
    dc_->DrawLine(D2D1::Point2F(gx + gr * 0.72f, gy + gr * 0.72f),
                  D2D1::Point2F(cx + r * 0.85f, cy + r * 0.85f), brush_.Get(), lw * 1.15f);
    return;
  }
  if (iconName == "door") {
    D2D1_RECT_F frame = makeRectQ(cx - r * 0.72f, cy - r * 0.82f, cx + r * 0.28f, cy + r * 0.82f);
    fillRoundRect(frame, 2.0f, D2D1::ColorF(0, 0, 0, 0), col, lw * 0.9f);
    brush_->SetColor(col);
    dc_->DrawLine(D2D1::Point2F(cx - r * 0.05f, cy), D2D1::Point2F(cx + r * 0.88f, cy), brush_.Get(), lw);
    dc_->DrawLine(D2D1::Point2F(cx + r * 0.52f, cy - r * 0.36f), D2D1::Point2F(cx + r * 0.88f, cy), brush_.Get(), lw);
    dc_->DrawLine(D2D1::Point2F(cx + r * 0.52f, cy + r * 0.36f), D2D1::Point2F(cx + r * 0.88f, cy), brush_.Get(), lw);
    return;
  }

  brush_->SetColor(col);
  dc_->FillEllipse(D2D1::Ellipse(D2D1::Point2F(cx, cy), r * 0.5f, r * 0.5f), brush_.Get());
}

void UiD2D::drawQuadDiamondBg(const D2D1_RECT_F& r, const QuadTokens& tokens) {
  if (!dc_) return;
  float w = r.right - r.left;
  float h = r.bottom - r.top;
  if (w <= 0.0f || h <= 0.0f) return;

  D2D1_COLOR_F tileLight = parseHexColor(tokens.diamondBg.tileLight);
  D2D1_COLOR_F tileDark = parseHexColor(tokens.diamondBg.tileDark);
  D2D1_COLOR_F topGlow = parseHexColor(tokens.diamondBg.topGlow);
  D2D1_COLOR_F vignette = parseHexColor(tokens.diamondBg.vignette);

  auto bgBrush = makeVertGrad3(dc_.Get(), (r.left + r.right) * 0.5f, r.top, r.bottom, tileLight, tileDark, vignette);
  if (bgBrush) {
    dc_->FillRectangle(r, bgBrush.Get());
  } else {
    brush_->SetColor(tileDark);
    dc_->FillRectangle(r, brush_.Get());
  }

  // V2 45-deg Royal-Blue Diamond Checkerboard Pattern
  dc_->PushAxisAlignedClip(r, D2D1_ANTIALIAS_MODE_PER_PRIMITIVE);
  float step = std::max(28.0f, tokens.diamondBg.tileSize);
  float half = step * 0.5f;
  int cols = static_cast<int>(std::ceil(w / step)) + 2;
  int rows = static_cast<int>(std::ceil(h / half)) + 2;

  for (int row = -1; row < rows; ++row) {
    float cy = r.top + static_cast<float>(row) * half;
    float xOff = (row & 1) ? half : 0.0f;
    for (int col = -1; col < cols; ++col) {
      bool lightCell = (((row + col) & 1) != 0);
      float cx = r.left + static_cast<float>(col) * step + xOff;
      float distTop = clampf((cy - r.top) / std::max(1.0f, h), 0.0f, 1.0f);
      float cellA = lightCell ? (0.36f * (1.0f - 0.35f * distTop)) : (0.14f + 0.12f * distTop);
      D2D1_COLOR_F cellCol = lightCell
                                 ? D2D1::ColorF(topGlow.r, topGlow.g, topGlow.b, cellA)
                                 : D2D1::ColorF(vignette.r, vignette.g, vignette.b, cellA);
      if (d2dFactory_) {
        ComPtr<ID2D1PathGeometry> geo;
        if (SUCCEEDED(d2dFactory_->CreatePathGeometry(&geo))) {
          ComPtr<ID2D1GeometrySink> sink;
          if (SUCCEEDED(geo->Open(&sink))) {
            sink->BeginFigure(D2D1::Point2F(cx, cy - half), D2D1_FIGURE_BEGIN_FILLED);
            sink->AddLine(D2D1::Point2F(cx + half, cy));
            sink->AddLine(D2D1::Point2F(cx, cy + half));
            sink->AddLine(D2D1::Point2F(cx - half, cy));
            sink->EndFigure(D2D1_FIGURE_END_CLOSED);
            sink->Close();
            brush_->SetColor(cellCol);
            dc_->FillGeometry(geo.Get(), brush_.Get());
          }
        }
      }
    }
  }

  // Soft Top Sky Bloom (#52B4FF) + Deep Corner Vignette (#0D3878)
  {
    D2D1_GRADIENT_STOP skyStops[2] = {
        {0.0f, D2D1::ColorF(topGlow.r, topGlow.g, topGlow.b, 0.36f)},
        {1.0f, D2D1::ColorF(topGlow.r, topGlow.g, topGlow.b, 0.0f)},
    };
    ComPtr<ID2D1GradientStopCollection> sgsc;
    ComPtr<ID2D1RadialGradientBrush> sRad;
    if (SUCCEEDED(dc_->CreateGradientStopCollection(skyStops, 2, &sgsc)) &&
        SUCCEEDED(dc_->CreateRadialGradientBrush(
            D2D1::RadialGradientBrushProperties(D2D1::Point2F((r.left + r.right) * 0.5f, r.top + h * 0.22f),
                                                D2D1::Point2F(0, 0), w * 0.72f, h * 0.44f),
            sgsc.Get(), &sRad))) {
      dc_->FillRectangle(r, sRad.Get());
    }

    D2D1_GRADIENT_STOP vigStops[2] = {
        {0.48f, D2D1::ColorF(vignette.r, vignette.g, vignette.b, 0.0f)},
        {1.00f, D2D1::ColorF(vignette.r, vignette.g, vignette.b, 0.62f)},
    };
    ComPtr<ID2D1GradientStopCollection> vgsc;
    ComPtr<ID2D1RadialGradientBrush> vRad;
    if (SUCCEEDED(dc_->CreateGradientStopCollection(vigStops, 2, &vgsc)) &&
        SUCCEEDED(dc_->CreateRadialGradientBrush(
            D2D1::RadialGradientBrushProperties(D2D1::Point2F((r.left + r.right) * 0.5f, r.top + h * 0.46f),
                                                D2D1::Point2F(0, 0), w * 0.78f, h * 0.68f),
            vgsc.Get(), &vRad))) {
      dc_->FillRectangle(r, vRad.Get());
    }
  }
  dc_->PopAxisAlignedClip();
}

void UiD2D::drawQuadPanel(const QuadDrawOp& op, const QuadTokens& tokens, float /*timeSec*/) {
  if (!dc_) return;
  D2D1_RECT_F r = toD2DRect(op.rect);
  float w = r.right - r.left;
  float h = r.bottom - r.top;
  if (w <= 0.5f || h <= 0.5f) return;

  const auto& p = op.resolved;
  std::string variant = p.str("variant", "");
  std::string slotStyle = p.str("slotStyle", "");
  std::string dockStyle = p.str("dockStyle", "");
  bool crownPattern = p.flag("crownPattern", false);
  float radius = p.num("radius", 12.0f);
  float alpha = clampf(p.num("alpha", 1.0f), 0.0f, 1.0f);
  if (alpha <= 0.005f) return;

  if (variant == "tray" || variant == "tray_next") {
    std::string theme = p.str("theme", "wood");
    auto tit = tokens.trays.find(theme);
    const QuadTrayToken& tt = (tit != tokens.trays.end())
                                  ? tit->second
                                  : tokens.trays.begin()->second;
    if (variant == "tray_next") {
      D2D1_COLOR_F bg = parseHexColor(tt.nextBg, alpha);
      D2D1_COLOR_F rim = parseHexColor(tt.stroke, alpha);
      D2D1_COLOR_F bevel = parseHexColor(tt.bevel, alpha * 0.58f);
      fillRoundRect(r, radius, bg, rim, 1.8f);
      fillRoundRect(makeRectQ(r.left + 1.5f, r.top + 1.5f, r.right - 1.5f, r.bottom - 1.5f),
                    std::max(2.0f, radius - 1.5f), D2D1::ColorF(0, 0, 0, 0), bevel, 1.1f);
      return;
    }

    D2D1_COLOR_F topC = parseHexColor(tt.top, alpha);
    D2D1_COLOR_F botC = parseHexColor(tt.bot, alpha);
    D2D1_COLOR_F bevelC = parseHexColor(tt.bevel, alpha);
    D2D1_COLOR_F strokeC = parseHexColor(tt.stroke, alpha);

    auto lg = makeVertGrad2(dc_.Get(), r.left, r.top, r.bottom, topC, botC);
    if (lg) dc_->FillRoundedRectangle(D2D1::RoundedRect(r, radius, radius), lg.Get());
    else fillRoundRect(r, radius, topC);

    if (tt.grainAlpha > 0.005f) {
      brush_->SetColor(D2D1::ColorF(0.08f, 0.04f, 0.02f, tt.grainAlpha * alpha));
      for (float gy = r.top + 14.0f; gy < r.bottom - 10.0f; gy += 16.0f) {
        dc_->DrawLine(D2D1::Point2F(r.left + 8.0f, gy), D2D1::Point2F(r.right - 8.0f, gy), brush_.Get(), 1.2f);
      }
      // Subtle brass corner rivets for wood tray authenticity
      D2D1_COLOR_F brass = colorFromHex(0xd4a45c, 0.72f * alpha);
      D2D1_COLOR_F darkRing = colorFromHex(0x2b1708, 0.85f * alpha);
      const D2D1_POINT_2F rivets[2] = {{r.left + 10.0f, r.top + 10.0f}, {r.right - 10.0f, r.top + 10.0f}};
      for (const auto& rv : rivets) {
        brush_->SetColor(darkRing);
        dc_->FillEllipse(D2D1::Ellipse(rv, 3.0f, 3.0f), brush_.Get());
        brush_->SetColor(brass);
        dc_->FillEllipse(D2D1::Ellipse(D2D1::Point2F(rv.x - 0.3f, rv.y - 0.3f), 1.8f, 1.8f), brush_.Get());
      }
    }

    brush_->SetColor(bevelC);
    dc_->DrawLine(D2D1::Point2F(r.left + 2.0f, r.top + 1.6f), D2D1::Point2F(r.right - 2.0f, r.top + 1.6f), brush_.Get(), 2.8f);
    fillRoundRect(r, radius, D2D1::ColorF(0, 0, 0, 0), strokeC, 2.0f);
    return;
  }

  D2D1_COLOR_F topC = parseHexColor(p.str("topHex", "#182B49"), alpha);
  D2D1_COLOR_F botC = p.hasStr("botHex") ? parseHexColor(p.str("botHex"), alpha) : topC;
  float lipH = p.num("lipH", 0.0f);

  if (lipH > 0.1f) {
    D2D1_COLOR_F lipC = p.hasStr("lipHex") ? parseHexColor(p.str("lipHex"), alpha) : darkenColor(botC, 0.62f);
    fillRoundRect(makeRectQ(r.left, r.top + 2.0f, r.right, r.bottom), radius, lipC);
  }

  D2D1_RECT_F faceR = makeRectQ(r.left, r.top, r.right, std::max(r.top + 4.0f, r.bottom - lipH * 0.65f));
  if (p.hasStr("midHex")) {
    D2D1_COLOR_F midC = parseHexColor(p.str("midHex"), alpha);
    auto lg = makeVertGrad3(dc_.Get(), faceR.left, faceR.top, faceR.bottom, topC, midC, botC);
    if (lg) dc_->FillRoundedRectangle(D2D1::RoundedRect(faceR, radius, radius), lg.Get());
    else fillRoundRect(faceR, radius, topC);
  } else {
    auto lg = makeVertGrad2(dc_.Get(), faceR.left, faceR.top, faceR.bottom, topC, botC);
    if (lg) dc_->FillRoundedRectangle(D2D1::RoundedRect(faceR, radius, radius), lg.Get());
    else fillRoundRect(faceR, radius, topC);
  }

  // V2 Recessed Deck Frame Subtle Translucent Crown Watermark Pattern
  if (crownPattern) {
    ComPtr<ID2D1RoundedRectangleGeometry> rrGeo;
    if (d2dFactory_ && SUCCEEDED(d2dFactory_->CreateRoundedRectangleGeometry(D2D1::RoundedRect(faceR, radius, radius), &rrGeo))) {
      dc_->PushLayer(D2D1::LayerParameters1(faceR, rrGeo.Get(), D2D1_ANTIALIAS_MODE_PER_PRIMITIVE), nullptr);
      float stepX = 56.0f, stepY = 46.0f;
      for (int row = 0; row < 8; ++row) {
        float cy = faceR.top + 20.0f + static_cast<float>(row) * stepY;
        if (cy > faceR.bottom + 12.0f) break;
        float xOff = (row & 1) ? (stepX * 0.5f) : 0.0f;
        for (float cx = faceR.left + 20.0f + xOff; cx < faceR.right + 12.0f; cx += stepX) {
          // Subtle ghost crown polygon
          brush_->SetColor(D2D1::ColorF(0.45f, 0.72f, 1.0f, 0.065f * alpha));
          ComPtr<ID2D1PathGeometry> crGeo;
          if (SUCCEEDED(d2dFactory_->CreatePathGeometry(&crGeo))) {
            ComPtr<ID2D1GeometrySink> sink;
            if (SUCCEEDED(crGeo->Open(&sink))) {
              sink->BeginFigure(D2D1::Point2F(cx - 10.0f, cy + 6.0f), D2D1_FIGURE_BEGIN_FILLED);
              sink->AddLine(D2D1::Point2F(cx - 12.0f, cy - 5.0f));
              sink->AddLine(D2D1::Point2F(cx - 5.0f, cy + 1.0f));
              sink->AddLine(D2D1::Point2F(cx, cy - 7.0f));
              sink->AddLine(D2D1::Point2F(cx + 5.0f, cy + 1.0f));
              sink->AddLine(D2D1::Point2F(cx + 12.0f, cy - 5.0f));
              sink->AddLine(D2D1::Point2F(cx + 10.0f, cy + 6.0f));
              sink->EndFigure(D2D1_FIGURE_END_CLOSED);
              sink->Close();
              dc_->FillGeometry(crGeo.Get(), brush_.Get());
            }
          }
        }
      }
      dc_->PopLayer();
    }
  }

  float gloss = p.num("gloss", (slotStyle == "quest_card") ? 0.28f : 0.0f);
  if (gloss > 0.005f) {
    float gh = std::min(h * 0.38f, 18.0f);
    D2D1_RECT_F gr = makeRectQ(faceR.left + 2.0f, faceR.top + 1.5f, faceR.right - 2.0f, faceR.top + gh);
    fillRoundRect(gr, std::max(2.0f, radius - 2.0f), D2D1::ColorF(1.0f, 1.0f, 1.0f, gloss * 0.34f * alpha));
  }

  if (dockStyle == "clash_battle_dock") {
    brush_->SetColor(colorFromHex(0x6398e6, 0.42f * alpha));
    dc_->DrawLine(D2D1::Point2F(r.left, r.top + 1.0f), D2D1::Point2F(r.right, r.top + 1.0f), brush_.Get(), 1.6f);
    brush_->SetColor(colorFromHex(0x060d18, 0.72f * alpha));
    dc_->DrawLine(D2D1::Point2F(r.left, r.bottom - 1.0f), D2D1::Point2F(r.right, r.bottom - 1.0f), brush_.Get(), 2.0f);
  }

  if (slotStyle == "chest_bay") {
    // Top recessed chest lock clasp notch + 4 metallic bay rivets
    float cx = (faceR.left + faceR.right) * 0.5f;
    fillRoundRect(makeRectQ(cx - 12.0f, faceR.top + 1.0f, cx + 12.0f, faceR.top + 6.5f), 2.5f,
                  colorFromHex(0x0a1322, 0.85f * alpha), colorFromHex(0x4a7cc7, 0.45f * alpha), 1.0f);
    const D2D1_POINT_2F pts[4] = {
        {faceR.left + 7.5f, faceR.top + 7.5f},
        {faceR.right - 7.5f, faceR.top + 7.5f},
        {faceR.left + 7.5f, faceR.bottom - 7.5f},
        {faceR.right - 7.5f, faceR.bottom - 7.5f},
    };
    for (const auto& pt : pts) {
      brush_->SetColor(colorFromHex(0x070e1a, 0.88f * alpha));
      dc_->FillEllipse(D2D1::Ellipse(pt, 2.2f, 2.2f), brush_.Get());
      brush_->SetColor(colorFromHex(0x7fb4f2, 0.65f * alpha));
      dc_->FillEllipse(D2D1::Ellipse(D2D1::Point2F(pt.x - 0.3f, pt.y - 0.3f), 1.2f, 1.2f), brush_.Get());
    }
  }

  if (p.flag("innerShadow", false)) {
    fillRoundRect(makeRectQ(faceR.left + 1.5f, faceR.top + 1.5f, faceR.right - 1.5f, faceR.bottom - 1.5f),
                  std::max(1.0f, radius - 1.5f), D2D1::ColorF(0, 0, 0, 0),
                  D2D1::ColorF(0.02f, 0.03f, 0.06f, 0.48f * alpha), 2.0f);
  }

  if (p.hasStr("accentBarHex")) {
    D2D1_COLOR_F acc = parseHexColor(p.str("accentBarHex"), alpha);
    fillRoundRect(makeRectQ(faceR.left + 3.0f, faceR.top + 6.0f, faceR.left + 7.5f, faceR.bottom - 6.0f),
                  2.2f, acc);
  }

  float strokeW = p.num("strokeW", 0.0f);
  if (strokeW > 0.1f && p.hasStr("strokeHex")) {
    D2D1_COLOR_F sc = parseHexColor(p.str("strokeHex"), alpha);
    fillRoundRect(r, radius, D2D1::ColorF(0, 0, 0, 0), sc, strokeW);
  }
}

void UiD2D::drawQuadBevelBtn(const QuadDrawOp& op, const QuadTokens& tokens, float /*timeSec*/) {
  if (!dc_) return;
  D2D1_RECT_F r = toD2DRect(op.rect);
  float w = r.right - r.left;
  float h = r.bottom - r.top;
  if (w <= 1.0f || h <= 1.0f) return;

  const auto& p = op.resolved;
  std::string variant = p.str("variant", "blue");
  auto bit = tokens.buttons.find(variant);
  const QuadButtonToken& bt = (bit != tokens.buttons.end())
                                  ? bit->second
                                  : tokens.buttons.begin()->second;

  float radius = p.num("radius", 10.0f);
  float lipH = p.num("lipH", 4.0f);
  bool pressed = p.flag("pressed", false);
  float pressAnim = pressed ? clampf(p.num("pressAnim", 1.0f), 0.0f, 1.0f) : 0.0f;

  D2D1_MATRIX_3X2_F savedXform{};
  dc_->GetTransform(&savedXform);
  if (pressAnim > 0.01f) {
    float sc = 1.0f - 0.042f * pressAnim;
    float cx = (r.left + r.right) * 0.5f;
    float cy = (r.top + r.bottom) * 0.5f;
    dc_->SetTransform(
        D2D1::Matrix3x2F::Scale(sc, sc, D2D1::Point2F(cx, cy)) *
        D2D1::Matrix3x2F::Translation(0.0f, lipH * 0.45f * pressAnim) *
        savedXform);
  }

  D2D1_COLOR_F topC = parseHexColor(bt.top);
  D2D1_COLOR_F botC = parseHexColor(bt.bot);
  D2D1_COLOR_F lipC = parseHexColor(bt.lip);
  D2D1_COLOR_F strokeC = parseHexColor(bt.stroke);
  D2D1_COLOR_F textC = parseHexColor(bt.text);

  fillRoundRect(makeRectQ(r.left, r.top + 3.0f, r.right, r.bottom + 2.5f), radius,
                D2D1::ColorF(0.02f, 0.03f, 0.07f, 0.50f));
  fillRoundRect(r, radius, lipC, strokeC, 2.0f);

  float effLip = lipH * (1.0f - 0.55f * pressAnim);
  D2D1_RECT_F face = makeRectQ(r.left + 1.0f, r.top + 1.0f, r.right - 1.0f, std::max(r.top + 6.0f, r.bottom - effLip));
  auto lg = makeVertGrad2(dc_.Get(), face.left, face.top, face.bottom, topC, botC);
  if (lg) {
    dc_->FillRoundedRectangle(D2D1::RoundedRect(face, std::max(2.0f, radius - 1.0f), std::max(2.0f, radius - 1.0f)), lg.Get());
  } else {
    fillRoundRect(face, std::max(2.0f, radius - 1.0f), topC);
  }

  // Supercell curved top specular shine
  if (bt.gloss > 0.01f) {
    float gh = std::min((face.bottom - face.top) * 0.42f, 20.0f);
    fillRoundRect(makeRectQ(face.left + 2.5f, face.top + 1.5f, face.right - 2.5f, face.top + gh),
                  std::max(2.0f, radius - 2.5f),
                  D2D1::ColorF(1.0f, 1.0f, 1.0f, bt.gloss * 0.46f));
  }
  fillRoundRect(face, std::max(2.0f, radius - 1.0f), D2D1::ColorF(0, 0, 0, 0),
                D2D1::ColorF(1.0f, 1.0f, 1.0f, 0.28f), 1.1f);

  std::string icon = p.str("icon", "");
  std::string label = p.str("label", "");
  std::string subLabel = p.str("subLabel", "");
  float fontSize = p.num("fontSize", 14.0f);
  float iconSize = p.num("iconSize", std::min(fontSize * 1.25f, (face.bottom - face.top) * 0.58f));

  float fw = face.right - face.left;
  float fh = face.bottom - face.top;
  float fcx = (face.left + face.right) * 0.5f;
  float fcy = (face.top + face.bottom) * 0.5f;
  D2D1_COLOR_F outline = D2D1::ColorF(strokeC.r, strokeC.g, strokeC.b, 0.96f);

  if (label.empty() && !icon.empty()) {
    drawQuadIconByName(icon, fcx, fcy, iconSize, textC, true);
  } else if (!subLabel.empty() && fh >= 54.0f && fw <= 155.0f) {
    if (!icon.empty()) {
      drawQuadIconByName(icon, fcx, face.top + fh * 0.29f, iconSize, textC, true);
    }
    drawQuadTextString(label, makeRectQ(face.left + 4.0f, face.top + fh * 0.45f, face.right - 4.0f, face.top + fh * 0.74f),
                       fontSize, textC, outline, 2.2f, 1.5f, DWRITE_TEXT_ALIGNMENT_CENTER, true, true, false);
    drawQuadTextString(subLabel, makeRectQ(face.left + 4.0f, face.top + fh * 0.70f, face.right - 4.0f, face.bottom - 2.0f),
                       std::max(10.0f, fontSize * 0.76f), D2D1::ColorF(0.94f, 0.97f, 1.0f, 0.94f),
                       outline, 1.6f, 1.0f, DWRITE_TEXT_ALIGNMENT_CENTER, true, true, false);
  } else if (!subLabel.empty()) {
    float topRowY = face.top + fh * 0.39f;
    if (!icon.empty()) {
      float labelSpan = std::min(fw * 0.42f, fontSize * static_cast<float>(label.size()) * 0.36f + 16.0f);
      drawQuadIconByName(icon, fcx - labelSpan * 0.5f - iconSize * 0.45f, topRowY, iconSize, textC, true);
      drawQuadTextString(label, makeRectQ(face.left + iconSize * 0.7f, face.top + 4.0f, face.right - 6.0f, face.top + fh * 0.64f),
                         fontSize, textC, outline, 3.0f, 2.2f, DWRITE_TEXT_ALIGNMENT_CENTER, true, true, false);
    } else {
      drawQuadTextString(label, makeRectQ(face.left + 6.0f, face.top + 4.0f, face.right - 6.0f, face.top + fh * 0.64f),
                         fontSize, textC, outline, 3.0f, 2.2f, DWRITE_TEXT_ALIGNMENT_CENTER, true, true, false);
    }
    drawQuadTextString(subLabel, makeRectQ(face.left + 6.0f, face.top + fh * 0.61f, face.right - 6.0f, face.bottom - 2.0f),
                       12.0f, D2D1::ColorF(1.0f, 0.97f, 0.86f, 0.96f), outline, 1.8f, 1.1f,
                       DWRITE_TEXT_ALIGNMENT_CENTER, true, true, false);
  } else if (!icon.empty()) {
    float gap = 5.0f;
    float estTextW = 0.0f;
    if (dwrite_) {
      std::wstring wl = utf8ToWideQ(label);
      IDWriteTextFormat* tf = getOrCreateQuadTextFormat(fontSize, true, false, DWRITE_TEXT_ALIGNMENT_LEADING);
      ComPtr<IDWriteTextLayout> lo;
      if (tf && SUCCEEDED(dwrite_->CreateTextLayout(wl.c_str(), static_cast<UINT32>(wl.size()), tf, 1000.0f, fh, &lo)) && lo) {
        DWRITE_TEXT_METRICS tm{};
        if (SUCCEEDED(lo->GetMetrics(&tm))) estTextW = std::min(tm.width, fw - iconSize - 16.0f);
      }
    }
    float totalW = iconSize + gap + estTextW;
    float startX = fcx - totalW * 0.5f;
    drawQuadIconByName(icon, startX + iconSize * 0.5f, fcy, iconSize, textC, true);
    drawQuadTextString(label, makeRectQ(startX + iconSize + gap, face.top + 1.0f, face.right - 4.0f, face.bottom - 1.0f),
                       fontSize, textC, outline, 2.1f, 1.4f, DWRITE_TEXT_ALIGNMENT_LEADING, true, true, false);
  } else {
    drawQuadTextString(label, makeRectQ(face.left + 6.0f, face.top + 1.0f, face.right - 6.0f, face.bottom - 1.0f),
                       fontSize, textC, outline, 2.2f, 1.4f, DWRITE_TEXT_ALIGNMENT_CENTER, true, true, false);
  }

  dc_->SetTransform(savedXform);
}

void UiD2D::drawQuadLevelStar(const QuadDrawOp& op) {
  if (!dc_ || !d2dFactory_) return;
  D2D1_RECT_F r = toD2DRect(op.rect);
  float cx = (r.left + r.right) * 0.5f;
  float cy = (r.top + r.bottom) * 0.5f;
  float outerR = std::min(r.right - r.left, r.bottom - r.top) * 0.48f;
  float innerR = outerR * 0.52f;

  ComPtr<ID2D1PathGeometry> geo;
  if (SUCCEEDED(d2dFactory_->CreatePathGeometry(&geo))) {
    ComPtr<ID2D1GeometrySink> sink;
    if (SUCCEEDED(geo->Open(&sink))) {
      for (int i = 0; i < 10; ++i) {
        float ang = -kPiQ * 0.5f + static_cast<float>(i) * (kPiQ / 5.0f);
        float rad = (i & 1) ? innerR : outerR;
        D2D1_POINT_2F pt = D2D1::Point2F(cx + std::cos(ang) * rad, cy + std::sin(ang) * rad);
        if (i == 0) sink->BeginFigure(pt, D2D1_FIGURE_BEGIN_FILLED);
        else sink->AddLine(pt);
      }
      sink->EndFigure(D2D1_FIGURE_END_CLOSED);
      sink->Close();

      auto lg = makeVertGrad2(dc_.Get(), cx, cy - outerR, cy + outerR,
                              colorFromHex(0x60a5fa), colorFromHex(0x1d4ed8));
      if (lg) dc_->FillGeometry(geo.Get(), lg.Get());
      else {
        brush_->SetColor(colorFromHex(0x2563eb));
        dc_->FillGeometry(geo.Get(), brush_.Get());
      }
      brush_->SetColor(colorFromHex(0x93c5fd));
      dc_->DrawGeometry(geo.Get(), brush_.Get(), 1.8f);
    }
  }
  std::string val = op.resolved.str("value", "1");
  drawQuadTextString(val, r, std::max(10.0f, outerR * 0.85f), D2D1::ColorF(1, 1, 1, 1),
                     colorFromHex(0x061024), 2.0f, 1.0f, DWRITE_TEXT_ALIGNMENT_CENTER, true, true, false);
}

void UiD2D::drawQuadElixirDrop(const QuadDrawOp& op, const QuadTokens& /*tokens*/, float timeSec) {
  if (!dc_) return;
  D2D1_RECT_F r = toD2DRect(op.rect);
  float w = r.right - r.left;
  float h = r.bottom - r.top;
  bool heroOverlap = (op.resolved.str("elixirStyle", "") == "hero_overlap");
  float cx = (r.left + r.right) * 0.5f;
  float cy = (r.top + r.bottom) * 0.5f;
  float sz = std::min(w, h) * (heroOverlap ? 0.96f : 0.86f);
  std::string val = op.resolved.str("value", "0");
  bool pulse = op.resolved.flag("pulse", false);
  bool goldGlow = op.resolved.flag("goldGlow", false);
  std::string showMax = op.resolved.str("showMax", "");

  float sc = 1.0f;
  if (pulse) {
    sc = 1.0f + 0.06f * std::sin(timeSec * 6.5f);
  }
  D2D1_MATRIX_3X2_F saved{};
  dc_->GetTransform(&saved);
  if (std::fabs(sc - 1.0f) > 0.002f) {
    dc_->SetTransform(D2D1::Matrix3x2F::Scale(sc, sc, D2D1::Point2F(cx, cy)) * saved);
  }
  drawElixirDropBadge(cx, cy - (showMax.empty() ? 0.0f : 2.0f), sz, val, true, goldGlow || heroOverlap);
  if (!showMax.empty()) {
    drawQuadTextString(showMax, makeRectQ(cx - 24.0f, r.bottom - 10.0f, cx + 24.0f, r.bottom + 3.0f),
                       8.5f, colorFromHex(0xf5d0fe), colorFromHex(0x1e062c), 1.4f, 0.8f,
                       DWRITE_TEXT_ALIGNMENT_CENTER, true, false, false);
  }
  dc_->SetTransform(saved);
}

void UiD2D::drawQuadCrown(const QuadDrawOp& op, float timeSec) {
  if (!dc_) return;
  bool earned = op.resolved.flag("earned", false);
  if (!earned) {
    // Match Clash Royale victory cushions: unearned crown slots remain clean plush velvet cushions.
    return;
  }
  D2D1_RECT_F r = toD2DRect(op.rect);
  float cx = (r.left + r.right) * 0.5f;
  float cy = (r.top + r.bottom) * 0.5f;
  float sz = std::min((r.right - r.left) * 0.92f, (r.bottom - r.top) * 1.15f);
  bool starburst = op.resolved.flag("starburst", false);
  bool blueBand = (op.resolved.str("teamBand", "blue") == "blue");

  if (starburst) {
    D2D1_GRADIENT_STOP hStops[2] = {
        {0.0f, colorFromHex(0xfef08a, 0.42f)},
        {1.0f, D2D1::ColorF(1.0f, 0.92f, 0.40f, 0.0f)},
    };
    ComPtr<ID2D1GradientStopCollection> hgsc;
    ComPtr<ID2D1RadialGradientBrush> hrb;
    float haloR = sz * 0.88f;
    if (SUCCEEDED(dc_->CreateGradientStopCollection(hStops, 2, &hgsc)) &&
        SUCCEEDED(dc_->CreateRadialGradientBrush(
            D2D1::RadialGradientBrushProperties(D2D1::Point2F(cx, cy), D2D1::Point2F(0, 0), haloR, haloR * 0.86f),
            hgsc.Get(), &hrb))) {
      dc_->FillEllipse(D2D1::Ellipse(D2D1::Point2F(cx, cy), haloR, haloR * 0.86f), hrb.Get());
    }

    float spin = timeSec * 0.55f + 0.3927f;
    for (int i = 0; i < 8; ++i) {
      float rayR = sz * ((i % 2 == 0) ? 0.78f : 0.58f);
      float ang = spin + static_cast<float>(i) * (kPiQ * 0.25f);
      float sx = cx + std::cos(ang) * (sz * 0.16f);
      float sy = cy + std::sin(ang) * (sz * 0.16f);
      float ex = cx + std::cos(ang) * rayR;
      float ey = cy + std::sin(ang) * rayR;
      brush_->SetColor(colorFromHex((i % 2 == 0) ? 0xfef08a : 0xffffff, (i % 2 == 0) ? 0.28f : 0.18f));
      dc_->DrawLine(D2D1::Point2F(sx, sy), D2D1::Point2F(ex, ey), brush_.Get(), (i % 2 == 0) ? 2.4f : 1.5f);
    }
  }
  drawVectorCrown(cx, cy, sz, true, 0.0f, blueBand);
}

void UiD2D::drawQuadSwallowRibbon(const QuadDrawOp& op) {
  if (!dc_) return;
  D2D1_RECT_F r = toD2DRect(op.rect);
  float w = r.right - r.left;
  float h = r.bottom - r.top;
  float cx = (r.left + r.right) * 0.5f;
  float cy = (r.top + r.bottom) * 0.5f;
  bool isBlue = (op.resolved.str("team", "blue") == "blue");

  float bodyW = std::max(80.0f, w - 58.0f);
  float bodyH = std::max(28.0f, h - 8.0f);
  drawSwallowtailRibbon(cx, cy, bodyW, bodyH, isBlue);

  std::string label = op.resolved.str("label", "");
  std::string sub = op.resolved.str("subLabel", "");
  std::string medalText = op.resolved.str("medalText", "");
  std::string leftBadge = op.resolved.str("leftBadge", "");

  float textL = cx - bodyW * 0.5f + 12.0f;
  float textR = cx + bodyW * 0.5f - 12.0f;
  if (!leftBadge.empty()) {
    float bx = textL + 14.0f;
    fillRoundRect(makeRectQ(bx - 13.0f, cy - 13.0f, bx + 13.0f, cy + 13.0f), 13.0f,
                  colorFromHex(0xfacc15), colorFromHex(0x451a03), 1.6f);
    drawQuadTextString(leftBadge, makeRectQ(bx - 13.0f, cy - 12.0f, bx + 13.0f, cy + 12.0f),
                       12.0f, colorFromHex(0x1f1106), D2D1::ColorF(0, 0, 0, 0), 0.0f, 0.0f,
                       DWRITE_TEXT_ALIGNMENT_CENTER, true, true, false);
    textL += 30.0f;
  }
  if (!medalText.empty()) {
    float pillW = 78.0f;
    D2D1_RECT_F mr = makeRectQ(textR - pillW, cy - 14.0f, textR, cy + 14.0f);
    fillRoundRect(mr, 9.0f, colorFromHex(0xfacc15), colorFromHex(0x78350f), 1.8f);
    drawQuadTextString(medalText, mr, 12.0f, colorFromHex(0x1c1917), D2D1::ColorF(1, 1, 1, 0.4f),
                       0.0f, 0.0f, DWRITE_TEXT_ALIGNMENT_CENTER, true, true, false);
    textR -= (pillW + 8.0f);
  }

  D2D1_COLOR_F stroke = isBlue ? colorFromHex(0x06193b) : colorFromHex(0x3a0513);
  if (!sub.empty()) {
    drawQuadTextString(label, makeRectQ(textL, cy - bodyH * 0.42f, textR, cy + 4.0f),
                       15.0f, D2D1::ColorF(1, 1, 1, 1), stroke, 2.4f, 1.5f,
                       DWRITE_TEXT_ALIGNMENT_CENTER, true, true, false);
    drawQuadTextString(sub, makeRectQ(textL, cy + 1.0f, textR, cy + bodyH * 0.44f),
                       11.5f, D2D1::ColorF(0.94f, 0.96f, 1.0f, 0.95f), stroke, 1.6f, 1.0f,
                       DWRITE_TEXT_ALIGNMENT_CENTER, true, true, false);
  } else {
    drawQuadTextString(label, makeRectQ(textL, cy - bodyH * 0.4f, textR, cy + bodyH * 0.4f),
                       15.5f, D2D1::ColorF(1, 1, 1, 1), stroke, 2.4f, 1.5f,
                       DWRITE_TEXT_ALIGNMENT_CENTER, true, true, false);
  }
}

void UiD2D::drawQuadVelvetCushion(const QuadDrawOp& op) {
  if (!dc_) return;
  D2D1_RECT_F r = toD2DRect(op.rect);
  float cx = (r.left + r.right) * 0.5f;
  float cy = (r.top + r.bottom) * 0.5f;
  bool isBlue = (op.resolved.str("team", "blue") == "blue");
  drawVelvetPillow(cx, cy, (r.right - r.left) * 0.92f, (r.bottom - r.top) * 0.88f, isBlue);
}

void UiD2D::drawQuadProgressBar(const QuadDrawOp& op, const QuadTokens& tokens, float timeSec) {
  if (!dc_) return;
  D2D1_RECT_F r = toD2DRect(op.rect);
  if (op.resolved.str("elixirStyle", "") == "hero_overlap") {
    r.left -= 12.0f;
  }
  float w = r.right - r.left;
  float h = r.bottom - r.top;
  if (w <= 2.0f || h <= 2.0f) return;

  const auto& p = op.resolved;
  float ratio = clampf(p.num("ratio", 0.0f), 0.0f, 1.0f);
  float rad = std::min(h * 0.5f, 8.0f);
  D2D1_COLOR_F trackC = parseHexColor(p.str("trackHex", tokens.elixir.track.c_str()));
  D2D1_COLOR_F fillTop = parseHexColor(p.str("fillTopHex", tokens.elixir.fillTop.c_str()));
  D2D1_COLOR_F fillBot = parseHexColor(p.str("fillBotHex", tokens.elixir.fillBot.c_str()));
  bool goldBorder = p.flag("goldBorder", false);
  bool shimmer = p.flag("shimmer", false);
  int ticks = static_cast<int>(p.num("ticks", 0.0f));
  std::string centerText = p.hasStr("centerText") ? p.str("centerText") : p.str("text", "");

  fillRoundRect(r, rad, trackC);

  if (ratio > 0.005f) {
    float fillW = std::max(rad * 1.2f, w * ratio);
    D2D1_RECT_F fillR = makeRectQ(r.left, r.top, std::min(r.right, r.left + fillW), r.bottom);
    ComPtr<ID2D1RoundedRectangleGeometry> rrGeo;
    if (d2dFactory_ && SUCCEEDED(d2dFactory_->CreateRoundedRectangleGeometry(D2D1::RoundedRect(r, rad, rad), &rrGeo))) {
      dc_->PushLayer(D2D1::LayerParameters1(r, rrGeo.Get(), D2D1_ANTIALIAS_MODE_PER_PRIMITIVE), nullptr);
      auto lg = makeVertGrad2(dc_.Get(), fillR.left, fillR.top, fillR.bottom, fillTop, fillBot);
      if (lg) dc_->FillRectangle(fillR, lg.Get());
      else {
        brush_->SetColor(fillTop);
        dc_->FillRectangle(fillR, brush_.Get());
      }
      brush_->SetColor(D2D1::ColorF(1.0f, 1.0f, 1.0f, 0.34f));
      dc_->FillRectangle(makeRectQ(fillR.left, fillR.top + 1.0f, fillR.right, fillR.top + h * 0.36f), brush_.Get());

      if (shimmer) {
        float phase = std::fmod(timeSec * 0.72f, 1.35f) - 0.15f;
        float sx = r.left + phase * w;
        brush_->SetColor(D2D1::ColorF(1.0f, 0.96f, 0.75f, 0.36f));
        dc_->FillRectangle(makeRectQ(sx - 18.0f, r.top, sx + 18.0f, r.bottom), brush_.Get());
      }
      dc_->PopLayer();
    } else {
      fillRoundRect(fillR, rad, fillTop);
    }
  }

  if (ticks > 1) {
    brush_->SetColor(D2D1::ColorF(0.05f, 0.02f, 0.10f, 0.45f));
    for (int t = 1; t < ticks; ++t) {
      float tx = r.left + w * (static_cast<float>(t) / static_cast<float>(ticks));
      dc_->DrawLine(D2D1::Point2F(tx, r.top + 2.0f), D2D1::Point2F(tx, r.bottom - 2.0f), brush_.Get(), 1.2f);
    }
  }

  D2D1_COLOR_F rimC = goldBorder ? parseHexColor(tokens.elixir.goldRim)
                                 : (p.hasStr("strokeHex") ? parseHexColor(p.str("strokeHex")) : D2D1::ColorF(0.06f, 0.04f, 0.12f, 0.95f));
  fillRoundRect(r, rad, D2D1::ColorF(0, 0, 0, 0), rimC, goldBorder ? 2.1f : 1.5f);

  if (!centerText.empty()) {
    drawQuadTextString(centerText, r, std::max(10.0f, h * 0.56f),
                       D2D1::ColorF(1, 1, 1, 1), D2D1::ColorF(0.08f, 0.02f, 0.14f, 0.95f),
                       1.8f, 1.0f, DWRITE_TEXT_ALIGNMENT_CENTER, true, true, false);
  }
}

void UiD2D::drawQuadArenaPedestal(const QuadDrawOp& op, float timeSec) {
  if (!dc_) return;
  D2D1_RECT_F r = toD2DRect(op.rect);
  float w = r.right - r.left;
  float h = r.bottom - r.top;
  float cx = (r.left + r.right) * 0.5f;
  float cy = (r.top + r.bottom) * 0.5f;
  if (w < 40.0f || h < 40.0f) return;

  const auto& p = op.resolved;
  bool lobby3dActive = p.flag("lobby3dActive", false);
  std::string artKey = p.str("artKey", "arena_campus");
  std::string ribbonStyle = p.str("ribbonStyle", "bottom_classic");
  std::string ribbonText = p.str("ribbonText", "一阶竞技场");
  std::string titleText = p.str("titleText", "摩登都市校园");
  std::string subText = p.str("subText", "");
  D2D1_COLOR_F haloC = parseHexColor(p.str("haloHex", "#52B4FF"), 0.42f + 0.08f * std::sin(timeSec * 2.0f));

  if (lobby3dActive) {
    float plinthH = (h < 210.0f) ? 44.0f : 50.0f;
    float plinthTop = r.bottom - plinthH - 2.0f;
    float plinthBot = r.bottom - 2.0f;
    D2D1_RECT_F plinthR = makeRectQ(cx - w * 0.43f, plinthTop, cx + w * 0.43f, plinthBot);

    // Soft lower spotlight ellipse glow directly under the floating 3D diorama island
    {
      D2D1_COLOR_F spotInner = parseHexColor(p.str("haloHex", "#52B4FF"), 0.34f + 0.06f * std::sin(timeSec * 2.2f));
      D2D1_GRADIENT_STOP stops[3] = {
          {0.0f, colorFromHex(0x88d4ff, spotInner.a)},
          {0.55f, spotInner},
          {1.0f, D2D1::ColorF(0, 0, 0, 0)},
      };
      ComPtr<ID2D1GradientStopCollection> gsc;
      ComPtr<ID2D1RadialGradientBrush> rb;
      float spotCy = plinthTop - 12.0f;
      if (SUCCEEDED(dc_->CreateGradientStopCollection(stops, 3, &gsc)) &&
          SUCCEEDED(dc_->CreateRadialGradientBrush(
              D2D1::RadialGradientBrushProperties(D2D1::Point2F(cx, spotCy), D2D1::Point2F(0, 0), w * 0.50f, 36.0f),
              gsc.Get(), &rb))) {
        dc_->FillEllipse(D2D1::Ellipse(D2D1::Point2F(cx, spotCy), w * 0.50f, 36.0f), rb.Get());
      }
      brush_->SetColor(D2D1::ColorF(0.01f, 0.05f, 0.14f, 0.46f));
      dc_->FillEllipse(D2D1::Ellipse(D2D1::Point2F(cx, plinthTop - 2.0f), w * 0.38f, 9.5f), brush_.Get());
    }

    // Beveled stone/gold pedestal shelf trim anchored behind ribbon + title
    fillRoundRect(makeRectQ(plinthR.left - 2.0f, plinthR.top + 4.5f, plinthR.right + 2.0f, plinthR.bottom + 3.5f),
                  14.5f, colorFromHex(0x050c1b, 0.72f), colorFromHex(0x02060f, 0.85f), 1.6f);
    fillRoundRect(makeRectQ(plinthR.left - 3.0f, plinthR.top - 1.5f, plinthR.right + 3.0f, plinthR.top + 8.0f),
                  8.0f, colorFromHex(0xb45309), colorFromHex(0xfef08a, 0.72f), 1.2f);
    auto plGrad = makeVertGrad3(dc_.Get(), cx, plinthR.top, plinthR.bottom,
                                colorFromHex(0x2b5490), colorFromHex(0x162d54), colorFromHex(0x0c1932));
    if (plGrad) dc_->FillRoundedRectangle(D2D1::RoundedRect(plinthR, 13.0f, 13.0f), plGrad.Get());
    else fillRoundRect(plinthR, 13.0f, colorFromHex(0x18315c));
    fillRoundRect(plinthR, 13.0f, D2D1::ColorF(0, 0, 0, 0), colorFromHex(0xfacc15, 0.90f), 2.0f);
    fillRoundRect(makeRectQ(plinthR.left + 2.0f, plinthR.top + 2.0f, plinthR.right - 2.0f, plinthR.bottom - 2.0f),
                  11.5f, D2D1::ColorF(0, 0, 0, 0), colorFromHex(0x93c5fd, 0.24f), 1.0f);

    // Classic gold-orange scroll ribbon with tucked dark-amber tail wings
    float ribW = std::min(w * 0.44f, 138.0f);
    D2D1_RECT_F ribR = makeRectQ(cx - ribW * 0.5f, plinthR.top - 11.0f, cx + ribW * 0.5f, plinthR.top + 10.0f);
    D2D1_RECT_F leftTail = makeRectQ(ribR.left - 11.0f, ribR.top + 3.0f, ribR.left + 5.0f, ribR.bottom + 2.0f);
    D2D1_RECT_F rightTail = makeRectQ(ribR.right - 5.0f, ribR.top + 3.0f, ribR.right + 11.0f, ribR.bottom + 2.0f);
    fillRoundRect(leftTail, 4.0f, colorFromHex(0x9a3412), colorFromHex(0x451a03), 1.4f);
    fillRoundRect(rightTail, 4.0f, colorFromHex(0x9a3412), colorFromHex(0x451a03), 1.4f);
    fillRoundRect(makeRectQ(ribR.left, ribR.top + 2.5f, ribR.right, ribR.bottom + 2.5f), 9.0f,
                  colorFromHex(0x7c2d12), colorFromHex(0x3a1402), 1.4f);
    auto rg = makeVertGrad3(dc_.Get(), cx, ribR.top, ribR.bottom,
                            colorFromHex(0xffe15c), colorFromHex(0xf59e0b), colorFromHex(0xc96400));
    if (rg) dc_->FillRoundedRectangle(D2D1::RoundedRect(ribR, 9.0f, 9.0f), rg.Get());
    else fillRoundRect(ribR, 9.0f, colorFromHex(0xf59e0b));
    fillRoundRect(ribR, 9.0f, D2D1::ColorF(0, 0, 0, 0), colorFromHex(0x451a03), 1.6f);
    fillRoundRect(makeRectQ(ribR.left + 3.0f, ribR.top + 1.5f, ribR.right - 3.0f, ribR.top + 5.5f), 3.0f,
                  D2D1::ColorF(1.0f, 0.98f, 0.85f, 0.36f));
    drawQuadTextString(ribbonText, ribR, 10.5f, D2D1::ColorF(1, 1, 1, 1), colorFromHex(0x2e1002), 2.1f, 0.9f,
                       DWRITE_TEXT_ALIGNMENT_CENTER, true, true, false);

    drawQuadTextString(titleText, makeRectQ(plinthR.left + 8.0f, plinthR.top + 9.0f, plinthR.right - 8.0f, plinthR.bottom - 14.0f),
                       17.0f, D2D1::ColorF(1, 1, 1, 1), colorFromHex(0x071022), 2.7f, 1.5f,
                       DWRITE_TEXT_ALIGNMENT_CENTER, true, true, false);
    if (!subText.empty()) {
      drawQuadTextString(subText, makeRectQ(plinthR.left + 8.0f, plinthR.bottom - 17.5f, plinthR.right - 8.0f, plinthR.bottom - 2.0f),
                         10.5f, colorFromHex(0xbfe0ff), colorFromHex(0x071022), 1.6f, 0.8f,
                         DWRITE_TEXT_ALIGNMENT_CENTER, true, true, false);
    }
    return;
  }

  // Luminous sky-blue aura behind floating arena island (2D fallback)
  {
    D2D1_GRADIENT_STOP stops[2] = {{0.0f, haloC}, {1.0f, D2D1::ColorF(0, 0, 0, 0)}};
    ComPtr<ID2D1GradientStopCollection> gsc;
    ComPtr<ID2D1RadialGradientBrush> rb;
    if (SUCCEEDED(dc_->CreateGradientStopCollection(stops, 2, &gsc)) &&
        SUCCEEDED(dc_->CreateRadialGradientBrush(
            D2D1::RadialGradientBrushProperties(D2D1::Point2F(cx, cy - 6.0f), D2D1::Point2F(0, 0), w * 0.64f, h * 0.60f),
            gsc.Get(), &rb))) {
      dc_->FillEllipse(D2D1::Ellipse(D2D1::Point2F(cx, cy - 6.0f), w * 0.64f, h * 0.60f), rb.Get());
    }
  }

  ID2D1Bitmap1* bmp = getArt(artKey);
  if (!bmp && artKey == "arena_campus") bmp = getArt("arena-campus");

  if (ribbonStyle == "bottom_classic") {
    // V2 Classic Clash Royale Floating Arena Stage: NO heavy black box framing the art!
    brush_->SetColor(D2D1::ColorF(0.02f, 0.06f, 0.16f, 0.54f));
    dc_->FillEllipse(D2D1::Ellipse(D2D1::Point2F(cx, r.bottom - 10.0f), w * 0.45f, 13.0f), brush_.Get());

    float plinthH = 44.0f;
    D2D1_RECT_F islandR = makeRectQ(r.left + 8.0f, r.top + 4.0f, r.right - 8.0f, r.bottom - plinthH + 10.0f);

    // Subtle stone slab thickness directly under floating island
    fillRoundRect(makeRectQ(islandR.left + 4.0f, islandR.top + 8.0f, islandR.right - 4.0f, islandR.bottom + 8.0f),
                  18.0f, colorFromHex(0x143366), colorFromHex(0x091a38), 1.8f);

    if (bmp) {
      drawBitmapFitQ(dc_.Get(), d2dFactory_.Get(), bmp, islandR, 18.0f, 1.0f, true);
    } else {
      fillRoundRect(islandR, 18.0f, colorFromHex(0x1d4d8f));
    }
    // Crisp bright sapphire/gold rim highlight instead of clunky black frame
    fillRoundRect(islandR, 18.0f, D2D1::ColorF(0, 0, 0, 0), colorFromHex(0x88ccff, 0.88f), 2.0f);
    fillRoundRect(makeRectQ(islandR.left + 1.5f, islandR.top + 1.5f, islandR.right - 1.5f, islandR.bottom - 1.5f),
                  17.0f, D2D1::ColorF(0, 0, 0, 0), colorFromHex(0xfef08a, 0.36f), 1.0f);

    // Sculpted Bottom Stone-and-Gold Plinth Plaque anchored cleanly across bottom
    D2D1_RECT_F plinthR = makeRectQ(cx - w * 0.43f, islandR.bottom - 16.0f, cx + w * 0.43f, r.bottom - 2.0f);
    fillRoundRect(makeRectQ(plinthR.left, plinthR.top + 4.0f, plinthR.right, plinthR.bottom + 3.0f), 14.0f,
                  colorFromHex(0x081326), colorFromHex(0x040914), 1.8f);
    auto plGrad = makeVertGrad2(dc_.Get(), cx, plinthR.top, plinthR.bottom, colorFromHex(0x274c82), colorFromHex(0x132645));
    if (plGrad) dc_->FillRoundedRectangle(D2D1::RoundedRect(plinthR, 13.0f, 13.0f), plGrad.Get());
    else fillRoundRect(plinthR, 13.0f, colorFromHex(0x1c3763));
    fillRoundRect(plinthR, 13.0f, D2D1::ColorF(0, 0, 0, 0), colorFromHex(0xfacc15, 0.86f), 1.8f);

    // Top small gold-ribbon badge nestled on plinth top seam ("一阶竞技场")
    float ribW = std::min(w * 0.40f, 128.0f);
    D2D1_RECT_F ribR = makeRectQ(cx - ribW * 0.5f, plinthR.top - 10.0f, cx + ribW * 0.5f, plinthR.top + 10.0f);
    auto rg = makeVertGrad2(dc_.Get(), cx, ribR.top, ribR.bottom, colorFromHex(0xffd42e), colorFromHex(0xe07b00));
    if (rg) dc_->FillRoundedRectangle(D2D1::RoundedRect(ribR, 9.0f, 9.0f), rg.Get());
    else fillRoundRect(ribR, 9.0f, colorFromHex(0xf59e0b));
    fillRoundRect(ribR, 9.0f, D2D1::ColorF(0, 0, 0, 0), colorFromHex(0x451a03), 1.6f);
    drawQuadTextString(ribbonText, ribR, 10.5f, D2D1::ColorF(1, 1, 1, 1), colorFromHex(0x2e1002), 2.0f, 0.8f,
                       DWRITE_TEXT_ALIGNMENT_CENTER, true, true, false);

    // Title & Subtitle cleanly seated on the lower classic stone plinth
    drawQuadTextString(titleText, makeRectQ(plinthR.left + 8.0f, plinthR.top + 9.0f, plinthR.right - 8.0f, plinthR.bottom - 14.0f),
                       17.0f, D2D1::ColorF(1, 1, 1, 1), colorFromHex(0x071022), 2.6f, 1.5f,
                       DWRITE_TEXT_ALIGNMENT_CENTER, true, true, false);
    if (!subText.empty()) {
      drawQuadTextString(subText, makeRectQ(plinthR.left + 8.0f, plinthR.bottom - 17.0f, plinthR.right - 8.0f, plinthR.bottom - 2.0f),
                         10.5f, colorFromHex(0xbfe0ff), colorFromHex(0x071022), 1.5f, 0.8f,
                         DWRITE_TEXT_ALIGNMENT_CENTER, true, true, false);
    }
    return;
  }

  // Fallback top_floating style
  D2D1_RECT_F frame = makeRectQ(r.left, r.top + 12.0f, r.right, r.bottom - 10.0f);
  fillRoundRect(frame, 18.0f, colorFromHex(0x1b3763), colorFromHex(0x5bb2ff), 2.2f);
  D2D1_RECT_F artR = makeRectQ(frame.left + 6.0f, frame.top + 6.0f, frame.right - 6.0f, frame.bottom - 6.0f);
  if (bmp) drawBitmapFitQ(dc_.Get(), d2dFactory_.Get(), bmp, artR, 12.0f, 1.0f, true);
  drawQuadTextString(titleText, makeRectQ(artR.left + 8.0f, artR.bottom - 42.0f, artR.right - 8.0f, artR.bottom - 18.0f),
                     18.0f, D2D1::ColorF(1, 1, 1, 1), colorFromHex(0x071022), 2.6f, 1.8f,
                     DWRITE_TEXT_ALIGNMENT_CENTER, true, true, false);
}

void UiD2D::drawQuadNavBar(const QuadDrawOp& op, const QuadTokens& tokens) {
  if (!dc_) return;
  D2D1_RECT_F r = toD2DRect(op.rect);
  float w = r.right - r.left;
  float h = r.bottom - r.top;
  if (w <= 4.0f || h <= 4.0f || op.tabs.empty()) return;

  const auto& nb = tokens.navBar;
  D2D1_COLOR_F topC = parseHexColor(nb.top);
  D2D1_COLOR_F botC = parseHexColor(nb.bot);
  D2D1_COLOR_F rimC = parseHexColor(nb.rim);
  D2D1_COLOR_F seamC = parseHexColor(nb.seam);
  D2D1_COLOR_F actTop = parseHexColor(nb.activeTop);
  D2D1_COLOR_F actBot = parseHexColor(nb.activeBot);
  D2D1_COLOR_F arrowC = parseHexColor(nb.arrow);

  auto barGrad = makeVertGrad2(dc_.Get(), r.left, r.top, r.bottom, topC, botC);
  if (barGrad) dc_->FillRectangle(r, barGrad.Get());
  else {
    brush_->SetColor(topC);
    dc_->FillRectangle(r, brush_.Get());
  }
  brush_->SetColor(rimC);
  dc_->DrawLine(D2D1::Point2F(r.left, r.top + 1.0f), D2D1::Point2F(r.right, r.top + 1.0f), brush_.Get(), 2.0f);

  std::string activeTab = op.resolved.str("activeTab", "battle");
  int n = static_cast<int>(op.tabs.size());
  int activeIdx = 0;
  for (int i = 0; i < n; ++i) {
    if (op.tabs[static_cast<size_t>(i)].id == activeTab || op.tabs[static_cast<size_t>(i)].param == activeTab) {
      activeIdx = i;
      break;
    }
  }
  float totalWeight = 0.0f;
  for (int i = 0; i < n; ++i) totalWeight += (i == activeIdx) ? nb.activeRatio : 1.0f;

  auto drawDiamondArrow = [&](float ax, float ay, float sz, bool pointLeft) {
    if (!d2dFactory_) return;
    float dir = pointLeft ? -1.0f : 1.0f;
    ComPtr<ID2D1PathGeometry> geo;
    if (SUCCEEDED(d2dFactory_->CreatePathGeometry(&geo))) {
      ComPtr<ID2D1GeometrySink> sink;
      if (SUCCEEDED(geo->Open(&sink))) {
        sink->BeginFigure(D2D1::Point2F(ax + dir * sz * 0.6f, ay), D2D1_FIGURE_BEGIN_FILLED);
        sink->AddLine(D2D1::Point2F(ax - dir * sz * 0.2f, ay - sz * 0.55f));
        sink->AddLine(D2D1::Point2F(ax - dir * sz * 0.6f, ay));
        sink->AddLine(D2D1::Point2F(ax - dir * sz * 0.2f, ay + sz * 0.55f));
        sink->EndFigure(D2D1_FIGURE_END_CLOSED);
        sink->Close();
        brush_->SetColor(colorFromHex(0x0b1f3b, 0.85f));
        dc_->DrawGeometry(geo.Get(), brush_.Get(), 1.6f);
        brush_->SetColor(arrowC);
        dc_->FillGeometry(geo.Get(), brush_.Get());
      }
    }
  };

  float cursorX = r.left;
  for (int i = 0; i < n; ++i) {
    const auto& tab = op.tabs[static_cast<size_t>(i)];
    bool active = (i == activeIdx);
    float tw = w * ((active ? nb.activeRatio : 1.0f) / totalWeight);
    float ty = active ? (r.top - nb.activePop) : r.top;
    float th = active ? (h + nb.activePop) : h;
    D2D1_RECT_F tr = makeRectQ(cursorX, ty, cursorX + tw, ty + th);

    if (i > 0 && !active) {
      brush_->SetColor(seamC);
      dc_->DrawLine(D2D1::Point2F(cursorX, r.top + 8.0f), D2D1::Point2F(cursorX, r.bottom - 8.0f), brush_.Get(), 1.6f);
    }

    if (active) {
      D2D1_RECT_F popR = makeRectQ(tr.left + 2.0f, tr.top, tr.right - 2.0f, tr.bottom);
      auto ag = makeVertGrad2(dc_.Get(), popR.left, popR.top, popR.bottom, actTop, actBot);
      if (ag) dc_->FillRoundedRectangle(D2D1::RoundedRect(popR, 10.0f, 10.0f), ag.Get());
      else fillRoundRect(popR, 10.0f, actTop);
      fillRoundRect(popR, 10.0f, D2D1::ColorF(0, 0, 0, 0), rimC, 2.0f);
      // Subtle top steel highlight
      fillRoundRect(makeRectQ(popR.left + 3.0f, popR.top + 2.0f, popR.right - 3.0f, popR.top + 14.0f), 7.0f,
                    D2D1::ColorF(1.0f, 1.0f, 1.0f, 0.22f));

      float iconCy = tr.top + th * 0.42f;
      float tcx = (tr.left + tr.right) * 0.5f;
      drawDiamondArrow(tr.left + 15.0f, iconCy, 9.0f, true);
      drawDiamondArrow(tr.right - 15.0f, iconCy, 9.0f, false);
      drawQuadIconByName(tab.icon, tcx, iconCy, 32.0f, D2D1::ColorF(1, 1, 1, 1), true);
      drawQuadTextString(tab.label, makeRectQ(tr.left + 4.0f, tr.bottom - 28.0f, tr.right - 4.0f, tr.bottom - 4.0f),
                         13.5f, D2D1::ColorF(1, 1, 1, 1), colorFromHex(0x0b1524), 2.5f, 1.5f,
                         DWRITE_TEXT_ALIGNMENT_CENTER, true, true, false);
    } else {
      float iconCy = tr.top + th * 0.42f;
      float tcx = (tr.left + tr.right) * 0.5f;
      drawQuadIconByName(tab.icon, tcx, iconCy, 25.0f, colorFromHex(0xcbd5e1), true);
      drawQuadTextString(tab.label, makeRectQ(tr.left + 2.0f, tr.bottom - 24.0f, tr.right - 2.0f, tr.bottom - 4.0f),
                         11.5f, colorFromHex(0xe2e8f0, 0.90f), colorFromHex(0x0c1320), 1.8f, 1.0f,
                         DWRITE_TEXT_ALIGNMENT_CENTER, true, true, false);
    }

    cursorX += tw;
  }
}

void UiD2D::drawQuadCardTile(const QuadDrawOp& op, const QuadTokens& tokens, float /*timeSec*/) {
  if (!dc_) return;
  const auto& p = op.resolved;
  std::string cardId = p.str("cardId", "");
  D2D1_RECT_F baseR = toD2DRect(op.rect);
  float w = baseR.right - baseR.left;
  float h = baseR.bottom - baseR.top;
  if (w <= 2.0f || h <= 2.0f) return;

  if (cardId.empty()) {
    fillRoundRect(baseR, 9.0f, D2D1::ColorF(0.05f, 0.09f, 0.16f, 0.55f), D2D1::ColorF(0.25f, 0.35f, 0.52f, 0.50f), 1.2f);
    return;
  }

  bool selected = p.flag("selected", false);
  bool disabled = p.flag("disabled", false);
  bool rechargeFromBottom = p.flag("rechargeFromBottom", false);
  float liftPx = p.num("liftPx", 0.0f);
  float curtain = clampf(p.num("curtainRatio", 0.0f), 0.0f, 1.0f);
  float cycleSlide = clampf(p.num("cycleSlide", 0.0f), 0.0f, 1.0f);
  float dealDelay = std::max(0.0f, p.num("dealDelay", 0.0f));
  float readyFlash = clampf(p.num("readyFlash", 0.0f), 0.0f, 1.0f);
  std::string rarity = p.str("rarity", "common");
  std::string artKey = p.str("artKey", cardId.c_str());
  std::string label = p.str("label", "");
  std::string badge = p.str("badge", "");
  std::string hotkey = p.str("hotkey", "");
  std::string costPlacement = p.str("costPlacement", "topLeft");
  int cost = static_cast<int>(std::lround(p.num("cost", 0.0f)));

  D2D1_RECT_F r = baseR;
  if (selected && liftPx > 0.1f) {
    r.top -= liftPx;
    r.bottom -= liftPx;
  }
  if (cycleSlide > 0.01f) {
    float slideDx = cycleSlide * (w * 1.15f);
    r.left += slideDx;
    r.right += slideDx;
  }
  float cardAlpha = 1.0f;
  if (dealDelay > 0.01f) {
    float drop = clampf(dealDelay / 0.25f, 0.0f, 1.0f);
    r.top += drop * 24.0f;
    r.bottom += drop * 24.0f;
    cardAlpha = clampf(1.0f - drop * 0.85f, 0.15f, 1.0f);
  }

  std::string rarityHexStr = "#E2E8F0";
  auto rit = tokens.rarity.find(rarity);
  if (rit != tokens.rarity.end()) rarityHexStr = rit->second;
  D2D1_COLOR_F rarityC = parseHexColor(rarityHexStr, cardAlpha);

  float lipH = (h < 76.0f) ? 3.0f : 4.5f;

  if (selected) {
    fillRoundRect(makeRectQ(r.left - 3.5f, r.top - 3.5f, r.right + 3.5f, r.bottom + 3.5f), 12.5f,
                  colorFromHex(0xfef08a, 0.56f * cardAlpha), D2D1::ColorF(1, 1, 1, 0.96f * cardAlpha), 1.9f);
  }

  // Soft cast drop shadow beneath the extruded 3D card slab
  fillRoundRect(makeRectQ(r.left + 0.5f, r.top + lipH + 2.5f, r.right + 0.5f, r.bottom + 2.8f), 10.0f,
                D2D1::ColorF(0.01f, 0.04f, 0.12f, 0.62f * cardAlpha));

  D2D1_COLOR_F borderC = selected
                             ? D2D1::ColorF(1, 1, 1, cardAlpha)
                             : (readyFlash > 0.05f ? colorFromHex(0xfef08a, cardAlpha)
                                                   : (disabled ? D2D1::ColorF(0.42f, 0.48f, 0.58f, 0.82f * cardAlpha) : rarityC));

  // 3D extruded lower rim thickness (4.5px deep sculpted plastic/metal lip)
  D2D1_COLOR_F lipFill = darkenColor(borderC, disabled ? 0.36f : 0.42f);
  D2D1_COLOR_F lipEdge = darkenColor(borderC, 0.24f);
  lipFill.a = cardAlpha;
  lipEdge.a = cardAlpha;
  fillRoundRect(makeRectQ(r.left, r.top + 2.0f, r.right, r.bottom), 9.5f, lipFill, lipEdge, 1.4f);

  // Sculpted upper card face sitting atop the 4.5px bottom lip
  D2D1_RECT_F faceR = makeRectQ(r.left, r.top, r.right, r.bottom - lipH);
  fillRoundRect(faceR, 9.5f, disabled ? colorFromHex(0x1f2636, cardAlpha) : colorFromHex(0x14223d, cardAlpha),
                borderC, (selected || readyFlash > 0.05f) ? 2.6f : 2.3f);

  // Rarity rim metallic highlight & top chamfer glint
  D2D1_COLOR_F rimHi = D2D1::ColorF(
      clampf(borderC.r * 1.18f + 0.12f, 0.0f, 1.0f),
      clampf(borderC.g * 1.18f + 0.12f, 0.0f, 1.0f),
      clampf(borderC.b * 1.18f + 0.12f, 0.0f, 1.0f),
      (disabled ? 0.25f : 0.64f) * cardAlpha);
  brush_->SetColor(rimHi);
  dc_->DrawLine(D2D1::Point2F(faceR.left + 8.0f, faceR.top + 1.4f),
                D2D1::Point2F(faceR.right - 8.0f, faceR.top + 1.4f), brush_.Get(), 1.4f);

  float bottomCostPad = (costPlacement == "bottomCenter") ? 5.5f : 2.5f;
  D2D1_RECT_F imgR = makeRectQ(faceR.left + 3.0f, faceR.top + 3.0f, faceR.right - 3.0f, faceR.bottom - bottomCostPad);
  ID2D1Bitmap1* bmp = getArt(artKey);
  if (!bmp && !cardId.empty()) bmp = getArt(cardId);
  if (!bmp && !artKey.empty()) bmp = getArt("art/cards/" + artKey + ".png");

  if (bmp) {
    if (disabled && rechargeFromBottom) {
      // V2 Clash Royale Bottom-to-Top Color Recharge Reveal!
      drawBitmapFitQ(dc_.Get(), d2dFactory_.Get(), bmp, imgR, 7.0f, 0.34f * cardAlpha, true);
      fillRoundRect(imgR, 7.0f, D2D1::ColorF(0.08f, 0.11f, 0.17f, 0.50f * cardAlpha));

      float imgH = std::max(1.0f, imgR.bottom - imgR.top);
      float fillPct = clampf(1.0f - curtain, 0.0f, 1.0f);
      if (fillPct > 0.01f) {
        float lineY = imgR.bottom - imgH * fillPct;
        D2D1_RECT_F revealClip = makeRectQ(imgR.left, lineY, imgR.right, imgR.bottom);
        dc_->PushAxisAlignedClip(revealClip, D2D1_ANTIALIAS_MODE_PER_PRIMITIVE);
        drawBitmapFitQ(dc_.Get(), d2dFactory_.Get(), bmp, imgR, 7.0f, 0.96f * cardAlpha, true);
        brush_->SetColor(colorFromHex(0xd946ef, 0.16f * cardAlpha));
        dc_->FillRectangle(revealClip, brush_.Get());
        dc_->PopAxisAlignedClip();

        // Vivid 2px bright-pink (#FF9BFF) recharge meniscus line
        brush_->SetColor(colorFromHex(0xff9bff, 0.98f * cardAlpha));
        dc_->DrawLine(D2D1::Point2F(imgR.left + 1.0f, lineY),
                      D2D1::Point2F(imgR.right - 1.0f, lineY), brush_.Get(), 2.0f);
      }
    } else {
      drawBitmapFitQ(dc_.Get(), d2dFactory_.Get(), bmp, imgR, 7.0f, (disabled ? 0.46f : 1.0f) * cardAlpha, true);
    }
  } else {
    const CardDef* def = findCard(cardId);
    fillRoundRect(imgR, 7.0f, def ? colorFromHex(def->accentHex, (disabled ? 0.35f : 0.75f) * cardAlpha)
                                  : colorFromHex(0x334155, cardAlpha));
  }

  // Inset bevel card-well shadow + diagonal glass sheen across the portrait
  {
    float imgW = imgR.right - imgR.left;
    float imgH = imgR.bottom - imgR.top;
    if (imgW > 12.0f && imgH > 12.0f) {
      dc_->PushAxisAlignedClip(imgR, D2D1_ANTIALIAS_MODE_PER_PRIMITIVE);
      auto wellTopGrad = makeVertGrad2(
          dc_.Get(), imgR.left, imgR.top, imgR.top + 7.5f,
          D2D1::ColorF(0.01f, 0.03f, 0.08f, 0.56f * cardAlpha),
          D2D1::ColorF(0.01f, 0.03f, 0.08f, 0.0f));
      if (wellTopGrad) {
        dc_->FillRectangle(makeRectQ(imgR.left, imgR.top, imgR.right, imgR.top + 7.5f), wellTopGrad.Get());
      }
      if (!disabled && d2dFactory_) {
        ComPtr<ID2D1PathGeometry> sheenGeo;
        if (SUCCEEDED(d2dFactory_->CreatePathGeometry(&sheenGeo)) && sheenGeo) {
          ComPtr<ID2D1GeometrySink> sink;
          if (SUCCEEDED(sheenGeo->Open(&sink)) && sink) {
            sink->BeginFigure(D2D1::Point2F(imgR.left + imgW * 0.10f, imgR.top - 2.0f), D2D1_FIGURE_BEGIN_FILLED);
            sink->AddLine(D2D1::Point2F(imgR.left + imgW * 0.44f, imgR.top - 2.0f));
            sink->AddLine(D2D1::Point2F(imgR.left + imgW * 0.14f, imgR.bottom + 2.0f));
            sink->AddLine(D2D1::Point2F(imgR.left - imgW * 0.18f, imgR.bottom + 2.0f));
            sink->EndFigure(D2D1_FIGURE_END_CLOSED);
            sink->Close();
            brush_->SetColor(D2D1::ColorF(1.0f, 1.0f, 1.0f, 0.13f * cardAlpha));
            dc_->FillGeometry(sheenGeo.Get(), brush_.Get());
          }
        }
        ComPtr<ID2D1PathGeometry> glintGeo;
        if (SUCCEEDED(d2dFactory_->CreatePathGeometry(&glintGeo)) && glintGeo) {
          ComPtr<ID2D1GeometrySink> sink;
          if (SUCCEEDED(glintGeo->Open(&sink)) && sink) {
            sink->BeginFigure(D2D1::Point2F(imgR.left + imgW * 0.52f, imgR.top - 2.0f), D2D1_FIGURE_BEGIN_FILLED);
            sink->AddLine(D2D1::Point2F(imgR.left + imgW * 0.62f, imgR.top - 2.0f));
            sink->AddLine(D2D1::Point2F(imgR.left + imgW * 0.30f, imgR.bottom + 2.0f));
            sink->AddLine(D2D1::Point2F(imgR.left + imgW * 0.20f, imgR.bottom + 2.0f));
            sink->EndFigure(D2D1_FIGURE_END_CLOSED);
            sink->Close();
            brush_->SetColor(D2D1::ColorF(1.0f, 1.0f, 1.0f, 0.18f * cardAlpha));
            dc_->FillGeometry(glintGeo.Get(), brush_.Get());
          }
        }
      }
      dc_->PopAxisAlignedClip();
    }
    fillRoundRect(imgR, 7.0f, D2D1::ColorF(0, 0, 0, 0),
                  D2D1::ColorF(0.02f, 0.05f, 0.12f, 0.64f * cardAlpha), 1.6f);
    fillRoundRect(makeRectQ(imgR.left + 1.0f, imgR.top + 1.0f, imgR.right - 1.0f, imgR.bottom - 1.0f), 6.2f,
                  D2D1::ColorF(0, 0, 0, 0), D2D1::ColorF(1.0f, 1.0f, 1.0f, 0.12f * cardAlpha), 0.9f);
  }

  if (!label.empty() && h >= 76.0f) {
    float stripB = (costPlacement == "bottomCenter") ? (faceR.bottom - 11.0f) : (faceR.bottom - 3.0f);
    float stripT = stripB - 15.5f;
    D2D1_RECT_F nameStrip = makeRectQ(faceR.left + 3.0f, stripT, faceR.right - 3.0f, stripB);
    fillRoundRect(nameStrip, 4.0f, D2D1::ColorF(0.03f, 0.05f, 0.10f, 0.82f * cardAlpha));
    drawQuadTextString(label, nameStrip, (w < 80.0f) ? 9.5f : 10.5f,
                       disabled ? colorFromHex(0xcbd5e1, cardAlpha) : D2D1::ColorF(1, 1, 1, 0.98f * cardAlpha),
                       D2D1::ColorF(0.02f, 0.03f, 0.06f, 0.9f * cardAlpha), 1.4f, 0.8f,
                       DWRITE_TEXT_ALIGNMENT_CENTER, true, true, false);
  }

  if (readyFlash > 0.02f) {
    fillRoundRect(faceR, 9.5f, D2D1::ColorF(1.0f, 0.98f, 0.82f, readyFlash * 0.36f),
                  colorFromHex(0xfef08a, readyFlash), 2.5f);
  }

  if (!badge.empty()) {
    D2D1_RECT_F br = makeRectQ(faceR.right - 36.0f, faceR.top + 3.0f, faceR.right - 3.0f, faceR.top + 18.0f);
    fillRoundRect(br, 6.0f, colorFromHex(0x16a34a, cardAlpha), colorFromHex(0x86efac, cardAlpha), 1.1f);
    drawQuadTextString(badge, br, 9.5f, D2D1::ColorF(1, 1, 1, cardAlpha), colorFromHex(0x052e16, cardAlpha),
                       1.2f, 0.0f, DWRITE_TEXT_ALIGNMENT_CENTER, true, true, false);
  }

  if (!hotkey.empty()) {
    D2D1_RECT_F hr = makeRectQ(faceR.right - 20.0f, faceR.top + 3.0f, faceR.right - 3.0f, faceR.top + 19.0f);
    fillRoundRect(hr, 5.0f, D2D1::ColorF(0.04f, 0.07f, 0.14f, 0.84f * cardAlpha),
                  D2D1::ColorF(0.45f, 0.65f, 0.95f, 0.65f * cardAlpha), 1.0f);
    drawQuadTextString(hotkey, hr, 9.5f, colorFromHex(0xe2e8f0, cardAlpha), D2D1::ColorF(0, 0, 0, 0), 0.0f, 0.0f,
                       DWRITE_TEXT_ALIGNMENT_CENTER, true, false, false);
  }

  if (cost > 0) {
    float dropSz = clampf(w * 0.25f, 16.0f, 22.0f);
    if (costPlacement == "bottomCenter") {
      float dropY = (h < 76.0f) ? (r.bottom - 7.5f) : (r.bottom - 5.5f);
      drawElixirDropBadge((r.left + r.right) * 0.5f, dropY, dropSz,
                          std::to_string(cost), !disabled, false);
    } else {
      drawElixirDropBadge(faceR.left + dropSz * 0.45f + 2.0f, faceR.top + dropSz * 0.52f + 1.0f, dropSz,
                          std::to_string(cost), !disabled, false);
    }
  }
}

void UiD2D::drawQuadTextInput(const QuadDrawOp& op, float timeSec) {
  if (!dc_) return;
  D2D1_RECT_F r = toD2DRect(op.rect);
  const auto& p = op.resolved;
  std::string val = p.str("value", "");
  std::string placeholder = p.str("placeholder", "");
  bool focused = p.flag("focused", false);

  D2D1_COLOR_F bg = focused ? colorFromHex(0x0b162a) : colorFromHex(0x0a1322);
  D2D1_COLOR_F border = focused ? colorFromHex(0x38bdf8) : colorFromHex(0x335a96);
  fillRoundRect(r, 8.0f, bg, border, focused ? 2.0f : 1.3f);

  D2D1_RECT_F tr = makeRectQ(r.left + 10.0f, r.top + 2.0f, r.right - 10.0f, r.bottom - 2.0f);
  std::string show = val.empty() ? placeholder : val;
  D2D1_COLOR_F textC = val.empty() ? colorFromHex(0x64748b) : D2D1::ColorF(0.96f, 0.98f, 1.0f, 1.0f);
  drawQuadTextString(show, tr, 13.0f, textC, D2D1::ColorF(0, 0, 0, 0), 0.0f, 0.0f,
                     DWRITE_TEXT_ALIGNMENT_LEADING, !val.empty(), true, false, false);

  if (focused && std::fmod(timeSec * 2.0f, 1.0f) < 0.55f) {
    float caretX = tr.left + 1.0f;
    if (!val.empty() && dwrite_) {
      std::wstring wv = utf8ToWideQ(val);
      IDWriteTextFormat* tf = getOrCreateQuadTextFormat(13.0f, true, false, DWRITE_TEXT_ALIGNMENT_LEADING);
      ComPtr<IDWriteTextLayout> lo;
      if (tf && SUCCEEDED(dwrite_->CreateTextLayout(wv.c_str(), static_cast<UINT32>(wv.size()), tf,
                                                    std::max(10.0f, tr.right - tr.left), tr.bottom - tr.top, &lo)) && lo) {
        DWRITE_TEXT_METRICS tm{};
        if (SUCCEEDED(lo->GetMetrics(&tm))) {
          caretX = std::min(tr.right - 2.0f, tr.left + tm.width + 2.0f);
        }
      }
    }
    brush_->SetColor(colorFromHex(0x7dd3fc));
    dc_->DrawLine(D2D1::Point2F(caretX, r.top + 7.0f), D2D1::Point2F(caretX, r.bottom - 7.0f), brush_.Get(), 1.6f);
  }
}

void UiD2D::drawQuadDrawOp(const QuadDrawOp& op, const QuadTokens& tokens, float timeSec) {
  if (!dc_) return;

  bool clipped = op.clipRect.has_value();
  if (clipped) {
    dc_->PushAxisAlignedClip(toD2DRect(*op.clipRect), D2D1_ANTIALIAS_MODE_PER_PRIMITIVE);
  }

  D2D1_MATRIX_3X2_F baseXform{};
  dc_->GetTransform(&baseXform);

  switch (op.kind) {
    case QuadNodeKind::DiamondBg:
      drawQuadDiamondBg(toD2DRect(op.rect), tokens);
      break;
    case QuadNodeKind::Panel:
      drawQuadPanel(op, tokens, timeSec);
      break;
    case QuadNodeKind::BevelBtn:
      drawQuadBevelBtn(op, tokens, timeSec);
      break;
    case QuadNodeKind::Text: {
      const auto& p = op.resolved;
      float alpha = clampf(p.num("alpha", 1.0f), 0.0f, 1.0f);
      if (alpha > 0.005f) {
        D2D1_COLOR_F col = parseHexColor(p.str("colorHex", "#FFFFFF"), alpha);
        D2D1_COLOR_F stroke = p.hasStr("strokeHex") ? parseHexColor(p.str("strokeHex"), alpha)
                                                    : D2D1::ColorF(0, 0, 0, 0);
        float fontSize = p.num("fontSize", 13.0f);
        float strokeW = p.num("strokeW", 0.0f);
        float shadowDy = p.num("shadowDy", 0.0f);
        DWRITE_TEXT_ALIGNMENT align = parseTextAlignQ(p.str("textAlign", "left"));
        bool bold = p.flag("bold", false);
        bool shrinkToFit = p.flag("shrinkToFit", false);
        drawQuadTextString(p.str("text", ""), toD2DRect(op.rect), fontSize, col, stroke, strokeW,
                           shadowDy, align, bold, shrinkToFit, !shrinkToFit);
      }
      break;
    }
    case QuadNodeKind::Image: {
      const auto& p = op.resolved;
      std::string artKey = p.str("artKey", "");
      ID2D1Bitmap1* bmp = getArt(artKey);
      if (!bmp && artKey == "arena_campus") bmp = getArt("arena-campus");
      if (!bmp && !artKey.empty()) bmp = getArt("art/cards/" + artKey + ".png");
      if (bmp) {
        bool cover = (p.str("fit", "cover") != "contain");
        float radius = p.num("radius", 0.0f);
        float alpha = clampf(p.num("alpha", 1.0f), 0.0f, 1.0f);
        drawBitmapFitQ(dc_.Get(), d2dFactory_.Get(), bmp, toD2DRect(op.rect), radius, alpha, cover);
      }
      break;
    }
    case QuadNodeKind::LevelStar:
      drawQuadLevelStar(op);
      break;
    case QuadNodeKind::ElixirDrop:
      drawQuadElixirDrop(op, tokens, timeSec);
      break;
    case QuadNodeKind::Crown:
      drawQuadCrown(op, timeSec);
      break;
    case QuadNodeKind::SwallowRibbon:
      drawQuadSwallowRibbon(op);
      break;
    case QuadNodeKind::VelvetCushion:
      drawQuadVelvetCushion(op);
      break;
    case QuadNodeKind::ProgressBar:
      drawQuadProgressBar(op, tokens, timeSec);
      break;
    case QuadNodeKind::ArenaPedestal:
      drawQuadArenaPedestal(op, timeSec);
      break;
    case QuadNodeKind::NavBar:
      drawQuadNavBar(op, tokens);
      break;
    case QuadNodeKind::CardTile:
      drawQuadCardTile(op, tokens, timeSec);
      break;
    case QuadNodeKind::Icon: {
      const auto& p = op.resolved;
      D2D1_RECT_F ir = toD2DRect(op.rect);
      float sz = p.num("iconSize", std::min(ir.right - ir.left, ir.bottom - ir.top));
      D2D1_COLOR_F ic = parseHexColor(p.str("iconColor", "#FFFFFF"));
      drawQuadIconByName(p.str("icon", ""), (ir.left + ir.right) * 0.5f, (ir.top + ir.bottom) * 0.5f, sz, ic, true);
      break;
    }
    case QuadNodeKind::TextInput:
      drawQuadTextInput(op, timeSec);
      break;
    default:
      break;
  }

  dc_->SetTransform(baseXform);
  if (clipped) {
    dc_->PopAxisAlignedClip();
  }
}

void UiD2D::drawQuadDragGhost(const backend::ClientViewState& ui, float /*W*/, float /*H*/) {
  if (!dc_ || !ui.draggingCard || ui.dragCardId.empty()) return;
  const CardDef* card = findCard(ui.dragCardId);
  if (!card) return;
  float gw = 74.0f, gh = 88.0f;
  D2D1_RECT_F gr = makeRectQ(ui.mouseX - gw * 0.5f, ui.mouseY - gh - 14.0f,
                             ui.mouseX + gw * 0.5f, ui.mouseY - 14.0f);
  fillRoundRect(gr, 10.0f, colorFromHex(0x162442, 0.92f), colorFromHex(0xfef08a), 2.2f);
  if (auto* bmp = getArt(ui.dragCardId)) {
    drawBitmapFitQ(dc_.Get(), d2dFactory_.Get(), bmp,
                   makeRectQ(gr.left + 3.0f, gr.top + 3.0f, gr.right - 3.0f, gr.bottom - 18.0f),
                   7.0f, 0.94f, true);
  }
  drawQuadTextString(card->name, makeRectQ(gr.left + 2.0f, gr.bottom - 18.0f, gr.right - 2.0f, gr.bottom - 2.0f),
                     10.0f, D2D1::ColorF(1, 1, 1, 1), colorFromHex(0x060c18), 1.4f, 0.8f,
                     DWRITE_TEXT_ALIGNMENT_CENTER, true, true, false);
}

static void drawVictoryConfettiLayer(
    ID2D1DeviceContext* dc,
    ID2D1SolidColorBrush* brush,
    const D2D1_MATRIX_3X2_F& rootXform,
    float logicalW,
    float logicalH,
    float timeSec,
    bool foregroundPass) {
  if (!dc || !brush || logicalW <= 0.0f || logicalH <= 0.0f) return;

  static const D2D1_COLOR_F kPalette[6] = {
      D2D1::ColorF(0.95f, 0.24f, 0.28f, 0.94f),  // crimson ribbon
      D2D1::ColorF(0.24f, 0.56f, 0.98f, 0.94f),  // royal blue ribbon
      D2D1::ColorF(0.99f, 0.80f, 0.14f, 0.96f),  // bright gold ribbon
      D2D1::ColorF(0.98f, 0.44f, 0.44f, 0.92f),  // coral red
      D2D1::ColorF(0.40f, 0.72f, 1.00f, 0.92f),  // sky blue
      D2D1::ColorF(1.00f, 0.92f, 0.45f, 0.95f),  // pale gold
  };

  int count = foregroundPass ? 12 : 34;
  float spanH = logicalH + 96.0f;
  for (int i = 0; i < count; ++i) {
    float seed = static_cast<float>(i + (foregroundPass ? 73 : 11));
    float h0 = std::fmod(seed * 0.6180339f, 1.0f);
    float h1 = std::fmod(seed * 0.3819660f, 1.0f);
    float h2 = std::fmod(seed * 0.7548777f, 1.0f);
    float h3 = std::fmod(seed * 0.5698403f, 1.0f);

    float px = (0.04f + 0.92f * h0) * logicalW;
    if (foregroundPass) {
      // Keep foreground confetti framing outer margins & upper edge so text/buttons remain unobscured
      px = (i % 2 == 0) ? (0.03f + 0.18f * h0) * logicalW : (0.79f + 0.18f * h0) * logicalW;
    }
    float fallSpeed = (foregroundPass ? 115.0f : 78.0f) + h1 * 64.0f;
    float py = std::fmod(h2 * spanH + timeSec * fallSpeed, spanH) - 48.0f;
    px += std::sin(timeSec * (1.8f + h3 * 1.4f) + seed * 1.7f) * (foregroundPass ? 22.0f : 16.0f);

    float deg = (h1 * 360.0f) + timeSec * ((i % 2 == 0 ? 1.0f : -1.0f) * (75.0f + h2 * 95.0f));
    float twist = std::cos(timeSec * (3.2f + h3 * 2.4f) + seed * 2.1f);
    float scaleX = (twist >= 0.0f ? 1.0f : -1.0f) * std::max(0.22f, std::fabs(twist));
    float rw = (foregroundPass ? 12.0f : 10.5f) + h2 * 5.0f;
    float rh = (foregroundPass ? 5.5f : 4.8f) + h3 * 3.0f;

    D2D1_COLOR_F col = kPalette[i % 6];
    if (twist < 0.0f) {
      col = D2D1::ColorF(col.r * 0.68f, col.g * 0.68f, col.b * 0.68f, col.a * 0.92f);
    }

    D2D1_MATRIX_3X2_F xf =
        D2D1::Matrix3x2F::Scale(scaleX, 1.0f) *
        D2D1::Matrix3x2F::Rotation(deg) *
        D2D1::Matrix3x2F::Translation(px, py) *
        rootXform;
    dc->SetTransform(xf);

    // Subtle cast shade behind twisted 3D ribbon + metallic top edge glint
    brush->SetColor(D2D1::ColorF(0.02f, 0.04f, 0.10f, 0.34f));
    dc->FillRoundedRectangle(D2D1::RoundedRect(makeRectQ(-rw * 0.5f + 1.0f, -rh * 0.5f + 2.0f, rw * 0.5f + 1.0f, rh * 0.5f + 2.0f), 1.4f, 1.4f), brush);

    brush->SetColor(col);
    dc->FillRoundedRectangle(D2D1::RoundedRect(makeRectQ(-rw * 0.5f, -rh * 0.5f, rw * 0.5f, rh * 0.5f), 1.5f, 1.5f), brush);

    brush->SetColor(D2D1::ColorF(1.0f, 1.0f, 1.0f, twist > 0.25f ? 0.36f : 0.14f));
    dc->FillRectangle(makeRectQ(-rw * 0.42f, -rh * 0.44f, rw * 0.42f, -rh * 0.12f), brush);
  }
  dc->SetTransform(rootXform);
}

void UiD2D::renderQuadScreens(
    const backend::ClientViewState& ui,
    const backend::ProjectedUiState& projected,
    const GameStateSnapshot* snap,
    float W,
    float H) {
  if (!dc_ || !quadEngine_.isLoaded()) return;
  lastQuadLayout_ = {};

  using backend::LobbyTab;
  using backend::ScreenMode;

  QuadUiState qState = toSolverUiState(projected);
  bool lobby3dActive = false;
  if (auto it = qState.flags.find("lobby3dActive"); it != qState.flags.end()) {
    lobby3dActive = it->second;
  }
  const bool is3dLobbyScreen =
      lobby3dActive &&
      ((ui.screen == ScreenMode::Lobby && ui.lobbyTab == LobbyTab::Battle) ||
       (ui.screen == ScreenMode::Splash && ui.lobbyTab == LobbyTab::Battle &&
        ui.splashStage == backend::SplashStage::Exiting) ||
       ui.screen == ScreenMode::Waiting);

  const bool is3dBackdrop = (ui.screen == ScreenMode::Battle ||
                             ui.screen == ScreenMode::Replay ||
                             ui.screen == ScreenMode::Sandbox ||
                             (ui.screen == ScreenMode::Result && snap != nullptr));

  float logicalW = quad_ui::gen::kDesignWidth;
  float logicalH = quad_ui::gen::kDesignHeight;
  if (is3dBackdrop) {
    quadScale_ = std::max(0.25f, H / quad_ui::gen::kDesignHeight);
    logicalH = quad_ui::gen::kDesignHeight;
    logicalW = W / quadScale_;
    quadOffX_ = 0.0f;
    quadOffY_ = 0.0f;
  } else {
    quadScale_ = std::min(W / quad_ui::gen::kDesignWidth, H / quad_ui::gen::kDesignHeight);
    quadScale_ = std::max(0.25f, quadScale_);
    logicalW = quad_ui::gen::kDesignWidth;
    logicalH = quad_ui::gen::kDesignHeight;
    quadOffX_ = (W - logicalW * quadScale_) * 0.5f;
    quadOffY_ = (H - logicalH * quadScale_) * 0.5f;
    if (!is3dLobbyScreen && (std::fabs(quadOffX_) > 0.5f || std::fabs(quadOffY_) > 0.5f)) {
      drawQuadDiamondBg(makeRectQ(0.0f, 0.0f, W, H), quadEngine_.tokens());
    }
  }

  std::vector<quad_ui::gen::QuadScreenKey> stack;
  if (ui.screen == ScreenMode::Waiting) {
    stack.push_back(quad_ui::gen::QuadScreenKey::Waiting);
  } else if (ui.screen == ScreenMode::Lobby || ui.screen == ScreenMode::Splash) {
    switch (ui.lobbyTab) {
      case LobbyTab::Battle: stack.push_back(quad_ui::gen::QuadScreenKey::LobbyBattle); break;
      case LobbyTab::Deck: stack.push_back(quad_ui::gen::QuadScreenKey::LobbyDeck); break;
      case LobbyTab::Encyclopedia: stack.push_back(quad_ui::gen::QuadScreenKey::LobbyEncy); break;
      case LobbyTab::Replays: stack.push_back(quad_ui::gen::QuadScreenKey::LobbyReplays); break;
    }
  } else if (ui.screen == ScreenMode::Battle) {
    stack.push_back(quad_ui::gen::QuadScreenKey::BattleHud);
  } else if (ui.screen == ScreenMode::Sandbox) {
    stack.push_back(quad_ui::gen::QuadScreenKey::SandboxHud);
  } else if (ui.screen == ScreenMode::Replay) {
    stack.push_back(quad_ui::gen::QuadScreenKey::ReplayHud);
  } else if (ui.screen == ScreenMode::Result) {
    if (ui.matchOverIntroTimer > 0.0f) {
      stack.push_back(quad_ui::gen::QuadScreenKey::BattleHud);
    } else {
      stack.push_back(quad_ui::gen::QuadScreenKey::ResultOverlay);
    }
  }

  if (ui.modeModalOpen) stack.push_back(quad_ui::gen::QuadScreenKey::ModalModes);
  if (ui.settingsModalOpen) stack.push_back(quad_ui::gen::QuadScreenKey::ModalSettings);
  if (ui.toastTimer > 0.0f && !ui.toastText.empty()) {
    stack.push_back(quad_ui::gen::QuadScreenKey::Toast);
  }

  bool confettiActive = false;
  if (auto it = qState.flags.find("myCrownBurst0"); it != qState.flags.end()) {
    confettiActive = it->second;
  }

  D2D1_MATRIX_3X2_F rootXform =
      D2D1::Matrix3x2F::Scale(quadScale_, quadScale_) *
      D2D1::Matrix3x2F::Translation(quadOffX_, quadOffY_);
  dc_->SetTransform(rootXform);

  for (auto sk : stack) {
    QuadLayoutResult lr = quadEngine_.evaluate(sk, logicalW, logicalH, qState);
    const QuadDrawOp* deferredHeroOrb = nullptr;
    for (size_t i = 0; i < lr.ops.size(); ++i) {
      const auto& op = lr.ops[i];
      if (op.kind == QuadNodeKind::ElixirDrop &&
          op.resolved.str("elixirStyle", "") == "hero_overlap") {
        deferredHeroOrb = &op;
        continue;
      }
      if (op.kind == QuadNodeKind::ArenaPedestal) {
        QuadDrawOp opCopy = op;
        opCopy.resolved.bools["lobby3dActive"] = is3dLobbyScreen;
        drawQuadDrawOp(opCopy, quadEngine_.tokens(), ui.timeSec);
      } else if (sk == quad_ui::gen::QuadScreenKey::BattleHud &&
                 ui.countdownPop > 0.01f &&
                 op.kind == QuadNodeKind::Text &&
                 op.resolved.num("fontSize", 0.0f) >= 24.0f) {
        float sc = 1.0f + clampf(ui.countdownPop, 0.0f, 1.0f) * 0.16f;
        float rcx = op.rect.x + op.rect.w * 0.5f;
        float rcy = op.rect.y + op.rect.h * 0.5f;
        dc_->SetTransform(
            D2D1::Matrix3x2F::Scale(sc, sc, D2D1::Point2F(rcx, rcy)) * rootXform);
        drawQuadDrawOp(op, quadEngine_.tokens(), ui.timeSec);
        dc_->SetTransform(rootXform);
      } else {
        drawQuadDrawOp(op, quadEngine_.tokens(), ui.timeSec);
      }

      if (sk == quad_ui::gen::QuadScreenKey::ResultOverlay && confettiActive && i == 0) {
        drawVictoryConfettiLayer(dc_.Get(), brush_.Get(), rootXform, logicalW, logicalH, ui.timeSec, false);
      }

      if (deferredHeroOrb && op.kind == QuadNodeKind::ProgressBar &&
          op.resolved.str("elixirStyle", "") == "hero_overlap") {
        drawQuadDrawOp(*deferredHeroOrb, quadEngine_.tokens(), ui.timeSec);
        deferredHeroOrb = nullptr;
      }
    }
    if (deferredHeroOrb) {
      drawQuadDrawOp(*deferredHeroOrb, quadEngine_.tokens(), ui.timeSec);
    }
    if (sk == quad_ui::gen::QuadScreenKey::ResultOverlay && confettiActive) {
      drawVictoryConfettiLayer(dc_.Get(), brush_.Get(), rootXform, logicalW, logicalH, ui.timeSec, true);
    }
    for (auto& hr : lr.hits) lastQuadLayout_.hits.push_back(std::move(hr));
    for (const auto& [k, v] : lr.scrollContentHeights) lastQuadLayout_.scrollContentHeights[k] = v;
    for (const auto& [k, v] : lr.scrollViewportHeights) lastQuadLayout_.scrollViewportHeights[k] = v;
  }

  dc_->SetTransform(D2D1::Matrix3x2F::Identity());

  if (ui.screen == ScreenMode::Battle) {
    drawQuadDragGhost(ui, W, H);
  }
}

std::optional<QuadHitRect> UiD2D::hitTestQuad(float x, float y) const {
  float lx = (x - quadOffX_) / std::max(0.01f, quadScale_);
  float ly = (y - quadOffY_) / std::max(0.01f, quadScale_);
  return QuadUiEngine::hitTest(lastQuadLayout_, lx, ly);
}

bool UiD2D::isPointOverQuadHud(float x, float y) const {
  return hitTestQuad(x, y).has_value();
}

float UiD2D::quadScrollContentHeight(const std::string& key) const {
  auto it = lastQuadLayout_.scrollContentHeights.find(key);
  return (it != lastQuadLayout_.scrollContentHeights.end()) ? it->second : 0.0f;
}

float UiD2D::quadScrollViewportHeight(const std::string& key) const {
  auto it = lastQuadLayout_.scrollViewportHeights.find(key);
  return (it != lastQuadLayout_.scrollViewportHeights.end()) ? it->second : 0.0f;
}

}  // namespace qr
