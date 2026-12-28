import Foundation
import simd

/// Fuse depths in the cameras' native sampling lattices. The mesh remains
/// projective until emission, so each patch has one well-defined source image
/// and preserves its fractional coverage at dormers, eaves and setbacks.
enum SurveyFusion {
    static func fuse(cameras: [SurveyCamera], neighbors: [[Int]],
                     load: (Int) throws -> SurveyDepth,
                     emit: (SurveyPatch) throws -> Void, preview: Bool,
                     progress: ((Int) -> Void)? = nil) throws {
        guard cameras.count == neighbors.count else { throw Failure.inconsistent }
        var cellsLeft = 94_000
        var camerasLeft = neighbors.filter { !$0.isEmpty }.count
        for i in cameras.indices {
            try Task.checkCancellation()
            guard !neighbors[i].isEmpty else { continue }
            // Return the unused share of empty or partially covered views
            // to later ones without exceeding the preview's face budget.
            let budget = cellsLeft / camerasLeft
            camerasLeft -= 1
            if preview && budget == 0 { continue }
            let source = cameras[i]
            let field = try load(i)
            guard try usable(field, source) else { continue }
            progress?(i)
            var peers = [Peer]()
            var seen: Set<Int> = [i]
            for j in neighbors[i] where seen.insert(j).inserted {
                guard cameras.indices.contains(j) else { throw Failure.inconsistent }
                let other = try load(j)
                guard try usable(other, cameras[j]) else { continue }
                peers.append(Peer(index: j, camera: cameras[j], field: other, relativeTo: source))
                if peers.count == 4 { break }
            }
            guard !peers.isEmpty else { continue }

            let sampler = Sampler(index: i, camera: source, field: field, peers: peers)
            let lattice = Lattice(camera: source, maximumCells: preview ? sampler.previewCells(budget) : nil)
            var mesh = Batch(camera: i)
            var previous: Band?
            // One band of look-ahead is enough to stitch every internal
            // quadtree edge. Never keep a second whole-image surface in RAM.
            for y in stride(from: 0, to: lattice.height - 1, by: Band.size) {
                try Task.checkCancellation()
                var next = try Band(sampler: sampler, grid: lattice, y: y)
                if var earlier = previous {
                    previous = nil
                    earlier.join(&next)
                    try earlier.triangulate(using: sampler, mesh: &mesh, emit: emit)
                }
                previous = next
            }
            if let last = previous {
                try last.triangulate(using: sampler, mesh: &mesh, emit: emit)
            }
            try mesh.flush(emit)
            if preview { cellsLeft -= (mesh.faces + 1) / 2 }
        }
    }

    private enum Failure: LocalizedError {
        case inconsistent
        var errorDescription: String? { "The camera calibration and depth maps do not match." }
    }

    private static func usable(_ field: SurveyDepth, _ camera: SurveyCamera) throws -> Bool {
        if field.width == 0 { return false }
        guard field.width == camera.width, field.height == camera.height,
              (2...65_536).contains(field.width), (2...65_536).contains(field.height),
              field.bytes.count == 4 * field.width * field.height,
              camera.fx > 0, camera.fy > 0, camera.fx.isFinite, camera.fy.isFinite,
              camera.cx.isFinite, camera.cy.isFinite, camera.near > 0,
              camera.far.isFinite, camera.far > camera.near else { throw Failure.inconsistent }
        return true
    }

    private struct Peer {
        let index: Int
        let camera: SurveyCamera
        let field: SurveyDepth
        let rotation: simd_float3x3
        let offset: SIMD3<Float>
        let reverseOffset: SIMD3<Float>

        init(index: Int, camera: SurveyCamera, field: SurveyDepth, relativeTo ref: SurveyCamera) {
            self.index = index
            self.camera = camera
            self.field = field
            rotation = camera.rotation * ref.rotation.transpose
            offset = camera.rotation * (ref.center - camera.center)
            reverseOffset = ref.rotation * (ref.center - camera.center)
        }
    }

