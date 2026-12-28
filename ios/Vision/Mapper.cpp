#include "Solver.hpp"
#include <numeric>
#include <set>

namespace sf {
namespace {
using Indices=std::vector<int>;

// Rank potential neighbours with a short, spatially diverse descriptor
// prefix. Keep sequential overlap for long walks, but never assume a
// filename determines a camera's location, rotation or baseline.
std::vector<Link> connections(Scene& s,const Control& control){
    int n=int(s.views.size());
    std::vector<Features> prefix(n);
    std::vector<Indices> support(n,Indices(n));
    for(int i=0;i<n;i++){
        auto& features=s.views[i].features;
        size_t k=std::min(features.size(),size_t(n<=64?360:n<=150?220:128));
        prefix[i].assign(features.begin(),features.begin()+k);
        for(int j=0;j<i;j++){
            control.check();
            auto coarse=match(prefix[i],prefix[j]);
            int score=0;
            for(auto& m:coarse)score+=(m.score<0.7?4:1);
            support[i][j]=support[j][i]=score;
        }
        control.update(1,i+1,n);
    }
    std::set<std::pair<int,int>> pairs;
    Indices order(n);
    for(int i=0;i<n;i++){
        std::iota(order.begin(),order.end(),0);
        std::stable_sort(order.begin(),order.end(),[&](int a,int b){return support[i][a]>support[i][b];});
        for(int j=0;j<n;j++){
            int b=order[j];
            if(b==i)continue;
            if((j<7 && support[i][b]>=6) || std::abs(i-b)<=2 || n<=10)
                pairs.insert(std::minmax(i,b));
        }
    }
    std::vector<Link> links;
    int number=0;
    for(auto [i,j]:pairs){
        control.check();
        const View& a=s.views[i]; const View& b=s.views[j];
        auto matches=match(a.features,b.features);
        if(matches.size()>=17){
            auto pair=estimate(a.camera,b.camera,a.features,b.features,matches);
            if(pair.inliers.size()>=15 && pair.inliers.size()*4>=matches.size())
                links.push_back({i,j,std::move(pair)});
        }
        control.update(2,++number,int(pairs.size()));
    }
    std::stable_sort(links.begin(),links.end(),[](auto& a,auto& b){
        return a.geometry.inliers.size()>b.geometry.inliers.size();
    });
    return links;
}

// A track may contain only one observation per image. Merge high-support
// image pairs first. Cap very long tracks to bound the Schur complement.
void connectTracks(Scene& s,const std::vector<Link>& links){
    std::vector<Indices> ids;
    for(auto& v:s.views)ids.emplace_back(v.features.size(),-1);
    for(auto& link:links)for(auto& m:link.geometry.inliers){
        int& i=ids[link.a][m.a];int& j=ids[link.b][m.b];
        if(i==j && i>=0)continue;
        if(i<0&&j<0){
            i=j=int(s.tracks.size());
            s.tracks.push_back({{{link.a,m.a},{link.b,m.b}}});
        }else if(i<0||j<0){
            auto obs=i<0?Observation{link.a,m.a}:Observation{link.b,m.b};
            auto& target=s.tracks[std::max(i,j)].obs;
            if(target.size()>=24 || std::any_of(target.begin(),target.end(),
                [&](Observation o){return o.view==obs.view;}))continue;
            target.push_back(obs);
            if(i<0)i=j;else j=i;
        }else{
            int from=i,to=j;
            if(s.tracks[from].obs.size()>s.tracks[to].obs.size())std::swap(from,to);
            auto& src=s.tracks[from].obs;
            auto& dst=s.tracks[to].obs;
            if(src.size()+dst.size()>24)continue;
            bool conflict=false;
            for(auto x:src)for(auto y:dst)if(x.view==y.view)conflict=true;
            if(conflict)continue;
            for(auto x:src){ids[x.view][x.feature]=to;dst.push_back(x);}
            src.clear();
        }
    }
    for(int k=0;k<int(s.tracks.size());k++)
        for(auto obs:s.tracks[k].obs)s.views[obs.view].tracks.push_back(k);
}

const Pixel& feature(const Scene& scene,Observation o){
    return scene.views[o.view].pixels[o.feature];
}
int testPoint(const Scene& scene,Track& track,double maxError){
    int count=0;
    for(auto& o:track.obs){
        auto& c=scene.views[o.view].camera;
        o.used=c.active && error2(c,track.point,feature(scene,o))<maxError*maxError;
        if(o.used)count++;
    }
    if(count<2)for(auto& o:track.obs)o.used=false;
    track.located=count>=2;
    return count;
}

void locate(Scene& s,Track& track,double gate){
    if(track.located && testPoint(s,track,gate)>=2)return;
    Vec3 point; double best=1;
    for(size_t i=0;i<track.obs.size();i++){
        auto x=track.obs[i];
        const Camera& a=s.views[x.view].camera;
        if(!a.active)continue;
        Vec3 u=ray(a,feature(s,x));
        for(size_t j=0;j<i;j++){
            auto y=track.obs[j]; const Camera& b=s.views[y.view].camera;
            if(!b.active)continue;
            Mat3 r=b.R*transpose(a.R);
            Vec3 v=ray(b,feature(s,y));
            double angle=norm(cross(unit(r*u),unit(v)));
            if(angle<0.018)continue;
            Vec3 p;
            if(!triangulate(u,v,r,b.t-r*a.t,p))continue;
            p=transpose(a.R)*(p-a.t);
            int support=0; double loss=0;
            for(auto o:track.obs){
                auto& c=s.views[o.view].camera;
                if(!c.active)continue;
                double e=error2(c,p,feature(s,o));
                if(e<gate*gate){support++;loss+=e;}
            }
            double score=support+0.25*angle-0.1*loss/(1+support*gate*gate);
            if(support>=2 && score>best){best=score;point=p;}
        }
    }
    if(best>1){track.point=point;testPoint(s,track,gate);}
}

std::vector<Correspondence> visible(const Scene& s,int view){
    std::vector<Correspondence> out;
    for(int k:s.views[view].tracks){
        const auto& t=s.tracks[k];
        if(!t.located)continue;
        for(auto& o:t.obs)if(o.view==view)out.push_back({t.point,&feature(s,o)});
    }
    return out;
}

void propagateLenses(Scene& scene){
    for(auto& v:scene.views)if(!v.camera.active){
        for(auto& u:scene.views)if(u.camera.active && u.camera.group==v.camera.group){
            v.camera.focal=u.camera.focal*v.initialFocal/u.initialFocal;
            v.camera.k=u.camera.k;
            break;
        }
    }
}

Indices window(const Scene& scene,int current){
    Indices counts(scene.views.size()),rank;
    for(int k:scene.views[current].tracks)
        for(auto& obs:scene.tracks[k].obs)if(obs.used)counts[obs.view]++;
    for(int i=0;i<int(counts.size());i++)if(counts[i])rank.push_back(i);
    std::stable_sort(rank.begin(),rank.end(),[&](int a,int b){return counts[a]>counts[b];});
    if(rank.size()>7)rank.resize(7);
    return rank;
}

void grow(Scene& scene,const Link& seed,const Control& ctl){
    for(auto& t:scene.tracks){t.located=false;for(auto& o:t.obs)o.used=false;}
    for(auto& view:scene.views){
        auto& c=view.camera;c.active=false;c.k=0;
        c.focal=view.initialFocal*(c.prior?1:seed.geometry.focalRatio);
    }
    scene.anchor=seed.a;
    auto& a=scene.views[seed.a].camera; auto& b=scene.views[seed.b].camera;
    a.active=b.active=true; scene.count=2;
    a.R=identity();a.t={};
    b.R=seed.geometry.R;b.t=seed.geometry.t;
    for(int k:scene.views[seed.a].tracks)locate(scene,scene.tracks[k],3.2);
    adjust(scene,{},5,ctl);
    const int size=int(scene.views.size());
    while(scene.count<size){
        ctl.check();
        propagateLenses(scene);
        std::vector<std::pair<int,int>> ranking;
        for(int i=0;i<size;i++)if(!scene.views[i].camera.active){
            int count=0;
            for(int k:scene.views[i].tracks)count+=scene.tracks[k].located;
            if(count>=9)ranking.emplace_back(-count,i);
        }
        std::sort(ranking.begin(),ranking.end());
        int added=-1;
        for(auto [negCount,i]:ranking){
            auto data=visible(scene,i);
            auto& camera=scene.views[i].camera;
            Camera best=camera;
            int votes=resect(best,data,i+scene.count*57);
            bool same=false;
            for(auto& view:scene.views)if(view.camera.active && view.camera.group==camera.group)same=true;
            if(!same&&!camera.prior){
                for(double scale:{0.68,0.83,1.18,1.45}){
                    Camera trial=camera;trial.focal*=scale;
                    int count=resect(trial,data,i+13);
                    if(count>votes){votes=count;best=trial;}
                }
            }
            if(!votes)continue;
            camera=best;camera.active=true;
            added=i;scene.count++;
            break;
        }
        if(added<0)break;
        for(int k:scene.views[added].tracks)locate(scene,scene.tracks[k],4);
        const bool global=scene.count<=6||scene.count%12==0;
        auto local=global?Indices{}:window(scene,added);
        adjust(scene,local,global?8:4,ctl);
        for(int k:scene.views[added].tracks)locate(scene,scene.tracks[k],3);
        ctl.update(3,scene.count,size);
    }
    if(scene.count<6)return;
    for(auto& t:scene.tracks)if(!t.obs.empty())locate(scene,t,3.8);
    adjust(scene,{},12,ctl);
    for(auto& t:scene.tracks)if(t.located)testPoint(scene,t,2.4);
    adjust(scene,{},7,ctl);
    for(auto& t:scene.tracks)if(t.located)testPoint(scene,t,2.4);
}

// A near-level orbit can trade a long focal length for excessive barrel
// distortion and still register every image. Reject solutions that hit the
// lens limits of adjust(). Rank the rest by supported camera count, with
// each view discounted by its mean squared error relative to the final gate.
double fitScore(const Scene& scene){
    if(scene.count<6)return 0;
    std::vector<int> counts(scene.views.size());
    std::vector<double> errors(scene.views.size());
    for(auto& track:scene.tracks)if(track.located){
        for(auto o:track.obs)if(o.used){
            const auto& v=scene.views[o.view];
            errors[o.view]+=error2(v.camera,track.point,v.pixels[o.feature]);
            counts[o.view]++;
        }
    }
    double score=0;
    int supported=0;
    for(int i=0;i<int(scene.views.size());i++){
        const auto& v=scene.views[i];
        const auto& c=v.camera;
        if(!c.active)continue;
        const double ratio=c.focal/v.initialFocal;
        const double lower=c.prior?0.65:0.36, upper=c.prior?1.55:4.0;
        if(!(ratio>lower+1e-6 && ratio<upper-1e-6 && c.k>-0.179999 && c.k<0.199999))return 0;
        // Use the same support and error requirements as the camera export.
        if(counts[i]<15)continue;
        const double mse=errors[i]/counts[i];
        if(mse>=1.6*1.6)continue;
        score+=1-mse/(2.4*2.4);
        supported++;
    }
    return supported>=6?score:0;
}

// Re-estimate a well-supported pair using the nominal lens as a starting
// point. Fix it only in the pair solver. Bundle adjustment is still free
// to recover both focal length and distortion from the wider camera set.
Link nominalSeed(const Scene& s,const std::vector<Link>& links){
    const Link* chosen=nullptr;
    double best=0;
    for(const auto& l:links){
        if(s.views[l.a].camera.prior && s.views[l.b].camera.prior)continue;
        const double rank=l.geometry.quality/(1+20*std::abs(std::log(l.geometry.focalRatio)));
        if(rank>best){best=rank;chosen=&l;}
    }
    if(!chosen)return {};
    const auto& a=s.views[chosen->a]; const auto& b=s.views[chosen->b];
    Camera ca=a.camera,cb=b.camera;
    ca.focal=a.initialFocal;cb.focal=b.initialFocal;
    ca.k=cb.k=0;ca.prior=cb.prior=true;
    auto pair=estimate(ca,cb,a.features,b.features,chosen->geometry.inliers);
    return {chosen->a,chosen->b,std::move(pair)};
}
}

bool mapScene(Scene& s,const Control& control){
    auto links=connections(s,control);
    if(links.empty())return false;
    connectTracks(s,links);
    std::vector<double> ratios;
    for(auto& l:links)if(l.geometry.quality>0 && l.geometry.inliers.size()>40)ratios.push_back(l.geometry.focalRatio);
    std::sort(ratios.begin(),ratios.end());
    const double median=ratios.empty()?1:ratios[ratios.size()/2];
    auto rank=[&](const Link& l){
        const double change=std::abs(std::log(l.geometry.focalRatio/median));
        return l.geometry.quality/(1+20*change);
    };
    std::stable_sort(links.begin(),links.end(),[&](auto& a,auto& b){return rank(a)>rank(b);});
    const auto other=nominalSeed(s,links);
    // Triangulation and bundle adjustment use only the two coordinates.
    // Release descriptors and pair matches before allocating solver buffers.
    for(auto& view:s.views){
        view.pixels.assign(view.features.begin(),view.features.end());
        Features{}.swap(view.features);
    }
    if(links.size()>3)links.resize(3);
    for(auto& link:links)std::vector<Match>{}.swap(link.geometry.inliers);
    double best=0;
    int bestCount=0,bestAnchor=-1;
    std::vector<Camera> bestCameras;
    std::vector<Track> bestTracks;
    auto attempt=[&](const Link& seed){
        control.check();
        grow(s,seed,control);
        const double score=fitScore(s);
        if(score>=0.9*s.views.size())return true;
        if(score>best){
            best=score;bestCount=s.count;bestAnchor=s.anchor;
            bestCameras.clear();
            for(auto& v:s.views)bestCameras.push_back(v.camera);
            bestTracks=s.tracks;
        }
        return false;
    };
    for(int i=0;i<std::min(3,int(links.size()));i++){
        const auto& seed=links[i];
        if(!(seed.geometry.quality>0))break;
        if(attempt(seed))return true;
        if(i==0 && other.geometry.quality>0 && attempt(other))return true;
    }
    if(bestCount<6)return false;
    s.count=bestCount;s.anchor=bestAnchor;s.tracks=std::move(bestTracks);
    for(int i=0;i<int(s.views.size());i++)s.views[i].camera=bestCameras[i];
    return true;
}
} // namespace sf
