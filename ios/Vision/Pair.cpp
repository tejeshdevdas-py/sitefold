#include "Math.hpp"
#include <algorithm>
#include <cmath>
#include <numeric>
#include <random>

// Robust two-view calibration for unposed building photos. Work in centred,
// undistorted pixels until the focal scale is known. Fit the facade plane
// independently so a hundred perfect window matches cannot by themselves
// establish a trustworthy depth baseline.
namespace sf {
namespace {

struct Observation {
    Match match;
    Vec3 x, y;  // image-centred pixels (homogeneous)
    Vec3 u, v;  // conditioned for linear fitting
};
using Data = std::vector<Observation>;
using IDs = std::vector<int>;

Mat3 outer(Vec3 a, Vec3 b) {
    Mat3 A;
    for (int i=0; i<3; ++i) for (int j=0; j<3; ++j) A[i][j] = a[i]*b[j];
    return A;
}

bool inverse3(const Mat3& A, Mat3& B) {
    const double d=det(A);
    if (!std::isfinite(d) || std::abs(d)<1e-20) return false;
    for (int i=0; i<3; ++i) for (int j=0; j<3; ++j) {
        const int r=(i+1)%3, s=(i+2)%3, k=(j+1)%3, l=(j+2)%3;
        B[j][i]=(A[r][k]*A[s][l]-A[r][l]*A[s][k])/d;
    }
    return true;
}

Mat3 normalizeImage(Data& data, bool second) {
    Vec3 mean;
    for (const auto& p:data) mean=mean+(second?p.y:p.x);
    mean=mean/double(data.size());
    double sum=0;
    for (auto& p:data) sum+=norm((second?p.y:p.x)-mean);
    const double s=std::sqrt(2.)*data.size()/std::max(sum,1.);
    Mat3 T=identity();
    T[0][0]=T[1][1]=s;
    T[0][2]=-s*mean.x;
    T[1][2]=-s*mean.y;
    for (auto& p:data) {
        if (second) p.v=T*p.y;
        else p.u=T*p.x;
    }
    return T;
}

// Complete pivoting keeps the seven-point and homography minimal solvers
// stable even for nearly vertical or horizontal building edges.
template<int N>
bool nullspace(double (&A)[N][9], Mat3* basis) {
    int col[9]={0,1,2,3,4,5,6,7,8};
    for (int i=0; i<N; ++i) {
        int row=i, pivot=i;
        for (int r=i; r<N; ++r) for (int c=i; c<9; ++c)
            if (std::abs(A[r][c])>std::abs(A[row][pivot])) { row=r; pivot=c; }
        if (std::abs(A[row][pivot])<1e-8) return false;
        if (row!=i) for (int j=i;j<9;++j) std::swap(A[row][j],A[i][j]);
        if (pivot!=i) {
            for (int r=0;r<N;++r) std::swap(A[r][pivot],A[r][i]);
            std::swap(col[pivot],col[i]);
        }
        const double inv=1/A[i][i];
        for (int j=i+1; j<9; ++j) A[i][j]*=inv;
        for (int r=0; r<N; ++r) if (r!=i)
            for (int j=i+1; j<9; ++j) A[r][j]-=A[r][i]*A[i][j];
    }
    for (int j=N; j<9; ++j) {
        Mat3& m=basis[j-N];
        m[col[j]/3][col[j]%3]=1;
        for (int i=0; i<N; ++i) m[col[i]/3][col[i]%3]=-A[i][j];
    }
    return true;
}

void fRow(const Observation& p, double* out) {
    for (int i=0;i<3;++i) for (int j=0;j<3;++j) out[3*i+j]=p.v[i]*p.u[j];
}

void hRows(const Observation& p, double* first, double* second) {
    for (int j=0;j<3;++j) {
        first[j]=second[3+j]=p.u[j];
        first[6+j]=-p.v.x*p.u[j];
        second[6+j]=-p.v.y*p.u[j];
    }
}

// Solve det(A + x B) = 0. Put the better conditioned endpoint on the
// cubic term. A common null direction means this sample is degenerate.
template<typename Accept>
void sevenPoint(const Data& data, const int* ids, Accept accept) {
    double M[7][9];
    for (int i=0;i<7;++i) fRow(data[ids[i]],M[i]);
    Mat3 basis[2];
    if (!nullspace(M,basis)) return;
    Mat3 A=basis[0], B=basis[1];
    if (std::abs(det(A))>std::abs(det(B))) std::swap(A,B);
    if (std::abs(det(B))<1e-12) {
        B=B+A;
        if (std::abs(det(B))<1e-12) B=A*2-B;
    }
    const double a=det(B), d=det(A);
    if (std::abs(a)<1e-12) return;
    const double plus=det(A+B), minus=det(A-B);
    const double b=((plus+minus)*0.5-d)/a, c=((plus-minus)*0.5-a)/a;
    const double p=c-b*b/3, q=2*b*b*b/27-b*c/3+d/a;
    const double disc=q*q/4+p*p*p/27;
    if (disc>=0) {
        const double t=-q/2-std::copysign(std::sqrt(disc),q);
        const double x=std::cbrt(t);
        const double y=std::abs(x)<1e-15 ? 0 : -p/(3*x);
        accept(A+B*(x+y-b/3));
    } else {
        const double r=std::sqrt(-p/3);
        const double phase=std::acos(std::clamp(-q/(2*r*r*r),-1.,1.))/3;
        for (int i=0;i<3;++i)
            accept(A+B*(2*r*std::cos(phase+i*2.09439510239319549)-b/3));
    }
}

double xy2(Vec3 p) { return p.x*p.x+p.y*p.y; }
double transfer(Vec3 v, Vec3 target) {
    if (std::abs(v.z)<1e-12) return 1e30;
    return xy2(v/v.z-target);
}

struct Model {
    bool plane=false;
    Mat3 m, mt;
    double threshold2=0, score=0;
    int count=0;