    // Higher projected sampling density and distance from the lens margins
    // win. Compare both cameras at the same 3D point, even when their depth
    // estimates differ. This gives coincident observations one owner.
    @inline(__always)
    private static func quality(_ c: SurveyCamera, _ x: Float, _ y: Float, _ d: Float) -> Float {
        let u = (x + 0.5) / Float(c.width) - 0.5
        let v = (y + 0.5) / Float(c.height) - 0.5
        return (1 - 1.5 * (u*u + v*v)) * c.fx * c.fy / (d*d)
    }

    private struct Sampler {
        let index: Int
        let camera: SurveyCamera
        let field: SurveyDepth
        let peers: [Peer]

        // Return positive depth for the texture owner, negative depth for
        // supported overlap and zero for unsupported samples. A z agreement
        // alone is insufficient at long baselines. Bound the return trip
        // to the reference image as well as the relative depth difference.
        @inline(__always)
        func depth(_ x: Int, _ y: Int) -> Float {
            let z = field.z(x, y)
            guard z >= camera.near && z <= camera.far else { return 0 }
            let ray = SIMD3((Float(x) - camera.cx) / camera.fx, (Float(y) - camera.cy) / camera.fy, 1)
            let ref = ray * z
            let score = quality(camera, Float(x), Float(y), z)
            var owned = true
            var sum = z, mass: Float = 1
            var votes = 0, conflicts = 0
            for peer in peers {
                let p = peer.rotation * ref + peer.offset
                let other = peer.camera
                if !(p.z >= other.near && p.z <= other.far) { continue }
                let u = other.fx * p.x / p.z + other.cx
                let v = other.fy * p.y / p.z + other.cy
                guard u >= 0, v >= 0, u <= Float(other.width - 1), v <= Float(other.height - 1) else { continue }
                let measured = peer.field.z(Int(u + 0.5), Int(v + 0.5))
                if !(measured >= other.near && measured <= other.far) { continue }

                // Reproject at the projected subpixel location, borrowing
                // only the peer's depth. A closer surface can occlude this
                // one. A farther one contradicts it in free space.
                let delta = (measured - p.z) / p.z
                let t = peer.reverseOffset
                let corrected = z + (z + t.z) * delta
                let bx = (t.x - ray.x * t.z) * camera.fx
                let by = (t.y - ray.y * t.z) * camera.fy
                let baseline2 = bx*bx + by*by
                let drift2 = delta * delta * baseline2
                if abs(delta) > 0.018 || drift2 > 4 * corrected * corrected || corrected <= 0 {
                    if delta > 0 { conflicts += 1 }
                    continue
                }
                let peerScore = quality(other, u, v, p.z)
                if peerScore > score * 1.0001 || (abs(peerScore - score) <= score * 0.0001 && peer.index < index) {
                    owned = false
                }
                // A second photo from the same optical centre supplies no parallax.
                guard baseline2 > z * z else { continue }
                let w = 1 / (1 + drift2 / (corrected * corrected))
                sum += corrected * w
                mass += w
                votes += 1
            }
            guard votes > 0 && votes >= conflicts else { return 0 }
            let fused = sum / mass
            return owned ? fused : -fused
        }

        // Adapt the preview's probe spacing to local depth availability.
        // A sparse wall of supported clusters should not disappear because
        // all of the intervening lattice points fell between those clusters.
        func previewCells(_ budget: Int) -> Int {
            var supported = 0
            // Jitter a regular grid so that repeated patterns do not alias it.
            for i in 0..<256 {
                let x = ((i % 16) * 16 + (i * 13 + i / 16 * 7) % 16) * camera.width / 256
                let y = ((i / 16) * 16 + (i * 11 + i / 16 * 3) % 16) * camera.height / 256
                if depth(x, y) != 0 { supported += 1 }
            }
            if supported >= 96 { return budget }
            // Bound the density correction on small images and when most
            // samples saw sky. A missed probe never discards a whole view.
            let maxSpacing = min(16, max(1, min(camera.width, camera.height) / 16))
            let pixels = (camera.width - 1) * (camera.height - 1)
            let bySupport = pixels * supported / (256 * 16)
            return min(budget, max(bySupport, pixels / (maxSpacing * maxSpacing)))
        }

