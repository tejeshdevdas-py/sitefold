#include "include/SitefoldRoom.h"
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <random>
#include <unordered_set>
#include <utility>
#include <vector>

// Work on the horizontal X/Z plane in metres. Only measured vertical
// surfaces can contribute an edge. A floor estimate supplies the height
// datum and cannot by itself imply an enclosure.
namespace {
constexpr double degree = 0.017453292519943295;
constexpr int maxWalls = 32;
constexpr int maxCorners = 24;
struct Point { double x=0, z=0; };
Point operator+(Point a,Point b) { return {a.x+b.x,a.z+b.z}; }
Point operator-(Point a,Point b) { return {a.x-b.x,a.z-b.z}; }
Point operator*(Point a,double f) { return {a.x*f,a.z*f}; }
double dot(Point a,Point b) { return a.x*b.x+a.z*b.z; }
double cross(Point a,Point b) { return a.x*b.z-a.z*b.x; }
double length(Point a) { return std::sqrt(dot(a,a)); }
Point direction(double a) { return {std::cos(a),std::sin(a)}; }
bool valid(Point p) { return std::abs(p.x)<=10000 && std::abs(p.z)<=10000; }
double unit(double a) { return std::clamp(a,0.,1.); }

struct Line {
    Point origin,axis;
    double along(Point p) const { return dot(p-origin,axis); }
    double offset(Point p) const { return cross(axis,p-origin); }
    Point at(double t) const { return origin+axis*t; }
};

// Orthogonal least squares. Centering in two passes keeps the estimates
// stable for scans with large world offsets and small local displacements.
struct Moments {
    Point sum{};
    double mass=0,xx=0,xz=0,zz=0;
    void add(Point p,double w) { sum=sum+p*w;mass+=w; }
    void scatter(Point p,double w) {
        auto q=p-sum*(1/mass);
        xx+=w*q.x*q.x;xz+=w*q.x*q.z;zz+=w*q.z*q.z;
    }
    Line line() const {
        return {sum*(1/mass),direction(0.5*std::atan2(2*xz,xx-zz))};
    }
};

struct Hit {
    Point a,b;
    double weight,quality;
    // A landmark supports just a small neighbourhood of its own projection.
    // Patch endpoints instead give a measured continuous interval.
    double radius;
};

struct Strip {
    std::vector<Hit> hits;
    Line line;
    double lo=0,hi=0,mass=0,quality=0,rms=0;
    std::vector<std::pair<double,double>> intervals;
    double span() const { return hi-lo; }
    void project() {
        lo=1e9;hi=-1e9;
        double residual=0;
        intervals.clear();
        for(const auto& hit:hits) {
            double u=line.along(hit.a),v=line.along(hit.b);
            if(u>v)std::swap(u,v);
            lo=std::min(lo,u);hi=std::max(hi,v);
            intervals.emplace_back(u-hit.radius,v+hit.radius);
            double a=line.offset(hit.a),b=line.offset(hit.b);
            residual+=hit.weight*(a*a+b*b)*.5;
        }
        rms=std::sqrt(residual/mass);
        std::sort(intervals.begin(),intervals.end());
    }
    void fit() {
        Moments m;
        quality=0;
        for(const auto& hit:hits) {
            m.add(hit.a,hit.weight*.5);m.add(hit.b,hit.weight*.5);
            quality+=hit.weight*hit.quality;
        }
        mass=m.mass;
        quality/=mass;
        for(const auto& hit:hits) {
            m.scatter(hit.a,hit.weight*.5);m.scatter(hit.b,hit.weight*.5);
        }
        line=m.line();
        project();
    }
    double coverage(double a,double b) const {
        if(a>b)std::swap(a,b);
        double total=0;
        for(auto span:intervals) {
            if(span.first>=b)break;
            total+=std::max(0.,std::min(b,span.second)-std::max(a,span.first));
            a=std::max(a,span.second);
        }
        return total;
    }
};

struct Sample { Point p; double height; };

// One representative per spatial cell avoids overweighting repeated AR
// landmarks or dense stereo texture on a single object. Reservoir sampling
// bounds the cost of the line search without favouring the first wall.
std::vector<Sample> samples(const double* cloud,int count,double floor,double height) {
    constexpr size_t budget=8000;
    std::unordered_set<uint64_t> cells;
    std::vector<Sample> points;
    std::mt19937 rng(814);
    auto quant=[](double x) { return uint64_t(std::floor(25*(x+10001))); };
    for(int i=0;i<count;i++) {
        const double* row=cloud+3*i;
        const double y=row[1]-floor;
        Point p{row[0],row[2]};
        if(!valid(p)||!(y>.12 && y<height-.12))continue;
        uint64_t key=quant(p.x)<<40 | quant(p.z)<<20 | quant(y);
        if(!cells.insert(key).second)continue;
        if(points.size()<budget)points.push_back({p,y});
        else {
            const size_t k=rng()%cells.size();
            if(k<budget)points[k]={p,y};
        }
    }
    return points;
}

// A vertical plane is a line in plan. Vote in normal angle and signed
// distance. Height diversity breaks ties against dense horizontal textures.
Line peak(const std::vector<Sample>& points) {
    Point center{};
    for(auto p:points)center=center+p.p;
    center=center*(1./points.size());
    struct Bin { int count=0;double bottom=1e9,top=0; };
    constexpr int half=900;
    constexpr double width=.09;
    std::array<Bin,half*2> votes;
    double best=0;
    Line result{};
    for(int k=0;k<180;k++) {
        const Point n=direction(k*degree);
        votes.fill({});
        for(auto s:points) {
            int bin=half+int(std::floor(dot(n,s.p-center)/width));
            if(bin<0 || bin>=int(votes.size()))continue;
            Bin& v=votes[bin];
            v.count++;
            v.bottom=std::min(v.bottom,s.height);v.top=std::max(v.top,s.height);
        }
        for(int i=0;i<int(votes.size());i++) {
            const auto& v=votes[i];
            if(v.count<7)continue;
            double score=v.count*(.35+.65*unit((v.top-v.bottom)/1.25));
            if(score>best) {
                best=score;
                result={center+n*((i-half+.5)*width),{-n.z,n.x}};
            }
        }
    }
    return result;
}

void findWalls(std::vector<Sample> points,std::vector<Strip>& strips) {
    const auto background=points;
    for(int step=0;step<24 && points.size()>=10;step++) {
        auto line=peak(points);
        if(length(line.axis)<.5)break;
        // Refine from the quantized peak to a continuous metric line.
        for(double band:{.11,.085,.07,.07}) {
            Moments m;
            auto weight=[&](Point p) {
                const double r=line.offset(p)/band;
                return r*r>=1?0.:(1-r*r)*(1-r*r);
            };
            for(auto s:points)m.add(s.p,weight(s.p));
            if(m.mass<3)break;
            for(auto s:points)m.scatter(s.p,weight(s.p));
            line=m.line();
        }
        std::vector<Sample> inliers;
        points.erase(std::remove_if(points.begin(),points.end(),[&](Sample s) {
            if(std::abs(line.offset(s.p))>.06)return false;
            inliers.push_back(s);
            return true;
        }),points.end());
        if(inliers.size()<10)continue;
        auto at=[&](Sample s){return line.along(s.p);};
        std::sort(inliers.begin(),inliers.end(),[&](Sample a,Sample b){return at(a)<at(b);});
        // A ray triangulated somewhere on an extension of a wall should
        // not move its corner. Require a small local cluster along the wall,
        // scaling the threshold with the sampling density of dense stereo.
        if(inliers.size()>=32) {
            std::vector<Sample> supported;
            size_t left=0,right=0;
            const size_t needed=std::max(size_t(inliers.size()<52 ? 2 : 3),inliers.size()/70);
            const double radius=inliers.size()<52 ? .29 : .22;
            for(auto s:inliers) {
                while(at(inliers[left])<at(s)-radius)left++;
                while(right<inliers.size() && at(inliers[right])<=at(s)+radius)right++;
                if(right-left>=needed)supported.push_back(s);
            }
            inliers=std::move(supported);
        }
        // Break at unsupported spans before fitting. Separate collinear
        // portions may later join if both agree on the same physical line.
        for(size_t start=0,end;start<inliers.size();start=end) {
            end=start+1;
            while(end<inliers.size() && at(inliers[end])-at(inliers[end-1])<1.25)end++;
            const size_t count=end-start;
            const double a=at(inliers[start]),b=at(inliers[end-1]),span=b-a;
            if(count<9 || span<.44)continue;
            double y=0,yy=0,last=-1e9;
            std::vector<double> heights;
            int columns=0,nearby=0;
            for(size_t i=start;i<end;i++) {
                double h=inliers[i].height;
                y+=h;yy+=h*h;
                heights.push_back(h);
                if(at(inliers[i])>last+.11) {last=at(inliers[i]);columns++;}
            }
            double spread=std::sqrt(std::max(0.,yy/count-(y/count)*(y/count)));
            if(spread<.2 || columns<4)continue;
            std::sort(heights.begin(),heights.end());
            size_t peakCount=0,left=0;
            for(size_t i=0;i<heights.size();i++) {
                while(heights[left]<heights[i]-.16)left++;
                peakCount=std::max(peakCount,i+1-left);
            }
            if(peakCount>.63*count)continue;
            for(auto p:background) {
                double gap=std::abs(line.offset(p.p));
                if(gap>.06 && gap<.19 && at(p)>=a && at(p)<=b)nearby++;
            }
            // A diffuse volume also casts votes in the accumulator. Require
            // a distinct peak above the local background on either side.
            if(double(nearby)>1.1*count)continue;
            double quality=(.5+.5*unit(spread/.58))*(.6+.4*unit(count/(span*11)));
            quality*=1-.3*nearby/count;
            Strip strip;
            for(size_t i=start;i<end;i++) {
                const Point p=inliers[i].p;
                strip.hits.push_back({p,p,quality*span/count,quality,.125});
            }
            strip.fit();
            if(strip.rms<.04)strips.push_back(std::move(strip));
        }
    }
}

void consolidate(std::vector<Strip>& strips) {
    std::stable_sort(strips.begin(),strips.end(),[](const Strip& a,const Strip& b) {
        return a.mass>b.mass;
    });
    std::vector<Strip> joined;
    for(auto& candidate:strips) {
        bool merged=false;
        for(auto& target:joined) {
            if(std::abs(cross(target.line.axis,candidate.line.axis))>std::sin(6*degree))continue;
            const Point a=candidate.line.at(candidate.lo),b=candidate.line.at(candidate.hi);
            if(std::abs(target.line.offset((a+b)*.5))>.085 ||
               std::max(std::abs(target.line.offset(a)),std::abs(target.line.offset(b)))>.135)continue;
            const double x=target.line.along(a),z=target.line.along(b);
            if(std::min(x,z)>target.hi+1.35 || std::max(x,z)<target.lo-1.35)continue;
            target.hits.insert(target.hits.end(),candidate.hits.begin(),candidate.hits.end());
            target.fit();merged=true;break;
        }
        if(!merged)joined.push_back(std::move(candidate));
    }
    strips=std::move(joined);
    strips.erase(std::remove_if(strips.begin(),strips.end(),[](const Strip& s) {
        return s.span()<.32 || s.rms>.068 || s.quality<.28;
    }),strips.end());
    if(strips.size()>maxWalls)strips.resize(maxWalls);

    // Share orientation among nearly parallel/perpendicular surfaces only.
    // A non-square bay or diagonal stays at its measured angle.
    std::vector<Point> directions;
    for(const auto& s:strips) {
        Point sum{};
        for(const auto& t:strips) {
            Point axis=t.line.axis;
            if(std::abs(dot(axis,s.line.axis))<.5)axis={-axis.z,axis.x};
            if(dot(axis,s.line.axis)<0)axis=axis*(-1);
            if(std::abs(cross(axis,s.line.axis))<std::sin(2.5*degree))
                sum=sum+axis*(t.mass*t.span());
        }
        directions.push_back(sum*(1/length(sum)));
    }
    for(size_t i=0;i<strips.size();i++) {
        auto& s=strips[i];
        const Point original=s.line.axis;
        const double limit=std::min(.06,s.rms+.025);
        s.line.axis=directions[i];s.project();
        if(s.rms>limit) {s.line.axis=original;s.project();}
    }
}

// For each oriented wall, link its far end to the near end of another
// observed wall. Intersections must be supported by both finite patches.
struct Join {
    int wall,enter;
    Point point;
    double gap;
};
using Links=std::vector<std::array<std::vector<Join>,2>>;

int endpoint(const Strip& s,Point p) {
    double t=s.line.along(p);
    int end=t>(s.lo+s.hi)*.5;
    double extra=end?t-s.hi:s.lo-t;
    if(extra>std::min(1.15,.30+.50*s.span()) || extra < -std::min(.48,.2*s.span()))return -1;
    return end;
}

Links connect(const std::vector<Strip>& strips) {
    Links graph(strips.size());
    for(int i=0;i<int(strips.size());i++)for(int j=0;j<i;j++) {
        const auto& a=strips[i];const auto& b=strips[j];
        const double den=cross(a.line.axis,b.line.axis);
        if(std::abs(den)<std::sin(20*degree))continue;
        Point p=a.line.at(cross(b.line.origin-a.line.origin,b.line.axis)/den);
        int x=endpoint(a,p),y=endpoint(b,p);
        if(x<0 || y<0 || !valid(p))continue;
        double gap=length(p-a.line.at(x?a.hi:a.lo))+length(p-b.line.at(y?b.hi:b.lo));
        graph[i][x].push_back({j,y,p,gap});
        graph[j][y].push_back({i,x,p,gap});
    }
    for(auto& ends:graph)for(auto& links:ends)
        std::stable_sort(links.begin(),links.end(),[](auto a,auto b){return a.gap<b.gap;});
    return graph;
}

double side(Point a,Point b,Point p) { return cross(b-a,p-a); }
bool crosses(Point a,Point b,Point c,Point d) {
    auto overlap=[](double i,double j,double k,double l) {
        return std::max(std::min(i,j),std::min(k,l))<=std::min(std::max(i,j),std::max(k,l))+1e-8;
    };
    return overlap(a.x,b.x,c.x,d.x) && overlap(a.z,b.z,c.z,d.z)
        && side(a,b,c)*side(a,b,d)<=1e-12 && side(c,d,a)*side(c,d,b)<=1e-12;
}

struct Edge {
    Point a;
    double quality,residual,observed;
};
using Outline=std::vector<Edge>;

bool interior(Point point,const Outline& loop) {
    bool inside=false;
    for(size_t i=0;i<loop.size();i++) {
        Point a=loop[i].a,b=loop[(i+1)%loop.size()].a;
        if((a.z>point.z)!=(b.z>point.z) &&
           point.x<a.x+(b.x-a.x)*(point.z-a.z)/(b.z-a.z))inside=!inside;
    }
    return inside;
}

struct Search {
    const std::vector<Strip>& strips;
    const Links graph;
    const std::vector<Point>& path;
    std::vector<Join> chain;
    Outline result;
    double best=0,second=0;
    int budget=60000;

