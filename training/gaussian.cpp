// Sitefold's differentiable, depth-ordered Gaussian rasterizer.
// The caller owns all buffers. Camera rows map world offsets to right, down, forward.
extern "C" double exp(double);
extern "C" double log(double);

namespace {
constexpr int stride = 23;
struct V {
    double x, y, z;
    V operator+(V b) const { return {x+b.x, y+b.y, z+b.z}; }
    V operator-(V b) const { return {x-b.x, y-b.y, z-b.z}; }
    V operator*(double k) const { return {x*k, y*k, z*k}; }
    double dot(V b) const { return x*b.x+y*b.y+z*b.z; }
    V cross(V b) const { return {y*b.z-z*b.y, z*b.x-x*b.z, x*b.y-y*b.x}; }
    void write(double* a) const { a[0]=x; a[1]=y; a[2]=z; }
};
V vec(const double* p) { return {p[0],p[1],p[2]}; }
double clamp(double x, double lo, double hi) { return x < lo ? lo : x > hi ? hi : x; }
double root(double x) { return __builtin_sqrt(x); }
double sig(double x) { return 1/(1+exp(-x)); }
struct Frame {
    double fx, fy, cx, cy;
    V origin, right, down, forward;
};
struct Orientation {
    double inv, w;
    V v;
    explicit Orientation(const double* p) {
        v=vec(p+8);
        inv=1/root(p[7]*p[7]+v.dot(v));
        w=p[7]*inv;
        v=v*inv;
    }
    V rotate(V a) const { return a+v.cross(v.cross(a)+a*w)*2; }
};
V axis(int k, double s) { return {k==0?s:0,k==1?s:0,k==2?s:0}; }
struct Screen {
    double depth,u,v,xx,xy,yy,opacity,color[3];
    int left,top,right,bottom,id;
};
struct Pixel {
    V rgb;
    double transmittance;
    V adjoint;
    double prefix;
};

bool project(const double* p, const Frame& f, int w, int h, Screen& s) {
    const V d=vec(p)-f.origin;
    const double z=d.dot(f.forward);
    if (!(z>1e-5)) return false;
    const double x=d.dot(f.right)/z, y=d.dot(f.down)/z;
    const double u=f.fx*x+f.cx, v=f.fy*y+f.cy;
    const V jx=(f.right-f.forward*x)*(f.fx/z);
    const V jy=(f.down-f.forward*y)*(f.fy/z);
    const Orientation q(p);
    double a=0.21,b=0,c=0.21;
    for(int k=0;k<3;k++){
        const V t=q.rotate(axis(k,exp(p[4+k])));
        const double i=jx.dot(t), j=jy.dot(t);
        a+=i*i; b+=i*j; c+=j*j;
    }
    const double det=a*c-b*b;
    const double dx=3*root(a),dy=3*root(c);
    if (!(det>0 && u+dx>=0 && v+dy>=0 && u-dx<w && v-dy<h)) return false;
    s.depth=z; s.u=u; s.v=v; s.xx=c/det; s.xy=-b/det; s.yy=a/det;
    s.left=int(clamp(__builtin_ceil(u-dx),0,w));
    s.right=int(clamp(__builtin_floor(u+dx)+1,0,w));
    s.top=int(clamp(__builtin_ceil(v-dy),0,h));
    s.bottom=int(clamp(__builtin_floor(v+dy)+1,0,h));
    s.opacity=sig(p[3]);
    const V dir=d*(1/root(d.dot(d)));
    for(int i=0;i<3;i++) s.color[i]=clamp(p[11+i]+vec(p+14+3*i).dot(dir),0,1);
    return s.right>s.left && s.bottom>s.top;
}

struct Adjoint {
    double u,v,aa,ab,bb,opacity,color[3];
};

// The projected covariance is a sum of three outer products. Differentiate
// the perspective Jacobian too, so near-camera position gradients stay valid.
void backward(const Screen& s, const Frame& f, const double* p, const Adjoint& g, double* out) {
    const V d=vec(p)-f.origin;
    const double z=s.depth, x=d.dot(f.right)/z, y=d.dot(f.down)/z;
    const V jx=(f.right-f.forward*x)*(f.fx/z);
    const V jy=(f.down-f.forward*y)*(f.fy/z);
    const Orientation q(p);
    V dq{},position=jx*g.u+jy*g.v;
    double dw=0;
    for(int k=0;k<3;k++) {
        const V a=axis(k,exp(p[4+k])), t=q.rotate(a);
        const double u=jx.dot(t), v=jy.dot(t);
        const double du=2*g.aa*u+g.ab*v, dv=2*g.bb*v+g.ab*u;
        const V dt=jx*du+jy*dv;
        out[4+k]=dt.dot(t);
        position=position-(dt*t.dot(f.forward)+f.forward*(du*u+dv*v))*(1/z);
        const V dh=dt.cross(q.v)*2;
        dq=dq+(q.v.cross(a)+a*q.w).cross(dt)*2+a.cross(dh);
        dw+=dh.dot(a);
    }
    const double parallel=dw*q.w+dq.dot(q.v);
    out[7]=(dw-parallel*q.w)*q.inv;
    ((dq-q.v*parallel)*q.inv).write(out+8);
    out[3]=g.opacity*s.opacity*(1-s.opacity);
    const double len=root(d.dot(d));
    const V dir=d*(1/len);
    V dd{};
    for(int k=0;k<3;k++){
        const double dc=s.color[k]>0 && s.color[k]<1 ? g.color[k] : 0;
        out[11+k]=dc;
        (dir*dc).write(out+14+3*k);
        dd=dd+vec(p+14+3*k)*dc;
    }
    (position+(dd-dir*dir.dot(dd))*(1/len)).write(out);
}

void sift(int* order,int start,int n,const Screen* projected) {
    int i=start, key=order[i];
    while(2*i+1<n){
        int child=2*i+1;
        if(child+1<n && projected[order[child]].depth<projected[order[child+1]].depth) ++child;
        if(projected[key].depth>=projected[order[child]].depth) break;
        order[i]=order[child]; i=child;
    }
    order[i]=key;
}

template<bool gradient>
void composite(const Screen& s, Pixel* image, int width, Adjoint& g) {
    const V c=vec(s.color);
    for(int y=s.top;y<s.bottom;y++) {
        const double dy=y-s.v;
        for(int x=s.left;x<s.right;x++){
            Pixel& pixel=image[y*width+x];
            const double t=gradient ? pixel.prefix : pixel.transmittance;
            if(t<1e-5) continue;
            const double dx=x-s.u;
            const double r=s.xx*dx+s.xy*dy, b=s.xy*dx+s.yy*dy;
            const double dist=dx*r+dy*b;
            if(dist>9) continue;
            const double w=exp(-0.5*dist), alpha=s.opacity*w;
            const V contribution=c*(t*alpha);
            if(!gradient){
                pixel.rgb=pixel.rgb+contribution;
                pixel.transmittance=t*(1-alpha);
                continue;
            }
            // Removing each prefix leaves the premultiplied tail including
            // the background. No per-pixel lists or inverse products needed.
            pixel.rgb=pixel.rgb-contribution;
            pixel.prefix=t*(1-alpha);
            const double da=pixel.adjoint.dot(c*t-pixel.rgb*(1/(1-alpha)));
            const double de=alpha*da;
            g.u+=de*r; g.v+=de*b;
            g.aa+=0.5*de*r*r; g.ab+=de*r*b; g.bb+=0.5*de*b*b;
            g.opacity+=da*w;
            const V dc=pixel.adjoint*(t*alpha);
            g.color[0]+=dc.x; g.color[1]+=dc.y; g.color[2]+=dc.z;
        }
    }
}
}

