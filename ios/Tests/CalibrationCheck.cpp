#include "Solver.hpp"
#include "include/SitefoldVision.h"
#include <cstdio>
#include <cstdlib>
#include <random>

// Exercise the production feature matcher, incremental camera solver and
// joint bundle adjustment without relying on a camera or image codec.
namespace {
using namespace sf;

void check(bool good, const char* message) {
    if (!good) {
        std::fprintf(stderr, "Calibration check failed: %s\n", message);
        std::exit(1);
    }
}

struct Landmark {
    Vec3 point;
    std::array<uint8_t,128> descriptor;
};

struct Shot {
    Vec3 center;
    Mat3 rotation;
    double focal, k;
    std::vector<int> landmarks;
};

void checkCalibration() {
    // Use raw engine samples for the same scene under libc++, libstdc++
    // and MSVC, including the missing observations and false matches.
    std::mt19937 rng(15493);
    auto noise=[&](){return double(rng())/2147483648.0-1;};
    std::vector<Landmark> world(560);
    for(auto& landmark:world) {
        landmark.point={4.6*noise(),3.4*noise(),3.5*noise()};
        for(auto& p:landmark.descriptor)p=uint8_t(8+rng()%68);
    }

    Scene scene;
    std::vector<Shot> truth;
    // Two heights and two lenses. File order does not describe the path.
    for(int id:{7,1,10,3,5,11,0,9,4,8,2,6}) {
        const double azimuth=id*0.5235987755982988;
        const double radius=13+0.8*std::sin(azimuth*3);
        const Vec3 origin={radius*std::sin(azimuth),id%2?5.5:0.4,radius*std::cos(azimuth)};
        const Vec3 forward=unit(-origin);
        const Vec3 right=unit(cross(forward,Vec3{0,1,0}));
        const Vec3 down=cross(forward,right);
        Mat3 R;
        for(int j=0;j<3;j++){R[0][j]=right[j];R[1][j]=down[j];R[2][j]=forward[j];}
        Camera c;
        c.width=1400;c.height=1050;
        c.group=id%2;
        c.prior=c.group==0;
        c.focal=c.prior?1360:1400;
        Shot shot{origin,R,c.prior?1340.:1100.,c.prior?-0.036:0.017,{}};
        Features features;
        const int offset=int(rng()%world.size());
        for(int j=0;j<int(world.size());j++) {
            // Different feature indices in every view.
            const int key=(j+offset)%int(world.size());
            if (rng()%5==0)continue;
            const auto& landmark=world[key];
            Vec3 v=R*(landmark.point-origin);
            const double x=v.x/v.z, y=v.y/v.z;
            // Independent projection, including first-order radial distortion.
            const double f=shot.focal*(1+shot.k*(x*x+y*y));
            double u=699.5+f*x+0.18*noise(), w=524.5+f*y+0.18*noise();
            if(u<5 || w<5 || u>1394 || w>1044)continue;
            if(rng()%20==0){u=699.5+680*noise();w=524.5+510*noise();}
            Feature ft{float(u),float(w),2,0,landmark.descriptor};
            for(auto& p:ft.descriptor)p=uint8_t(int(p)+int(rng()%7)-3);
            features.push_back(ft);
            shot.landmarks.push_back(key);
        }
        truth.push_back(std::move(shot));
        scene.views.push_back({c,std::move(features),c.focal,{},{}});
    }
    const int n=int(truth.size());
    bool complete[4]{};
    Control control{[](){return false;},[&](int stage,int done,int total) {
        check(stage>=1 && stage<=3 && done>0 && done<=total,"invalid progress");
        if(done==total)complete[stage]=true;
    }};
    check(mapScene(scene,control),"camera solution");
    for(auto& view:scene.views)check(view.features.capacity()==0 && !view.pixels.empty(),
                                     "descriptors retained during bundle adjustment");
    check(scene.count==n && scene.anchor>=0 && scene.anchor<n,"registered camera count");
    check(complete[1] && complete[2] && complete[3],"missing calibration stages");

    // Express the reference poses in the recovered anchor's frame and solve
    // only their common scale. This exposes drift, reflections and bad lenses.
    const auto& anchor=truth[scene.anchor];
    auto anchored=[&](Vec3 p){return anchor.rotation*(p-anchor.center);};
    double numerator=0,denominator=0,maxFocal=0,maxK=0,maxRotation=0;
    for(int i=0;i<n;++i) {
        const auto& c=scene.views[i].camera;
        const auto& ref=truth[i];
        check(c.active && std::abs(det(c.R)-1)<1e-5,"inactive or reflected pose");
        const auto actual=center(c);
        numerator+=dot(actual,anchored(ref.center));
        denominator+=dot(actual,actual);
        const Mat3 diff=c.R-ref.rotation*transpose(anchor.rotation);
        double square=0;
        for(auto& row:diff.a)for(double q:row)square+=q*q;
        maxRotation=std::max(maxRotation,std::sqrt(square));
        maxFocal=std::max(maxFocal,std::abs(c.focal/ref.focal-1));
        maxK=std::max(maxK,std::abs(c.k-ref.k));
    }
    check(denominator>0 && numerator>0,"invalid common scale");
    const double scale=numerator/denominator;
    double maxCenter=0;
    for(int i=0;i<n;++i)
        maxCenter=std::max(maxCenter,norm(center(scene.views[i].camera)*scale-anchored(truth[i].center)));
    int good=0,observations=0;
    double error=0;
    for(auto& t:scene.tracks)if(t.located) {
        int count=0,landmark=-1;
        for(auto o:t.obs)if(o.used) {
            const auto& v=scene.views[o.view];
            const int id=truth[o.view].landmarks[o.feature];
            check(landmark<0 || landmark==id,"mixed landmark identities");
            landmark=id;
            error+=error2(v.camera,t.point,v.pixels[o.feature]);
            ++observations;
            ++count;
        }
        if(count>=4 && norm(t.point*scale-anchored(world[landmark].point))<0.08)++good;
    }
    const double rms=std::sqrt(error/std::max(1,observations));
    std::printf("%d cameras, %d recovered landmarks, %d observations, RMS %.4f px, "
                "max focal error %.4g, k1 error %.4g, rotation %.4g, centre %.4g\n",
                n,good,observations,rms,maxFocal,maxK,maxRotation,maxCenter);
    check(maxFocal<0.02 && maxK<0.02,"shared lens refinement");
    check(maxRotation<0.02 && maxCenter<0.15,"camera pose accuracy");
    check(good>460 && observations>3000 && rms<0.5,"triangulation and reprojection");
}

void checkBridge() {
    void* job=sf_create();
    check(job!=nullptr,"create calibration job");
    std::vector<uint8_t> flat(104*96,128);
    check(!sf_append(job,flat.data(),96,96,95,0,0),"invalid row stride");
    for(int i=0;i<6;i++) {
        if(i==5)check(sf_estimate(job,nullptr,nullptr)==0,"minimum capture size");
        check(sf_append(job,flat.data(),96,96,104,0,0)==1,"append padded image");
    }
    int calls=0;
    auto stop=[](void* context,int stage,int done,int total)->int {
        if(stage==1 && done>0 && total==6)++*static_cast<int*>(context);
        return stage==1;
    };
    check(sf_estimate(job,stop,&calls)==-1 && calls==1,"progress cancellation status");
    double result[18]{};
    check(!sf_camera(job,0,result,18),"camera returned after cancellation");
    check(sf_estimate(job,nullptr,nullptr)==0,"uniform images must not reconstruct");
    check(!sf_camera(job,0,result,18),"camera returned after failed solve");
    sf_destroy(job);
}
} // namespace

int main() {
    checkBridge();
    checkCalibration();
    std::puts("Passed calibration, progress, cancellation and degenerate image checks.");
}
