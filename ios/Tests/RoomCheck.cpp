#include "../Vision/include/SitefoldRoom.h"
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <limits>
#include <random>
#include <vector>

// The measurements are synthesized independently of the estimator. Exercise
// the same C boundary, metres and X/Z winding used by the phone.
namespace {
struct Point { double x,z; };
using Polygon = std::vector<Point>;
const Polygon room{{0,0},{5.4,0},{5.4,3.8},{0,3.8}};
const Polygon elbow{{0,0},{6,0},{6,2.4},{3.6,2.4},{3.6,4.7},{0,4.7}};
const Polygon bay{{0,0},{4.8,0},{5.8,1.1},{5.8,3},{4.8,4.1},{0,4.1}};

void check(bool pass,const char* label) {
    if(!pass) {
        std::fprintf(stderr,"Room reconstruction failed: %s\n",label);
        std::exit(1);
    }
}

struct Capture {
    std::vector<double> walls,cloud,path;
    std::array<double,5*24> output{};
    std::mt19937 random{189};
    double yaw=0.61;
    double noise(double amplitude) { return amplitude*(double(random())/2147483648.-1); }
    Point global(Point p) const {
        return {p.x*std::cos(yaw)-p.z*std::sin(yaw)+9.3,
                p.x*std::sin(yaw)+p.z*std::cos(yaw)-11.8};
    }
    void pose(Point p) {
        auto q=global(p);
        path.insert(path.end(),{q.x,q.z});
    }
    void patch(Point a,Point b,double low=0.04,double high=2.49,double weight=0.97) {
        a=global(a);b=global(b);
        walls.insert(walls.end(),{a.x,a.z,b.x,b.z,low,high,weight});
    }
    void landmark(Point p,double height) {
        auto q=global(p);
        cloud.insert(cloud.end(),{q.x,height,q.z});
    }
    void planes(const Polygon& polygon,int skip=-1) {
        for(int i=int(polygon.size())-1;i>=0;i--) {
            if(i==skip)continue;
            Point a=polygon[i],b=polygon[(i+1)%polygon.size()];
            auto at=[&](double t) {
                return Point{a.x+(b.x-a.x)*t+noise(.018),a.z+(b.z-a.z)*t+noise(.018)};
            };
            // Partial plane extents never include the actual corners.
            if(i%2)patch(at(.92),at(.09));
            else { patch(at(.04),at(.46));patch(at(.95),at(.55)); }
        }
    }
    void landmarks(const Polygon& polygon,int count,int skip=-1) {
        for(int i=0;i<int(polygon.size());i++) {
            if(i==skip)continue;
            auto a=polygon[i],b=polygon[(i+1)%polygon.size()];
            for(int j=0;j<count;j++) {
                double t=.5+.46*noise(1);
                landmark({a.x+(b.x-a.x)*t+noise(.027),a.z+(b.z-a.z)*t+noise(.027)},
                         1.36+noise(1.13));
            }
        }
        // Floor, ceiling, a desk and stray triangulations.
        for(int i=0;i<count*2;i++) {
            Point p{2.8+noise(2.4),1.82+noise(1.7)};
            landmark(p,noise(.03));
            landmark(p,2.62+noise(.03));
            landmark({1+noise(.7),1+noise(.45)},.78+noise(.02));
            if(i%3==0)landmark(p,1.3+noise(1.1));
        }
    }
    int fit(int capacity=24,double ceiling=2.62) {
        return sf_room_fit(walls.data(),int(walls.size()/7),cloud.data(),int(cloud.size()/3),
                           path.data(),int(path.size()/2),0,ceiling,output.data(),capacity);
    }
    double verify(const Polygon& poly,double tolerance) {
        int n=fit();
        if(n!=int(poly.size()))std::fprintf(stderr,"yaw %.3f, %d planes, %d landmarks, expected %d, actual %d\n",
            yaw,int(walls.size()/7),int(cloud.size()/3),int(poly.size()),n);
        check(n==int(poly.size()),"wrong vertex count");
        double best=1e6;
        for(int start=0;start<n;start++) {
            double maximum=0;
            for(int i=0;i<n;i++) {
                Point p=global(poly[(i+start)%n]);
                maximum=std::max(maximum,std::hypot(output[5*i]-p.x,output[5*i+1]-p.z));
            }
            best=std::min(best,maximum);
        }
        check(best<tolerance,"corner drift or reflected winding");
        for(int i=0;i<n;i++) {
            const double* r=output.data()+5*i;
            const double* next=output.data()+5*((i+1)%n);
            const double length=std::hypot(r[0]-next[0],r[1]-next[1]);
            check(r[2]>0 && r[2]<=1 && r[3]>=0 && r[3]<.08,"invalid wall statistics");
            check(r[4]>.3*length && r[4]<=length+.0001,"invalid observed length");
        }
        return best;
    }
};
}

