#ifndef SITEFOLD_VISION_H
#define SITEFOLD_VISION_H
#include <stdint.h>
#ifdef __cplusplus
extern "C" {
#endif

// One job is owned by one caller. No callback or pixel buffer is retained.
void* sf_create(void);
void sf_destroy(void* job);
int sf_append(void* job,const uint8_t* pixels,int width,int height,int stride,
              int lensGroup,double focalPixels);
typedef int (*SFProgress)(void* context,int stage,int done,int total);
// Returns 1 on success, 0 for insufficient geometry, -1 for cancellation,
// -2 for a processing failure. Return nonzero from progress to cancel.
int sf_estimate(void* job,SFProgress progress,void* context);
// Rotation (row-major), centre, focal, k1, near, far, RMS error, track count.
int sf_camera(void* job,int index,double* output,int capacity);
#ifdef __cplusplus
}
#endif
#endif