        // Search small square rings around an empty preview sample. Keep the
        // actual hit coordinates for both geometry and texture projection.
        func near(_ x: Int, _ y: Int, radius: Int) -> (Float, SIMD2<Float>) {
            let direct = depth(x, y)
            if direct == 0 && radius > 0 {
                for r in 1...radius {
                    for k in -r..<r {
                        for (i, j) in [(x+k,y-r), (x+r,y+k), (x-k,y+r), (x-r,y-k)] {
                            let d = depth(i, j)
                            if d != 0 { return (d, SIMD2(Float(i), Float(j))) }
                        }
                    }
                }
            }
            return (direct, SIMD2(Float(x), Float(y)))
        }
    }

    private struct Lattice {
        let width, height: Int
        let sx, sy: Float
        let preview: Bool
        let pitch: Float

        init(camera: SurveyCamera, maximumCells: Int?) {
            let w = camera.width - 1, h = camera.height - 1
            preview = maximumCells != nil
            if let limit = maximumCells, w * h > limit {
                let scale = sqrt(Double(limit) / Double(w * h))
                let nx = min(limit, max(1, Int(Double(w) * scale)))
                width = nx + 1
                height = min(h, max(1, limit / nx)) + 1
            } else {
                width = camera.width
                height = camera.height
            }
            sx = Float(w) / Float(width - 1)
            sy = Float(h) / Float(height - 1)
            pitch = 1 / min(camera.fx, camera.fy)
        }

        @inline(__always)
        func pixel(_ i: Int, _ j: Int) -> SIMD2<Float> {
            SIMD2((Float(i) * sx).rounded(), (Float(j) * sy).rounded())
        }
    }

    private struct Band {
        static let size = 32
        let grid: Lattice
        let start: Int
        let rows: Int
        var depth: [Float]
        var hits = [SIMD2<Float>]()
        var corner: [Bool]
        var leaves: [UInt8]

        init(sampler: Sampler, grid: Lattice, y: Int) throws {
            self.grid = grid
            start = y
            let count = min(Band.size, grid.height - 1 - y)
            rows = count
            let w = grid.width
            let size = (count + 1) * w
            depth = Array(repeating: 0, count: size)
            corner = Array(repeating: false, count: size)
            leaves = Array(repeating: 0, count: count * w)
            if grid.preview {
                let radius = min(8, Int(min(grid.sx, grid.sy)) / 4)
                hits.reserveCapacity(size)
                for r in 0...count {
                    try Task.checkCancellation()
                    for x in 0..<w {
                        let p = grid.pixel(x, y + r)
                        let hit = sampler.near(Int(p.x), Int(p.y), radius: radius)
                        depth[r*w + x] = hit.0
                        hits.append(hit.1)
                    }
                }
                return
            }

            // Stereo rejects individual pixels even on otherwise well
            // measured roof planes. Without a local repair, one bad sample
            // removes up to six faces. Keep a halo for the full filter so
            // adjacent bands see identical support at their shared edge.
            let span = min(9, max(6, Int(min(sampler.camera.fx, 1500) * 0.006)))
            let halo = span + 1
            let rawRows = count + 1 + 2 * halo
            var raw = [Float](repeating: 0, count: rawRows * w)
            for r in -halo...(count + halo) where y + r >= 0 && y + r < grid.height {
                try Task.checkCancellation()
                let base = (r + halo) * w
                for x in 0..<w { raw[base + x] = sampler.depth(x, y + r) }
            }
            Self.bridge(&raw, width: w, rows: rawRows, span: span, pitch: grid.pitch)
            // For a plane the inverse camera depth is affine in the pixels.
            // Suppress local jitter in this domain using opposing pairs only.
            let gate = min(0.025, max(0.004, 5 * grid.pitch))
            for i in depth.indices {
                let j = i + w * halo
                let z = raw[j]
                if z == 0 { continue }
                let d = abs(z)
                var total = 2 / d, weight: Float = 2
                let l = abs(raw[j-1]), r = abs(raw[j+1])
                if i % w != 0 && i % w != w - 1 && max(abs(l-d), abs(r-d)) < gate * d {
                    total += 1/l + 1/r
                    weight += 2
                }
                let a = abs(raw[j-w]), b = abs(raw[j+w])
                if max(abs(a-d), abs(b-d)) < gate * d {
                    total += 1/a + 1/b
                    weight += 2
                }
                depth[i] = (z > 0 ? weight : -weight) / total
            }

            // Integral counts prune unseen and peer-owned regions in O(1).
            var counts = [Int32](repeating: 0, count: (count + 2) * (w + 1))
            for row in 0...count {
                var inRow: Int32 = 0
                let base = row * (w + 1)
                for x in 0..<w {
                    if depth[row*w+x] > 0 { inRow += 1 }
                    counts[base+w+x+2] = counts[base+x+1] + inRow
                }
            }
            for x in stride(from: 0, to: w - 1, by: Band.size) {
                subdivide(x, 0, Band.size, counts: counts)
            }
        }

