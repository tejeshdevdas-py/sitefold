// Render a room with a textured floor and ceiling, wall details and occluders.
// Only pixels reach the scanner. No focal length, poses, depth or plane labels.
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <fstream>
#include <stdexcept>
#include <string>
#include <vector>

namespace {
constexpr int W=800, H=600;
constexpr double focal=536;
struct Box { double lo[3], hi[3]; };
constexpr Box objects[]={
    {{-2.51,0,-1.34},{-2.05,1.08,-0.5}},
    {{-1.6,0,1.45},{-0.18,0.82,1.97}},
    {{1.7,0,-1.95},{2.5,1.81,-1.44}},
    {{0.27,0.93,-2},{1.25,2.1,-1.92}},
    {{2.50,0.6,0.30},{2.6,2.1,1.45}},
    {{-2.6,1.38,0.2},{-2.54,2.33,1.1}},
    {{0.83,0,1.93},{1.74,2.1,2.0}}
};

uint32_t mix(uint32_t x){
    x^=x>>16; x*=0x7feb352du;
    x^=x>>15; x*=0x846ca68bu;
    return x^(x>>16);
}
double grain(double x,double y,uint32_t key){
    int i=int(x),j=int(y);
    auto value=[&](int a,int b){return double(mix(key+uint32_t(a)*7583u+uint32_t(b)*1237943u)&255)-127.5;};
    double u=x-i,v=y-j;
    return ((1-u)*value(i,j)+u*value(i+1,j))*(1-v)+((1-u)*value(i,j+1)+u*value(i+1,j+1))*v;
}

uint8_t shade(const double* c,const double* d){
    double t=1e6;
    int axis=0,face=0;
    for(int k=0;k<3;++k){
        const double half[]={2.6,1.4,2};
        double a=((d[k]<0?-half[k]:half[k])-c[k])/d[k];
        if(a<t){t=a;axis=k;face=2*k+(d[k]<0);}
    }
    int id=6;
    for(auto& box:objects){
        double start=-1e6,end=1e6;
        int direction=0;
        for(int k=0;k<3;++k){
            double a=(box.lo[k]-c[k])/d[k],b=(box.hi[k]-c[k])/d[k];
            if(k==1){a-=1.4/d[k];b-=1.4/d[k];}
            if(a>b)std::swap(a,b);
            if(a>start){start=a;direction=k;}
            end=std::min(end,b);
        }
        if(start>0 && start<end && start<t){t=start;axis=direction;face=id+direction;}
        id+=3;
    }
    auto at=[&](int k){return c[k]+t*d[k];};
    double a=at((axis+1)%3),b=at((axis+2)%3);
    const double x=5+0.97*a+0.24*b, y=5+0.97*b-0.24*a;
    auto key=mix(face+17);
    const double base=face<6?153:98;
    const double light=base+0.56*grain(x*15,y*15,key)+0.36*grain(x*37,y*37,key+1)
        +0.28*grain(x*68,y*68,key+2)+0.27*grain(x*4,y*4,key+3);
    return uint8_t(std::clamp(light,8.,247.));
}

void save(const std::string& dir,int id,const std::vector<uint8_t>& image,bool raw){
    if(raw){
        std::ofstream out(dir+"/"+std::to_string(id)+".raw",std::ios::binary);
        out<<W<<" "<<H<<" 0\n";
        out.write(reinterpret_cast<const char*>(image.data()),image.size());
        return;
    }
    char name[32];std::snprintf(name,sizeof(name),"/room%03d.bmp",id);
    std::ofstream out(dir+name,std::ios::binary);
    auto word=[&](unsigned x,int n=4){for(int i=0;i<n;++i)out.put(char((x>>(8*i))&255));};
    out<<"BM";word(1078+W*H);word(0);word(1078);word(40);word(W);word(H);word(1,2);word(8,2);
    word(0);word(W*H);word(0);word(0);word(256);word(256);
    for(unsigned i=0;i<256;i++)word(i*65793);
    for(int y=H-1;y>=0;--y)out.write(reinterpret_cast<const char*>(&image[y*W]),W);
    if(!out)throw std::runtime_error("Can't write indoor fixture");
}
}

int main(int argc,char** argv){
    if(argc<2)return 2;
    constexpr int steps=32;
    std::vector<uint8_t> image(W*H);
    for(int i=0;i<2*steps;++i){
        double band=i<steps?-1:1;
        double yaw=(i+0.19*band)*6.283185307179586/steps;
        double pitch=0.16*band+0.035*std::cos(3*yaw);
        double ca=std::cos(yaw),sa=std::sin(yaw),cp=std::cos(pitch),sp=std::sin(pitch);
        double radius=0.85+0.16*std::sin(3*yaw)+0.065*band;
        const double c[]={-radius*sa+0.09*std::cos(5*yaw),0.11*band+0.035*ca,radius*ca};
        for(int y=0;y<H;++y)for(int x=0;x<W;++x){
            double u=(x-0.5*(W-1))/focal,v=(y-0.5*(H-1))/focal;
            double d[]={ca*u+sa*(cp+sp*v),sp-cp*v,sa*u-ca*(cp+sp*v)};
            image[y*W+x]=shade(c,d);
        }
        save(argv[1],i+1,image,argc>2);
    }
}