    Search(const std::vector<Strip>& s,const std::vector<Point>& p)
        :strips(s),graph(connect(s)),path(p){}

    void score() {
        const int n=int(chain.size());
        Outline loop;
        double area=0,score=0,perimeter=0,observed=0;
        for(int i=0;i<n;i++) {
            const Strip& s=strips[chain[i].wall];
            Point p=chain[i].point,q=chain[(i+1)%n].point;
            for(int j=i+2;j<n;j++)
                if((j+1)%n!=i && crosses(p,q,chain[j].point,chain[(j+1)%n].point))return;
            double a=s.line.along(p),b=s.line.along(q);
            double distance=std::abs(a-b);
            if(distance<.26)return;
            double covered=s.coverage(a,b);
            if(covered<.38*distance)return;
            double quality=unit(s.quality*(.5+.5*covered/distance)/(1+180*s.rms*s.rms));
            if(quality<.18)return;
            loop.push_back({p,quality,s.rms,covered});
            area+=cross(p-chain[0].point,q-chain[0].point)*.5;
            perimeter+=distance;
            observed+=covered;
            score+=covered*quality-.16*chain[i].gap-.055;
        }
        // Positive winding selects one traversal of each loop.
        if(area<.55 || observed<.58*perimeter || score<=second)return;
        for(Point p:path)if(!interior(p,loop))return;
        if(score>best) {
            second=best;best=score;result=std::move(loop);
        } else second=score;
    }

