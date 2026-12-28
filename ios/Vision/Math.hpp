#pragma once
#include "Vision.hpp"
#include <algorithm>
#include <cmath>

namespace sf {
inline Vec3 operator+(Vec3 a,Vec3 b){return {a.x+b.x,a.y+b.y,a.z+b.z};}
inline Vec3 operator-(Vec3 a,Vec3 b){return {a.x-b.x,a.y-b.y,a.z-b.z};}
inline Vec3 operator-(Vec3 a){return {-a.x,-a.y,-a.z};}
inline Vec3 operator*(Vec3 a,double k){return {a.x*k,a.y*k,a.z*k};}
inline Vec3 operator*(double k,Vec3 a){return a*k;}
inline Vec3 operator/(Vec3 a,double k){return a*(1/k);}
inline double dot(Vec3 a,Vec3 b){return a.x*b.x+a.y*b.y+a.z*b.z;}
inline Vec3 cross(Vec3 a,Vec3 b){return {a.y*b.z-b.y*a.z,a.z*b.x-b.z*a.x,a.x*b.y-b.x*a.y};}
inline double norm(Vec3 a){return std::sqrt(dot(a,a));}
inline Vec3 unit(Vec3 a){const double n=norm(a);return n>1e-14?a/n:Vec3{};}
inline Mat3 operator*(Mat3 a,Mat3 b){
    Mat3 c;
    for(int i=0;i<3;i++)for(int j=0;j<3;j++)
        for(int k=0;k<3;k++) c[i][j]+=a[i][k]*b[k][j];
    return c;
}
inline Vec3 operator*(Mat3 a, Vec3 b){
    Vec3 c;
    for(int i=0;i<3;i++)c[i]=a[i][0]*b.x+a[i][1]*b.y+a[i][2]*b.z;
    return c;
}
inline Mat3 operator*(Mat3 a,double k){for(auto& row:a.a) for(double& x:row)x*=k;return a;}
inline Mat3 operator+(Mat3 a,Mat3 b){
    for(int i=0;i<3;i++)for(int j=0;j<3;j++)a[i][j]+=b[i][j];
    return a;
}
inline Mat3 operator-(Mat3 a,Mat3 b){return a+b*(-1);}
inline Mat3 transpose(Mat3 a){
    for(int i=0;i<3;i++)for(int j=0;j<i;j++)std::swap(a[i][j],a[j][i]);
    return a;
}
inline double det(Mat3 a){
    return a[0][0]*(a[1][1]*a[2][2]-a[1][2]*a[2][1])
         - a[0][1]*(a[1][0]*a[2][2]-a[1][2]*a[2][0])
         + a[0][2]*(a[1][0]*a[2][1]-a[1][1]*a[2][0]);
}
inline Mat3 identity(){Mat3 a; a[0][0]=a[1][1]=a[2][2]=1; return a;}
inline Mat3 skew(Vec3 v){return {{{0,-v.z,v.y},{v.z,0,-v.x},{-v.y,v.x,0}}};}
inline Mat3 expSO3(Vec3 v){
    double t=norm(v); Mat3 a=skew(v);
    if(t<1e-7)return identity()+a+a*a*0.5;
    return identity()+a*(std::sin(t)/t)+a*a*((1-std::cos(t))/(t*t));
}

// Cyclic Jacobi for the small symmetric normal matrices used by minimal
// solvers. Each column of vectors corresponds to a diagonal entry of a.
template<int N> inline void eigen(double (&a)[N][N],double (&vectors)[N][N]){
    for(int i=0;i<N;i++)for(int j=0;j<N;j++)vectors[i][j]=i==j;
    for(int pass=0;pass<45;pass++){
        double scale=0,off=0;
        for(int i=0;i<N;i++){
            scale+=std::abs(a[i][i]);
            for(int j=0;j<i;j++) off+=std::abs(a[i][j]);
        }
        if(off<=1e-15*scale)break;
        for(int i=0;i<N;i++)for(int j=i+1;j<N;j++){
            const double b=a[i][j];
            if(b==0 || std::abs(b)<scale*1e-18)continue;
            double tau=(a[j][j]-a[i][i])/(2*b);
            double t=std::copysign(1.0,tau)/(std::abs(tau)+std::sqrt(1+tau*tau));
            double c=1/std::sqrt(1+t*t),s=c*t;
            a[i][i]-=t*b; a[j][j]+=t*b;
            a[i][j]=a[j][i]=0;
            for(int k=0;k<N;k++){
                if(k!=i&&k!=j){
                    const double u=a[k][i],v=a[k][j];
                    a[i][k]=a[k][i]=c*u-s*v;
                    a[j][k]=a[k][j]=s*u+c*v;
                }
                const double u=vectors[k][i],v=vectors[k][j];
                vectors[k][i]=c*u-s*v; vectors[k][j]=s*u+c*v;
            }
        }
    }
}

inline bool solve(double* H,double* b,int n){
    for(int i=0;i<n;i++){
        int r=i;
        for(int j=i+1;j<n;j++)if(std::abs(H[j*n+i])>std::abs(H[r*n+i]))r=j;
        if(std::abs(H[r*n+i])<1e-14)return false;
        if(i!=r){
            for(int j=i;j<n;j++)std::swap(H[i*n+j],H[r*n+j]);
            std::swap(b[i],b[r]);
        }
        for(int j=i+1;j<n;j++){
            double t=H[j*n+i]/H[i*n+i];
            for(int k=i+1;k<n;k++) H[j*n+k]-=t*H[i*n+k];
            b[j]-=t*b[i];
        }
    }
    for(int i=n-1;i>=0;i--){
        for(int j=i+1;j<n;j++)b[i]-=H[i*n+j]*b[j];
        b[i]/=H[i*n+i];
        if(!std::isfinite(b[i]))return false;
    }
    return true;
}

inline Vec3 ray(const Camera& c,const Feature& p){
    double u=(p.x-(c.width-1)*0.5)/c.focal,v=(p.y-(c.height-1)*0.5)/c.focal;
    double q=1, k=c.k*(u*u+v*v);
    if(k!=0)for(int i=0;i<6;i++) q=1/std::max(0.65,1+k*q*q);
    return {u*q,v*q,1};
}

inline bool triangulate(Vec3 a,Vec3 b,Mat3 R,Vec3 t,Vec3& X){
    const Vec3 v=R*a;
    double vv=dot(v,v),vb=dot(v,b),bb=dot(b,b),vt=dot(v,t),bt=dot(b,t);
    double d=vv*bb-vb*vb;
    if(d<1e-9)return false;
    double za=(bt*vb-vt*bb)/d,zb=(bt*vv-vt*vb)/d;
    if(!(za>0 && zb>0))return false;
    X=(a*za+transpose(R)*(b*zb-t))*0.5;
    return X.z>0 && (R*X+t).z>0;
}
} // namespace sf