    double error(const Observation& p) const {
        const Vec3 a=m*p.x, b=mt*p.y;
        if (plane) return 0.5*(transfer(a,p.y)+transfer(b,p.x));
        const double d=dot(p.y,a), den=xy2(a)+xy2(b);
        return den>1e-28 ? d*d/den : 1e30;
    }

    IDs support(const Data& data) const {
        IDs ids;
        for (int i=0;i<int(data.size());++i) if (error(data[i])<threshold2) ids.push_back(i);
        return ids;
    }

    bool consider(const Data& data, Mat3 matrix) {
        Model candidate;
        candidate.plane=plane;
        candidate.threshold2=threshold2;
        candidate.m=matrix;
        if (plane) {
            if (!inverse3(matrix,candidate.mt)) return false;
        } else candidate.mt=transpose(matrix);
        for (int i=0; i<int(data.size()); ++i) {
            const double e=candidate.error(data[i]);
            if (e<threshold2) {
                candidate.score+=1-e/threshold2;
                ++candidate.count;
            }
            if ((i&31)==31 && candidate.score+data.size()-i-1<score) return false;
        }
        if (candidate.score<=score) return false;
        *this=candidate;
        return true;
    }
};

Vec3 column(const double (&v)[3][3],int i) { return {v[0][i],v[1][i],v[2][i]}; }
std::array<Vec3,3> rightAxes(const Mat3& m) {
    auto g=transpose(m)*m;
    double v[3][3];
    eigen(g.a,v);
    int order[3]={0,1,2};
    std::sort(order,order+3,[&](int a,int b){return g[a][a]>g[b][b];});
    return {column(v,order[0]),column(v,order[1]),column(v,order[2])};
}

struct Conditioning {
    Mat3 left,right,undoRight;

    explicit Conditioning(Data& data):left(normalizeImage(data,false)),right(normalizeImage(data,true)) {
        inverse3(right,undoRight);
    }
    Mat3 undo(Mat3 m,bool plane) const { return (plane?undoRight:transpose(right))*m*left; }

