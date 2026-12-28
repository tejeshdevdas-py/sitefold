#ifndef SITEFOLD_ROOM_H
#define SITEFOLD_ROOM_H
#ifdef __cplusplus
extern "C" {
#endif

// Y up, metres. Each count is a row count. Empty inputs may be null.
// walls: x1,z1,x2,z2,minY,maxY,weight. samples: x,y,z. path: x,z.
// Pass NaN for an unknown ceiling. Returns zero if there is no supported
// enclosure. Otherwise returns the number of ordered vertices and writes
// x,z,support,residual,observedLength per vertex (outgoing edge).
int sf_room_fit(const double* walls, int wallCount,
                const double* samples, int sampleCount,
                const double* path, int pathCount,
                double floorY, double ceilingY,
                double* output, int capacity);

#ifdef __cplusplus
}
#endif
#endif
