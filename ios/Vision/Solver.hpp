#pragma once
#include "Math.hpp"
#include <functional>
#include <limits>
#include <utility>

namespace sf {
struct Observation { int view, feature; bool used=false; };
struct Track {
    std::vector<Observation> obs;
    Vec3 point{};
    bool located=false;
};
struct View {
    Camera camera;
    Features features;
    double initialFocal;
    std::vector<int> tracks;
    std::vector<Pixel> pixels;
};
struct Control {
    std::function<bool()> cancelled;
    std::function<void(int,int,int)> update;
    void check() const { if(cancelled()) throw Cancelled{}; }
    struct Cancelled {};
};
struct Scene {
    std::vector<View> views;
    std::vector<Track> tracks;
    int anchor=-1;
    int count=0;
};
struct Link { int a,b; Pair geometry; };

inline Vec3 center(const Camera& c){return -(transpose(c.R)*c.t);}
inline Vec3 project(const Camera& c,Vec3 p){
    Vec3 q=c.R*p+c.t;
    if(q.z<=1e-8)return {1e8,1e8,-1};
    double x=q.x/q.z,y=q.y/q.z;
    double f=c.focal*(1+c.k*(x*x+y*y));
    return {f*x+0.5*(c.width-1), f*y+0.5*(c.height-1), q.z};
}
inline double error2(const Camera& c,Vec3 p,const Pixel& ft){
    auto q=project(c,p);
    double x=q.x-ft.x,y=q.y-ft.y;
    return x*x+y*y;
}
inline void moveCamera(Camera& c,const double* d){
    Mat3 delta=expSO3({d[0],d[1],d[2]});
    c.R=delta*c.R;
    c.t=delta*c.t+Vec3{d[3],d[4],d[5]};
}
// Derivatives with respect to a left SE(3) increment, log(f), k and
// camera-space position. Distortion is applied before the pixel transform.
inline void jacobian(const Camera& c,Vec3 q,double (&J)[2][8],Vec3 (&D)[2]){
    double x=q.x/q.z,y=q.y/q.z,r=x*x+y*y,k=c.k;
    double f=c.focal,s=1+k*r,scale=f/q.z;
    double xy=scale*2*k*x*y,xx=scale*(s+2*k*x*x),yy=scale*(s+2*k*y*y);
    D[0]={xx,xy,-xx*x-xy*y}; D[1]={xy,yy,-xy*x-yy*y};
    for(int i=0;i<2;i++){
        Vec3 w=cross(q,D[i]);
        for(int j=0;j<3;j++){ J[i][j]=w[j]; J[i][j+3]=D[i][j]; }
        double u=i?y:x;
        J[i][6]=f*s*u; J[i][7]=f*r*u;
    }
}
struct Correspondence { Vec3 point; const Pixel* ft; };
int resect(Camera& camera, const std::vector<Correspondence>& data, int seed);
void adjust(Scene& scene,const std::vector<int>& local,int iterations,const Control& control);
bool mapScene(Scene& scene,const Control& control);
} // namespace sf
