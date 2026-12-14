#pragma once

#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <map>
#include <sstream>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>
#include <variant>
#include <vector>

namespace qr::json {

struct Value;
using Array = std::vector<Value>;
using Object = std::map<std::string, Value, std::less<>>;

struct Value {
  using Storage = std::variant<std::nullptr_t, bool, double, std::string, Array, Object>;
  Storage data = nullptr;

  Value() = default;
  Value(std::nullptr_t) : data(nullptr) {}
  Value(bool b) : data(b) {}
  Value(int v) : data(static_cast<double>(v)) {}
  Value(int64_t v) : data(static_cast<double>(v)) {}
  Value(uint32_t v) : data(static_cast<double>(v)) {}
  Value(float v) : data(static_cast<double>(v)) {}
  Value(double v) : data(v) {}
  Value(const char* s) : data(std::string(s ? s : "")) {}
  Value(std::string s) : data(std::move(s)) {}
  Value(Array a) : data(std::move(a)) {}
  Value(Object o) : data(std::move(o)) {}

  bool isNull() const { return std::holds_alternative<std::nullptr_t>(data); }
  bool isBool() const { return std::holds_alternative<bool>(data); }
  bool isNumber() const { return std::holds_alternative<double>(data); }
  bool isString() const { return std::holds_alternative<std::string>(data); }
  bool isArray() const { return std::holds_alternative<Array>(data); }
  bool isObject() const { return std::holds_alternative<Object>(data); }

  bool asBool(bool fallback = false) const {
    if (auto* p = std::get_if<bool>(&data)) return *p;
    return fallback;
  }
  double asNumber(double fallback = 0.0) const {
    if (auto* p = std::get_if<double>(&data)) return *p;
    return fallback;
  }
  float asFloat(float fallback = 0.0f) const {
    return static_cast<float>(asNumber(static_cast<double>(fallback)));
  }
  int asInt(int fallback = 0) const {
    if (auto* p = std::get_if<double>(&data)) return static_cast<int>(std::llround(*p));
    return fallback;
  }
  uint32_t asUint(uint32_t fallback = 0) const {
    if (auto* p = std::get_if<double>(&data)) {
      return *p >= 0.0 ? static_cast<uint32_t>(std::llround(*p)) : fallback;
    }
    return fallback;
  }
  const std::string& asString() const {
    static const std::string kEmpty;
    if (auto* p = std::get_if<std::string>(&data)) return *p;
    return kEmpty;
  }
  std::string asStringOr(std::string_view fallback) const {
    if (auto* p = std::get_if<std::string>(&data)) return *p;
    return std::string(fallback);
  }
  const Array& asArray() const {
    static const Array kEmpty;
    if (auto* p = std::get_if<Array>(&data)) return *p;
    return kEmpty;
  }
  const Object& asObject() const {
    static const Object kEmpty;
    if (auto* p = std::get_if<Object>(&data)) return *p;
    return kEmpty;
  }

  const Value* get(std::string_view key) const {
    auto* obj = std::get_if<Object>(&data);
    if (!obj) return nullptr;
    auto it = obj->find(key);
    return it == obj->end() ? nullptr : &it->second;
  }

  bool has(std::string_view key) const { return get(key) != nullptr; }

  const Value& operator[](std::string_view key) const {
    static const Value kNull;
    const Value* v = get(key);
    return v ? *v : kNull;
  }
};

namespace detail {

inline void appendUtf8(std::string& out, uint32_t cp) {
  if (cp <= 0x7Fu) {
    out.push_back(static_cast<char>(cp));
  } else if (cp <= 0x7FFu) {
    out.push_back(static_cast<char>(0xC0u | (cp >> 6)));
    out.push_back(static_cast<char>(0x80u | (cp & 0x3Fu)));
  } else if (cp <= 0xFFFFu) {
    out.push_back(static_cast<char>(0xE0u | (cp >> 12)));
    out.push_back(static_cast<char>(0x80u | ((cp >> 6) & 0x3Fu)));
    out.push_back(static_cast<char>(0x80u | (cp & 0x3Fu)));
  } else if (cp <= 0x10FFFFu) {
    out.push_back(static_cast<char>(0xF0u | (cp >> 18)));
    out.push_back(static_cast<char>(0x80u | ((cp >> 12) & 0x3Fu)));
    out.push_back(static_cast<char>(0x80u | ((cp >> 6) & 0x3Fu)));
    out.push_back(static_cast<char>(0x80u | (cp & 0x3Fu)));
  }
}

class Parser {
 public:
  explicit Parser(std::string_view src) : src_(src) {}

  bool parse(Value& out, std::string* err = nullptr) {
    skipWs();
    if (!parseValue(out, 0)) {
      if (err) *err = err_.empty() ? "JSON parse error" : err_;
      return false;
    }
    skipWs();
    if (pos_ != src_.size()) {
      if (err) *err = "Trailing characters after JSON value";
      return false;
    }
    return true;
  }

