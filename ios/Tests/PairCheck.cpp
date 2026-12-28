#include "Math.hpp"
#include <cassert>
#include <cstdio>
#include <random>

using namespace sf;
namespace {
struct Scene {
    Camera a,b;
    Features fa,fb;
    std::vector<Match> matches;
    Mat3 R;
    Vec3 t;
    double ratio;

    Scene(int seed,double contamination,double noise,double planar,bool rotationOnly,
          bool firstKnown,bool secondKnown,double ratio=0.73)
        :ratio(ratio) {
        a.width=b.width=1650;
        a.height=b.height=1200;
        a.prior=firstKnown; b.prior=secondKnown;
        a.focal=firstKnown?1650*ratio:1650;
        b.focal=secondKnown?1650*ratio:1650;
        R=expSO3({-0.085,0.19,0.066});
        t=rotationOnly?Vec3{}:Vec3{-1.65,-0.43,0.98};
        std::mt19937 rng(seed);
        std::uniform_real_distribution<double> rand(0,1);
        std::normal_distribution<double> gaussian;
        auto project=[&](Vec3 v){
            const auto x=824.5+1650*ratio*v.x/v.z+noise*gaussian(rng);
            const auto y=599.5+1650*ratio*v.y/v.z+noise*gaussian(rng);
            return Feature{float(x),float(y),2,0,{}};
        };
        auto inside=[](const Feature& p) {
            return p.x>0 && p.x<1649 && p.y>0 && p.y<1199;
        };
        for(int i=0;i<320;) {
            const double x=9*(rand(rng)-0.5), y=7*(rand(rng)-0.5);
            const Vec3 v{x,y,rand(rng)<planar?8+0.07*x+0.1*y:5+rand(rng)*9};
            Feature A=project(v), B=project(R*v+t);
            if(!inside(A)||!inside(B)) continue;
            fa.push_back(A);
            fb.push_back(B);
            ++i;
        }
        for(int i=0;i<int(fa.size());++i) {
            int k=rand(rng)<contamination ? int(rng()%fa.size()):i;
            matches.push_back({i,k,rand(rng)});
        }
        std::sort(matches.begin(),matches.end(),[](Match l,Match r){return l.score<r.score;});
    }
    Pair solvePair() const { return estimate(a,b,fa,fb,matches); }

    void check(double focalError) const {
        Pair p=solvePair();
        double error=0;
        Mat3 diff=p.R-R;
        for(auto& row:diff.a) for(double v:row) error+=v*v;
        int trueMatches=0;
        for(Match m:p.inliers) trueMatches+=m.a==m.b;
        const double ratioExpected=a.prior && b.prior ? 1:ratio;
        std::printf("true: %d / %zu, quality %.2f, focal scale %.4f, R error %.4g, t dot %.5f\n",
                    trueMatches,p.inliers.size(),p.quality,p.focalRatio,std::sqrt(error),dot(unit(t),p.t));
        std::fflush(stdout);
        assert(p.quality>0 && trueMatches>85);
        assert(double(trueMatches)>0.97*p.inliers.size());
        assert(std::abs(p.focalRatio-ratioExpected)<focalError);
        assert(std::sqrt(error)<0.04 && dot(unit(t),p.t)>0.993);
    }
};
}

int main() {
    Scene(1,0,0,0,false,false,false).check(0.001);
    Scene(5,0.36,0.35,0,false,false,false).check(0.05);
    Scene(3,0.25,0.25,0.25,false,true,false,1.3).check(0.05);
    Scene(7,0.2,0.3,0.8,false,true,true).check(0.0001);
    for(bool spin: {false,true}) {
        auto flat=Scene(12,0.24,0.24,spin?0:1,spin,false,false).solvePair();
        assert(flat.quality==0 && flat.inliers.size()>120);
    }
    Scene sparse(1,0,0,0,false,true,true);
    sparse.matches.resize(6);
    assert(sparse.solvePair().inliers.empty());
    sparse.matches.resize(40,Match{600,-1,0});
    assert(sparse.solvePair().inliers.empty());
    std::puts("Passed geometric two-view calibration, outlier filtering, dominant-plane and rotation guards.");
}