        // Fill short, bracketed runs only. Interpolate reciprocal depth,
        // which is linear on a tilted plane. Never extrapolate, expand a
        // run with its own filled samples or join different depth layers.
        // First close gaps along scan lines, then across rows. The second
        // pass handles holes spanning both dimensions. Neither pass changes
        // the depth of a measured vertex.
        private static func bridge(_ z: inout [Float], width: Int, rows: Int, span: Int, pitch: Float) {
            @inline(__always) func interpolate(_ a: Int, _ b: Int, step: Int, distance: Int) {
                guard distance > 1, distance <= span else { return }
                let first = z[a], last = z[b]
                let lo = abs(first), hi = abs(last)
                let gate = min(0.018, max(0.004, 3 * Float(distance) * pitch))
                guard abs(lo - hi) < gate * min(lo, hi) else { return }
                let delta = (1 / hi - 1 / lo) / Float(distance)
                for j in 1..<distance {
                    let owner = 2 * j <= distance ? first : last
                    z[a + j * step] = (owner > 0 ? 1 : -1) / (1 / lo + Float(j) * delta)
                }
            }
            var above = [Int](repeating: -span - 1, count: width)
            for row in 0..<rows {
                let start = row * width
                var previous = -span - 1
                for x in 0..<width where z[start+x] != 0 {
                    interpolate(start + previous, start + x, step: 1, distance: x - previous)
                    previous = x
                }
                for x in 0..<width where z[start+x] != 0 {
                    interpolate(above[x] * width + x, start + x, step: width, distance: row - above[x])
                    above[x] = row
                }
            }
        }

        // Test every measured pixel, not only the corners of a plane.
        // Narrow ridges, holes and changes of texture owner force refinement.
        private func flat(_ first: Int, _ span: Int) -> Bool {
            let w = grid.width
            let a = depth[first], b = depth[first + span]
            let c = depth[first + span*w], d = depth[first + span*w + span]
            let low = min(a, b, c, d), high = max(a, b, c, d)
            guard high - low <= low * min(0.3, 0.006 + 6 * Float(span) * grid.pitch) else { return false }
            let startZ = 1 / a
            let dx = (1 / b - startZ) / Float(span)
            let dy = (1 / c - startZ) / Float(span)
            let tolerance = min(0.015, max(0.0015, 2.5 * grid.pitch))
            for j in 0...span {
                let line = startZ + dy * Float(j)
                for i in 0...span {
                    let actual = depth[first + j*w + i]
                    if abs(actual * (line + dx * Float(i)) - 1) > tolerance { return false }
                }
            }
            return true
        }

