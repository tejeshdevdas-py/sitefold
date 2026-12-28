import SceneKit
import UIKit

@MainActor
enum RenovationScene {
    static func makeRoom(_ room: RenovationPreview.Room, relativeTo origin: RenovationPreview.Point) -> SCNNode {
        let root = SCNNode()
        let outline = UIBezierPath()
        for (index, point) in room.points.enumerated() {
            let p = CGPoint(x: point.x - origin.x, y: point.y - origin.y)
            if index == 0 { outline.move(to: p) } else { outline.addLine(to: p) }
        }
        outline.close()
        let flooring: UInt32
        switch room.finish ?? .oak {
        case .oak: flooring = 0xc49970
        case .ash: flooring = 0xd2c3a9
        case .walnut: flooring = 0x7d5140
        case .stone: flooring = 0xadb4aa
        case .slate: flooring = 0x576f7a
        case .linen: flooring = 0xc5b6a4
        }
        let slab = SCNShape(path: outline, extrusionDepth: 0.008)
        slab.firstMaterial = material(flooring, opacity: 0.45, flat: true)
        let floor = SCNNode(geometry: slab)
        floor.eulerAngles.x = .pi / 2
        floor.position.y = 0.006
        root.addChildNode(floor)

        let plaster = material(0xf6e9d8, opacity: 0.30, flat: true)
        let border = material(0x52766a, opacity: 0.82, flat: true)
        let jamb = material(0xc18960)
        let frame = material(0x477069)
        let glazing = material(0x90d1d1, opacity: 0.19, flat: true)
        for wall in room.walls {
            let group = SCNNode()
            group.position = vector(wall.start.x - origin.x, 0, wall.start.y - origin.y)
            group.eulerAngles.y = Float(-atan2(wall.end.y - wall.start.y, wall.end.x - wall.start.x))
            root.addChildNode(group)
            func panel(_ start: Double, _ end: Double, _ bottom: Double, _ top: Double) {
                guard end - start > 0.001, top - bottom > 0.001 else { return }
                box(group, end - start, top - bottom, 0.10, (start + end) / 2, (top + bottom) / 2, 0, plaster)
            }
            func rail(_ start: Double, _ end: Double, _ y: Double, _ color: SCNMaterial) {
                guard end - start > 0.001 else { return }
                box(group, end - start, 0.024, 0.106, (start + end) / 2, y, 0, color)
            }
            func solid(_ start: Double, _ end: Double) {
                panel(start, end, 0, room.height)
                rail(start, end, 0.018, border)
                rail(start, end, room.height, border)
            }
            var start = 0.0
            for cut in wall.cuts {
                solid(start, cut.start)
                panel(cut.start, cut.end, 0, cut.bottom)
                panel(cut.start, cut.end, cut.top, room.height)
                if cut.bottom > 0 { rail(cut.start, cut.end, 0.018, border) }
                if room.height > cut.top { rail(cut.start, cut.end, room.height, border) }
                let width = cut.end - cut.start
                let openHeight = cut.top - cut.bottom
                if width > 0.025, openHeight > 0.025 {
                    let trim = cut.kind == .window ? frame : jamb
                    let trimWidth = min(0.038, width / 4)
                    for x in [cut.start + trimWidth / 2, cut.end - trimWidth / 2] {
                        box(group, trimWidth, openHeight, 0.116, x, (cut.bottom + cut.top) / 2, 0, trim)
                    }
                    rail(cut.start, cut.end, cut.top, trim)
                    if cut.kind == .window {
                        rail(cut.start, cut.end, cut.bottom, frame)
                        box(group, width, openHeight, 0.006, (cut.start + cut.end) / 2,
                            (cut.bottom + cut.top) / 2, 0, glazing)
                    }
                }
                start = cut.end
            }
            solid(start, wall.length)
        }
        for item in room.items {
            root.addChildNode(makeFurniture(item, relativeTo: origin))
        }
        return root
    }

