#include "Solver.hpp"
#include <numeric>
#include <map>

namespace sf {
namespace {
struct Term { int index; Vec3 cross; };
struct Block {
    int track;
    int start;
    int end;
    Mat3 inverse;
    Vec3 rhs;
};

bool invert(const Mat3& a,Mat3& result){
    Vec3 x{a[0][0],a[0][1],a[0][2]};
    Vec3 y{a[1][0],a[1][1],a[1][2]};
    Vec3 z{a[2][0],a[2][1],a[2][2]};
    double d=dot(x,cross(y,z));
    if(!(d>1e-22))return false;
    Vec3 u=cross(y,z)/d,v=cross(z,x)/d,w=cross(x,y)/d;
    result={{{u.x,v.x,w.x},{u.y,v.y,w.y},{u.z,v.z,w.z}}};
    return true;
}

double loss(const Scene& scene,const Track& track,Vec3 p){
    double total=0;
    for(auto observation:track.obs){
        const auto& view=scene.views[observation.view];
        if(!observation.used)continue;
        double e=error2(view.camera,p,view.pixels[observation.feature]);
        total+=e<=4?e:4*(std::sqrt(e)-1);
    }
    return total;
}

// The eliminated system couples only cameras observing the same points.
// A dense solve is cheaper for small windows. For an entire long orbit,
// retain a compressed row representation for preconditioned CG iterations.
bool reduced(std::vector<double>& matrix,std::vector<double>& rhs,int n,const Control& control){
    if(n<=256)return solve(matrix.data(),rhs.data(),n);
    std::vector<std::vector<std::pair<int,double>>> rows(n);
    std::vector<double> diag(n),p(n),z(n),r(rhs),Ap(n);
    for(int i=0;i<n;i++){
        for(int j=0;j<n;j++){
            double x=matrix[i*n+j];
            if(x!=0)rows[i].emplace_back(j,x);
        }
        diag[i]=1/matrix[i*n+i]; z[i]=p[i]=diag[i]*r[i]; rhs[i]=0;
    }
    auto inner=[&](){return std::inner_product(r.begin(),r.end(),z.begin(),0.0);};
    double previous=inner(),start=previous;
    for(int step=0;step<140 && previous>start*1e-13;step++){
        control.check();
        for(int i=0;i<n;i++){
            double u=0;
            for(auto& col:rows[i])u+=col.second*p[col.first];
            Ap[i]=u;
        }
        double d=std::inner_product(p.begin(),p.end(),Ap.begin(),0.0);
        if(!(d>0))return false;
        double alpha=previous/d;
        for(int i=0;i<n;i++){
            rhs[i]+=alpha*p[i]; r[i]-=alpha*Ap[i]; z[i]=diag[i]*r[i];
        }
        double next=inner();
        for(int i=0;i<n;i++)p[i]=z[i]+next/previous*p[i];
        previous=next;
    }
    return true;
}
}

// Joint robust Levenberg-Marquardt refinement of poses, shared lens models
// and 3D feature positions. Eliminate each point's three unknowns before
// solving the camera step. A fixed reference pose removes rigid gauge freedom.
void adjust(Scene& scene,const std::vector<int>& local,int iterations,const Control& control){
    int n=0;
    std::vector<int> pose(scene.views.size(),-1),lens(pose);
    std::map<int,int> group;
    std::vector<int> owner;
    std::vector<int> ids;
    for(int i=0;i<int(scene.views.size());i++){
        auto& c=scene.views[i].camera;
        if(!c.active)continue;
        if(!local.empty() && std::find(local.begin(),local.end(),i)==local.end())continue;
        if(i!=scene.anchor){pose[i]=n; n+=6;}
        if(local.empty() && scene.count>=3){
            if(!group.count(c.group)){group[c.group]=n;n+=2;owner.push_back(i);}
            lens[i]=group[c.group];
        }
        for(int id:scene.views[i].tracks)if(scene.tracks[id].located)ids.push_back(id);
    }
    if(!n||ids.empty())return;
    std::sort(ids.begin(),ids.end());
    ids.erase(std::unique(ids.begin(),ids.end()),ids.end());
    // The active variables and observation mask stay fixed for this solve.
    // Reserve once. A growing vector can otherwise hold two large copies.
    size_t termCount=0;
    for(int id:ids)for(auto obs:scene.tracks[id].obs)if(obs.used){
        if(pose[obs.view]>=0)termCount+=6;
        if(lens[obs.view]>=0)termCount+=2;
    }
    std::vector<Term> terms;
    std::vector<Block> blocks;
    blocks.reserve(ids.size());terms.reserve(termCount);
    double lambda=0.0003;
    auto prior=[&](){
        double sum=0;
        for(int id:owner){
            const auto& v=scene.views[id]; auto& c=v.camera;
            const double x=std::log(c.focal/v.initialFocal);
            sum+=(c.prior?180:3)*x*x+80*c.k*c.k;
        }
        return sum;
    };
    for(int iteration=0;iteration<iterations;iteration++){
        control.check();
        double before=prior();
        std::vector<double> h(n*n),b(n);
        blocks.clear();terms.clear();
        for(int id:ids){
            auto& track=scene.tracks[id];
            Vec3 rhs{};
            Mat3 A{};
            int start=int(terms.size());
            for(auto obs:track.obs){
                auto& view=scene.views[obs.view];
                auto& c=view.camera;
                if(!obs.used)continue;
                const Pixel& ft=view.pixels[obs.feature];
                auto q=c.R*track.point+c.t;
                if(q.z<=1e-8)continue;
                auto p=project(c,track.point);
                double dx=ft.x-p.x,dy=ft.y-p.y;
                double w=2/std::sqrt(std::max(4.,dx*dx+dy*dy));
                Vec3 D[2];double J[2][8];jacobian(c,q,J,D);
                const Vec3 u=transpose(c.R)*D[0],v=transpose(c.R)*D[1];
                for(int r=0;r<3;r++)for(int s=0;s<3;s++)A[r][s]+=w*(u[r]*u[s]+v[r]*v[s]);
                rhs=rhs+(u*dx+v*dy)*w;
                int a=pose[obs.view],l=lens[obs.view];
                auto index=[a,l](int j){return j<6?a+j:l+j-6;};
                const int lo=a<0?6:0,hi=l<0?6:8;
                for(int i=lo;i<hi;i++){
                    int k=index(i);
                    b[k]+=w*(dx*J[0][i]+dy*J[1][i]);
                    for(int j=lo;j<hi;j++)
                        h[k*n+index(j)]+=w*(J[0][i]*J[0][j]+J[1][i]*J[1][j]);
                    terms.push_back({k,(u*J[0][i]+v*J[1][i])*w});
                }
            }
            for(int j=0;j<3;j++)A[j][j]+=lambda*(A[j][j]+1e-6);
            Mat3 inverse;
            if(!invert(A,inverse)){terms.resize(start);continue;}
            int end=int(terms.size());
            for(int i=start;i<end;i++){
                Vec3 z=inverse*terms[i].cross;
                int k=terms[i].index;
                b[k]-=dot(z,rhs);
                for(int j=start;j<end;j++)
                    h[k*n+terms[j].index]-=dot(z,terms[j].cross);
            }
            before+=loss(scene,track,track.point);
            blocks.push_back({id,start,end,inverse,rhs});
        }
        for(int i:owner){
            int k=lens[i];
            const auto& v=scene.views[i]; const auto& c=v.camera;
            double weight=c.prior?180:3;
            h[k*n+k]+=weight;
            b[k]-=weight*std::log(c.focal/v.initialFocal);
            h[(k+1)*n+k+1]+=80;
            b[k+1]-=80*c.k;
        }
        for(int j=0;j<n;j++)h[j*n+j]+=lambda*(h[j*n+j]+1);
        if(!reduced(h,b,n,control)){lambda*=10;continue;}
        std::vector<Camera> old;
        for(int i=0;i<int(scene.views.size());i++){
            auto& v=scene.views[i];
            auto& c=v.camera;
            old.push_back(c);
            if(pose[i]>=0)moveCamera(c,b.data()+pose[i]);
            if(lens[i]>=0){
                c.focal=std::clamp(c.focal*std::exp(b[lens[i]]),v.initialFocal*(c.prior?0.65:0.36),
                                   v.initialFocal*(c.prior?1.55:4.0));
                c.k=std::clamp(c.k+b[lens[i]+1],-0.18,0.2);
            }
        }
        double after=prior();
        std::vector<Vec3> updated;
        updated.reserve(blocks.size());
        for(const auto& block:blocks){
            auto& track=scene.tracks[block.track];
            Vec3 delta=block.rhs;
            for(int j=block.start;j<block.end;j++)delta=delta-terms[j].cross*b[terms[j].index];
            updated.push_back(track.point+block.inverse*delta);
            after+=loss(scene,track,updated.back());
        }
        if(after<before){
            for(size_t j=0;j<blocks.size();j++)scene.tracks[blocks[j].track].point=updated[j];
            if(before-after<1e-7*before)break;
            lambda=std::max(1e-9,lambda/4);
        }else{
            for(size_t j=0;j<old.size();j++)scene.views[j].camera=old[j];
            lambda*=8;
            if(lambda>1e4)break;
        }
    }
}
} // namespace sf
