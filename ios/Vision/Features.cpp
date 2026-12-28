#include "Vision.hpp"
#include <algorithm>
#include <cmath>
#include <cstddef>
#include <limits>
#include <utility>

#if defined(__ARM_NEON) || defined(__ARM_NEON__)
#include <arm_neon.h>
#elif defined(__SSE2__) || defined(_M_X64)
#include <emmintrin.h>
#endif

namespace sf {
namespace {

constexpr int intervals = 3;
constexpr float baseSigma = 1.16f;
constexpr float tau = 6.28318530718f;
using Plane = std::vector<float>;

struct Octave {
    int w, h;
    std::array<Plane, intervals> gaussian;
};

struct Key {
    int octave, level;
    float x, y, sigma, weight;
};

// Convolve one octave at a time. The inner loops are contiguous so the
// compiler can vectorize across pixels, including in the vertical pass.
Plane blur(const Plane& src, int w, int h, float sigma) {
    const int radius = int(std::ceil(3.f * sigma));
    std::vector<float> kernel(radius + 1);
    float norm = 0;
    for (int i = 0; i <= radius; ++i) {
        kernel[i] = std::exp(-0.5f * i * i / (sigma * sigma));
        norm += i ? 2 * kernel[i] : kernel[i];
    }
    for (auto& k : kernel) k /= norm;
    Plane temp(src.size()), result(src.size());
    for (int y = 0; y < h; ++y) {
        const float* p = src.data() + y * w;
        float* row = temp.data() + y * w;
        for (int x = 0; x < w; ++x) row[x] = kernel[0] * p[x];
        for (int i = 1; i <= radius; ++i) {
            const float k = kernel[i];
            for (int x = 0; x < i; ++x) row[x] += k * (p[0] + p[x + i]);
            for (int x = i; x < w - i; ++x) row[x] += k * (p[x - i] + p[x + i]);
            for (int x = w - i; x < w; ++x) row[x] += k * (p[x - i] + p[w - 1]);
        }
    }
    for (int y = 0; y < h; ++y) {
        const float* p = temp.data() + y * w;
        float* row = result.data() + y * w;
        for (int x = 0; x < w; ++x) row[x] = kernel[0] * p[x];
        for (int i = 1; i <= radius; ++i) {
            const float k = kernel[i];
            const float* above = temp.data() + std::max(y - i, 0) * w;
            const float* below = temp.data() + std::min(y + i, h - 1) * w;
            for (int x = 0; x < w; ++x) row[x] += k * (above[x] + below[x]);
        }
    }
    return result;
}

using Differences = std::array<Plane, intervals + 2>;

// Solve the local 3-D quadratic in (u,v,log sigma). Relocate unstable
// candidates to their neighbouring samples before accepting a subpixel peak.
bool refine(const Differences& dog, int w, int h, int x, int y, int s, Key& key) {
    for (int iteration = 0; iteration < 5; ++iteration) {
        if (x < 4 || y < 4 || x >= w - 4 || y >= h - 4 || s < 1 || s > intervals) return false;
        const int offset = x + w * y;
        const float* a = dog[s-1].data() + offset;
        const float* b = dog[s].data() + offset;
        const float* c = dog[s+1].data() + offset;
        const float dx = (b[1] - b[-1]) * 0.5f;
        const float dy = (b[w] - b[-w]) * 0.5f;
        const float ds = (c[0] - a[0]) * 0.5f;
        const float xx = b[1] + b[-1] - 2 * b[0];
        const float yy = b[w] + b[-w] - 2 * b[0];
        const float ss = c[0] + a[0] - 2 * b[0];
        const float xy = (b[w+1] - b[w-1] - b[1-w] + b[-w-1]) * 0.25f;
        const float xs = (c[1] - c[-1] - a[1] + a[-1]) * 0.25f;
        const float ys = (c[w] - c[-w] - a[w] + a[-w]) * 0.25f;
        const float dxx = yy * ss - ys * ys, dyy = xx * ss - xs * xs;
        const float dss = xx * yy - xy * xy, dxy = xs * ys - xy * ss;
        const float dxs = xy * ys - yy * xs, dys = xy * xs - xx * ys;
        const float det = xx * dxx + xy * dxy + xs * dxs;
        if (std::abs(det) < 1e-8f) return false;
        const float ox = -(dxx * dx + dxy * dy + dxs * ds) / det;
        const float oy = -(dxy * dx + dyy * dy + dys * ds) / det;
        const float os = -(dxs * dx + dys * dy + dss * ds) / det;
        const float moved = std::max({std::abs(ox), std::abs(oy), std::abs(os)});
        if (moved > 1.5f) return false;
        if (moved > 0.55f) {
            x += (ox > 0.55f) - (ox < -0.55f);
            y += (oy > 0.55f) - (oy < -0.55f);
            s += (os > 0.55f) - (os < -0.55f);
            continue;
        }
        // Reject edge responses with a principal-curvature ratio above 12.
        const float trace = xx + yy;
        if (dss <= 0 || 12 * trace * trace > 169 * dss) return false;
        const float response = std::abs(b[0] + 0.5f * (dx * ox + dy * oy + ds * os));
        if (response < 1.8f) return false;
        key.level = s - 1;
        key.x = x + ox;
        key.y = y + oy;
        key.sigma = baseSigma * std::exp2((s + os) / intervals);
        key.weight = response;
        return true;
    }
    return false;
}

void findKeys(const Differences& dog, int w, int h, int octave, std::vector<Key>& keys) {
    for (int s = 1; s <= intervals; ++s) {
        for (int y = 4; y < h - 4; ++y) {
            for (int x = 4; x < w - 4; ++x) {
                const int offset = x + y * w;
                const float f = dog[s][offset];
                if (std::abs(f) < 1.3f) continue;
                bool peak = true;
                for (int j = 0; j < 3 && peak; ++j) {
                    const int level = j == 0 ? s : j == 1 ? s - 1 : s + 1;
                    const float* p = dog[level].data() + offset;
                    for (int row = -w; row <= w && peak; row += w) {
                        if (f > 0) {
                            peak = f > p[row-1] && f > p[row+1] && ((!row && !j) || f > p[row]);
                        } else {
                            peak = f < p[row-1] && f < p[row+1] && ((!row && !j) || f < p[row]);
                        }
                    }
                }
                if (!peak) continue;
                Key k{};
                k.octave = octave;
                if (refine(dog, w, h, x, y, s, k)) keys.push_back(k);
            }
        }
    }
}

std::vector<Octave> pyramid(Plane pixels, int w, int h, std::vector<Key>& keys) {
    std::vector<Octave> scales;
    Plane base = blur(pixels, w, h, std::sqrt(baseSigma * baseSigma - 0.25f));
    pixels = {};
    while (std::min(w, h) >= 24) {
        Octave octave{w, h, {}};
        Differences dog;
        float prev = baseSigma;
        for (int i = 0; i < intervals + 2; ++i) {
            const float sigma = baseSigma * std::exp2(float(i + 1) / intervals);
            auto next = blur(base, w, h, std::sqrt(sigma * sigma - prev * prev));
            dog[i].resize(base.size());
            for (std::size_t j = 0; j < base.size(); ++j) dog[i][j] = next[j] - base[j];
            if (i > 0 && i <= intervals) octave.gaussian[i-1] = std::move(base);
            base = std::move(next);
            prev = sigma;
        }
        findKeys(dog, w, h, int(scales.size()), keys);
        const auto& coarse = octave.gaussian.back();
        base.resize((w / 2) * (h / 2));
        for (int y = 0; y < h / 2; ++y)
            for (int x = 0; x < w / 2; ++x)
                base[y * (w / 2) + x] = coarse[2 * (y * w + x)];
        scales.push_back(std::move(octave));
        w /= 2;
        h /= 2;
    }
    return scales;
}

// atan2 in turns, clockwise in image coordinates. The polynomial on [0,1]
// avoids a transcendental per vote and has <0.001 turn angular error.
inline float direction(float x, float y) {
    const float ax = std::abs(x), ay = std::abs(y);
    const float t = std::min(ax, ay) / (std::max(ax, ay) + 1e-12f);
    float a = t * (0.125f + (0.273f / tau) * (1 - t));
    if (ay > ax) a = 0.25f - a;
    if (x < 0) a = 0.5f - a;
    return y < 0 ? 1 - a : a;
}

struct Direction { float turns, strength; };

std::array<Direction,2> directions(const Key& k, const Octave& octave) {
    const int w = octave.w, h = octave.h, radius = int(std::ceil(4.5f * k.sigma));
    const auto& image = octave.gaussian[k.level];
    const float factor = -1.f / (4.5f * k.sigma * k.sigma);
    float votes[36]{}, smooth[36];
    for (int y = std::max(1, int(k.y) - radius); y <= std::min(h - 2, int(k.y) + radius); ++y) {
        for (int x = std::max(1, int(k.x) - radius); x <= std::min(w - 2, int(k.x) + radius); ++x) {
            const float* p = image.data() + y * w + x;
            const float dx = p[1] - p[-1], dy = p[w] - p[-w];
            const float u = x - k.x, v = y - k.y;
            const float vote = std::sqrt(dx*dx + dy*dy) * std::exp(factor * (u*u + v*v));
            const float f = direction(dx, dy) * 36;
            const int bin = int(f);
            const float t = f - bin;
            votes[bin % 36] += vote * (1 - t);
            votes[(bin + 1) % 36] += vote * t;
        }
    }
    for (int i = 0; i < 36; ++i) {
        smooth[i] = 6 * votes[i] + 4 * (votes[(i+35)%36] + votes[(i+1)%36])
                  + votes[(i+34)%36] + votes[(i+2)%36];
    }
    std::array<Direction,2> top{};
    for (int i = 0; i < 36; ++i) {
        const float a = smooth[(i+35)%36], b = smooth[i], c = smooth[(i+1)%36];
        if (b <= a || b <= c) continue;
        float f = (i + 0.5f * (c - a) / (2 * b - a - c)) / 36;
        if (f < 0) f += 1;
        if (b > top[0].strength) {
            top[1] = top[0];
            top[0] = {f, b};
        } else if (b > top[1].strength) {
            top[1] = {f, b};
        }
    }
    return top;
}

Feature describe(const Key& k, const Octave& octave, float turns) {
    const float angle = turns * tau, step = 3 * k.sigma;
    const float cosine = std::cos(angle) / step, sine = std::sin(angle) / step;
    const int radius = int(std::ceil(3.54f * step));
    const int w = octave.w, h = octave.h;
    const auto& image = octave.gaussian[k.level];
    // One padded ring per side permits branchless trilinear votes at
    // the boundary. The inner 4 x 4 cells each hold eight cyclic bins.
    float hist[6][6][8]{};
    for (int y = std::max(1, int(k.y) - radius); y <= std::min(h - 2, int(k.y) + radius); ++y) {
        for (int x = std::max(1, int(k.x) - radius); x <= std::min(w - 2, int(k.x) + radius); ++x) {
            const float dx = x - k.x, dy = y - k.y;
            const float u = dx * cosine + dy * sine, v = dy * cosine - dx * sine;
            if (std::abs(u) >= 2.5f || std::abs(v) >= 2.5f) continue;
            const float* p = image.data() + y * w + x;
            const float gx = p[1] - p[-1], gy = p[w] - p[-w];
            const float weight = std::sqrt(gx*gx + gy*gy) * std::exp(-0.125f * (u*u + v*v));
            const float bin = (direction(gx, gy) - turns + 1) * 8;
            const int a = int(bin) & 7, b = (a + 1) & 7;
            const float wb = bin - int(bin);
            const int col = std::min(4, int(u + 2.5f)), row = std::min(4, int(v + 2.5f));
            const float wx = u + 2.5f - col, wy = v + 2.5f - row;
            for (int yy = 0; yy < 2; ++yy) {
                for (int xx = 0; xx < 2; ++xx) {
                    const float t = weight * (yy ? wy : 1 - wy) * (xx ? wx : 1 - wx);
                    hist[row + yy][col + xx][a] += t * (1 - wb);
                    hist[row + yy][col + xx][b] += t * wb;
                }
            }
        }
    }

    // Clip dominant edges, then use a Hellinger embedding (RootSIFT).
    // This leaves texture support on either side of strong roof silhouettes.
    float bins[128], norm = 0;
    int index = 0;
    for (int y = 1; y <= 4; ++y) for (int x = 1; x <= 4; ++x) {
        for (float value : hist[y][x]) {
            bins[index++] = value;
            norm += value * value;
        }
    }
    const float cap = 0.2f * std::sqrt(norm);
    float sum = 0;
    for (auto& value : bins) {
        value = std::min(cap, value);
        sum += value;
    }
    const float stride = float(1 << k.octave);
    Feature result{k.x * stride, k.y * stride, k.sigma * stride, angle, {}};
    if (sum > 0) {
        const float factor = 512 / std::sqrt(sum);
        for (int i = 0; i < 128; ++i)
            result.descriptor[i] = uint8_t(std::min(255.f, 0.5f + factor * std::sqrt(bins[i])));
    }
    return result;
}

inline int block(const uint8_t* a, const uint8_t* b) {
#if defined(__aarch64__) && defined(__ARM_NEON)
    uint32x4_t acc = vdupq_n_u32(0);
    for (int i = 0; i < 64; i += 16) {
        const uint8x16_t d = vabdq_u8(vld1q_u8(a + i), vld1q_u8(b + i));
#if defined(__ARM_FEATURE_DOTPROD)
        acc = vdotq_u32(acc, d, d);
#else
        acc = vpadalq_u16(acc, vmull_u8(vget_low_u8(d), vget_low_u8(d)));
        acc = vpadalq_u16(acc, vmull_high_u8(d, d));
#endif
    }
    return int(vaddvq_u32(acc));
#elif defined(__SSE2__) || defined(_M_X64)
    const __m128i zero = _mm_setzero_si128();
    __m128i acc = zero;
    for (int i = 0; i < 64; i += 16) {
        const auto x = _mm_loadu_si128(reinterpret_cast<const __m128i*>(a + i));
        const auto y = _mm_loadu_si128(reinterpret_cast<const __m128i*>(b + i));
        const auto d = _mm_sub_epi8(_mm_max_epu8(x, y), _mm_min_epu8(x, y));
        const auto lo = _mm_unpacklo_epi8(d, zero), hi = _mm_unpackhi_epi8(d, zero);
        acc = _mm_add_epi32(acc, _mm_add_epi32(_mm_madd_epi16(lo, lo), _mm_madd_epi16(hi, hi)));
    }
    acc = _mm_add_epi32(acc, _mm_srli_si128(acc, 8));
    return _mm_cvtsi128_si32(_mm_add_epi32(acc, _mm_srli_si128(acc, 4)));
#else
    int sum = 0;
    for (int i = 0; i < 64; ++i) {
        const int d = int(a[i]) - b[i];
        sum += d*d;
    }
    return sum;
#endif
}

struct Nearest {
    int index = -1;
    int first = std::numeric_limits<int>::max(), second = std::numeric_limits<int>::max();