int main() {
#ifdef ROOM_STRESS
    for(int count:{24,42,68,180}) {
        int accepted=0,incorrect=0,isa=0;
        for(int i=0;i<60;i++) {
            Capture c;
            c.random.seed(i+84);c.yaw=i*.537;
            const Polygon& p=i%3==0?elbow:i%3==1?room:bay;
            if(i%2)c.landmarks(p,count);else c.landmarks(p,count,i%int(p.size()));
            c.pose({1.2,1.3});c.pose({4,1.1});c.pose({1.3,3.3});
            int n=c.fit();
            if(i%2==0){if(n)isa++; continue;}
            if(!n)continue;
            if(n!=p.size()){incorrect++;continue;}
            double best=1e6;
            for(int start=0;start<n;start++) {
                double maximum=0;
                for(int j=0;j<n;j++) {
                    Point q=c.global(p[(j+start)%n]);
                    maximum=std::max(maximum,std::hypot(c.output[5*j]-q.x,c.output[5*j+1]-q.z));
                }
                best=std::min(best,maximum);
            }
            if(best<.12)accepted++; else incorrect++;
        }
        std::printf("count=%d accept=%d reject=%d wrong=%d false=%d\n",count,accepted,30-accepted-incorrect,incorrect,isa);
    }
#endif
    double worst=0;
    for(int i=0;i<24;i++) {
        Capture c;
        c.random.seed(i+100);
        c.yaw=i*.267;
        const Polygon& p=i%3==0?elbow:i%3==1?room:bay;
        c.planes(p);
        c.patch({.6,.8},{2.5,.8},.42,1.12,.4);
        c.pose({.7,1.5}); c.pose({4,1.35}); c.pose({2,3.2});
        worst=std::max(worst,c.verify(p,.07));
    }
    std::printf("24 partial-plane rooms, maximum corner error %.4f metres\n",worst);
    Capture missing;
    missing.planes(room,1);
    missing.pose({2,2});
    check(!missing.fit(),"invented missing wall");
    missing.landmarks(room,70);
    missing.verify(room,.065);
    check(!missing.fit(3),"buffer capacity");
    check(missing.fit(24,std::numeric_limits<double>::quiet_NaN())==4,"unknown ceiling");
    missing.pose({9,2});
    check(!missing.fit(),"camera path outside room");

    Capture incomplete;
    incomplete.landmarks(room,130,2);
    incomplete.pose({2,2});
    check(!incomplete.fit(),"closed incomplete cloud");
    Capture flat;
    for(int i=0;i<4;i++) {
        Point a=room[i],b=room[(i+1)%4];
        for(int j=0;j<=60;j++)
            flat.landmark({a.x+(b.x-a.x)*j/60,a.z+(b.z-a.z)*j/60},.85);
    }
    check(!flat.fit(),"horizontal tabletop detected as four walls");
    Capture shelf;
    shelf.planes(room,0);
    shelf.patch({0,0},{5.4,0},.92,1.07);
    check(!shelf.fit(),"short horizontal strip detected as wall");

    worst=0;
    for(int i=0;i<12;i++) {
        Capture c;
        c.random.seed(701+i);
        c.yaw=i*.67;
        const Polygon& p=i%2==0?room:elbow;
        c.landmarks(p,i==11?3500:68);
        c.pose({4,1});c.pose({1.7,1});c.pose({1.4,3.2});
        worst=std::max(worst,c.verify(p,.085));
    }
    std::printf("12 landmark-only rooms, maximum corner error %.4f metres\n",worst);
    std::array<double,120> buffer{};
    check(!sf_room_fit(nullptr,1,nullptr,0,nullptr,0,0,3,buffer.data(),24),"missing plane buffer");
    check(!sf_room_fit(nullptr,0,nullptr,0,nullptr,0,0,3,buffer.data(),24),"empty capture");
    std::puts("Passed missing walls, outliers, mixed evidence, capacity, path and height checks.");
}