    void refine(const Data& data,Model& best) const {
        if (best.count<(best.plane ? 5 : 8)) return;
        for(int iter=0;iter<5;++iter) {
            double G[9][9]{}, V[9][9];
            const auto add=[&](const double* row,double weight) {
                for (int i=0;i<9;++i) for(int j=0;j<=i;++j) G[i][j]+=weight*row[i]*row[j];
            };
            for(const auto& p:data) {
                const double r=best.error(p)/best.threshold2;
                if (!(r<1)) continue;
                double first[9]{}, second[9]{};
                const double w=1/(1+2*r);
                if (best.plane) {
                    hRows(p,first,second);
                    add(first,w);
                    add(second,w);
                } else {
                    fRow(p,first);
                    const double den=xy2(best.m*p.x)+xy2(best.mt*p.y);
                    add(first,w/std::max(den,1e-24));
                }
            }
            for(int i=0;i<9;++i) for(int j=0;j<i;++j) G[j][i]=G[i][j];
            eigen(G,V);
            int k=0;
            for(int i=1;i<9;++i) if (G[i][i]<G[k][k]) k=i;
            Mat3 m;
            for(int i=0;i<9;++i) m[i/3][i%3]=V[i][k];
            if (!best.plane) {
                const Vec3 null=rightAxes(m)[2];
                m=m-outer(m*null,null);
            }
            if (!best.consider(data,undo(m,best.plane))) break;
        }
    }
};

// Mix uniform trials with expanding high-confidence prefixes. The uniform
// trials matter when repeated brickwork outranks true corner matches.
void search(const Data& data, const Conditioning& T, Model& model, std::mt19937& random) {
    const int n=int(data.size()), size=model.plane?4:7;
    int trials=model.plane?300:1152;
    for(int i=0;i<trials;++i) {
        int ids[7];
        int pool=(i%3==2 ? n : std::min(n,12+i*n/220));
        for (int j=0;j<size;++j) {
            do { ids[j]=int(random()%pool); }
            while (std::find(ids,ids+j,ids[j])!=ids+j);
        }
        const double before=model.score;
        if(model.plane) {
            Mat3 H;
            double m[8][9]{};
            for(int j=0;j<4;++j) hRows(data[ids[j]],m[2*j],m[2*j+1]);
            if (nullspace(m,&H)) model.consider(data,T.undo(H,true));
        } else {
            sevenPoint(data,ids,[&](Mat3 f){model.consider(data,T.undo(f,false));});
        }
        if(model.score>before && model.count>=10) {
            T.refine(data,model);
            const double hit=std::pow(std::min(0.995,double(model.count)/n),size);
            const double bound=std::log(0.002)/std::log1p(-hit);
            if (bound<trials) trials=std::max(48,int(std::ceil(bound)));
        }
    }
}

// A large supporting plane makes many arbitrary F matrices score equally
// well. Two genuine off-plane points define the missing epipole.
void planeParallax(const Data& data,const Conditioning& T,const Model& H,Model& F,
                   std::mt19937& random) {
    if (H.count<12 || 3*H.count<F.count) return;
    std::vector<Vec3> lines;
    for(const auto& p:data)
        if(H.error(p)>H.threshold2) lines.push_back(cross(H.m*p.x,p.y));
    if(lines.size()<4) return;
    for(int i=0;i<120;++i) {
        const int n=int(lines.size());
        const int pool=i%3==0?n:std::min(n,6+i*n/80);
        const Vec3 e=unit(cross(lines[random()%pool],lines[random()%pool]));
        if(F.consider(data,skew(e)*H.m)) T.refine(data,F);
    }
}

struct Calibration {
    const Camera& a;
    const Camera& b;
    double f1(double scale) const { return a.focal*(a.prior?1:scale); }
    double f2(double scale) const { return b.focal*(b.prior?1:scale); }
    Mat3 essential(Mat3 F,double scale) const {
        for(int i=0;i<3;++i) for(int j=0;j<3;++j) {
            if(i<2) F[i][j]*=f2(scale);
            if(j<2) F[i][j]*=f1(scale);
        }
        return F;
    }

