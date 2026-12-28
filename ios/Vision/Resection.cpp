#include "Solver.hpp"
#include <random>

namespace sf {
namespace {
Mat3 basis(Vec3 a,Vec3 b){
    Vec3 u=unit(a),w=unit(cross(a,b)),v=cross(w,u);
    return {{{u.x,v.x,w.x},{u.y,v.y,w.y},{u.z,v.z,w.z}}};
}

// Three ray lengths must reproduce the three measured inter-point
// distances. Solve for positive length ratios with multiple initial
// guesses, testing all recovered poses against independent tracks.
template<class Callback> void three(const Camera& lens,const Correspondence& a,
                                     const Correspondence& b,const Correspondence& c,Callback accept){
    Vec3 A=unit(ray(lens,*a.ft)), B=unit(ray(lens,*b.ft)), C=unit(ray(lens,*c.ft));
    Vec3 ab=b.point-a.point,ac=c.point-a.point;
    double d=dot(ab,ab);
    if(d<1e-12||norm(cross(ab,ac))<0.025*d || norm(cross(B-A,C-A))<0.00015)return;
    const double m=dot(ac,ac)/d,n=dot(ac-ab,ac-ab)/d;
    const double p=dot(A,B),q=dot(A,C),r=dot(B,C);
    if(m>80||n>80||p>0.99999)return;
    Mat3 world=transpose(basis(ab,ac));
    double previous[12];int found=0;
    for(double x0:{1.0,0.65,1.55})for(double y0:{1.0,0.65,1.55}){
        double x=x0,y=y0;
        for(int step=0;step<18;step++){
            double h=1+x*x-2*p*x;
            double f=1+y*y-2*q*y-m*h,g=x*x+y*y-2*r*x*y-n*h;
            if(std::abs(f)+std::abs(g)<1e-10){
                bool duplicate=false;
                for(int i=0;i<found;i++)if(std::abs(previous[i]-x)<1e-6)duplicate=true;
                if(duplicate)break;
                previous[found++]=x;
                double length=std::sqrt(d/h);
                Camera pose=lens;
                pose.R=basis(B*x-A,C*y-A)*world;
                pose.t=A*length-pose.R*a.point;
                if(det(pose.R)>0.99)accept(pose);
                break;
            }
            double fx=-2*m*(x-p),fy=2*(y-q);
            double gx=2*(x-r*y-n*(x-p)),gy=2*(y-r*x);
            double determinant=fx*gy-fy*gx;
            if(std::abs(determinant)<1e-14)break;
            x-=(f*gy-g*fy)/determinant;
            y-=(g*fx-f*gx)/determinant;
            if(!(x>0.05&&y>0.05&&x<20&&y<20))break;
        }
    }
}

void polish(Camera& pose,const std::vector<Correspondence>& rows,bool freeFocal){
    const int n=freeFocal?7:6;
    double start=pose.focal;
    for(int iter=0;iter<12;iter++){
        double h[49]{},rhs[7]{};
        int used=0;
        double gate=iter<3?10:4;
        for(auto& row:rows){
            Vec3 q=pose.R*row.point+pose.t;
            Vec3 uv=project(pose,row.point);
            double dx=row.ft->x-uv.x,dy=row.ft->y-uv.y;
            double e2=dx*dx+dy*dy;
            if(e2>gate*gate||uv.z<=0)continue;
            double w=1/(1+e2/9);
            used++;
            double J[2][8]; Vec3 D[2];jacobian(pose,q,J,D);
            for(int i=0;i<n;i++){
                rhs[i]+=w*(dx*J[0][i]+dy*J[1][i]);
                for(int j=0;j<n;j++)
                    h[i*n+j]+=w*(J[0][i]*J[0][j]+J[1][i]*J[1][j]);
            }
        }
        if(used<6)return;
        if(freeFocal){h[48]+=100;rhs[6]-=100*std::log(pose.focal/start);}
        for(int k=0;k<n;k++)h[k*n+k]*=1.000001;
        if(!solve(h,rhs,n))break;
        if(freeFocal)pose.focal*=std::exp(std::clamp(rhs[6],-0.09,0.09));
        moveCamera(pose,rhs);
        if(std::abs(rhs[0])+std::abs(rhs[1])+std::abs(rhs[2])<1e-8)break;
    }
}
}
int resect(Camera& camera,const std::vector<Correspondence>& rows,int seed){
    int n=int(rows.size());
    if(n<9)return 0;
    std::mt19937 rng(seed);
    Camera best=camera;
    double score=0;
    int trials=650;
    for(int it=0;it<trials;it++){
        int i=int(rng()%n),j=int(rng()%n),k=int(rng()%n);
        if(i==j||j==k||i==k)continue;
        three(camera,rows[i],rows[j],rows[k],[&](Camera pose){
            double value=0;
            for(auto& row:rows){
                double e=error2(pose,row.point,*row.ft);
                if(e<36)value+=1-e/36;
            }
            if(value>score){
                score=value;best=pose;
                double p=value/n;
                int needed=int(std::min(650.,10/std::max(1e-6,p*p*p)));
                trials=std::min(trials,std::max(65,needed));
            }
        });
    }
    if(score<6)return 0;
    polish(best,rows,false);
    int inliers=0;
    bool cells[16]{};int occupied=0;
    for(auto& row:rows)if(error2(best,row.point,*row.ft)<10.24){
        inliers++;
        int slot=std::clamp(int(4*row.ft->x/camera.width),0,3)+
                 4*std::clamp(int(4*row.ft->y/camera.height),0,3);
        if(!cells[slot]){occupied++;cells[slot]=true;}
    }
    if(inliers<std::max(8,n/8)||occupied<3||!std::isfinite(best.t.x))return 0;
    camera=best;
    return inliers;
}
} // namespace sf
