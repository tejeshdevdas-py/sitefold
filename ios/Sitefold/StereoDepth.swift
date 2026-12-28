import Foundation
import Metal
import simd

/// Plane sweep in rectified camera coordinates. The pyramid only seeds the
/// next level. The last pass evaluates the original luma samples for every
/// pixel and returns linear camera Z (zero when no depth was accepted).
final class StereoDepth {
    private enum Failure: LocalizedError {
        case calibration, overlap, metal, memory, execution

        var errorDescription: String? {
            switch self {
            case .calibration: return "Check the camera calibration and full-size photo dimensions."
            case .overlap: return "The selected views do not have enough parallax. Move between shots."
            case .metal: return "Full-resolution stereo requires Metal on this device."
            case .memory: return "There is not enough graphics memory for these photos. Close other apps and retry."
            case .execution: return "The device stopped stereo matching. Keep Sitefold open while it runs."
            }
        }
    }

    private let gpu: GPU?

    /// The scalar reference is for deterministic verification without a GPU.
    /// Never silently switch the user's survey to an impractical CPU job.
    init(forceCPU: Bool = false) throws {
        if forceCPU {
            gpu = nil
        } else {
            gpu = try GPU()
        }
    }

    /// The three rows convert (u,v,1,1/z) at the reference into a homogeneous
    /// pixel in another photo. Includes both rotations, principal points and
    /// potentially different focal lengths. The fourth row holds image bounds.
    private struct Warp {
        let u, v, w, size: SIMD4<Float>

        init(_ a: SurveyCamera, _ b: SurveyCamera) {
            let r = b.rotation * a.rotation.transpose
            let x = r.columns.0 / a.fx
            let y = r.columns.1 / a.fy
            let z = r.columns.2 - x * a.cx - y * a.cy
            let t = b.rotation * (a.center - b.center)
            let depth = SIMD4<Float>(x.z, y.z, z.z, t.z)
            u = SIMD4<Float>(x.x, y.x, z.x, t.x) * b.fx + depth * b.cx
            v = SIMD4<Float>(x.y, y.y, z.y, t.y) * b.fy + depth * b.cy
            w = depth
            let width = Float(b.width), height = Float(b.height)
            size = SIMD4<Float>(width, height, 1 / width, 1 / height)
        }

        @inline(__always) func project(_ position: SIMD4<Float>) -> SIMD3<Float> {
            SIMD3(simd_dot(u, position), simd_dot(v, position), simd_dot(w, position))
        }
    }

    /// SIMD4 members keep the byte layout identical in Swift and Metal.
    private struct Parameters {
        let first, second, third: Warp
        let image: SIMD4<Float>       // width, height, min/max inverse depth
        var control: SIMD4<UInt32>    // current level, top level, bins, view count
        var tile: SIMD4<UInt32>       // origin and extent in current-level pixels
    }

    func estimate(reference: SurveyCamera, image: SurveyLuma,
                  neighbors: [(SurveyCamera, SurveyLuma)]) throws -> [Float] {
        try Task.checkCancellation()
        guard neighbors.count >= 2 else { throw Failure.overlap }
        let views = Array(neighbors.prefix(3))
        for (c, luma) in [(reference, image)] + views {
            guard c.width == luma.width, c.height == luma.height,
                  (16...16384).contains(c.width), (16...16384).contains(c.height),
                  c.width * c.height <= 64_000_000, luma.bytes.count == c.width * c.height,
                  c.fx.isFinite, c.fy.isFinite, c.fx > 0, c.fy > 0,
                  c.cx.isFinite, c.cy.isFinite else { throw Failure.calibration }
        }
        let low = 1 / reference.far, high = 1 / reference.near
        guard low > 0, high > low, high.isFinite else { throw Failure.calibration }
        let w = Float(reference.width), h = Float(reference.height)
        let warps = views.map { Warp(reference, $0.0) }
        var span: [Float] = []
        for warp in warps {
            for y: Float in [0.2, 0.5, 0.8] {
                for x: Float in [0.2, 0.5, 0.8] {
                    let p = warp.project(SIMD4<Float>(x * w, y * h, 1, low))
                    let q = warp.project(SIMD4<Float>(x * w, y * h, 1, high))
                    guard p.z > 0.01, q.z > 0.01 else { continue }
                    let distance = simd_length(p / p.z - q / q.z)
                    if distance.isFinite { span.append(distance) }
                }
            }
        }
        guard !span.isEmpty else { throw Failure.overlap }
        span.sort()
        // Pick a level at which a coarse sweep can resolve the disparity.
        let disparity = span[3 * span.count / 4]
        guard disparity > 0.4 else { throw Failure.overlap }
        var top = 0
        while top < 5, disparity > 40 * Float(1 << top),
              min(reference.width, reference.height) >> (top + 1) >= 24 { top += 1 }
        let bins = max(12, Int(min(144, ceil(disparity * 1.4 / Float(1 << top)))))
        let parameters = Parameters(
            first: warps[0], second: warps[1], third: warps.last!,
            image: SIMD4(w, h, low, high),
            control: SIMD4(0, UInt32(top), UInt32(bins), UInt32(views.count)),
            tile: .zero
        )
        let images = [image] + views.map { $0.1 }
        if let gpu { return try gpu.compute(parameters, images) }
        return try Self.referenceDepth(parameters, images)
    }

