#pragma once
#include <array>
#include <vector>
#include <cstdint>

namespace sf {
struct Vec3 {
    double x=0, y=0, z=0;
    double& operator[](int i) { return i==0 ? x : i==1 ? y : z; }
    double operator[](int i) const { return i==0 ? x : i==1 ? y : z; }
};

struct Mat3 {
    double a[3][3]{};
    double* operator[](int i) { return a[i]; }
    const double* operator[](int i) const { return a[i]; }
};

// World to camera, right, down, forward. Pixels refer to sample centres.
struct Camera {
    int width=0, height=0, group=0;
    double focal=0, k=0;
    bool prior=false;
    Mat3 R{};
    Vec3 t{};
    bool active=false;
};

struct Feature {
    float x,y,scale,angle;
    std::array<uint8_t,128> descriptor;
};
struct Pixel {
    float x,y;
    Pixel(const Feature& feature):x(feature.x),y(feature.y){}
};
using Features = std::vector<Feature>;
struct Match { int a,b; double score; };
struct Pair {
    std::vector<Match> inliers;
    Mat3 R{};
    Vec3 t{};
    double focalRatio=1, quality=0;
};

Features detect(const uint8_t* pixels,int width,int height,int stride,int limit);
std::vector<Match> match(const Features& a,const Features& b);
Pair estimate(const Camera& a,const Camera& b,const Features& fa,const Features& fb,
              const std::vector<Match>& matches);
} // namespace sf
