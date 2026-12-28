#include "Vision.hpp"
#include <algorithm>
#include <cassert>
#include <cmath>
#include <cstdio>
#include <random>

namespace {

using sf::Features;
constexpr int width = 640, height = 480, pitch = width + 23;
using Image = std::vector<uint8_t>;

// Deliberately repeated masonry, windows and pitched roof. Pixel noise on
// each brick gives the matcher some distinguishing details among repeats.
Image facade() {
    std::mt19937 rng(481);
    Image image(pitch * height, 247);
    std::vector<int> shades(32 * 32);
    for (auto& shade : shades) shade = 55 + int(rng() % 130);
    for (int y = 0; y < height; ++y) {
        for (int x = 0; x < width; ++x) {
            const int row = y / 16;
            const int u = x + (row & 1) * 16;
            int value = shades[row * 32 + u / 32];
            if (u % 32 < 2 || y % 16 < 2) value = 205;
            if (y < 130) value = value * 3 / 5;
            if (y < 15 + std::abs(x - 320) / 3) value = 215;
            const int wx = (x + 11) % 152, wy = y % 150;
            if (y > 150 && wx > 53 && wx < 118 && wy > 24 && wy < 113) {
                value = (wx < 60 || wx > 111 || wy < 31 || wy > 106) ? 213 : 47;
                if (std::abs(wx - 86) < 3 || std::abs(wy - 63) < 3) value = 15;
            }
            image[y*pitch + x] = uint8_t(value + int(rng() % 19) - 9);
        }
    }
    return image;
}

void checkTransform(const Image& source, const Features& a, float degrees, float scale, int dx, int dy) {
    const float radians = degrees * 0.01745329252f;
    const float c = std::cos(radians), s = std::sin(radians);
    const int cx = width / 2, cy = height / 2;
    Image image(pitch * height, 126);
    std::mt19937 rng(911);
    for (int y = 0; y < height; ++y) {
        for (int x = 0; x < width; ++x) {
            const float u = (c * (x - cx - dx) + s * (y - cy - dy)) / scale + cx;
            const float v = (c * (y - cy - dy) - s * (x - cx - dx)) / scale + cy;
            if (u < 0 || u >= width-1 || v < 0 || v >= height-1) continue;
            const int i = int(v) * pitch + int(u);
            const float du = u - int(u), dv = v - int(v);
            const float top = source[i] * (1-du) + source[i+1] * du;
            const float bottom = source[i+pitch] * (1-du) + source[i+pitch+1] * du;
            // Exposure change and an unrelated occluder in the second view.
            image[y*pitch+x] = x > 260 && x < 355 && y > 115 && y < 250
                ? uint8_t(rng() % 256) : uint8_t(27 + 0.78f * ((1-dv) * top + dv * bottom));
        }
    }
    const auto b = sf::detect(image.data(), width, height, pitch, 1200);
    const auto matches = sf::match(a, b);
    std::vector<bool> usedA(a.size()), usedB(b.size());
    std::vector<float> errors;
    double previous = 0;
    for (const auto& m : matches) {
        assert(m.a >= 0 && m.a < int(a.size()) && m.b >= 0 && m.b < int(b.size()));
        assert(std::isfinite(m.score) && m.score >= previous);
        previous = m.score;
        assert(!usedA[m.a] && !usedB[m.b]);
        usedA[m.a] = usedB[m.b] = true;
        const float u = a[m.a].x - cx, v = a[m.a].y - cy;
        const float x = scale * (c*u - s*v) + cx + dx;
        const float y = scale * (s*u + c*v) + cy + dy;
        errors.push_back(std::hypot(x - b[m.b].x, y - b[m.b].y));
    }
    std::sort(errors.begin(), errors.end());
    const auto inliers = std::lower_bound(errors.begin(), errors.end(), 1.5f) - errors.begin();
    const float median = errors.empty() ? -1.f : errors[errors.size()/2];
    std::printf("Rotation %.0f, scale %.2f, %td/%zu within 1.5 px, median %.3f px\n",
                degrees, scale, inliers, errors.size(), median);
    std::fflush(stdout);
    assert(inliers > 80 && double(inliers) > 0.8 * errors.size());
    assert(median > 0 && median < 0.75f);
}

void checkOutliers() {
    // Random non-overlapping descriptors in each set, with a known subset
    // of near-exact matches in reversed order and one ambiguous duplicate.
    std::mt19937 rng(768);
    Features a(151), b(251);
    for (auto* features : {&a, &b})
        for (auto& feature : *features)
            for (auto& v : feature.descriptor) v = uint8_t(rng() & 255);
    for (int i = 0; i < 75; ++i) {
        auto& copy = b[210-i].descriptor;
        copy = a[i].descriptor;
        for (auto& v : copy) v ^= uint8_t(rng() & 7);
    }
    b[0] = b[210];
    const auto matches = sf::match(a,b);
    assert(matches.size() == 74);
    for (auto m : matches) assert(m.a > 0 && m.a < 75 && m.b == 210-m.a);
    assert(sf::match({}, b).empty() && sf::match(a, Features(1)).empty());
    assert(sf::match(Features(8), Features(19)).empty());
}

void checkInputs() {
    Image plain(pitch * height, 94);
    assert(sf::detect(nullptr, width, height, pitch, 80).empty());
    assert(sf::detect(plain.data(), width, height, width-1, 80).empty());
    assert(sf::detect(plain.data(), width, height, pitch, -1).empty());
    assert(sf::detect(plain.data(), -width, height, pitch, 80).empty());
    assert(sf::detect(plain.data(), 3, 5, pitch, 80).empty());
    assert(sf::detect(plain.data(), width, height, pitch, 80).empty());
    std::mt19937 rng(5522);
    for (int size = 23; size < 87; size += 3) {
        Image small(size * (size+3));
        for (auto& p : small) p = uint8_t(rng() & 255);
        const auto features = sf::detect(small.data(), size, size+3, size, 12);
        assert(features.size() <= 12);
        for (const auto& p : features) {
            assert(p.x >= 0 && p.x < size && p.y >= 0 && p.y < size + 3);
            assert(p.scale > 0 && std::isfinite(p.angle));
        }
    }
}

} // namespace

int main() {
    checkInputs();
    checkOutliers();
    const auto image = facade();
    const auto features = sf::detect(image.data(), width, height, pitch, 1200);
    const auto again = sf::detect(image.data(), width, height, pitch, 1200);
    assert(features.size() == again.size() && features.size() <= 1200 && features.size() > 600);
    for (std::size_t i = 0; i < features.size(); ++i) {
        const auto& a = features[i];
        const auto& b = again[i];
        assert(a.x == b.x && a.y == b.y && a.scale == b.scale && a.angle == b.angle);
        assert(a.descriptor == b.descriptor);
    }
    checkTransform(image, features, 90, 1, -24, 13);
    checkTransform(image, features, 37, 0.72f, 35, -17);
    checkTransform(image, features, -126, 1.3f, 12, 8);
    std::puts("Passed feature repeatability, exposure, transformations, outliers and invalid inputs.");
}