    private static let timber = material(0xb48561)
    private static let darkTimber = material(0x76513e)
    private static let linen = material(0xece0ca)
    private static let fabric = material(0x829788)
    private static let deepGreen = material(0x4f7062)
    private static let porcelain = material(0xfff8e9)
    private static let terracotta = material(0xb36850)
    private static let metal = material(0x485b5b)
    private static let screen = material(0x202d2e)

    private static func makeFurniture(_ item: RenovationPreview.Room.Item, relativeTo origin: RenovationPreview.Point) -> SCNNode {
        let node = SCNNode()
        node.position = vector(item.x - origin.x, 0.011, item.y - origin.y)
        node.eulerAngles.y = Float(-item.angle.truncatingRemainder(dividingBy: 360) * .pi / 180)
        let w = item.w, d = item.d
        func piece(_ width: Double, _ height: Double, _ depth: Double, _ y: Double, _ color: SCNMaterial,
                   x: Double = 0, z: Double = 0, round: Double = 0.025) {
            box(node, width, height, depth, x, y, z, color, round: round)
        }
        func legs(_ height: Double, depth: Double) {
            for x in [-w * 0.39, w * 0.39] {
                for z in [-depth * 0.37, depth * 0.37] {
                    piece(min(w * 0.2, 0.056), height, min(depth * 0.2, 0.056), height / 2, darkTimber, x: x, z: z)
                }
            }
        }
        func table(_ height: Double, depth: Double) {
            legs(height, depth: depth)
            piece(w, 0.056, depth, height, timber)
        }
        func cabinet(_ height: Double, _ color: SCNMaterial) {
            piece(w, height, d, height / 2, color)
            piece(w * 0.29, 0.024, 0.025, height * 0.74, metal, z: d / 2)
        }
        switch item.type {
        case .sofa, .chair:
            legs(0.13, depth: d)
            piece(w, 0.22, d, 0.23, deepGreen)
            piece(w * 0.83, 0.12, d * 0.77, 0.39, fabric, z: d * 0.10, round: 0.045)
            piece(w * 0.96, 0.52, d * 0.25, 0.56, fabric, z: -d * 0.375, round: 0.05)
            for x in [-w * 0.455, w * 0.455] {
                piece(w * 0.09, 0.31, d * 0.96, 0.47, fabric, x: x, round: 0.038)
            }
        case .bed:
            legs(0.09, depth: d)
            piece(w, 0.26, d, 0.2, timber)
            piece(w * 0.96, 0.23, d * 0.93, 0.45, linen, z: d * 0.025, round: 0.045)
            piece(w, 1, d * 0.075, 0.5, darkTimber, z: -d * 0.4625)
            for x in [-w * 0.22, w * 0.22] {
                piece(w * 0.38, 0.1, d * 0.19, 0.615, porcelain, x: x, z: -d * 0.27)
            }
            piece(w, 0.08, d * 0.46, 0.59, fabric, z: d * 0.24)
        case .table:
            table(0.41, depth: d)
        case .desk:
            table(0.73, depth: d)
        case .dining:
            table(0.74, depth: d * 0.54)
            for direction in [-1.0, 1.0] {
                for x in [-w * 0.28, w * 0.28] {
                    piece(w * 0.27, 0.43, d * 0.21, 0.215, timber, x: x, z: direction * d * 0.38)
                    piece(w * 0.27, 0.33, d * 0.033, 0.585, fabric, x: x, z: direction * d * 0.47)
                }
            }
        case .rug:
            piece(w, 0.013, d, 0.009, terracotta)
            piece(w * 0.94, 0.007, d * 0.92, 0.016, linen)
        case .plant:
            let size = min(w, d, 1.0)
            let pot = SCNCone(topRadius: size * 0.31, bottomRadius: size * 0.24, height: size * 0.55)
            pot.radialSegmentCount = 14
            pot.firstMaterial = terracotta
            let base = SCNNode(geometry: pot)
            base.position.y = Float(size * 0.275)
            node.addChildNode(base)
            for (x, y, z, scale) in [(0.0, 0.97, 0.0, 0.32), (0.25, 0.78, 0.07, 0.24),
                                      (-0.22, 0.77, 0.09, 0.26), (0.04, 0.69, -0.25, 0.23)] {
                let leaf = SCNSphere(radius: size * scale)
                leaf.segmentCount = 12
                leaf.firstMaterial = deepGreen
                let foliage = SCNNode(geometry: leaf)
                foliage.position = vector(x * size, y * size, z * size)
                foliage.scale = SCNVector3(1, 1.45, 1)
                node.addChildNode(foliage)
            }
        case .tv:
            cabinet(0.49, timber)
            piece(w * 0.82, 0.55, max(0.02, d * 0.13), 0.82, screen, z: -d * 0.13)
        case .wardrobe:
            cabinet(1.95, timber)
        case .nightstand:
            cabinet(0.5, timber)
        case .counter:
            cabinet(0.88, timber)
            piece(w, 0.04, d, 0.9, linen)
        case .fridge:
            cabinet(1.77, porcelain)
            piece(w * 0.98, 0.012, d * 0.018, 1.18, metal, z: d / 2)
        case .sink, .stove:
            cabinet(0.87, porcelain)
            piece(w * 0.92, 0.035, d * 0.9, 0.88, metal)
            if item.type == .sink { piece(w * 0.05, 0.14, d * 0.1, 0.97, metal, z: -d * 0.32) }
        case .bath, .shower:
            let height = item.type == .bath ? 0.49 : 0.09
            piece(w * 0.84, 0.06, d * 0.84, 0.038, porcelain)
            for x in [-w * 0.45, w * 0.45] { piece(w * 0.10, height, d, height / 2, porcelain, x: x) }
            for z in [-d * 0.45, d * 0.45] { piece(w * 0.8, height, d * 0.10, height / 2, porcelain, z: z) }
        case .toilet:
            piece(w * 0.6, 0.37, d * 0.6, 0.185, porcelain, z: d * 0.13, round: 0.07)
            piece(w, 0.095, d * 0.69, 0.39, porcelain, z: d * 0.155, round: 0.064)
            piece(w * 0.84, 0.61, d * 0.26, 0.305, porcelain, z: -d * 0.37)
        case .stairs:
            piece(w, 0.018, d, 0.009, darkTimber)
            for index in 0..<12 {
                piece(w * 0.073, 0.009, d * 0.94, 0.022, timber, x: w * ((Double(index) + 0.5) / 12 - 0.5))
            }
        }
        return node
    }

    private static func material(_ hex: UInt32, opacity: Double = 1, flat: Bool = false) -> SCNMaterial {
        let surface = SCNMaterial()
        surface.diffuse.contents = UIColor(
            red: CGFloat((hex >> 16) & 255) / 255,
            green: CGFloat((hex >> 8) & 255) / 255,
            blue: CGFloat(hex & 255) / 255,
            alpha: 1
        )
        surface.lightingModel = flat ? .constant : .blinn
        surface.transparency = opacity
        surface.writesToDepthBuffer = opacity == 1
        return surface
    }

    private static func box(_ parent: SCNNode, _ width: Double, _ height: Double, _ depth: Double,
                            _ x: Double, _ y: Double, _ z: Double, _ surface: SCNMaterial, round: Double = 0) {
        let geometry = SCNBox(width: width, height: height, length: depth,
                              chamferRadius: min(round, min(width, height, depth) * 0.35))
        geometry.firstMaterial = surface
        let node = SCNNode(geometry: geometry)
        node.position = vector(x, y, z)
        parent.addChildNode(node)
    }

    private static func vector(_ x: Double, _ y: Double, _ z: Double) -> SCNVector3 {
        SCNVector3(Float(x), Float(y), Float(z))
    }
}