 private:
  static constexpr int kMaxDepth = 128;

  void skipWs() {
    while (pos_ < src_.size()) {
      unsigned char c = static_cast<unsigned char>(src_[pos_]);
      if (c == ' ' || c == '\t' || c == '\r' || c == '\n') {
        ++pos_;
      } else {
        break;
      }
    }
  }

  bool fail(std::string msg) {
    if (err_.empty()) err_ = std::move(msg);
    return false;
  }

  bool parseValue(Value& out, int depth) {
    if (depth > kMaxDepth) return fail("JSON nesting too deep");
    skipWs();
    if (pos_ >= src_.size()) return fail("Unexpected end of JSON");
    char c = src_[pos_];
    if (c == '{') return parseObject(out, depth + 1);
    if (c == '[') return parseArray(out, depth + 1);
    if (c == '"') {
      std::string s;
      if (!parseString(s)) return false;
      out = Value(std::move(s));
      return true;
    }
    if (c == 't') return parseLiteral("true", Value(true), out);
    if (c == 'f') return parseLiteral("false", Value(false), out);
    if (c == 'n') return parseLiteral("null", Value(nullptr), out);
    if (c == '-' || (c >= '0' && c <= '9')) return parseNumber(out);
    return fail("Unexpected character in JSON");
  }

  bool parseLiteral(std::string_view lit, Value val, Value& out) {
    if (src_.substr(pos_, lit.size()) != lit) return fail("Invalid JSON literal");
    pos_ += lit.size();
    out = std::move(val);
    return true;
  }

  bool parseHex4(uint32_t& code) {
    if (pos_ + 4 > src_.size()) return fail("Incomplete \\u escape");
    code = 0;
    for (int i = 0; i < 4; ++i) {
      char c = src_[pos_++];
      code <<= 4;
      if (c >= '0' && c <= '9') code |= static_cast<uint32_t>(c - '0');
      else if (c >= 'a' && c <= 'f') code |= static_cast<uint32_t>(c - 'a' + 10);
      else if (c >= 'A' && c <= 'F') code |= static_cast<uint32_t>(c - 'A' + 10);
      else return fail("Invalid hex digit in \\u escape");
    }
    return true;
  }

  bool parseString(std::string& out) {
    if (pos_ >= src_.size() || src_[pos_] != '"') return fail("Expected '\"'");
    ++pos_;
    out.clear();
    while (pos_ < src_.size()) {
      char c = src_[pos_++];
      if (c == '"') return true;
      if (c == '\\') {
        if (pos_ >= src_.size()) return fail("Incomplete escape sequence");
        char esc = src_[pos_++];
        switch (esc) {
          case '"': out.push_back('"'); break;
          case '\\': out.push_back('\\'); break;
          case '/': out.push_back('/'); break;
          case 'b': out.push_back('\b'); break;
          case 'f': out.push_back('\f'); break;
          case 'n': out.push_back('\n'); break;
          case 'r': out.push_back('\r'); break;
          case 't': out.push_back('\t'); break;
          case 'u': {
            uint32_t u1 = 0;
            if (!parseHex4(u1)) return false;
            if (u1 >= 0xD800u && u1 <= 0xDBFFu) {
              if (pos_ + 2 <= src_.size() && src_[pos_] == '\\' && src_[pos_ + 1] == 'u') {
                pos_ += 2;
                uint32_t u2 = 0;
                if (!parseHex4(u2)) return false;
                if (u2 >= 0xDC00u && u2 <= 0xDFFFu) {
                  uint32_t cp = 0x10000u + (((u1 - 0xD800u) << 10) | (u2 - 0xDC00u));
                  appendUtf8(out, cp);
                } else {
                  appendUtf8(out, 0xFFFDu);
                }
              } else {
                appendUtf8(out, 0xFFFDu);
              }
            } else {
              appendUtf8(out, u1);
            }
            break;
          }
          default:
            return fail("Unknown escape sequence");
        }
      } else {
        out.push_back(c);
      }
    }
    return fail("Unterminated string");
  }

  bool parseNumber(Value& out) {
    size_t start = pos_;
    if (pos_ < src_.size() && src_[pos_] == '-') ++pos_;
    if (pos_ >= src_.size()) return fail("Invalid number");
    if (src_[pos_] == '0') {
      ++pos_;
    } else if (src_[pos_] >= '1' && src_[pos_] <= '9') {
      while (pos_ < src_.size() && src_[pos_] >= '0' && src_[pos_] <= '9') ++pos_;
    } else {
      return fail("Invalid number");
    }
    if (pos_ < src_.size() && src_[pos_] == '.') {
      ++pos_;
      if (pos_ >= src_.size() || src_[pos_] < '0' || src_[pos_] > '9') return fail("Invalid fraction");
      while (pos_ < src_.size() && src_[pos_] >= '0' && src_[pos_] <= '9') ++pos_;
    }
    if (pos_ < src_.size() && (src_[pos_] == 'e' || src_[pos_] == 'E')) {
      ++pos_;
      if (pos_ < src_.size() && (src_[pos_] == '+' || src_[pos_] == '-')) ++pos_;
      if (pos_ >= src_.size() || src_[pos_] < '0' || src_[pos_] > '9') return fail("Invalid exponent");
      while (pos_ < src_.size() && src_[pos_] >= '0' && src_[pos_] <= '9') ++pos_;
    }
    std::string tmp(src_.substr(start, pos_ - start));
    char* endPtr = nullptr;
    double val = std::strtod(tmp.c_str(), &endPtr);
    if (endPtr != tmp.c_str() + tmp.size() || !std::isfinite(val)) {
      return fail("Number out of range");
    }
    out = Value(val);
    return true;
  }

