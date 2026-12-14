#include "ui_d2d.hpp"

#include <algorithm>
#include <cctype>
#include <cmath>
#include <cstdio>
#include <iomanip>
#include <sstream>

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

std::string formatFloatStr(float v, int decimals) {
  char buf[48] = {};
  std::snprintf(buf, sizeof(buf), "%.*f", decimals, static_cast<double>(v));
  return std::string(buf);
}

const char* rarityCnLabel(CardRarity r) {
  switch (r) {
    case CardRarity::Rare: return "稀有";
    case CardRarity::Epic: return "史诗";
    case CardRarity::Legendary: return "传奇";
    case CardRarity::Common:
    default: return "普通";
  }
}

const char* rarityKeyStr(CardRarity r) {
  switch (r) {
    case CardRarity::Rare: return "rare";
    case CardRarity::Epic: return "epic";
    case CardRarity::Legendary: return "legendary";
    case CardRarity::Common:
    default: return "common";
  }
}

const char* kindCnLabel(CardKind kind) {
  switch (kind) {
    case CardKind::Unit: return "部队卡";
    case CardKind::Spell: return "法术卡";
    case CardKind::Trap: return "陷阱卡";
    case CardKind::Building: return "建筑卡";
    default: return "卡牌";
  }
}

void pushRepeatCardItems(
    const std::vector<std::string>& cardIds,
    const std::string& actionName,
    const std::unordered_map<std::string, bool>* selectedMap,
    bool showInDeckBadge,
    std::vector<QuadUiRepeatItem>& out) {
  out.clear();
  out.reserve(cardIds.size());
  for (const auto& cid : cardIds) {
    const CardDef* card = findCard(cid);
    if (!card) continue;
    QuadUiRepeatItem it;
    it.id = card->id;
    it.label = card->name;
    it.artKey = card->id;
    it.cost = static_cast<float>(card->cost);
    it.rarity = rarityKeyStr(card->rarity);
    it.action = actionName;
    it.param = card->id;
    bool sel = selectedMap && selectedMap->count(card->id) > 0;
    it.selected = sel;
    if (showInDeckBadge && sel) it.badge = "已选";
    out.push_back(std::move(it));
  }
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
    const std::string& iconName, float cx, float cy, float size, D2D1_COLOR_F col) {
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
          brush_->SetColor(D2D1::ColorF(0.04f, 0.06f, 0.12f, 0.72f * col.a));
          dc_->DrawGeometry(geo.Get(), brush_.Get(), 2.0f);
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
    brush_->SetColor(D2D1::ColorF(0.05f, 0.04f, 0.10f, 0.70f * col.a));
    dc_->DrawEllipse(D2D1::Ellipse(D2D1::Point2F(cx - ox, cy), rx, ry), brush_.Get(), lw + 1.4f);
    dc_->DrawEllipse(D2D1::Ellipse(D2D1::Point2F(cx + ox, cy), rx, ry), brush_.Get(), lw + 1.4f);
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

  // Generic crisp dot fallback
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

  auto bgBrush = makeVertGrad3(dc_.Get(), (r.left + r.right) * 0.5f, r.top, r.bottom, topGlow, tileDark, vignette);
  if (bgBrush) {
    dc_->FillRectangle(r, bgBrush.Get());
  } else {
    brush_->SetColor(tileDark);
    dc_->FillRectangle(r, brush_.Get());
  }

  // Crisp 44px diagonal diamond checkerboard tiles clipped cleanly to r
  dc_->PushAxisAlignedClip(r, D2D1_ANTIALIAS_MODE_PER_PRIMITIVE);
  float step = std::max(24.0f, tokens.diamondBg.tileSize);
  float half = step * 0.5f;
  int cols = static_cast<int>(std::ceil(w / step)) + 2;
  int rows = static_cast<int>(std::ceil(h / half)) + 2;

  for (int row = -1; row < rows; ++row) {
    float cy = r.top + static_cast<float>(row) * half;
    float xOff = (row & 1) ? half : 0.0f;
    for (int col = -1; col < cols; ++col) {
      if (((row + col) & 1) == 0) continue;
      float cx = r.left + static_cast<float>(col) * step + xOff;
      float distTop = clampf((cy - r.top) / std::max(1.0f, h), 0.0f, 1.0f);
      float tileA = 0.24f * (1.0f - 0.55f * distTop);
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
            brush_->SetColor(D2D1::ColorF(tileLight.r, tileLight.g, tileLight.b, tileA));
            dc_->FillGeometry(geo.Get(), brush_.Get());
          }
        }
      }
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
      D2D1_COLOR_F bevel = parseHexColor(tt.bevel, alpha * 0.55f);
      fillRoundRect(r, radius, bg, rim, 1.8f);
      fillRoundRect(makeRectQ(r.left + 1.5f, r.top + 1.5f, r.right - 1.5f, r.bottom - 1.5f),
                    std::max(2.0f, radius - 1.5f), D2D1::ColorF(0, 0, 0, 0), bevel, 1.0f);
      return;
    }

    D2D1_COLOR_F topC = parseHexColor(tt.top, alpha);
    D2D1_COLOR_F botC = parseHexColor(tt.bot, alpha);
    D2D1_COLOR_F bevelC = parseHexColor(tt.bevel, alpha);
    D2D1_COLOR_F strokeC = parseHexColor(tt.stroke, alpha);

    auto lg = makeVertGrad2(dc_.Get(), r.left, r.top, r.bottom, topC, botC);
    if (lg) {
      dc_->FillRoundedRectangle(D2D1::RoundedRect(r, radius, radius), lg.Get());
    } else {
      fillRoundRect(r, radius, topC);
    }

    if (tt.grainAlpha > 0.005f) {
      brush_->SetColor(D2D1::ColorF(0.08f, 0.04f, 0.02f, tt.grainAlpha * alpha));
      for (float gy = r.top + 16.0f; gy < r.bottom - 10.0f; gy += 19.0f) {
        dc_->DrawLine(D2D1::Point2F(r.left + 10.0f, gy), D2D1::Point2F(r.right - 10.0f, gy), brush_.Get(), 1.1f);
      }
    }

    brush_->SetColor(bevelC);
    dc_->DrawLine(D2D1::Point2F(r.left + 2.0f, r.top + 1.6f), D2D1::Point2F(r.right - 2.0f, r.top + 1.6f), brush_.Get(), 2.6f);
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

  float gloss = p.num("gloss", 0.0f);
  if (gloss > 0.005f) {
    float gh = std::min(h * 0.42f, 22.0f);
    D2D1_RECT_F gr = makeRectQ(faceR.left + 2.0f, faceR.top + 1.5f, faceR.right - 2.0f, faceR.top + gh);
    fillRoundRect(gr, std::max(2.0f, radius - 2.0f), D2D1::ColorF(1.0f, 1.0f, 1.0f, gloss * 0.35f * alpha));
  }

  if (p.flag("innerShadow", false)) {
    fillRoundRect(makeRectQ(faceR.left + 1.5f, faceR.top + 1.5f, faceR.right - 1.5f, faceR.bottom - 1.5f),
                  std::max(1.0f, radius - 1.5f), D2D1::ColorF(0, 0, 0, 0),
                  D2D1::ColorF(0.02f, 0.03f, 0.06f, 0.45f * alpha), 2.0f);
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

  // Drop shadow & 3D Bevel Lip
  fillRoundRect(makeRectQ(r.left, r.top + 3.0f, r.right, r.bottom + 2.5f), radius,
                D2D1::ColorF(0.02f, 0.03f, 0.07f, 0.45f));
  fillRoundRect(r, radius, lipC, strokeC, 1.8f);

  float effLip = lipH * (1.0f - 0.55f * pressAnim);
  D2D1_RECT_F face = makeRectQ(r.left + 1.0f, r.top + 1.0f, r.right - 1.0f, std::max(r.top + 6.0f, r.bottom - effLip));
  auto lg = makeVertGrad2(dc_.Get(), face.left, face.top, face.bottom, topC, botC);
  if (lg) {
    dc_->FillRoundedRectangle(D2D1::RoundedRect(face, std::max(2.0f, radius - 1.0f), std::max(2.0f, radius - 1.0f)), lg.Get());
  } else {
    fillRoundRect(face, std::max(2.0f, radius - 1.0f), topC);
  }

  // Glossy specular top highlight
  if (bt.gloss > 0.01f) {
    float gh = std::min((face.bottom - face.top) * 0.44f, 18.0f);
    fillRoundRect(makeRectQ(face.left + 2.5f, face.top + 1.5f, face.right - 2.5f, face.top + gh),
                  std::max(2.0f, radius - 2.5f),
                  D2D1::ColorF(1.0f, 1.0f, 1.0f, bt.gloss * 0.44f));
  }
  fillRoundRect(face, std::max(2.0f, radius - 1.0f), D2D1::ColorF(0, 0, 0, 0),
                D2D1::ColorF(1.0f, 1.0f, 1.0f, 0.24f), 1.0f);

  std::string icon = p.str("icon", "");
  std::string label = p.str("label", "");
  std::string subLabel = p.str("subLabel", "");
  float fontSize = p.num("fontSize", 14.0f);
  float iconSize = p.num("iconSize", std::min(fontSize * 1.25f, (face.bottom - face.top) * 0.58f));

  float fw = face.right - face.left;
  float fh = face.bottom - face.top;
  float fcx = (face.left + face.right) * 0.5f;
  float fcy = (face.top + face.bottom) * 0.5f;
  D2D1_COLOR_F outline = D2D1::ColorF(strokeC.r, strokeC.g, strokeC.b, 0.94f);

  if (label.empty() && !icon.empty()) {
    drawQuadIconByName(icon, fcx, fcy, iconSize, textC);
  } else if (!subLabel.empty() && fh >= 54.0f && fw <= 155.0f) {
    // Narrow CR square CTA tile (Deck 3.4 / Quick Match / Friend Room)
    if (!icon.empty()) {
      drawQuadIconByName(icon, fcx, face.top + fh * 0.30f, iconSize, textC);
    }
    drawQuadTextString(label, makeRectQ(face.left + 4.0f, face.top + fh * 0.46f, face.right - 4.0f, face.top + fh * 0.74f),
                       fontSize, textC, outline, 2.0f, 1.5f, DWRITE_TEXT_ALIGNMENT_CENTER, true, true, false);
    drawQuadTextString(subLabel, makeRectQ(face.left + 4.0f, face.top + fh * 0.71f, face.right - 4.0f, face.bottom - 2.0f),
                       std::max(10.0f, fontSize * 0.76f), D2D1::ColorF(0.92f, 0.96f, 1.0f, 0.92f),
                       outline, 1.5f, 1.0f, DWRITE_TEXT_ALIGNMENT_CENTER, true, true, false);
  } else if (!subLabel.empty()) {
    // Wide Hero CTA ("对战" + "人机 · 普通")
    float topRowY = face.top + fh * 0.40f;
    if (!icon.empty()) {
      float labelSpan = std::min(fw * 0.42f, fontSize * static_cast<float>(label.size()) * 0.36f + 16.0f);
      drawQuadIconByName(icon, fcx - labelSpan * 0.5f - iconSize * 0.45f, topRowY, iconSize, textC);
      drawQuadTextString(label, makeRectQ(face.left + iconSize * 0.7f, face.top + 4.0f, face.right - 6.0f, face.top + fh * 0.66f),
                         fontSize, textC, outline, 2.8f, 2.0f, DWRITE_TEXT_ALIGNMENT_CENTER, true, true, false);
    } else {
      drawQuadTextString(label, makeRectQ(face.left + 6.0f, face.top + 4.0f, face.right - 6.0f, face.top + fh * 0.66f),
                         fontSize, textC, outline, 2.8f, 2.0f, DWRITE_TEXT_ALIGNMENT_CENTER, true, true, false);
    }
    drawQuadTextString(subLabel, makeRectQ(face.left + 6.0f, face.top + fh * 0.62f, face.right - 6.0f, face.bottom - 2.0f),
                       11.5f, D2D1::ColorF(1.0f, 0.97f, 0.86f, 0.95f), outline, 1.6f, 1.0f,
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
    drawQuadIconByName(icon, startX + iconSize * 0.5f, fcy, iconSize, textC);
    drawQuadTextString(label, makeRectQ(startX + iconSize + gap, face.top + 1.0f, face.right - 4.0f, face.bottom - 1.0f),
                       fontSize, textC, outline, 1.9f, 1.4f, DWRITE_TEXT_ALIGNMENT_LEADING, true, true, false);
  } else {
    drawQuadTextString(label, makeRectQ(face.left + 6.0f, face.top + 1.0f, face.right - 6.0f, face.bottom - 1.0f),
                       fontSize, textC, outline, 2.0f, 1.4f, DWRITE_TEXT_ALIGNMENT_CENTER, true, true, false);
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
  float cx = (r.left + r.right) * 0.5f;
  float cy = (r.top + r.bottom) * 0.5f;
  float w = r.right - r.left;
  float h = r.bottom - r.top;
  float sz = std::min(w, h) * 0.86f;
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
  drawElixirDropBadge(cx, cy - (showMax.empty() ? 0.0f : 2.0f), sz, val, true, goldGlow);
  if (!showMax.empty()) {
    drawQuadTextString(showMax, makeRectQ(r.left - 8.0f, r.bottom - 10.0f, r.right + 8.0f, r.bottom + 3.0f),
                       8.5f, colorFromHex(0xf5d0fe), colorFromHex(0x1e062c), 1.4f, 0.8f,
                       DWRITE_TEXT_ALIGNMENT_CENTER, true, false, false);
  }
  dc_->SetTransform(saved);
}

void UiD2D::drawQuadCrown(const QuadDrawOp& op, float timeSec) {
  if (!dc_) return;
  D2D1_RECT_F r = toD2DRect(op.rect);
  float cx = (r.left + r.right) * 0.5f;
  float cy = (r.top + r.bottom) * 0.5f;
  float sz = std::min((r.right - r.left) * 0.92f, (r.bottom - r.top) * 1.15f);
  bool earned = op.resolved.flag("earned", false);
  bool starburst = op.resolved.flag("starburst", false);
  bool blueBand = (op.resolved.str("teamBand", "blue") == "blue");

  if (earned && starburst) {
    float rayR = sz * 0.82f;
    float spin = timeSec * 0.55f;
    brush_->SetColor(colorFromHex(0xfef08a, 0.34f));
    for (int i = 0; i < 8; ++i) {
      float ang = spin + static_cast<float>(i) * (kPiQ * 0.25f);
      dc_->DrawLine(
          D2D1::Point2F(cx, cy),
          D2D1::Point2F(cx + std::cos(ang) * rayR, cy + std::sin(ang) * rayR),
          brush_.Get(), 3.2f);
    }
  }
  drawVectorCrown(cx, cy, sz, earned, 0.0f, blueBand);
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
      // Top glossy sheen
      brush_->SetColor(D2D1::ColorF(1.0f, 1.0f, 1.0f, 0.30f));
      dc_->FillRectangle(makeRectQ(fillR.left, fillR.top + 1.0f, fillR.right, fillR.top + h * 0.36f), brush_.Get());

      // 2x double-elixir sweep shimmer
      if (shimmer) {
        float phase = std::fmod(timeSec * 0.72f, 1.35f) - 0.15f;
        float sx = r.left + phase * w;
        brush_->SetColor(D2D1::ColorF(1.0f, 0.96f, 0.75f, 0.34f));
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
                       D2D1::ColorF(1, 1, 1, 1), D2D1::ColorF(0.10f, 0.02f, 0.18f, 0.95f),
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
  std::string artKey = p.str("artKey", "arena_campus");
  std::string ribbonText = p.str("ribbonText", "一阶竞技场");
  std::string titleText = p.str("titleText", "摩登都市校园");
  std::string subText = p.str("subText", "");
  D2D1_COLOR_F haloC = parseHexColor(p.str("haloHex", "#4FA8FF"), 0.36f + 0.08f * std::sin(timeSec * 2.0f));

  // Soft outer aura
  {
    D2D1_GRADIENT_STOP stops[2] = {{0.0f, haloC}, {1.0f, D2D1::ColorF(0, 0, 0, 0)}};
    ComPtr<ID2D1GradientStopCollection> gsc;
    ComPtr<ID2D1RadialGradientBrush> rb;
    if (SUCCEEDED(dc_->CreateGradientStopCollection(stops, 2, &gsc)) &&
        SUCCEEDED(dc_->CreateRadialGradientBrush(
            D2D1::RadialGradientBrushProperties(D2D1::Point2F(cx, cy), D2D1::Point2F(0, 0), w * 0.62f, h * 0.62f),
            gsc.Get(), &rb))) {
      dc_->FillEllipse(D2D1::Ellipse(D2D1::Point2F(cx, cy), w * 0.62f, h * 0.62f), rb.Get());
    }
  }

  // Ground shadow
  brush_->SetColor(D2D1::ColorF(0.02f, 0.05f, 0.14f, 0.58f));
  dc_->FillEllipse(D2D1::Ellipse(D2D1::Point2F(cx, r.bottom - 6.0f), w * 0.44f, 14.0f), brush_.Get());

  // 3D Stone/Metal Showcase Pedestal Frame
  D2D1_RECT_F frame = makeRectQ(r.left, r.top + 12.0f, r.right, r.bottom - 10.0f);
  fillRoundRect(makeRectQ(frame.left, frame.top + 6.0f, frame.right, frame.bottom + 5.0f), 18.0f,
                colorFromHex(0x0b172e), colorFromHex(0x060d1c), 2.0f);
  fillRoundRect(frame, 18.0f, colorFromHex(0x1b3763), colorFromHex(0x5bb2ff), 2.2f);

  D2D1_RECT_F artR = makeRectQ(frame.left + 8.0f, frame.top + 8.0f, frame.right - 8.0f, frame.bottom - 8.0f);
  ID2D1Bitmap1* bmp = getArt(artKey);
  if (!bmp && artKey == "arena_campus") bmp = getArt("arena-campus");
  if (bmp) {
    drawBitmapFitQ(dc_.Get(), d2dFactory_.Get(), bmp, artR, 12.0f, 1.0f, true);
  } else {
    fillRoundRect(artR, 12.0f, colorFromHex(0x1d4d8f));
  }

  // Subtle bottom readability gradient & crisp gold/white arena plaque
  float capTop = artR.bottom - 52.0f;
  auto capGrad = makeVertGrad2(dc_.Get(), cx, capTop, artR.bottom,
                               D2D1::ColorF(0.03f, 0.07f, 0.16f, 0.0f),
                               D2D1::ColorF(0.03f, 0.07f, 0.16f, 0.88f));
  if (capGrad) {
    dc_->FillRoundedRectangle(D2D1::RoundedRect(makeRectQ(artR.left, capTop, artR.right, artR.bottom), 10.0f, 10.0f), capGrad.Get());
  }

  drawQuadTextString(titleText, makeRectQ(artR.left + 8.0f, artR.bottom - 44.0f, artR.right - 8.0f, artR.bottom - 20.0f),
                     18.5f, D2D1::ColorF(1, 1, 1, 1), colorFromHex(0x071022), 2.8f, 2.0f,
                     DWRITE_TEXT_ALIGNMENT_CENTER, true, true, false);
  if (!subText.empty()) {
    drawQuadTextString(subText, makeRectQ(artR.left + 8.0f, artR.bottom - 21.0f, artR.right - 8.0f, artR.bottom - 3.0f),
                       11.0f, colorFromHex(0xbfe0ff), colorFromHex(0x071022), 1.6f, 1.0f,
                       DWRITE_TEXT_ALIGNMENT_CENTER, true, true, false);
  }

  // Top Floating Golden Tier Ribbon ("一阶竞技场")
  float ribW = std::min(w * 0.56f, 156.0f);
  D2D1_RECT_F ribR = makeRectQ(cx - ribW * 0.5f, frame.top - 11.0f, cx + ribW * 0.5f, frame.top + 15.0f);
  auto ribGrad = makeVertGrad2(dc_.Get(), cx, ribR.top, ribR.bottom, colorFromHex(0xffe24d), colorFromHex(0xd97706));
  if (ribGrad) {
    dc_->FillRoundedRectangle(D2D1::RoundedRect(ribR, 11.0f, 11.0f), ribGrad.Get());
  } else {
    fillRoundRect(ribR, 11.0f, colorFromHex(0xf59e0b));
  }
  fillRoundRect(ribR, 11.0f, D2D1::ColorF(0, 0, 0, 0), colorFromHex(0x451a03), 1.8f);
  drawQuadTextString(ribbonText, ribR, 12.0f, D2D1::ColorF(1, 1, 1, 1), colorFromHex(0x3a1802), 2.2f, 1.0f,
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
      fillRoundRect(popR, 10.0f, D2D1::ColorF(0, 0, 0, 0), arrowC, 1.8f);

      float iconCy = tr.top + th * 0.42f;
      float tcx = (tr.left + tr.right) * 0.5f;
      drawQuadTextString("◀", makeRectQ(tr.left + 4.0f, iconCy - 12.0f, tcx - 18.0f, iconCy + 12.0f),
                         11.0f, arrowC, colorFromHex(0x0b1f3b), 1.5f, 0.0f, DWRITE_TEXT_ALIGNMENT_CENTER, true, false, false);
      drawQuadTextString("▶", makeRectQ(tcx + 18.0f, iconCy - 12.0f, tr.right - 4.0f, iconCy + 12.0f),
                         11.0f, arrowC, colorFromHex(0x0b1f3b), 1.5f, 0.0f, DWRITE_TEXT_ALIGNMENT_CENTER, true, false, false);
      drawQuadIconByName(tab.icon, tcx, iconCy, 32.0f, D2D1::ColorF(1, 1, 1, 1));
      drawQuadTextString(tab.label, makeRectQ(tr.left + 4.0f, tr.bottom - 28.0f, tr.right - 4.0f, tr.bottom - 4.0f),
                         13.5f, D2D1::ColorF(1, 1, 1, 1), colorFromHex(0x081a36), 2.4f, 1.5f,
                         DWRITE_TEXT_ALIGNMENT_CENTER, true, true, false);
    } else {
      float iconCy = tr.top + th * 0.42f;
      float tcx = (tr.left + tr.right) * 0.5f;
      drawQuadIconByName(tab.icon, tcx, iconCy, 25.0f, colorFromHex(0xcbd5e1));
      drawQuadTextString(tab.label, makeRectQ(tr.left + 2.0f, tr.bottom - 24.0f, tr.right - 2.0f, tr.bottom - 4.0f),
                         11.5f, colorFromHex(0xdbeafe, 0.88f), colorFromHex(0x0c1320), 1.8f, 1.0f,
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

  std::string rarityHexStr = "#CBD5E1";
  auto rit = tokens.rarity.find(rarity);
  if (rit != tokens.rarity.end()) rarityHexStr = rit->second;
  D2D1_COLOR_F rarityC = parseHexColor(rarityHexStr, cardAlpha);

  if (selected) {
    fillRoundRect(makeRectQ(r.left - 3.5f, r.top - 3.5f, r.right + 3.5f, r.bottom + 3.5f), 12.5f,
                  colorFromHex(0xfef08a, 0.50f * cardAlpha), D2D1::ColorF(1, 1, 1, 0.94f * cardAlpha), 1.8f);
  }

  // Drop shadow
  fillRoundRect(makeRectQ(r.left, r.top + 3.0f, r.right, r.bottom + 3.0f), 10.0f,
                D2D1::ColorF(0.02f, 0.05f, 0.14f, 0.56f * cardAlpha));

  D2D1_COLOR_F borderC = selected
                             ? D2D1::ColorF(1, 1, 1, cardAlpha)
                             : (readyFlash > 0.05f ? colorFromHex(0xfef08a, cardAlpha)
                                                   : (disabled ? D2D1::ColorF(0.40f, 0.46f, 0.55f, 0.78f * cardAlpha) : rarityC));
  fillRoundRect(r, 9.5f, disabled ? colorFromHex(0x222936, cardAlpha) : colorFromHex(0x162442, cardAlpha),
                borderC, (selected || readyFlash > 0.05f) ? 2.6f : 2.1f);

  float bottomCostPad = (costPlacement == "bottomCenter") ? 8.0f : 3.0f;
  D2D1_RECT_F imgR = makeRectQ(r.left + 2.5f, r.top + 2.5f, r.right - 2.5f, r.bottom - bottomCostPad);
  ID2D1Bitmap1* bmp = getArt(artKey);
  if (!bmp && !cardId.empty()) bmp = getArt(cardId);
  if (!bmp && !artKey.empty()) bmp = getArt("art/cards/" + artKey + ".png");
  if (bmp) {
    drawBitmapFitQ(dc_.Get(), d2dFactory_.Get(), bmp, imgR, 7.2f, (disabled ? 0.46f : 1.0f) * cardAlpha, true);
  } else {
    const CardDef* def = findCard(cardId);
    fillRoundRect(imgR, 7.2f, def ? colorFromHex(def->accentHex, (disabled ? 0.35f : 0.75f) * cardAlpha)
                                  : colorFromHex(0x334155, cardAlpha));
  }

  // Unaffordable / cooldown liquid charge curtain (bottom-to-top)
  if (disabled || curtain > 0.005f) {
    float imgH = std::max(1.0f, imgR.bottom - imgR.top);
    float unfilledH = imgH * curtain;
    float lineY = imgR.top + unfilledH;
    if (unfilledH > 1.0f) {
      fillRoundRect(makeRectQ(imgR.left, imgR.top, imgR.right, lineY), 6.0f,
                    D2D1::ColorF(0.06f, 0.08f, 0.14f, 0.64f * cardAlpha));
    }
    if (curtain > 0.005f && curtain < 0.995f) {
      fillRoundRect(makeRectQ(imgR.left, lineY, imgR.right, imgR.bottom), 6.0f,
                    colorFromHex(0xd946ef, 0.22f * cardAlpha));
      brush_->SetColor(colorFromHex(0xf5d0fe, 0.96f * cardAlpha));
      dc_->DrawLine(D2D1::Point2F(imgR.left + 1.0f, lineY), D2D1::Point2F(imgR.right - 1.0f, lineY), brush_.Get(), 2.0f);
    }
  }

  if (!label.empty() && h >= 76.0f) {
    float stripB = (costPlacement == "bottomCenter") ? (r.bottom - 14.0f) : (r.bottom - 3.0f);
    float stripT = stripB - 16.0f;
    D2D1_RECT_F nameStrip = makeRectQ(r.left + 2.5f, stripT, r.right - 2.5f, stripB);
    fillRoundRect(nameStrip, 4.0f, D2D1::ColorF(0.03f, 0.05f, 0.10f, 0.78f * cardAlpha));
    drawQuadTextString(label, nameStrip, (w < 80.0f) ? 9.5f : 10.5f,
                       disabled ? colorFromHex(0xcbd5e1, cardAlpha) : D2D1::ColorF(1, 1, 1, 0.98f * cardAlpha),
                       D2D1::ColorF(0.02f, 0.03f, 0.06f, 0.9f * cardAlpha), 1.4f, 0.8f,
                       DWRITE_TEXT_ALIGNMENT_CENTER, true, true, false);
  }

  if (readyFlash > 0.02f) {
    fillRoundRect(r, 9.5f, D2D1::ColorF(1.0f, 0.98f, 0.82f, readyFlash * 0.36f),
                  colorFromHex(0xfef08a, readyFlash), 2.5f);
  }

  if (!badge.empty()) {
    D2D1_RECT_F br = makeRectQ(r.right - 36.0f, r.top + 3.0f, r.right - 3.0f, r.top + 18.0f);
    fillRoundRect(br, 6.0f, colorFromHex(0x16a34a, cardAlpha), colorFromHex(0x86efac, cardAlpha), 1.1f);
    drawQuadTextString(badge, br, 9.5f, D2D1::ColorF(1, 1, 1, cardAlpha), colorFromHex(0x052e16, cardAlpha),
                       1.2f, 0.0f, DWRITE_TEXT_ALIGNMENT_CENTER, true, true, false);
  }

  if (!hotkey.empty()) {
    D2D1_RECT_F hr = makeRectQ(r.right - 20.0f, r.top + 3.0f, r.right - 3.0f, r.top + 19.0f);
    fillRoundRect(hr, 5.0f, D2D1::ColorF(0.04f, 0.07f, 0.14f, 0.84f * cardAlpha),
                  D2D1::ColorF(0.45f, 0.65f, 0.95f, 0.65f * cardAlpha), 1.0f);
    drawQuadTextString(hotkey, hr, 9.5f, colorFromHex(0xe2e8f0, cardAlpha), D2D1::ColorF(0, 0, 0, 0), 0.0f, 0.0f,
                       DWRITE_TEXT_ALIGNMENT_CENTER, true, false, false);
  }

  if (cost > 0) {
    float dropSz = clampf(w * 0.25f, 16.0f, 22.0f);
    if (costPlacement == "bottomCenter") {
      float dropY = (h < 76.0f) ? (r.bottom - 8.5f) : (r.bottom - 5.5f);
      drawElixirDropBadge((r.left + r.right) * 0.5f, dropY, dropSz,
                          std::to_string(cost), !disabled, false);
    } else {
      drawElixirDropBadge(r.left + dropSz * 0.45f + 2.0f, r.top + dropSz * 0.52f + 1.0f, dropSz,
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
      drawQuadIconByName(p.str("icon", ""), (ir.left + ir.right) * 0.5f, (ir.top + ir.bottom) * 0.5f, sz, ic);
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

void UiD2D::drawQuadDragGhost(const UiViewState& ui, float /*W*/, float /*H*/) {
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

QuadUiState UiD2D::buildQuadUiState(const UiViewState& ui, const GameStateSnapshot* snap) const {
  QuadUiState st;

  const auto& rec = ui.record;
  int level = rec.level();
  int xp = rec.totalCrowns % 6;
  int xpNeeded = 6;
  float elixirSum = 0.0f;
  int elixirCnt = 0;
  for (const auto& cid : ui.deck) {
    if (const CardDef* cd = findCard(cid)) {
      elixirSum += static_cast<float>(cd->cost);
      ++elixirCnt;
    }
  }
  float avgElixir = (elixirCnt > 0) ? (elixirSum / static_cast<float>(elixirCnt)) : 0.0f;
  std::string avgElixirStr = formatFloatStr(avgElixir, 1);

  const char* diffCn = (ui.botDifficulty == "easy") ? "简单" : (ui.botDifficulty == "hard" ? "困难" : "普通");

  // Flags
  st.flags["inLobby"] = (ui.screen == ScreenMode::Lobby);
  st.flags["modeModalOpen"] = ui.modeModalOpen;
  st.flags["settingsModalOpen"] = ui.settingsModalOpen;
  st.flags["showServerConfig"] = true;
  st.flags["hasWaitingCode"] = !ui.waitingCode.empty();
  st.flags["hasToast"] = (ui.toastTimer > 0.0f && !ui.toastText.empty());
  st.flags["focusRoomCode"] = (ui.focusedField == FocusField::RoomCode);
  st.flags["focusServer"] = (ui.focusedField == FocusField::ServerAddress);

  // Header & Lobby Strings
  st.strings["level"] = std::to_string(level);
  st.strings["xpText"] = std::to_string(xp) + "/" + std::to_string(xpNeeded);
  st.numbers["xpRatio"] = clampf(static_cast<float>(xp) / static_cast<float>(std::max(1, xpNeeded)), 0.0f, 1.0f);
  st.strings["trophiesText"] = std::to_string(rec.trophies);
  st.strings["crownsTotalText"] = std::to_string(rec.totalCrowns);
  st.strings["playerName"] = "校内指挥官";
  st.strings["onlineText"] = ui.wsConnected ? "在线" : (ui.wsConnecting ? "连接中" : "离线");
  st.strings["muteIcon"] = ui.muted ? "volume_off" : "volume_on";
  st.strings["recordSummary"] = std::to_string(rec.wins) + "胜 " + std::to_string(rec.losses) +
                                "负 " + std::to_string(rec.draws) + "平";

  st.strings["deckAvgElixir"] = avgElixirStr;
  st.strings["deckAvgElixirLabel"] = "均费 " + avgElixirStr;
  st.strings["deckAvgElixirText"] = "均费 " + avgElixirStr;
  st.strings["battleModeSub"] = std::string("人机 · ") + diffCn;
  st.strings["botDiffLabel"] = std::string("AI 难度 · ") + diffCn;
  st.strings["allCardsCountText"] = std::to_string(allCards().size()) + " 张";

  // Scroll offsets
  st.scrollOffsets["deck_pool"] = ui.deckScroll;
  st.scrollOffsets["replays"] = ui.replayScroll;

  // Deck / AllCards lists
  std::unordered_map<std::string, bool> inDeckMap;
  for (const auto& cid : ui.deck) inDeckMap[cid] = true;
  pushRepeatCardItems(ui.deck, "toggle_deck_card", nullptr, false, st.lists[QuadRepeatKey::Deck]);

  std::vector<std::string> allCardIds;
  for (const auto& c : allCards()) allCardIds.push_back(c.id);
  if (ui.lobbyTab == LobbyTab::Encyclopedia) {
    std::unordered_map<std::string, bool> encySelMap;
    encySelMap[ui.inspectedCard] = true;
    pushRepeatCardItems(allCardIds, "select_ency_card", &encySelMap, false, st.lists[QuadRepeatKey::AllCards]);
  } else {
    pushRepeatCardItems(allCardIds, "toggle_deck_card", &inDeckMap, true, st.lists[QuadRepeatKey::AllCards]);
  }

  // Encyclopedia selection
  const CardDef* ency = findCard(ui.inspectedCard);
  if (!ency && !allCards().empty()) ency = &allCards().front();
  if (ency) {
    st.strings["encyCardId"] = ency->id;
    st.strings["encyCardArt"] = ency->id;
    st.numbers["encyCardCost"] = static_cast<float>(ency->cost);
    st.strings["encyCardRarity"] = rarityKeyStr(ency->rarity);
    st.strings["encyRarityLabel"] = rarityCnLabel(ency->rarity);
    st.strings["encyTypeLabel"] = kindCnLabel(ency->kind);
    st.strings["encyCardName"] = ency->name;
    st.strings["encySummary"] = ency->summary;
    st.strings["encyCounterTip"] = std::string("克制技巧：") + ency->counterTip;

    auto& specs = st.lists[QuadRepeatKey::EncySpecs];
    specs.clear();
    auto pushSpec = [&](const std::string& k, const std::string& v) {
      QuadUiRepeatItem sp;
      sp.id = k;
      sp.label = k;
      sp.sub = v;
      specs.push_back(std::move(sp));
    };
    pushSpec("目标", ency->targetLabel);
    pushSpec("生命 / 伤害", std::to_string(static_cast<int>(ency->hp)) + " / " + std::to_string(static_cast<int>(ency->damage)));
    pushSpec("攻击频率 / 射程", formatFloatStr(ency->attackInterval, 2) + "s / " + formatFloatStr(ency->range, 1));
    pushSpec("移速 / 特色", formatFloatStr(ency->moveSpeed, 1) + " · " + ency->extraLine);
  }

  // Replays list
  auto& repList = st.lists[QuadRepeatKey::Replays];
  repList.clear();
  for (const auto& rep : ui.replays) {
    QuadUiRepeatItem ri;
    ri.id = rep.id;
    std::string modeLabel = (rep.mode == "bot") ? "人机对战" : (rep.mode == "room" ? "好友房" : "快速匹配");
    std::string winStr = (rep.winner == "draw") ? "平局" : (rep.winner == "0" ? "蓝方胜" : "红方胜");
    ri.label = modeLabel + " · " + winStr + " (" + std::to_string(rep.crowns[0]) + ":" + std::to_string(rep.crowns[1]) + ")";
    int durSec = static_cast<int>(std::lround(rep.durationTicks / 20.0));
    ri.sub = "时长 " + std::to_string(durSec) + "s · " + (rep.startedAt.size() >= 16 ? rep.startedAt.substr(5, 11) : rep.id);
    ri.param = rep.id;
    repList.push_back(std::move(ri));
  }

  // Waiting Screen
  if (ui.waitingMode == "room") {
    st.strings["waitingTitle"] = "好友对战房间已创建";
    st.strings["waitingCode"] = ui.waitingCode;
    st.strings["waitingSub"] = "将下方 4 位房号发给校园好友即可加入对局";
    st.strings["waitingTip"] = ui.wsConnected ? "等待好友连接进入对战..." : "正在重连服务器...";
  } else {
    st.strings["waitingTitle"] = "正在匹配校园对手";
    st.strings["waitingCode"] = "";
    st.strings["waitingSub"] = "系统正在为您寻找同城在线玩家";
    st.strings["waitingTip"] = "提示：双倍圣水阶段可在最后 60 秒逆风翻盘";
  }

  // Modals: Modes & Settings
  st.strings["diffEasyVariant"] = (ui.botDifficulty == "easy") ? "gold" : "steel";
  st.strings["diffNormalVariant"] = (ui.botDifficulty == "normal") ? "gold" : "steel";
  st.strings["diffHardVariant"] = (ui.botDifficulty == "hard") ? "gold" : "steel";
  st.strings["roomCodeInput"] = ui.roomCodeInput;
  st.strings["serverInput"] = ui.serverInput;
  st.strings["lanInfoText"] = "服务器地址 " + ui.serverInput;

  st.strings["trayWoodVariant"] = (ui.trayTheme == "wood") ? "gold" : "steel";
  st.strings["trayRoyalVariant"] = (ui.trayTheme == "royal") ? "gold" : "steel";
  st.strings["trayObsidianVariant"] = (ui.trayTheme == "obsidian") ? "gold" : "steel";

  st.strings["shHighVariant"] = (ui.graphics.shadowSize >= 2048) ? "gold" : "steel";
  st.strings["shMedVariant"] = (ui.graphics.shadowSize == 1024) ? "gold" : "steel";
  st.strings["shOffVariant"] = (ui.graphics.shadowSize <= 0) ? "gold" : "steel";

  st.strings["scHighVariant"] = (ui.graphics.renderScalePct >= 99) ? "gold" : "steel";
  st.strings["scMedVariant"] = (ui.graphics.renderScalePct < 99 && ui.graphics.renderScalePct > 72) ? "gold" : "steel";
  st.strings["scLowVariant"] = (ui.graphics.renderScalePct <= 72) ? "gold" : "steel";

  st.strings["msaaVariant"] = ui.graphics.msaaEnabled ? "green" : "steel";
  st.strings["msaaLabel"] = ui.graphics.msaaEnabled ? "MSAA 4x: 开" : "MSAA: 关";
  st.strings["particlesVariant"] = ui.graphics.fullParticles ? "green" : "steel";
  st.strings["particlesLabel"] = ui.graphics.fullParticles ? "粒子特效: 开" : "粒子特效: 关";

  st.strings["infVariant"] = ui.infiniteElixirPref ? "green" : "steel";
  st.strings["infLabel"] = ui.infiniteElixirPref ? "无限圣水(人机): 开" : "无限圣水(人机): 关";

  st.strings["gfxUltraVariant"] = (ui.graphics.preset == "ultra") ? "gold" : "steel";
  st.strings["gfxHighVariant"] = (ui.graphics.preset == "high") ? "gold" : "steel";
  st.strings["gfxMediumVariant"] = (ui.graphics.preset == "medium") ? "gold" : "steel";
  st.strings["gfxLowVariant"] = (ui.graphics.preset == "low") ? "gold" : "steel";

  // Battle HUD
  st.strings["trayTheme"] = ui.trayTheme.empty() ? "wood" : ui.trayTheme;
  if (snap) {
    bool isBot = (ui.matchMode == "bot");
    bool isOvertime = (snap->phase == "overtime");
    st.flags["isBotMatch"] = isBot;
    st.flags["doubleElixir"] = snap->doubleElixir || isOvertime;
    st.flags["opponentDisconnected"] = ui.opponentDisconnected;
    st.flags["elixirFullPulse"] = (!snap->infiniteElixir && snap->elixir >= 9.95f);

    st.strings["enemyName"] = isBot ? (std::string("校园 AI · ") + diffCn) : "联机对手";
    st.strings["battleInfVariant"] = snap->infiniteElixir ? "green" : "dark_pill";

    int rem = std::max(0, static_cast<int>(std::ceil(snap->timeRemaining)));
    int mm = rem / 60;
    int ss = rem % 60;
    char tbuf[16] = {};
    std::snprintf(tbuf, sizeof(tbuf), "%d:%02d", mm, ss);
    st.strings["timerText"] = tbuf;
    if (isOvertime) {
      st.strings["timerLabel"] = "突然死亡加时";
      st.strings["timerLabelColor"] = "#FF6B6B";
    } else if (snap->doubleElixir) {
      st.strings["timerLabel"] = "双倍圣水 2×";
      st.strings["timerLabelColor"] = "#FACC15";
    } else {
      st.strings["timerLabel"] = "剩余时间";
      st.strings["timerLabelColor"] = "#FFFFFF";
    }

    int mySide = (snap->mySide == 1) ? 1 : 0;
    int enemySide = 1 - mySide;
    st.strings["myCrowns"] = std::to_string(snap->crowns[mySide]);
    st.strings["enemyCrowns"] = std::to_string(snap->crowns[enemySide]);
    st.strings["disconnectText"] = "对手已断线 · 保留倒计时 " + std::to_string(ui.opponentGraceSec) + "s";

    // Next card
    if (!snap->nextCard.empty()) {
      const CardDef* nc = findCard(snap->nextCard);
      st.strings["nextCardId"] = snap->nextCard;
      st.strings["nextCardArt"] = snap->nextCard;
      st.numbers["nextCardCost"] = nc ? static_cast<float>(nc->cost) : 0.0f;
      st.strings["nextCardRarity"] = nc ? rarityKeyStr(nc->rarity) : "common";
      st.strings["nextCardName"] = nc ? nc->name : snap->nextCard;
    }

    // Hand 4 slots
    auto& handList = st.lists[QuadRepeatKey::Hand];
    handList.clear();
    for (int i = 0; i < 4; ++i) {
      QuadUiRepeatItem hi;
      std::string cid = (i < static_cast<int>(snap->hand.size())) ? snap->hand[static_cast<size_t>(i)] : "";
      const CardDef* cd = cid.empty() ? nullptr : findCard(cid);
      hi.id = cid;
      hi.label = cd ? cd->name : cid;
      hi.artKey = cid;
      float cost = cd ? static_cast<float>(cd->cost) : 0.0f;
      hi.cost = cost;
      hi.rarity = cd ? rarityKeyStr(cd->rarity) : "common";
      bool affordable = snap->infiniteElixir || (cost <= 0.0f) || (snap->elixir + 0.01f >= cost);
      hi.selected = (ui.selectedSlot == i);
      hi.disabled = !affordable;
      hi.curtainRatio = affordable ? 0.0f : clampf(1.0f - (snap->elixir / std::max(0.01f, cost)), 0.0f, 1.0f);
      hi.cycleSlide = ui.cardCycleSlide[static_cast<size_t>(i)];
      hi.dealDelay = ui.cardDealDelay[static_cast<size_t>(i)];
      hi.readyFlash = ui.cardReadyFlash[static_cast<size_t>(i)];
      hi.hotkey = std::to_string(i + 1);
      handList.push_back(std::move(hi));
    }

    if (snap->infiniteElixir) {
      st.strings["elixirText"] = "∞";
      st.numbers["elixirRatio"] = 1.0f;
      st.strings["elixirFullText"] = "无限圣水已开启!";
    } else {
      int elFloor = static_cast<int>(std::floor(snap->elixir + 1e-4f));
      st.strings["elixirText"] = std::to_string(elFloor);
      st.numbers["elixirRatio"] = clampf(snap->elixir / 10.0f, 0.0f, 1.0f);
      st.strings["elixirFullText"] = (snap->elixir >= 9.95f) ? "圣水已满!" : "";
    }

    // Center announcements (Opening VS / 60s / 30s / EndingSoon / SuddenDeath / Final 10..1 / MatchOver)
    bool showBanner = false;
    if (ui.screen == ScreenMode::Result && ui.matchOverIntroTimer > 0.0f) {
      showBanner = true;
      st.strings["centerBannerTitle"] = "比赛结束!";
      st.strings["centerBannerColor"] = "#FFE24D";
      st.strings["centerBannerSub"] = "MATCH OVER";
    } else if (ui.vsBannerTimer > 0.0f) {
      showBanner = true;
      float elapsed = 1.68f - clampf(ui.vsBannerTimer, 0.0f, 1.68f);
      if (elapsed < 0.48f) {
        st.strings["centerBannerTitle"] = "摩登都市校园";
        st.strings["centerBannerColor"] = "#FFE24D";
        st.strings["centerBannerSub"] = "一阶竞技场";
      } else if (elapsed < 1.16f) {
        st.strings["centerBannerTitle"] = "VS";
        st.strings["centerBannerColor"] = "#FFFFFF";
        st.strings["centerBannerSub"] = "校内指挥官 vs " + (ui.vsOpponentLabel.empty() ? std::string("校园 AI") : ui.vsOpponentLabel);
      } else {
        st.strings["centerBannerTitle"] = "开战!";
        st.strings["centerBannerColor"] = "#FFE24D";
        st.strings["centerBannerSub"] = "FIGHT!";
      }
    } else if (ui.centerBannerTimer > 0.0f && ui.centerBannerKind != CenterBannerKind::None) {
      showBanner = true;
      switch (ui.centerBannerKind) {
        case CenterBannerKind::SixtySec:
          st.strings["centerBannerTitle"] = (ui.centerBannerTimer > 1.25f) ? "60 秒剩余" : "双倍圣水 2×";
          st.strings["centerBannerColor"] = (ui.centerBannerTimer > 1.25f) ? "#F472B6" : "#FDE047";
          st.strings["centerBannerSub"] = (ui.centerBannerTimer > 1.25f) ? "最后决战时刻" : "圣水回复速度翻倍";
          break;
        case CenterBannerKind::ThirtySec:
          st.strings["centerBannerTitle"] = "30 秒剩余";
          st.strings["centerBannerColor"] = "#FDE047";
          st.strings["centerBannerSub"] = "";
          break;
        case CenterBannerKind::EndingSoon:
          st.strings["centerBannerTitle"] = "比赛即将结束...";
          st.strings["centerBannerColor"] = "#FFFFFF";
          st.strings["centerBannerSub"] = "";
          break;
        case CenterBannerKind::SuddenDeath:
          st.strings["centerBannerTitle"] = "突然死亡!";
          st.strings["centerBannerColor"] = "#FF5252";
          st.strings["centerBannerSub"] = "再拿一冠即获胜!";
          break;
        default:
          showBanner = false;
          break;
      }
    } else if (ui.screen == ScreenMode::Battle && rem >= 1 && rem <= 10) {
      showBanner = true;
      st.strings["centerBannerTitle"] = std::to_string(rem);
      st.strings["centerBannerColor"] = (rem <= 3) ? "#FF5252" : "#FFFFFF";
      st.strings["centerBannerSub"] = "";
    }
    st.flags["showCenterBanner"] = showBanner;

    bool showMid = (ui.crownRowTimer > 0.0f && ui.crownRowCount > 0);
    st.flags["showMidfieldCrownRow"] = showMid;
    if (showMid) {
      st.strings["midfieldCrownName"] = ui.crownRowName.empty() ? "夺得皇冠!" : ui.crownRowName;
      st.flags["midCrown0"] = ui.crownRowCount >= 1;
      st.flags["midCrown1"] = ui.crownRowCount >= 2;
      st.flags["midCrown2"] = ui.crownRowCount >= 3;
    }
  }

  // Replay HUD
  st.strings["replayPauseLabel"] = ui.replayPaused ? "继续" : "暂停";
  st.strings["replaySpeedLabel"] = std::to_string(std::max(1, ui.replaySpeed)) + "x";
  st.strings["replaySideLabel"] = (ui.replayViewSide == 0) ? "蓝方视角" : "红方视角";
  int curSec = static_cast<int>(std::lround(ui.replayTick * 0.05));
  int totSec = static_cast<int>(std::lround(ui.replayTotalTicks * 0.05));
  auto fmtMmSs = [](int s) -> std::string {
    char b[16] = {};
    std::snprintf(b, sizeof(b), "%d:%02d", s / 60, s % 60);
    return b;
  };
  st.strings["replayTimeText"] = fmtMmSs(curSec) + " / " + fmtMmSs(totSec);
  st.numbers["replayRatio"] = (ui.replayTotalTicks > 0)
                                   ? clampf(static_cast<float>(ui.replayTick) / static_cast<float>(ui.replayTotalTicks), 0.0f, 1.0f)
                                   : 0.0f;

  // Result screen title/subtitle strings & flags
  if (ui.screen == ScreenMode::Result) {
    bool showRibs = (ui.matchOverIntroTimer <= 0.0f);
    st.flags["showResultRibbons"] = showRibs;
    bool isDraw = (ui.resultWinner == "draw");
    bool win = (!isDraw && ui.resultWinner == std::to_string(ui.resultMySide));
    st.strings["resultTitle"] = isDraw ? "势均力敌!" : (win ? "胜利!" : "惜败!");
    st.strings["resultTitleColor"] = isDraw ? "#93C5FD" : (win ? "#FFE24D" : "#F87171");
    st.strings["resultSub"] = ui.resultReason.empty() ? (win ? "攻陷敌方堡垒!" : "重整卡组再战一局") : ui.resultReason;

    int myIdx = (ui.resultMySide == 1) ? 1 : 0;
    int enIdx = 1 - myIdx;
    int enCrowns = std::clamp(ui.resultCrowns[enIdx], 0, 3);
    int myCrowns = std::clamp(ui.resultCrowns[myIdx], 0, 3);
    int stamped = std::max(0, ui.resultCrownsStamped);

    st.strings["resultEnemyName"] = (ui.matchMode == "bot") ? (std::string("校园 AI · ") + diffCn) : "联机对手";
    st.strings["resultEnemySub"] = std::to_string(enCrowns) + " 冠";
    st.strings["resultMySub"] = std::to_string(myCrowns) + " 冠";
    if (ui.resultTrophyDelta > 0) st.strings["resultDeltaText"] = "+" + std::to_string(ui.resultTrophyDelta) + " 奖杯";
    else if (ui.resultTrophyDelta < 0) st.strings["resultDeltaText"] = std::to_string(ui.resultTrophyDelta) + " 奖杯";
    else st.strings["resultDeltaText"] = "+0 奖杯";

    for (int i = 0; i < 3; ++i) {
      std::string ek = "enemyCrown" + std::to_string(i);
      std::string mk = "myCrown" + std::to_string(i);
      std::string bk = "myCrownBurst" + std::to_string(i);
      bool enEarned = (enCrowns > i) && (stamped > i);
      bool myEarned = (myCrowns > i) && (stamped > i);
      st.flags[ek] = enEarned;
      st.flags[mk] = myEarned;
      st.flags[bk] = myEarned && (stamped == i + 1 || win);
    }
  }

  // Toast & Press Animation
  st.strings["toastText"] = ui.toastText;
  st.pressedId = ui.quadPressedId;
  st.pressAnim = ui.pressAnim;

  return st;
}

void UiD2D::renderQuadScreens(const UiViewState& ui, const GameStateSnapshot* snap, float W, float H) {
  if (!dc_ || !quadEngine_.isLoaded()) return;
  lastQuadLayout_ = {};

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
    // Fill letterbox wings cleanly with the royal-blue diamond pattern
    if (std::fabs(quadOffX_) > 0.5f || std::fabs(quadOffY_) > 0.5f) {
      drawQuadDiamondBg(makeRectQ(0.0f, 0.0f, W, H), quadEngine_.tokens());
    }
  }

  QuadUiState qState = buildQuadUiState(ui, snap);

  std::vector<quad_ui::gen::QuadScreenKey> stack;
  if (ui.screen == ScreenMode::Lobby || ui.screen == ScreenMode::Waiting || ui.screen == ScreenMode::Splash) {
    switch (ui.lobbyTab) {
      case LobbyTab::Battle: stack.push_back(quad_ui::gen::QuadScreenKey::LobbyBattle); break;
      case LobbyTab::Deck: stack.push_back(quad_ui::gen::QuadScreenKey::LobbyDeck); break;
      case LobbyTab::Encyclopedia: stack.push_back(quad_ui::gen::QuadScreenKey::LobbyEncy); break;
      case LobbyTab::Replays: stack.push_back(quad_ui::gen::QuadScreenKey::LobbyReplays); break;
    }
    if (ui.screen == ScreenMode::Waiting) {
      stack.push_back(quad_ui::gen::QuadScreenKey::Waiting);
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

  if (ui.modeModalOpen) {
    stack.push_back(quad_ui::gen::QuadScreenKey::ModalModes);
  }
  if (ui.settingsModalOpen) {
    stack.push_back(quad_ui::gen::QuadScreenKey::ModalSettings);
  }
  if (ui.toastTimer > 0.0f && !ui.toastText.empty()) {
    stack.push_back(quad_ui::gen::QuadScreenKey::Toast);
  }

  D2D1_MATRIX_3X2_F rootXform =
      D2D1::Matrix3x2F::Scale(quadScale_, quadScale_) *
      D2D1::Matrix3x2F::Translation(quadOffX_, quadOffY_);
  dc_->SetTransform(rootXform);

  for (auto sk : stack) {
    QuadLayoutResult lr = quadEngine_.evaluate(sk, logicalW, logicalH, qState);
    for (const auto& op : lr.ops) {
      drawQuadDrawOp(op, quadEngine_.tokens(), ui.timeSec);
    }
    for (auto& hr : lr.hits) {
      lastQuadLayout_.hits.push_back(std::move(hr));
    }
    for (const auto& [k, v] : lr.scrollContentHeights) {
      lastQuadLayout_.scrollContentHeights[k] = v;
    }
    for (const auto& [k, v] : lr.scrollViewportHeights) {
      lastQuadLayout_.scrollViewportHeights[k] = v;
    }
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