    // MARK: - Metal

    private final class GPU {
        let device: MTLDevice
        let queue: MTLCommandQueue
        let pipeline: MTLComputePipelineState

        init() throws {
            guard let device = MTLCreateSystemDefaultDevice(),
                  let queue = device.makeCommandQueue() else { throw Failure.metal }
            self.device = device
            self.queue = queue
            let library = try device.makeLibrary(source: StereoDepth.metalSource, options: nil)
            guard let function = library.makeFunction(name: "stereoDepth") else { throw Failure.metal }
            pipeline = try device.makeComputePipelineState(function: function)
        }

        func finish(_ buffer: MTLCommandBuffer) throws {
            buffer.commit()
            buffer.waitUntilCompleted()
            try Task.checkCancellation()
            guard buffer.status == .completed else { throw buffer.error ?? Failure.execution }
        }

        func textures(_ images: [SurveyLuma], levels: Int) throws -> [MTLTexture] {
            var textures: [MTLTexture] = []
            guard let command = queue.makeCommandBuffer(),
                  let blit = command.makeBlitCommandEncoder() else { throw Failure.execution }
            for image in images {
                try Task.checkCancellation()
                let descriptor = MTLTextureDescriptor.texture2DDescriptor(
                    pixelFormat: .r8Unorm, width: image.width, height: image.height, mipmapped: levels > 1)
                descriptor.mipmapLevelCount = levels
                descriptor.usage = .shaderRead
                descriptor.storageMode = .shared
                #if os(macOS)
                if !device.hasUnifiedMemory { descriptor.storageMode = .managed }
                #endif
                guard let texture = device.makeTexture(descriptor: descriptor) else { throw Failure.memory }
                image.bytes.withUnsafeBytes { bytes in
                    texture.replace(region: MTLRegionMake2D(0, 0, image.width, image.height),
                                    mipmapLevel: 0, withBytes: bytes.baseAddress!, bytesPerRow: image.width)
                }
                if levels > 1 { blit.generateMipmaps(for: texture) }
                textures.append(texture)
            }
            blit.endEncoding()
            try finish(command)
            return textures
        }

