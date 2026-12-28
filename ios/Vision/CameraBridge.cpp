#include "include/SitefoldVision.h"
#include "Solver.hpp"
#include <new>

namespace {
using namespace sf;
struct Job {
    Scene scene;
    Mat3 basis;
    bool solved=false;
};

bool readCamera(const Job& job,int index,double* output){
    auto& scene=job.scene;
    const auto& view=scene.views[index];
    auto& c=view.camera;
    if(!c.active)return false;
    std::vector<double> depths;
    const double r=std::hypot(c.width+1,c.height+1)*0.5/c.focal;
    if(!(c.focal>0 && 1+3*c.k*r*r>0.1 && c.k*r*r<1 && std::abs(det(c.R)-1)<1e-5))return false;
    double sum=0;
    for(int id:view.tracks){
        const auto& track=scene.tracks[id];
        for(auto obs:track.obs)if(obs.used && obs.view==index){
            sum+=error2(c,track.point,view.pixels[obs.feature]);
            depths.push_back((c.R*track.point+c.t).z);
        }
    }
    if(depths.size()<15)return false;
    std::sort(depths.begin(),depths.end());
    double error=std::sqrt(sum/depths.size());
    if(!(error<1.6))return false;
    size_t cut=depths.size()/100;
    double nearDepth=depths[cut]*0.79;
    double farDepth=depths[depths.size()-1-cut]*1.23;
    if(!(nearDepth>0 && farDepth>nearDepth && farDepth/nearDepth<100))return false;
    Mat3 rotation=c.R*transpose(job.basis);
    Vec3 origin=job.basis*center(c);
    for(int i=0;i<3;i++){
        for(int j=0;j<3;j++)output[i*3+j]=rotation[i][j];
        output[9+i]=origin[i];
    }
    output[12]=c.focal;output[13]=c.k;output[14]=nearDepth;output[15]=farDepth;
    output[16]=error;output[17]=double(depths.size());
    return true;
}
}

extern "C" {
void* sf_create(){return new(std::nothrow) Job;}
void sf_destroy(void* job){delete static_cast<Job*>(job);}

int sf_append(void* opaque,const uint8_t* pixels,int w,int h,int stride,int group,double focal){
    auto job=static_cast<Job*>(opaque);
    if(!job || job->solved || job->scene.views.size()>=400 || !pixels || w<32 || h<32 ||
       w>1600 || h>1600 || stride<w || stride>32768 || group<0 ||
       !std::isfinite(focal)||focal<0 || focal>20000)return 0;
    try{
        Camera camera;
        camera.width=w;camera.height=h;camera.group=group;
        camera.prior=focal>0;
        camera.focal=camera.prior?focal:std::max(w,h);
        auto features=detect(pixels,w,h,stride,2300);
        job->scene.views.push_back({camera,std::move(features),camera.focal,{},{}});
        return 1;
    } catch(...){return 0;}
}

int sf_estimate(void* opaque,SFProgress progress,void* context){
    auto job=static_cast<Job*>(opaque);
    if(!job||job->solved||job->scene.views.size()<6)return 0;
    try{
        Control control{
            [&]{return progress && progress(context,0,0,0);},
            [&](int stage,int done,int total){
                if(progress && progress(context,stage,done,total))throw Control::Cancelled{};
            }
        };
        auto& scene=job->scene;
        if(!mapScene(scene,control))return 0;
        control.check();
        // SfM has no gravity reference. Upright EXIF-oriented cameras
        // supply an initial vertical. The wall fitter refines pitch and roll.
        Vec3 up{};
        for(auto& view:scene.views)if(view.camera.active)
            up=up+transpose(view.camera.R)*Vec3{0,-1,0};
        if(norm(up)<0.2*scene.count)return 0;
        up=unit(up);
        Vec3 right=unit(cross(up,std::abs(up.z)<0.9?Vec3{0,0,1}:Vec3{1,0,0}));
        Vec3 back=cross(right,up);
        for(int j=0;j<3;j++){
            job->basis[0][j]=right[j];job->basis[1][j]=up[j];job->basis[2][j]=back[j];
        }
        job->solved=true;
        return 1;
    } catch(const Control::Cancelled&){return -1;}
      catch(...){return -2;}
}

int sf_camera(void* opaque,int index,double* output,int capacity){
    auto job=static_cast<Job*>(opaque);
    if(!job||!job->solved||!output||capacity<18||index<0||index>=int(job->scene.views.size()))return 0;
    try{return readCamera(*job,index,output)?1:0;}catch(...){return 0;}
}
}