    // The two nonzero singular values of a calibrated E must agree. Their
    // normalised squared difference is available without a second SVD.
    double defect(Mat3 F, double logScale) const {
        Mat3 E=essential(F,std::exp(logScale));
        const Mat3 S=transpose(E)*E;
        const double trace=S[0][0]+S[1][1]+S[2][2];
        if(!(trace>0)) return 1;
        double n=0;
        for(auto& row:S.a) for(double v:row) n+=v*v;
        return std::max(0.,2*n/(trace*trace)-1);
    }

    double initial(Mat3 F) const {
        if(a.prior && b.prior) return 1;
        // A log grid avoids assuming the focal objective has only one
        // valley. Prefer the nominal field of view on critical motions.
        const auto cost=[&](double l){return defect(F,l)+1e-5*l*l;};
        double x=0, value=cost(0);
        for(int i=-24; i<=22; ++i) {
            const double l=i*0.05, c=cost(l);
            if (c<value) {x=l;value=c;}
        }
        double lo=x-0.05,hi=x+0.05;
        for(int i=0;i<27;++i) {
            const double l=(2*lo+hi)/3, h=(lo+2*hi)/3;
            if(cost(l)<cost(h)) hi=h;
            else lo=l;
        }
        return std::exp(0.5*(lo+hi));
    }
};

struct Pose {
    Mat3 R;
    Vec3 t;
    double scale=1;
};

Vec3 bearing(Vec3 x,double f) {return {x.x/f,x.y/f,1};}

Pose decompose(const Calibration& cal, const Data& data, const IDs& ids, Mat3 F, double s) {
    const Mat3 E=cal.essential(F,s);
    const auto v=rightAxes(E);
    const Vec3 u0=unit(E*v[0]), u1=unit(E*v[1]);
    const Vec3 u2=unit(cross(u0,u1)),v2=cross(v[0],v[1]);
    const Mat3 base=outer(u2,v2), twist=outer(u1,v[0])-outer(u0,v[1]);
    int best=0;
    Pose result;
    for(Mat3 R:{base+twist,base-twist}) for(Vec3 t:{u2,-u2}) {
        if(std::abs(det(R)-1)>1e-4) continue;
        int count=0;
        for(int id:ids) {
            const auto& p=data[id];
            Vec3 X;
            if(triangulate(bearing(p.x,cal.f1(s)),bearing(p.y,cal.f2(s)),R,t,X)) ++count;
        }
        if(count>best) {best=count; result={R,t,s};}
    }
    return result;
}

// Five relative pose degrees of freedom plus a shared log-focal update
// for views without EXIF. The baseline has unit length to fix scale.
void optimize(Pose& pose,const Calibration& cal,const Data& data,const IDs& ids,double sigma) {
    const bool estimateFocal=!cal.a.prior || !cal.b.prior;
    const int n=estimateFocal?6:5;
    double damping=1e-4;
    for(int iter=0;iter<24;++iter) {
        const Vec3 p=unit(cross(pose.t,std::abs(pose.t.x)<0.8?Vec3{1,0,0}:Vec3{0,1,0}));
        const Vec3 q=cross(pose.t,p);
        const double width=sigma*(iter<4?4:1.2);
        double H[36]{}, g[6]{};
        auto cost=[&](const Pose& model,bool linearize) {
            const double f=cal.f1(model.scale),h=cal.f2(model.scale);
            const Mat3 Rt=transpose(model.R);
            double objective=0;
            for(int i:ids) {
                const auto& pair=data[i];
                const Vec3 x=bearing(pair.x,f), y=bearing(pair.y,h);
                const Vec3 r=model.R*x, d=cross(y,model.t);
                const Vec3 a=Rt*d, b=cross(model.t,r);
                const double den=xy2(a)/(f*f)+xy2(b)/(h*h);
                if(den<1e-20) { objective+=1000; continue; }
                const double e=dot(y,b), z=e*e/(den*width*width);
                objective+=width*width*std::log1p(z);
                if(!linearize) continue;
                const Vec3 dr=cross(r,d), dt=cross(r,y);
                double dl=0;
                if(!cal.a.prior) dl-=x.x*a.x+x.y*a.y;
                if(!cal.b.prior) dl-=y.x*b.x+y.y*b.y;
                const double J[6]={dr.x,dr.y,dr.z,dot(dt,p),dot(dt,q),dl};
                const double w=1/(den*(1+z));
                for(int j=0;j<n;++j) {
                    const double v=w*J[j];
                    g[j]-=v*e;
                    for(int k=0;k<n;++k) H[j*n+k]+=v*J[k];
                }
            }
            if(estimateFocal) {
                const double l=std::log(model.scale), prior=sigma*sigma;
                objective+=prior*l*l;
                if(linearize) { H[35]+=prior; g[5]-=prior*l; }
            }
            return objective;
        };
        const double old=cost(pose,true);
        for(int j=0;j<n;++j) H[j*n+j]+=damping*(1+H[j*n+j]);
        if(!solve(H,g,n)) break;
        Pose next{expSO3({g[0],g[1],g[2]})*pose.R,unit(pose.t+p*g[3]+q*g[4]),pose.scale};
        if(estimateFocal)
            next.scale=std::clamp(pose.scale*std::exp(std::clamp(g[5],-0.25,0.25)),0.28,3.2);
        if(cost(next,false)<old) {
            pose=next;
            damping=std::max(1e-9,damping*0.25);
            double step=0;
            for(int j=0;j<n;++j) step+=g[j]*g[j];
            if(step<1e-14 && iter>=4) break;
        } else {
            damping*=8;
            if(damping>1e5) break;
        }
    }
}

Model evaluate(const Data& data,const Calibration& cal,const Pose& pose,double threshold2) {
    Model result;
    result.threshold2=threshold2;
    Mat3 f=skew(pose.t)*pose.R;
    for(int i=0;i<3;++i) for(int j=0;j<3;++j) {
        if(i<2) f[i][j]/=cal.f2(pose.scale);
        if(j<2) f[i][j]/=cal.f1(pose.scale);
    }
    result.consider(data,f);
    return result;
}

// Spatial coverage in both views. The determinant of the normalised
// covariance suppresses long, almost collinear rows of facade features.
double coverage(const Data& data,const IDs& ids,const Camera& camera,bool second) {
    double x=0,y=0,xx=0,yy=0,xy=0;
    for(int id:ids) {
        const Vec3 v=second?data[id].y:data[id].x;
        x+=v.x; y+=v.y; xx+=v.x*v.x; yy+=v.y*v.y; xy+=v.x*v.y;
    }
    const double n=double(ids.size());
    if(n==0) return 0;
    xx=(xx-x*x/n)/n; yy=(yy-y*y/n)/n; xy=(xy-x*y/n)/n;
    return std::sqrt(std::max(0.,xx*yy-xy*xy))/(double(camera.width)*camera.height);
}

} // namespace

Pair estimate(const Camera& a,const Camera& b,const Features& fa,const Features& fb,
              const std::vector<Match>& matches) {
    Pair result;
    if(matches.size()<8 || a.width<=0 || b.width<=0 || a.height<=0 || b.height<=0 ||
       !(a.focal>0) || !(b.focal>0)) return result;
    Data data;
    data.reserve(matches.size());
    std::vector<bool> usedA(fa.size()),usedB(fb.size());
    for(const Match& m:matches) {
        if(m.a<0 || m.b<0 || m.a>=int(fa.size()) || m.b>=int(fb.size()) ||
           usedA[m.a] || usedB[m.b]) continue;
        Vec3 x=ray(a,fa[m.a]), y=ray(b,fb[m.b]);
        x.x*=a.focal; x.y*=a.focal; y.x*=b.focal; y.y*=b.focal;
        if(!std::isfinite(xy2(x)+xy2(y))) continue;
        data.push_back({m,x,y,{},{}});
        usedA[m.a]=usedB[m.b]=true;
    }
    if(data.size()<8) return result;
    const Conditioning T(data);
    const double size=std::max({a.width,b.width,a.height,b.height});
    const double sigma=std::clamp(1.4*std::sqrt(size/1200.),1.15,3.2);
    Model F,H;
    F.threshold2=sigma*sigma;
    H.plane=true;
    H.threshold2=4.84*F.threshold2;
    std::mt19937 random(0x24fac3u+static_cast<unsigned>(data.size()));
    search(data,T,H,random);
    auto flat=[&] {
        Pair tracked;
        if(H.count>=8 && H.count>=int(data.size()/10)) {
            const auto ids=H.support(data);
            if(std::min(coverage(data,ids,a,false),coverage(data,ids,b,true))>0.0005)
                for(int id:ids) tracked.inliers.push_back(data[id].match);
        }
        return tracked;
    };
    if(H.count>=int(data.size())-3 && H.count>=8) return flat();
    search(data,T,F,random);
    planeParallax(data,T,H,F,random);
    if(F.count<12 || F.count<int(data.size()/10)) return flat();
    const IDs initial=F.support(data);
    const Calibration cal{a,b};
    Pose pose=decompose(cal,data,initial,F.m,cal.initial(F.m));
    if(norm(pose.t)<0.99) return flat();
    optimize(pose,cal,data,initial,sigma);
    Model fit=evaluate(data,cal,pose,F.threshold2);
    if(fit.count<12 || fit.count<F.count*0.65) return flat();
    Pose next=pose;
    optimize(next,cal,data,fit.support(data),sigma);
    const Model refined=evaluate(data,cal,next,F.threshold2);
    if(refined.score>fit.score) { pose=next;fit=refined; }

    IDs good;
    std::vector<double> angles;
    int nonplanar=0;
    for(int id:fit.support(data)) {
        const auto& p=data[id];
        const Vec3 x=bearing(p.x,cal.f1(pose.scale)), y=bearing(p.y,cal.f2(pose.scale));
        Vec3 X;
        if(!triangulate(x,y,pose.R,pose.t,X)) continue;
        const Vec3 z=pose.R*x;
        const double angle=std::atan2(norm(cross(z,y)),dot(z,y));
        if(angle<0.002) continue;
        if(H.count<8 || H.error(p)>H.threshold2) ++nonplanar;
        good.push_back(id);
        angles.push_back(angle);
    }
    const int count=int(good.size());
    if(count<12 || count<fit.count*0.7 || (H.count>=0.95*count && nonplanar<8)) return flat();
    const double area=std::min(coverage(data,good,a,false),coverage(data,good,b,true));
    if(area<0.0004) return flat();
    result.R=pose.R;
    result.t=pose.t;
    result.focalRatio=pose.scale;
    for(int id:good) result.inliers.push_back(data[id].match);
    auto median=angles.begin()+angles.size()/2;
    std::nth_element(angles.begin(),median,angles.end());
    if(count>=16 && count>=fit.count*0.82 && *median>0.018 && area>0.002 &&
       nonplanar>=std::max(8,count/20) && pose.scale>0.29 && pose.scale<3.19) {
        const double spread=std::min(1.,std::sqrt(area/0.035));
        const double depth=std::min(1.,nonplanar/(0.20*count))*std::min(1.,*median/0.16);
        const double curvature=cal.defect(F.m,std::log(pose.scale)+0.15)
                             +cal.defect(F.m,std::log(pose.scale)-0.15)
                             -2*cal.defect(F.m,std::log(pose.scale));
        const double focal=(a.prior && b.prior)?1:0.65+0.35*std::clamp(curvature/0.001,0.,1.);
        result.quality=fit.score*spread*depth*focal;
    }
    return result;
}
} // namespace sf