        private mutating func subdivide(_ x: Int, _ y: Int, _ span: Int, counts: [Int32]) {
            let w = grid.width
            if x >= w - 1 || y >= rows { return }
            if x + span < w && y + span <= rows {
                let a = y * (w + 1) + x
                let b = a + (span + 1) * (w + 1)
                let owned = counts[b+span+1] - counts[b] - counts[a+span+1] + counts[a]
                if owned < 2 { return }
                let base = y*w + x
                if span == 1 || (Int(owned) == (span + 1) * (span + 1) && flat(base, span)) {
                    leaves[base] = UInt8(span)
                    corner[base] = true
                    corner[base + span] = true
                    corner[base + span*w] = true
                    corner[base + span*w + span] = true
                    return
                }
            }
            let half = span / 2
            subdivide(x, y, half, counts: counts)
            subdivide(x + half, y, half, counts: counts)
            subdivide(x, y + half, half, counts: counts)
            subdivide(x + half, y + half, half, counts: counts)
        }

        mutating func join(_ next: inout Band) {
            if grid.preview { return }
            let offset = rows * grid.width
            for i in 0..<grid.width where corner[offset+i] || next.corner[i] {
                corner[offset+i] = true
                next.corner[i] = true
            }
        }

        private func pixel(_ i: Int) -> SIMD2<Float> {
            if grid.preview { return hits[i] }
            return grid.pixel(i % grid.width, start + i / grid.width)
        }

        // A preview triangle spans several full-resolution pixels. Guard
        // against joining a foreground eave to a more distant wall or jumping
        // across an unsupported section even when all corners have depths.
        private func supported(_ a: Int, _ b: Int, _ sampler: Sampler) -> Bool {
            let u = pixel(a), v = pixel(b)
            let da = 1 / abs(depth[a]), db = 1 / abs(depth[b])
            let tolerance = min(0.045, max(0.008, 4 * grid.pitch))
            let radius = min(8, max(1, Int(min(grid.sx, grid.sy)) / 4))
            for t: Float in [0.25, 0.5, 0.75] {
                let xy = u + (v - u) * t
                let z = abs(sampler.near(Int(xy.x.rounded()), Int(xy.y.rounded()), radius: radius).0)
                if abs(z * (da + t * (db - da)) - 1) > tolerance { return false }
            }
            return true
        }

        private func valid(_ a: Int, _ b: Int, _ c: Int, _ sampler: Sampler) -> Bool {
            let x = depth[a], y = depth[b], z = depth[c]
            guard x != 0, y != 0, z != 0,
                  (x > 0 ? 1 : 0) + (y > 0 ? 1 : 0) + (z > 0 ? 1 : 0) >= 2 else { return false }
            let low = min(abs(x), abs(y), abs(z))
            let high = max(abs(x), abs(y), abs(z))
            let span = max(grid.sx, grid.sy)
            let limit = min(grid.preview ? Float(0.3) : 0.065, max(0.006, span * grid.pitch * 7))
            if high - low > limit * low { return false }
            if !grid.preview || span < 2 { return true }
            let ab = pixel(b) - pixel(a), ac = pixel(c) - pixel(a)
            if ab.x * ac.y - ab.y * ac.x >= 0 { return false }
            return supported(a, b, sampler) && supported(b, c, sampler) && supported(c, a, sampler)
        }