extern "C" int sf_workspace(int capacity, int pixels) {
    return int(sizeof(Pixel)*pixels + (sizeof(Screen)+sizeof(int))*capacity);
}

extern "C" double sf_frame(const double* params, double* grad, int n, const double* camera,
                           const unsigned char* target, int w, int h, void* scratch, int train) {
    const Frame f={camera[0],camera[1],camera[2],camera[3],vec(camera+4),
                   vec(camera+7),vec(camera+10),vec(camera+13)};
    Pixel* image=static_cast<Pixel*>(scratch);
    Screen* screens=reinterpret_cast<Screen*>(image+w*h);
    int* order=reinterpret_cast<int*>(screens+n);
    int count=0;
    long long work=0;
    for(int i=0;i<n;i++){
        if(train) for(int j=0;j<stride;j++) grad[i*stride+j]=0;
        Screen& s=screens[count];
        if(!project(params+i*stride,f,w,h,s)) continue;
        work+=(s.right-s.left)*(s.bottom-s.top);
        if(work>100000000) return -2;
        s.id=i; order[count]=count; count++;
    }
    if(!count) return -1;
    for(int i=count/2-1;i>=0;i--) sift(order,i,count,screens);
    for(int j=count-1;j>0;--j) {
        const int v=order[j];order[j]=order[0];order[0]=v;
        sift(order,0,j,screens);
    }
    for(int i=0;i<w*h;i++) { image[i].rgb={}; image[i].transmittance=1; }
    Adjoint unused{};
    for(int k=0;k<count;k++) composite<false>(screens[order[k]],image,w,unused);
    double loss=0,weight=0;
    for(int i=0;i<w*h;i++){
        Pixel& q=image[i];
        q.rgb=q.rgb+V{0.055,0.083,0.086}*q.transmittance;
        const V err=q.rgb-V{double(target[4*i]),double(target[4*i+1]),double(target[4*i+2])}*(1./255);
        const double a=target[4*i+3]/255.;
        weight+=a; loss+=a*err.dot(err);
        q.adjoint=err*(2*a);
        q.prefix=1;
    }
    if(weight==0) return -3;
    if(train) for(int k=0;k<count;k++){
        const Screen& s=screens[order[k]];
        Adjoint g{};
        composite<true>(s,image,w,g);
        double* row=grad+s.id*stride;
        backward(s,f,params+s.id*stride,g,row);
        for(int j=0;j<stride;j++) row[j]/=weight*3;
    }
    return loss/(weight*3);
}