  bool parseArray(Value& out, int depth) {
    ++pos_;  // '['
    Array arr;
    skipWs();
    if (pos_ < src_.size() && src_[pos_] == ']') {
      ++pos_;
      out = Value(std::move(arr));
      return true;
    }
    while (true) {
      Value elem;
      if (!parseValue(elem, depth)) return false;
      arr.push_back(std::move(elem));
      skipWs();
      if (pos_ >= src_.size()) return fail("Unterminated array");
      if (src_[pos_] == ']') {
        ++pos_;
        out = Value(std::move(arr));
        return true;
      }
      if (src_[pos_] != ',') return fail("Expected ',' or ']'");
      ++pos_;
    }
  }

  bool parseObject(Value& out, int depth) {
    ++pos_;  // '{'
    Object obj;
    skipWs();
    if (pos_ < src_.size() && src_[pos_] == '}') {
      ++pos_;
      out = Value(std::move(obj));
      return true;
    }
    while (true) {
      skipWs();
      std::string key;
      if (!parseString(key)) return false;
      skipWs();
      if (pos_ >= src_.size() || src_[pos_] != ':') return fail("Expected ':'");
      ++pos_;
      Value val;
      if (!parseValue(val, depth)) return false;
      obj[std::move(key)] = std::move(val);
      skipWs();
      if (pos_ >= src_.size()) return fail("Unterminated object");
      if (src_[pos_] == '}') {
        ++pos_;
        out = Value(std::move(obj));
        return true;
      }
      if (src_[pos_] != ',') return fail("Expected ',' or '}'");
      ++pos_;
    }
  }

  std::string_view src_;
  size_t pos_ = 0;
  std::string err_;
};

inline void dumpString(std::string& out, const std::string& s) {
  out.push_back('"');
  for (unsigned char c : s) {
    switch (c) {
      case '"': out += "\\\""; break;
      case '\\': out += "\\\\"; break;
      case '\b': out += "\\b"; break;
      case '\f': out += "\\f"; break;
      case '\n': out += "\\n"; break;
      case '\r': out += "\\r"; break;
      case '\t': out += "\\t"; break;
      default:
        if (c < 0x20u) {
          char buf[8];
          std::snprintf(buf, sizeof(buf), "\\u%04x", static_cast<unsigned>(c));
          out += buf;
        } else {
          out.push_back(static_cast<char>(c));
        }
        break;
    }
  }
  out.push_back('"');
}

inline void dumpValue(std::string& out, const Value& v) {
  if (v.isNull()) {
    out += "null";
  } else if (v.isBool()) {
    out += v.asBool() ? "true" : "false";
  } else if (v.isNumber()) {
    double d = v.asNumber();
    if (!std::isfinite(d)) {
      out += "null";
    } else {
      double intPart = 0.0;
      if (std::modf(d, &intPart) == 0.0 && d >= -9007199254740992.0 && d <= 9007199254740992.0) {
        char buf[32];
        std::snprintf(buf, sizeof(buf), "%lld", static_cast<long long>(intPart));
        out += buf;
      } else {
        char buf[48];
        std::snprintf(buf, sizeof(buf), "%.6g", d);
        out += buf;
      }
    }
  } else if (v.isString()) {
    dumpString(out, v.asString());
  } else if (v.isArray()) {
    out.push_back('[');
    const auto& arr = v.asArray();
    for (size_t i = 0; i < arr.size(); ++i) {
      if (i > 0) out.push_back(',');
      dumpValue(out, arr[i]);
    }
    out.push_back(']');
  } else if (v.isObject()) {
    out.push_back('{');
    const auto& obj = v.asObject();
    bool first = true;
    for (const auto& [k, val] : obj) {
      if (!first) out.push_back(',');
      first = false;
      dumpString(out, k);
      out.push_back(':');
      dumpValue(out, val);
    }
    out.push_back('}');
  }
}

}  // namespace detail

inline bool parse(std::string_view src, Value& out, std::string* err = nullptr) {
  detail::Parser p(src);
  return p.parse(out, err);
}

inline std::string stringify(const Value& v) {
  std::string out;
  out.reserve(128);
  detail::dumpValue(out, v);
  return out;
}

}  // namespace qr::json