        func triangulate(using sampler: Sampler, mesh: inout Batch,
                         emit: (SurveyPatch) throws -> Void) throws {
            let w = grid.width
            // The mapping is local to this strip. Its values are absolute
            // indices so flushing a batch invalidates old indices for free.
            var mapping = [Int](repeating: -1, count: depth.count)
            var ring = [Int]()
            ring.reserveCapacity(4 * Band.size)
            for y in 0..<rows {
                try Task.checkCancellation()
                for x in 0..<(w - 1) {
                    let a = y*w + x
                    let n = grid.preview ? 1 : Int(leaves[a])
                    if n == 0 { continue }
                    if mesh.positions.count >= 60_000 || mesh.indices.count >= 180_000 {
                        try mesh.flush(emit)
                    }
                    let b = a + n*w, c = b + n, d = a + n
                    if n == 1 {
                        // Choose the diagonal with less relief. If exactly one
                        // corner is missing this retains the opposite triangle.
                        let ac = depth[a] != 0 && depth[c] != 0
                        let bd = depth[b] != 0 && depth[d] != 0
                        let deltaAC = abs(abs(depth[a]) - abs(depth[c]))
                        let deltaBD = abs(abs(depth[b]) - abs(depth[d]))
                        let splitAC = ac && (!bd || deltaAC <= deltaBD)
                        let i = splitAC ? a : b, j = splitAC ? c : d
                        let side1 = splitAC ? b : c, side2 = splitAC ? d : a
                        if valid(i, side1, j, sampler) {
                            triangle(i, side1, j, sampler.camera, &mapping, &mesh)
                        }
                        if valid(i, j, side2, sampler) {
                            triangle(i, j, side2, sampler.camera, &mapping, &mesh)
                        }
                        continue
                    }
                    // Neighbouring smaller leaves force corresponding boundary
                    // vertices in the larger one. A centre fan conforms without
                    // T-junctions and keeps shared UVs tied to real samples.
                    ring.removeAll(keepingCapacity: true)
                    for k in 0..<n where corner[a + k*w] { ring.append(a + k*w) }
                    for k in 0..<n where corner[b + k] { ring.append(b + k) }
                    for k in 0..<n where corner[c - k*w] { ring.append(c - k*w) }
                    for k in 0..<n where corner[d - k] { ring.append(d - k) }
                    if ring.count == 4 {
                        triangle(a, b, c, sampler.camera, &mapping, &mesh)
                        triangle(a, c, d, sampler.camera, &mapping, &mesh)
                    } else {
                        let mid = a + (n / 2) * (w + 1)
                        for j in ring.indices {
                            triangle(mid, ring[j], ring[(j+1) % ring.count], sampler.camera, &mapping, &mesh)
                        }
                    }
                }
            }
        }

        private func triangle(_ i: Int, _ j: Int, _ k: Int, _ camera: SurveyCamera,
                              _ mapping: inout [Int], _ mesh: inout Batch) {
            // In the right/down/forward frame (down x right) points at
            // the camera, so this winding is front-facing in world space.
            for index in [i, j, k] {
                if mapping[index] < mesh.base {
                    mapping[index] = mesh.base + mesh.positions.count
                    let q = pixel(index)
                    let ray = SIMD3((q.x - camera.cx) / camera.fx, (q.y - camera.cy) / camera.fy, 1)
                    let point = camera.center + camera.rotation.transpose * (ray * abs(depth[index]))
                    mesh.positions.append(point)
                    mesh.uv.append((q + SIMD2<Float>(repeating: 0.5)) / SIMD2(Float(camera.width), Float(camera.height)))
                }
                mesh.indices.append(UInt32(mapping[index] - mesh.base))
            }
        }
    }

    private struct Batch {
        let camera: Int
        var base = 0
        var faces = 0
        var positions = [SIMD3<Float>]()
        var uv = [SIMD2<Float>]()
        var indices = [UInt32]()

        mutating func flush(_ emit: (SurveyPatch) throws -> Void) throws {
            if indices.isEmpty { return }
            try Task.checkCancellation()
            try emit(SurveyPatch(camera: camera, positions: positions, uv: uv, indices: indices))
            base += positions.count
            faces += indices.count / 3
            positions.removeAll(keepingCapacity: true)
            uv.removeAll(keepingCapacity: true)
            indices.removeAll(keepingCapacity: true)
        }
    }
}