        func compute(_ initial: Parameters, _ images: [SurveyLuma]) throws -> [Float] {
            let width = images[0].width, height = images[0].height
            let top = Int(initial.control.y)
            let textures = try textures(images, levels: top + 1)
            // Two coarse pixels of overlap cover the propagation footprint.
            // Source patches always sample the entire photograph, even when
            // the epipolar line crosses the boundary of the current tile.
            let side = 512, halo = 2 << top
            let bytes = (side + 2 * halo) * (side + 2 * halo) * MemoryLayout<SIMD2<Float>>.stride
            guard let a = device.makeBuffer(length: bytes, options: .storageModeShared),
                  let b = device.makeBuffer(length: bytes, options: .storageModeShared) else {
                throw Failure.memory
            }
            let buffers = [a, b]
            var result = [Float](repeating: 0, count: width * height)
            for y in stride(from: 0, to: height, by: side) {
                for x in stride(from: 0, to: width, by: side) {
                    try Task.checkCancellation()
                    try autoreleasepool {
                        let left = max(0, x - halo), upper = max(0, y - halo)
                        let w = min(width, x + side + halo) - left
                        let h = min(height, y + side + halo) - upper
                        guard let command = queue.makeCommandBuffer() else { throw Failure.execution }
                        var params = initial
                        for lod in stride(from: top, through: 0, by: -1) {
                            let scale = 1 << lod
                            let cols = (w + scale - 1) >> lod, rows = (h + scale - 1) >> lod
                            params.control.x = UInt32(lod)
                            params.tile = SIMD4(UInt32(left >> lod), UInt32(upper >> lod), UInt32(cols), UInt32(rows))
                            guard let encoder = command.makeComputeCommandEncoder() else { throw Failure.execution }
                            encoder.setComputePipelineState(pipeline)
                            for i in 0..<4 { encoder.setTexture(textures[min(i, textures.count - 1)], index: i) }
                            encoder.setBytes(&params, length: MemoryLayout<Parameters>.stride, index: 0)
                            encoder.setBuffer(buffers[(lod + 1) % 2], offset: 0, index: 1)
                            encoder.setBuffer(buffers[lod % 2], offset: 0, index: 2)
                            let group = MTLSize(width: 8, height: min(8, pipeline.maxTotalThreadsPerThreadgroup / 8), depth: 1)
                            encoder.dispatchThreadgroups(
                                MTLSize(width: (cols + group.width - 1) / group.width,
                                        height: (rows + group.height - 1) / group.height, depth: 1),
                                threadsPerThreadgroup: group)
                            encoder.endEncoding()
                        }
                        try finish(command)
                        let pixels = a.contents().assumingMemoryBound(to: SIMD2<Float>.self)
                        for row in y..<min(y + side, height) {
                            let src = (row - upper) * w - left
                            let dst = row * width
                            for column in x..<min(x + side, width) {
                                result[dst + column] = pixels[src + column].x
                            }
                        }
                    }
                }
            }
            return result
        }
    }