    void walk(uint32_t used) {
        if(--budget<0)return;
        const int first=chain.front().wall;
        const auto prev=chain.back();
        for(const auto& next:graph[prev.wall][1-prev.enter]) {
            if(next.wall==first && next.enter==chain.front().enter && chain.size()>=3) {
                chain.front()=next;
                score();
            } else if(next.wall>first && !(used&(uint32_t(1)<<next.wall)) && chain.size()<maxCorners) {
                chain.push_back(next);
                walk(used|(uint32_t(1)<<next.wall));
                chain.pop_back();
            }
            if(budget<=0)return;
        }
    }

    Outline run() {
        // Start at the smallest wall index in each candidate. Traversing the
        // actual adjacency graph preserves re-entrant corners in an L or U.
        for(int i=0;i<int(strips.size());i++)for(int end:{0,1}) {
            if(graph[i][end].empty())continue;
            chain={{i,end,{},0}};
            walk(uint32_t(1)<<i);
            if(budget<=0)return {};
        }
        // Prefer a rescan if the evidence supports competing enclosures.
        if(second>.965*best)return {};
        return result;
    }
};
}

extern "C" int sf_room_fit(const double* walls,int wallCount,
                           const double* samplesXYZ,int sampleCount,
                           const double* path,int pathCount,
                           double floorY,double ceilingY,double* output,int capacity) {
    if(!output || capacity<3 || wallCount<0 || wallCount>2048 || sampleCount<0 ||
       sampleCount>500000 || pathCount<0 || pathCount>50000 ||
       (wallCount && !walls) || (sampleCount && !samplesXYZ) ||
       (pathCount && !path) || !std::isfinite(floorY))return 0;
    const double height=std::isnan(ceilingY)?6.:ceilingY-floorY;
    if(!(height>=1.2 && height<=30))return 0;
    try {
        std::vector<Point> positions;
        for(int i=0;i<pathCount;i++) {
            Point p{path[2*i],path[2*i+1]};
            if(!valid(p))return 0;
            positions.push_back(p);
        }
        std::vector<Strip> strips;
        for(int i=0;i<wallCount;i++) {
            const double* v=walls+7*i;
            Point a{v[0],v[1]},b{v[2],v[3]};
            if(!valid(a)||!valid(b)||!std::isfinite(v[4])||!std::isfinite(v[5])
               || !(v[6]>0 && v[6]<=1))continue;
            double span=length(b-a);
            double bottom=std::max(0.,v[4]-floorY),top=std::min(height,v[5]-floorY);
            if(span<.2 || top-bottom<.40)continue;
            double quality=v[6]*(.45+.55*unit((top-bottom)/1.8));
            Strip s;
            s.hits.push_back({a,b,span*quality,quality,0});
            s.fit();strips.push_back(std::move(s));
        }
        if(sampleCount>=10)findWalls(samples(samplesXYZ,sampleCount,floorY,height),strips);
        consolidate(strips);
        if(strips.size()<3)return 0;
        auto loop=Search(strips,positions).run();
        if(int(loop.size())>capacity)return 0;
        for(size_t i=0;i<loop.size();i++) {
            const auto& e=loop[i];
            double* row=output+5*i;
            row[0]=e.a.x;row[1]=e.a.z;row[2]=e.quality;
            row[3]=e.residual;row[4]=e.observed;
        }
        return int(loop.size());
    } catch(...) {return 0;}
}