// Apply one bias-corrected Adam update. Bounds apply in physical parameter
// space and are relative to the radius of the initial scene.
extern "C" int sf_adam(double* p, const double* g, double* m, double* v, int n,
                       double radius, double rate, double bias1, double bias2) {
    const double lo=log(radius*0.00004),hi=log(radius*0.35);
    for(int i=0;i<n;i++,p+=stride,g+=stride,m+=stride,v+=stride) {
        for(int j=0;j<stride;j++) {
            double gain=j<3 ? 0.0015*radius : j==3 ? 0.045 : j<7 ? 0.018 :
                        j<11 ? 0.006 : j<14 ? 0.02 : 0.006;
            const double grad=g[j]+(j>=14 ? 0.000001*p[j] : 0);
            m[j]=0.9*m[j]+0.1*grad;
            v[j]=0.999*v[j]+0.001*grad*grad;
            p[j]-=gain*rate*(m[j]/bias1)/(root(v[j]/bias2)+1e-10);
            if(!__builtin_isfinite(p[j])) return 0;
            if(j==3) p[j]=clamp(p[j],-7,5);
            else if(j>=4 && j<=6) p[j]=clamp(p[j],lo,hi);
            else if(j>=11) p[j]=j<14 ? clamp(p[j],0.001,0.999) : clamp(p[j],-0.45,0.45);
        }
        const Orientation q(p);
        if(!__builtin_isfinite(q.inv)) return 0;
        p[7]=q.w; q.v.write(p+8);
    }
    return 1;
}