    // MSL uses nearest mip selection and bilinear interpolation inside one
    // level. The patch warps each tap separately, accounting for camera roll,
    // differing focal lengths and oblique views of a reference depth plane.
    static let metalSource = """
    #include <metal_stdlib>
    using namespace metal;

    struct Warp { float4 u, v, w, size; };
    struct Parameters {
        Warp first, second, third;
        float4 image;
        uint4 control, tile;
    };
    struct ReferenceSamples {
        float2 position;
        float spacing, variance;
        float samples[9];
    };
    constexpr sampler imageSampler(coord::normalized, address::clamp_to_edge,
                                   filter::linear, mip_filter::nearest);
    constant float2 offsets[9] = {
        float2(0,0), float2(-2,0), float2(2,0), float2(0,-2), float2(0,2),
        float2(-1,-1), float2(1,-1), float2(-1,1), float2(1,1)
    };

    inline float correlation(texture2d<float> image, constant Warp &m,
                             thread const ReferenceSamples &reference,
                             float inverseZ, float lod) {
        float4 q = float4(reference.position, 1, inverseZ);
        float3 center = float3(dot(m.u, q), dot(m.v, q), dot(m.w, q));
        float3 dx = float3(m.u.x, m.v.x, m.w.x) * reference.spacing;
        float3 dy = float3(m.u.y, m.v.y, m.w.y) * reference.spacing;
        float sum = 0, squares = 0, crossTerm = 0;
        for (int i = 0; i < 9; ++i) {
            float3 h = center + offsets[i].x * dx + offsets[i].y * dy;
            if (h.z <= 1e-5f) return -2;
            float2 uv = h.xy / h.z;
            if (any(uv < 0.f) || any(uv > m.size.xy - 1.f)) return -2;
            float gray = image.sample(imageSampler, (uv + 0.5f) * m.size.zw, level(lod)).r;
            sum += gray;
            squares += gray * gray;
            crossTerm += gray * reference.samples[i];
        }
        float variance = squares - sum * sum / 9.f;
        if (variance < 0.00024f) return -2;
        return clamp(crossTerm * rsqrt(variance * reference.variance), -1.f, 1.f);
    }

    inline float agreement(texture2d<float> a, texture2d<float> b, texture2d<float> c,
                           constant Parameters &p, thread const ReferenceSamples &reference,
                           float inverseZ) {
        float lod = float(p.control.x);
        float first = correlation(a, p.first, reference, inverseZ, lod);
        float second = correlation(b, p.second, reference, inverseZ, lod);
        float high = max(first, second), low = min(first, second);
        if (p.control.w > 2) {
            float third = correlation(c, p.third, reference, inverseZ, lod);
            low = max(low, min(high, third));
            high = max(high, third);
        }
        // Require two independent support cameras, discounting the one
        // occluded view at a roof edge, chimney or projecting balcony.
        return low < 0.05f ? -2.f : 0.6f * low + 0.4f * high;
    }

    kernel void stereoDepth(texture2d<float> image [[texture(0)]],
                            texture2d<float> a [[texture(1)]],
                            texture2d<float> b [[texture(2)]],
                            texture2d<float> c [[texture(3)]],
                            constant Parameters &p [[buffer(0)]],
                            device const float2 *previous [[buffer(1)]],
                            device float2 *output [[buffer(2)]],
                            uint2 pixel [[thread_position_in_grid]]) {
        if (any(pixel >= p.tile.zw)) return;
        uint index = pixel.y * p.tile.z + pixel.x;
        output[index] = float2(0);
        uint lod = p.control.x;
        float scale = float(1u << lod);
        ReferenceSamples reference;
        reference.spacing = scale;
        reference.position = (float2(pixel + p.tile.xy) + 0.5f) * scale - 0.5f;
        if (any(reference.position < 2 * scale) ||
            any(reference.position > p.image.xy - 1.f - 2 * scale)) return;
        float mean = 0;
        for (int i = 0; i < 9; ++i) {
            float2 uv = (reference.position + offsets[i] * scale + 0.5f) / p.image.xy;
            float gray = image.sample(imageSampler, uv, level(float(lod))).r;
            reference.samples[i] = gray;
            mean += gray / 9.f;
        }
        reference.variance = 0;
        for (int i = 0; i < 9; ++i) {
            reference.samples[i] -= mean;
            reference.variance += reference.samples[i] * reference.samples[i];
        }
        if (reference.variance < (lod == 0 ? 0.0009f : 0.00024f)) return;
        uint bins = p.control.z << (p.control.y - lod);
        float stepSize = (p.image.w - p.image.z) / float(bins);
        float2 seed = float2(0), other = float2(0);
        if (lod < p.control.y) {
            uint2 parentSize = (p.tile.zw + 1u) / 2u;
            uint2 origin = pixel / 2u;
            seed = previous[origin.y * parentSize.x + origin.x];
            // Keep the strongest disagreeing parent. It can be a narrow
            // roof return which straddles the boundary of the coarse cell.
            for (int j = -1; j <= 1; ++j) {
                for (int i = -1; i <= 1; ++i) {
                    int2 at = int2(origin) + int2(i, j);
                    if (any(at < 0) || any(at >= int2(parentSize))) continue;
                    float2 candidate = previous[uint(at.y) * parentSize.x + uint(at.x)];
                    if (candidate.y > other.y && (seed.x == 0 || abs(candidate.x - seed.x) > 3 * stepSize)) {
                        other = candidate;
                    }
                }
            }
            if (seed.x == 0) { seed = other; other = float2(0); }
        }
        // Re-seed unsupported cells on levels where the full sweep fits
        // the search budget. Fine pixels never inherit an unverified depth.
        if (seed.x == 0 && bins > 144) return;
        int n = seed.x == 0 ? int(bins) : 6;
        float start = seed.x == 0 ? p.image.z : seed.x - 3 * stepSize;
        float best = -2, second = -2, bestZ = 0, left = -2, right = -2;
        for (int pass = 0; pass < 2; ++pass) {
            if (pass == 1) {
                if (other.x <= 0) break;
                start = other.x - stepSize;
                n = 2;
            }
            float prior = -2, older = -2;
            int peak = -2;
            for (int i = 0; i <= n; ++i) {
                float z = start + float(i) * stepSize;
                float score = -2;
                if (z >= p.image.z && z <= p.image.w) {
                    score = agreement(a, b, c, p, reference, z);
                }
                if (score > best) {
                    if (pass == 1 && peak < 0 && abs(z - bestZ) > stepSize * 1.5f) {
                        second = max(second, best);
                    }
                    best = score;
                    bestZ = z;
                    left = prior;
                    right = -2;
                    peak = i;
                    second = max(second, older);
                } else if (i == peak + 1) {
                    right = score;
                } else if (abs(z - bestZ) > stepSize * 1.5f) {
                    second = max(second, score);
                }
                older = max(older, prior);
                prior = score;
            }
        }
        if (best < (lod == 0 ? 0.73f : 0.38f)) return;
        if (lod == 0 && best - second < 0.014f && best < 0.96f) return;
        float curvature = 2 * best - left - right;
        if (left > -1 && right > -1 && curvature > 0.0001f) {
            bestZ += stepSize * clamp((right - left) * 0.5f / curvature, -0.5f, 0.5f);
        }
        output[index] = float2(lod == 0 ? 1.f / bestZ : bestZ, best);
    }
    """