    void update(int candidate, int distance) {
        if (distance < first) {
            second = first;
            first = distance;
            index = candidate;
        } else if (distance < second) second = distance;
    }
};

} // namespace

Features detect(const uint8_t* pixels, int width, int height, int stride, int limit) {
    if (!pixels || width < 24 || height < 24 || width > 4096 || height > 4096 ||
        stride < width || limit <= 0) return {};
    Plane input(width * height);
    for (int y = 0; y < height; ++y) {
        const auto* row = pixels + std::size_t(y) * stride;
        for (int x = 0; x < width; ++x) input[y * width + x] = row[x];
    }
    std::vector<Key> keys;
    auto scales = pyramid(std::move(input), width, height, keys);
    if (keys.empty()) return {};

    // Rank by contrast with diminishing returns in each cell. Thus even a
    // short prefix used for candidate retrieval spans roofs and facades.
    const auto stronger = [](const Key& a, const Key& b) { return a.weight > b.weight; };
    std::stable_sort(keys.begin(), keys.end(), stronger);
    const int size = std::max(6, int(std::sqrt(float(width * height) / limit)));
    const int columns = (width + size - 1) / size;
    std::vector<int> counts(columns * ((height + size - 1) / size));
    std::vector<uint8_t> occupied(std::size_t(width) * height);
    for (auto& k : keys) {
        const int x = int(k.x * (1 << k.octave) + 0.5f), y = int(k.y * (1 << k.octave) + 0.5f);
        if (occupied[y * width + x]) { k.weight = 0; continue; }
        occupied[y * width + x] = 1;
        const int count = counts[(y / size) * columns + x / size]++;
        k.weight /= std::sqrt(1 + 0.9f * count);
    }
    std::stable_sort(keys.begin(), keys.end(), stronger);
    Features out;
    out.reserve(std::min(std::size_t(limit), 2 * keys.size()));
    for (const auto& k : keys) {
        if (k.weight <= 0 || int(out.size()) >= limit) break;
        const auto& octave = scales[k.octave];
        const auto angles = directions(k, octave);
        if (angles[0].strength <= 0) continue;
        out.push_back(describe(k, octave, angles[0].turns));
        if (int(out.size()) < limit && angles[1].strength > 0.82f * angles[0].strength)
            out.push_back(describe(k, octave, angles[1].turns));
    }
    return out;
}

std::vector<Match> match(const Features& a, const Features& b) {
    if (a.size() < 2 || b.size() < 2) return {};
    std::vector<Nearest> left(a.size()), right(b.size());
    // Simultaneous mutual nearest neighbours in linear memory. Half a
    // squared distance is a lower bound for both top-two searches.
    for (int i = 0; i < int(a.size()); ++i) {
        const auto* x = a[i].descriptor.data();
        auto& current = left[i];
        for (int j = 0; j < int(b.size()); ++j) {
            const auto* y = b[j].descriptor.data();
            int d = block(x, y);
            if (d >= current.second && d >= right[j].second) continue;
            d += block(x + 64, y + 64);
            current.update(j, d);
            right[j].update(i, d);
        }
    }

    // At descriptor norm 512 this bounds the Euclidean distance to about
    // 0.86. Ambiguous brick and window repeats must pass a 0.90 ratio
    // in both directions and a stricter 0.82 in at least one.
    std::vector<Match> matches;
    for (int i = 0; i < int(a.size()); ++i) {
        const auto& p = left[i];
        if (p.index < 0 || right[p.index].index != i || p.first > 194000) continue;
        const auto& q = right[p.index];
        const int lo = std::min(p.second, q.second), hi = std::max(p.second, q.second);
        if (p.first >= 0.90 * 0.90 * lo || p.first >= 0.82 * 0.82 * hi) continue;
        const double ratio = std::sqrt(0.5 * p.first * (1.0 / lo + 1.0 / hi));
        matches.push_back({i, p.index, ratio});
    }
    std::sort(matches.begin(), matches.end(), [](const Match& x, const Match& y) {
        return x.score != y.score ? x.score < y.score : x.a < y.a;
    });
    return matches;
}

} // namespace sf