    // MARK: - Scalar reference for macOS test hosts without a Metal device

    private struct Plane {
        let w, h: Int
        let factor: SIMD2<Float>
        let pixels: [UInt8]

        init(_ image: SurveyLuma) {
            w = image.width
            h = image.height
            pixels = Array(image.bytes)
            factor = SIMD2(repeating: 1)
        }

        init(_ previous: Plane, base: SurveyLuma) {
            w = max(1, previous.w / 2)
            h = max(1, previous.h / 2)
            factor = SIMD2(Float(w) / Float(base.width), Float(h) / Float(base.height))
            var gray: [UInt8] = []
            gray.reserveCapacity(w * h)
            for y in 0..<h {
                for x in 0..<w {
                    let center = SIMD2<Float>(Float(x) + 0.5, Float(y) + 0.5) / factor - 0.5
                    gray.append(UInt8(clamping: Int((255 * previous.gray(center)).rounded())))
                }
            }
            pixels = gray
        }

        @inline(__always) func gray(_ location: SIMD2<Float>) -> Float {
            let p = (location + 0.5) * factor - 0.5
            let x = min(Float(w - 1), max(0, p.x))
            let y = min(Float(h - 1), max(0, p.y))
            let l = Int(x), r = min(w - 1, l + 1)
            let t = Int(y) * w, b = min((h - 1) * w, t + w)
            let dx = x - Float(l), dy = y - Float(Int(y))
            let top = Float(pixels[t + l]) * (1 - dx) + Float(pixels[t + r]) * dx
            let bottom = Float(pixels[b + l]) * (1 - dx) + Float(pixels[b + r]) * dx
            return (top * (1 - dy) + bottom * dy) / 255
        }
    }

    private static let taps: [SIMD2<Float>] = [
        .zero, SIMD2(-2, 0), SIMD2(2, 0), SIMD2(0, -2), SIMD2(0, 2),
        SIMD2(-1, -1), SIMD2(1, -1), SIMD2(-1, 1), SIMD2(1, 1)
    ]

    private struct Patch {
        let point: SIMD2<Float>
        let scale: Float
        var energy: Float = 0
        var intensity = SIMD16<Float>.zero

        init(_ image: Plane, at p: SIMD2<Float>, scale: Float) {
            point = p
            self.scale = scale
            var mean: Float = 0
            for i in 0..<9 {
                let v = image.gray(p + taps[i] * scale)
                intensity[i] = v
                mean += v / 9
            }
            for i in 0..<9 {
                intensity[i] -= mean
                energy += intensity[i] * intensity[i]
            }
        }

        @inline(__always) func match(_ image: Plane, _ warp: Warp, _ rho: Float) -> Float {
            let center = warp.project(SIMD4<Float>(point.x, point.y, 1, rho))
            let dx = SIMD3<Float>(warp.u.x, warp.v.x, warp.w.x) * scale
            let dy = SIMD3<Float>(warp.u.y, warp.v.y, warp.w.y) * scale
            var sum: Float = 0, squares: Float = 0, product: Float = 0
            for i in 0..<9 {
                let h = center + dx * taps[i].x + dy * taps[i].y
                guard h.z > 0.00001 else { return -2 }
                let uv = SIMD2(h.x, h.y) / h.z
                guard uv.x >= 0, uv.y >= 0, uv.x <= warp.size.x - 1,
                      uv.y <= warp.size.y - 1 else { return -2 }
                let v = image.gray(uv)
                sum += v
                squares += v * v
                product += v * intensity[i]
            }
            let variance = squares - sum * sum / 9
            guard variance >= 0.00024 else { return -2 }
            return min(1, max(-1, product / sqrt(variance * energy)))
        }

        func score(_ photos: [Plane], _ p: Parameters, _ rho: Float) -> Float {
            let a = match(photos[1], p.first, rho)
            let b = match(photos[2], p.second, rho)
            var high = max(a, b), low = min(a, b)
            if photos.count > 3 {
                let c = match(photos[3], p.third, rho)
                low = max(low, min(high, c))
                high = max(high, c)
            }
            return low < 0.05 ? -2 : 0.6 * low + 0.4 * high
        }

        func solve(_ photos: [Plane], _ p: Parameters, lod: Int, bins: Int, step: Float,
                   seed: Float, alternate: Float) -> SIMD2<Float> {
            var best: Float = -2, second: Float = -2, bestZ: Float = 0
            var left: Float = -2, right: Float = -2
            for pass in 0...(alternate > 0 ? 1 : 0) {
                let start = pass == 1 ? alternate - step : seed == 0 ? p.image.z : seed - 3 * step
                let count = pass == 1 ? 2 : seed == 0 ? bins : 6
                var prior: Float = -2, older: Float = -2, peak = -2
                for i in 0...count {
                    let z = start + Float(i) * step
                    let value = z >= p.image.z && z <= p.image.w ? score(photos, p, z) : -2
                    if value > best {
                        if pass == 1 && peak < 0 && abs(z - bestZ) > step * 1.5 {
                            second = max(second, best)
                        }
                        best = value
                        bestZ = z
                        left = prior
                        right = -2
                        peak = i
                        second = max(second, older)
                    } else if i == peak + 1 {
                        right = value
                    } else if abs(z - bestZ) > step * 1.5 {
                        second = max(second, value)
                    }
                    older = max(older, prior)
                    prior = value
                }
            }
            if best < (lod == 0 ? 0.73 : 0.38) { return .zero }
            if lod == 0 && best - second < 0.014 && best < 0.96 { return .zero }
            let curvature = 2 * best - left - right
            if left > -1 && right > -1 && curvature > 0.0001 {
                bestZ += step * min(0.5, max(-0.5, (right - left) * 0.5 / curvature))
            }
            return SIMD2(lod == 0 ? 1 / bestZ : bestZ, best)
        }
    }

    private static func referenceDepth(_ p: Parameters, _ images: [SurveyLuma]) throws -> [Float] {
        let width = images[0].width, height = images[0].height
        let top = Int(p.control.y)
        var levels = [images.map { Plane($0) }]
        for level in 0..<top {
            try Task.checkCancellation()
            levels.append(images.indices.map { Plane(levels[level][$0], base: images[$0]) })
        }
        var previous = [SIMD2<Float>]()
        for level in stride(from: top, through: 0, by: -1) {
            let divisor = 1 << level, spacing = Float(divisor)
            let cols = (width + divisor - 1) / divisor, rows = (height + divisor - 1) / divisor
            let pw = (cols + 1) / 2, ph = (rows + 1) / 2
            let bins = Int(p.control.z) << (top - level)
            let step = (p.image.w - p.image.z) / Float(bins)
            let photos = levels[level]
            var depths = [SIMD2<Float>](repeating: .zero, count: cols * rows)
            for y in 0..<rows {
                try Task.checkCancellation()
                let v = (Float(y) + 0.5) * spacing - 0.5
                guard v >= 2 * spacing, v <= p.image.y - 1 - 2 * spacing else { continue }
                for x in 0..<cols {
                    let u = (Float(x) + 0.5) * spacing - 0.5
                    guard u >= 2 * spacing, u <= p.image.x - 1 - 2 * spacing else { continue }
                    let patch = Patch(photos[0], at: SIMD2(u, v), scale: spacing)
                    guard patch.energy >= (level == 0 ? 0.0009 : 0.00024) else { continue }
                    var seed = SIMD2<Float>.zero, alternate = SIMD2<Float>.zero
                    if level < top {
                        seed = previous[(y / 2) * pw + x / 2]
                        for j in max(0, y / 2 - 1)...min(ph - 1, y / 2 + 1) {
                            for i in max(0, x / 2 - 1)...min(pw - 1, x / 2 + 1) {
                                let other = previous[j * pw + i]
                                if other.y > alternate.y && (seed.x == 0 || abs(other.x - seed.x) > 3 * step) {
                                    alternate = other
                                }
                            }
                        }
                        if seed.x == 0 { seed = alternate; alternate = .zero }
                    }
                    if seed.x == 0 && bins > 144 { continue }
                    depths[y * cols + x] = patch.solve(photos, p, lod: level, bins: bins,
                                                       step: step, seed: seed.x, alternate: alternate.x)
                }
            }
            previous = depths
        }
        return previous.map { $0.x }
    }
}
