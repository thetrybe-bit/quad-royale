import AppKit
import CoreGraphics
import Foundation
import SceneKit
import simd

// MARK: - Shared Architectural Palette (matching client/scene3d/palette.ts)

enum CampusPalette {
    static let plinthDark: UInt32 = 0x263142
    static let plinthStone: UInt32 = 0xE7DEC8
    static let stoneWall: UInt32 = 0xD6CCB6
    static let stoneTrim: UInt32 = 0xF4EFE2
    static let creamBuilding: UInt32 = 0xF6F1E4
    static let creamShade: UInt32 = 0xE4DCC8
    static let soilDark: UInt32 = 0x4B382A
    static let soilMid: UInt32 = 0x5C4635
    static let mossStone: UInt32 = 0x7A9668
    static let pebbleGray: UInt32 = 0x8D99A8

    static let grassLight: UInt32 = 0x5CB832
    static let grassDark: UInt32 = 0x4E9A2C
    static let grassDeep: UInt32 = 0x488E28
    static let grassTuft: UInt32 = 0x428323
    static let mortarDark: UInt32 = 0xBCB29D
    static let curbStone: UInt32 = 0xD5CCB6
    static let hedgeGreen: UInt32 = 0x347C36
    static let leafSun: UInt32 = 0x5EC052
    static let leafMid: UInt32 = 0x48A243
    static let leafShadow: UInt32 = 0x2D6D2E
    static let sakuraPink: UInt32 = 0xF7A8C4
    static let sakuraDeep: UInt32 = 0xE982A9
    static let sakuraMid: UInt32 = 0xF59EC0
    static let sakuraPale: UInt32 = 0xFDE2EC
    static let barkWood: UInt32 = 0x7C5338
    static let barkDark: UInt32 = 0x5F3E29

    static let trackRed: UInt32 = 0xC96241
    static let trackDark: UInt32 = 0xB65437
    static let trackLine: UInt32 = 0xFAF6EC
    static let bridgeWood: UInt32 = 0xB66B30
    static let bridgePlank: UInt32 = 0x9C5522
    static let bridgeSteel: UInt32 = 0x334155
    static let benchWood: UInt32 = 0xB5723D
    static let flowerYellow: UInt32 = 0xFDE047
    static let flowerRed: UInt32 = 0xFB7185
    static let flowerWhite: UInt32 = 0xF8FAFC

    static let riverBed: UInt32 = 0x164E63
    static let riverWater: UInt32 = 0x2DA6BD
    static let riverFoam: UInt32 = 0xE0F7FA

    static let blueMain: UInt32 = 0x2563EB
    static let blueLight: UInt32 = 0x60A5FA
    static let blueDark: UInt32 = 0x1E40AF
    static let roofBlueLight: UInt32 = 0x3B82F6
    static let redMain: UInt32 = 0xDC2626
    static let redLight: UInt32 = 0xF87171
    static let redDark: UInt32 = 0x991B1B
    static let roofRedLight: UInt32 = 0xEF4444

    static let charcoal: UInt32 = 0x1E293B
    static let slate: UInt32 = 0x475569
    static let chrome: UInt32 = 0xCBD5E1
    static let glassTeal: UInt32 = 0x38667D
    static let glassHighlight: UInt32 = 0x7CB5CC
    static let gold: UInt32 = 0xFACC15
    static let goldDark: UInt32 = 0xCA8A04
    static let warmLamp: UInt32 = 0xFEF08A
    static let cyanGlow: UInt32 = 0x22D3EE
    static let purpleEmp: UInt32 = 0x818CF8
}

// MARK: - Material & Geometry Factory Helpers

@MainActor
final class MaterialBank {
    private var cache: [String: SCNMaterial] = [:]
    let hitFlashMaterial: SCNMaterial

    init() {
        let flash = SCNMaterial()
        flash.lightingModel = .constant
        flash.diffuse.contents = NSColor(srgbRed: 1.0, green: 0.99, blue: 0.96, alpha: 1.0)
        flash.isDoubleSided = false
        self.hitFlashMaterial = flash
    }

    func voxel(
        hex: UInt32,
        roughness: Float = 0.88,
        metalness: Float = 0.02,
        emissiveHex: UInt32? = nil,
        emissiveIntensity: CGFloat = 0.0,
        opacity: CGFloat = 1.0
    ) -> SCNMaterial {
        let emKey = emissiveHex.map { String($0, radix: 16) } ?? "none"
        let key = "\(hex)_\(roughness)_\(metalness)_\(emKey)_\(emissiveIntensity)_\(opacity)"
        if let existing = cache[key] {
            return existing
        }
        let mat = SCNMaterial()
        mat.lightingModel = .physicallyBased
        mat.diffuse.contents = NSColor(hex: hex)
        mat.roughness.contents = NSNumber(value: roughness)
        mat.metalness.contents = NSNumber(value: metalness)
        if let emHex = emissiveHex, emissiveIntensity > 0 {
            mat.emission.contents = NSColor(hex: emHex)
            mat.emission.intensity = emissiveIntensity
        }
        if opacity < 0.999 {
            mat.transparency = opacity
            mat.writesToDepthBuffer = false
        }
        cache[key] = mat
        return mat
    }

    func unlit(hex: UInt32, opacity: CGFloat = 1.0, doubleSided: Bool = true) -> SCNMaterial {
        let key = "unlit_\(hex)_\(opacity)_\(doubleSided)"
        if let existing = cache[key] {
            return existing
        }
        let mat = SCNMaterial()
        mat.lightingModel = .constant
        mat.diffuse.contents = NSColor(hex: hex, alpha: opacity)
        mat.isDoubleSided = doubleSided
        if opacity < 0.999 {
            mat.writesToDepthBuffer = false
        }
        cache[key] = mat
        return mat
    }
}

// MARK: - Procedural Ring Geometry (for ground rings, radar, deploy preview, shockwaves)

enum ProceduralGeometry {
    static func makeFlatRing(
        innerRadius: Double,
        outerRadius: Double,
        segments: Int = 36,
        material: SCNMaterial
    ) -> SCNGeometry {
        var vertices: [Float] = []
        var normals: [Float] = []
        var indices: [UInt16] = []
        vertices.reserveCapacity((segments + 1) * 2 * 3)
        normals.reserveCapacity((segments + 1) * 2 * 3)
        indices.reserveCapacity(segments * 6)

        for i in 0...segments {
            let theta = (Double(i) / Double(segments)) * Double.pi * 2.0
            let c = Float(cos(theta))
            let s = Float(sin(theta))
            // Inner vertex (XZ plane facing +Y)
            vertices.append(c * Float(innerRadius))
            vertices.append(0.0)
            vertices.append(s * Float(innerRadius))
            normals.append(0.0); normals.append(1.0); normals.append(0.0)

            // Outer vertex
            vertices.append(c * Float(outerRadius))
            vertices.append(0.0)
            vertices.append(s * Float(outerRadius))
            normals.append(0.0); normals.append(1.0); normals.append(0.0)
        }

        for i in 0..<segments {
            let base = UInt16(i * 2)
            // Counter-clockwise when viewed from +Y
            indices.append(base)
            indices.append(base + 2)
            indices.append(base + 1)
            indices.append(base + 1)
            indices.append(base + 2)
            indices.append(base + 3)
        }

        let posData = vertices.withUnsafeBufferPointer { Data(buffer: $0) }
        let normData = normals.withUnsafeBufferPointer { Data(buffer: $0) }
        let idxData = indices.withUnsafeBufferPointer { Data(buffer: $0) }

        let vSrc = SCNGeometrySource(
            data: posData,
            semantic: .vertex,
            vectorCount: (segments + 1) * 2,
            usesFloatComponents: true,
            componentsPerVector: 3,
            bytesPerComponent: 4,
            dataOffset: 0,
            dataStride: 12
        )
        let nSrc = SCNGeometrySource(
            data: normData,
            semantic: .normal,
            vectorCount: (segments + 1) * 2,
            usesFloatComponents: true,
            componentsPerVector: 3,
            bytesPerComponent: 4,
            dataOffset: 0,
            dataStride: 12
        )
        let elem = SCNGeometryElement(
            data: idxData,
            primitiveType: .triangles,
            primitiveCount: segments * 2,
            bytesPerIndex: 2
        )

        let geom = SCNGeometry(sources: [vSrc, nSrc], elements: [elem])
        geom.materials = [material]
        return geom
    }

    static func makeFlatDisc(radius: Double, segments: Int = 24, material: SCNMaterial) -> SCNGeometry {
        var vertices: [Float] = [0, 0, 0]
        var normals: [Float] = [0, 1, 0]
        var indices: [UInt16] = []

        for i in 0...segments {
            let theta = (Double(i) / Double(segments)) * Double.pi * 2.0
            vertices.append(Float(cos(theta) * radius))
            vertices.append(0.0)
            vertices.append(Float(sin(theta) * radius))
            normals.append(0.0); normals.append(1.0); normals.append(0.0)
        }

        for i in 1...segments {
            indices.append(0)
            indices.append(UInt16(i + 1))
            indices.append(UInt16(i))
        }

        let posData = vertices.withUnsafeBufferPointer { Data(buffer: $0) }
        let normData = normals.withUnsafeBufferPointer { Data(buffer: $0) }
        let idxData = indices.withUnsafeBufferPointer { Data(buffer: $0) }

        let vSrc = SCNGeometrySource(
            data: posData,
            semantic: .vertex,
            vectorCount: segments + 2,
            usesFloatComponents: true,
            componentsPerVector: 3,
            bytesPerComponent: 4,
            dataOffset: 0,
            dataStride: 12
        )
        let nSrc = SCNGeometrySource(
            data: normData,
            semantic: .normal,
            vectorCount: segments + 2,
            usesFloatComponents: true,
            componentsPerVector: 3,
            bytesPerComponent: 4,
            dataOffset: 0,
            dataStride: 12
        )
        let elem = SCNGeometryElement(
            data: idxData,
            primitiveType: .triangles,
            primitiveCount: segments,
            bytesPerIndex: 2
        )

        let geom = SCNGeometry(sources: [vSrc, nSrc], elements: [elem])
        geom.materials = [material]
        return geom
    }

    static func makeArchedBridgeDeck(
        width: Double,
        thickness: Double,
        length: Double,
        zSegments: Int = 16,
        material: SCNMaterial
    ) -> SCNGeometry {
        let halfW = width * 0.5
        let halfH = thickness * 0.5
        let halfL = length * 0.5

        var positions: [Float] = []
        var normals: [Float] = []
        var uvs: [Float] = []
        var indices: [UInt16] = []

        func archLift(_ z: Double) -> Double {
            let t = z / length
            return (1.0 - 4.0 * t * t) * 0.17
        }

        func pushQuad(
            _ p0: SIMD3<Float>, _ p1: SIMD3<Float>, _ p2: SIMD3<Float>, _ p3: SIMD3<Float>,
            _ n: SIMD3<Float>,
            _ uv0: SIMD2<Float>, _ uv1: SIMD2<Float>, _ uv2: SIMD2<Float>, _ uv3: SIMD2<Float>
        ) {
            let base = UInt16(positions.count / 3)
            for p in [p0, p1, p2, p3] {
                positions.append(p.x); positions.append(p.y); positions.append(p.z)
                normals.append(n.x); normals.append(n.y); normals.append(n.z)
            }
            for uv in [uv0, uv1, uv2, uv3] {
                uvs.append(uv.x); uvs.append(uv.y)
            }
            indices.append(contentsOf: [base, base + 1, base + 2, base, base + 2, base + 3])
        }

        for seg in 0..<zSegments {
            let f0 = Double(seg) / Double(zSegments)
            let f1 = Double(seg + 1) / Double(zSegments)
            let z0 = -halfL + f0 * length
            let z1 = -halfL + f1 * length
            let yTop0 = Float(halfH + archLift(z0))
            let yTop1 = Float(halfH + archLift(z1))
            let yBot0 = Float(-halfH + archLift(z0))
            let yBot1 = Float(-halfH + archLift(z1))

            let slope = Float((yTop1 - yTop0) / Float(z1 - z0))
            let topN = simd_normalize(SIMD3<Float>(0, 1, -slope))

            let lx = Float(-halfW)
            let rx = Float(halfW)
            let fz0 = Float(z0)
            let fz1 = Float(z1)
            let v0 = Float(f0)
            let v1 = Float(f1)

            // Top face (+Y)
            pushQuad(
                SIMD3<Float>(lx, yTop1, fz1),
                SIMD3<Float>(rx, yTop1, fz1),
                SIMD3<Float>(rx, yTop0, fz0),
                SIMD3<Float>(lx, yTop0, fz0),
                topN,
                SIMD2<Float>(0, v1), SIMD2<Float>(1, v1), SIMD2<Float>(1, v0), SIMD2<Float>(0, v0)
            )

            // Left side (-X)
            pushQuad(
                SIMD3<Float>(lx, yBot0, fz0),
                SIMD3<Float>(lx, yBot1, fz1),
                SIMD3<Float>(lx, yTop1, fz1),
                SIMD3<Float>(lx, yTop0, fz0),
                SIMD3<Float>(-1, 0, 0),
                SIMD2<Float>(v0, 0), SIMD2<Float>(v1, 0), SIMD2<Float>(v1, 1), SIMD2<Float>(v0, 1)
            )

            // Right side (+X)
            pushQuad(
                SIMD3<Float>(rx, yBot1, fz1),
                SIMD3<Float>(rx, yBot0, fz0),
                SIMD3<Float>(rx, yTop0, fz0),
                SIMD3<Float>(rx, yTop1, fz1),
                SIMD3<Float>(1, 0, 0),
                SIMD2<Float>(v1, 0), SIMD2<Float>(v0, 0), SIMD2<Float>(v0, 1), SIMD2<Float>(v1, 1)
            )
        }

        let vCount = positions.count / 3
        let pData = positions.withUnsafeBufferPointer { Data(buffer: $0) }
        let nData = normals.withUnsafeBufferPointer { Data(buffer: $0) }
        let tData = uvs.withUnsafeBufferPointer { Data(buffer: $0) }
        let iData = indices.withUnsafeBufferPointer { Data(buffer: $0) }

        let vSrc = SCNGeometrySource(
            data: pData, semantic: .vertex, vectorCount: vCount,
            usesFloatComponents: true, componentsPerVector: 3, bytesPerComponent: 4, dataOffset: 0, dataStride: 12
        )
        let nSrc = SCNGeometrySource(
            data: nData, semantic: .normal, vectorCount: vCount,
            usesFloatComponents: true, componentsPerVector: 3, bytesPerComponent: 4, dataOffset: 0, dataStride: 12
        )
        let uSrc = SCNGeometrySource(
            data: tData, semantic: .texcoord, vectorCount: vCount,
            usesFloatComponents: true, componentsPerVector: 2, bytesPerComponent: 4, dataOffset: 0, dataStride: 8
        )
        let elem = SCNGeometryElement(
            data: iData, primitiveType: .triangles, primitiveCount: indices.count / 3, bytesPerIndex: 2
        )

        let geom = SCNGeometry(sources: [vSrc, nSrc, uSrc], elements: [elem])
        geom.materials = [material]
        return geom
    }

    /// 1x1 checkerboard tile snap grid across north and south halves (omitting river band)
    static func makeDeployGridGeometry(material: SCNMaterial) -> SCNGeometry {
        var vertices: [Float] = []
        var normals: [Float] = []
        var indices: [UInt16] = []

        func pushSegment(_ x0: Float, _ z0: Float, _ x1: Float, _ z1: Float) {
            let base = UInt16(vertices.count / 3)
            vertices.append(x0); vertices.append(0.0); vertices.append(z0)
            vertices.append(x1); vertices.append(0.0); vertices.append(z1)
            normals.append(0.0); normals.append(1.0); normals.append(0.0)
            normals.append(0.0); normals.append(1.0); normals.append(0.0)
            indices.append(base)
            indices.append(base + 1)
        }

        // Arena X: 0...18 -> scene -9...9
        // Arena Y: 0...15 (north: scene -16...-1) and 17...32 (south: scene 1...16)
        for ix in 0...18 {
            let sx = Float(ix) - 9.0
            pushSegment(sx, -16.0, sx, -1.0)
            pushSegment(sx, 1.0, sx, 16.0)
        }
        for iy in 0...15 {
            let sz = Float(iy) - 16.0
            pushSegment(-9.0, sz, 9.0, sz)
        }
        for iy in 17...32 {
            let sz = Float(iy) - 16.0
            pushSegment(-9.0, sz, 9.0, sz)
        }

        let vCount = vertices.count / 3
        let posData = vertices.withUnsafeBufferPointer { Data(buffer: $0) }
        let normData = normals.withUnsafeBufferPointer { Data(buffer: $0) }
        let idxData = indices.withUnsafeBufferPointer { Data(buffer: $0) }

        let vSrc = SCNGeometrySource(
            data: posData,
            semantic: .vertex,
            vectorCount: vCount,
            usesFloatComponents: true,
            componentsPerVector: 3,
            bytesPerComponent: 4,
            dataOffset: 0,
            dataStride: 12
        )
        let nSrc = SCNGeometrySource(
            data: normData,
            semantic: .normal,
            vectorCount: vCount,
            usesFloatComponents: true,
            componentsPerVector: 3,
            bytesPerComponent: 4,
            dataOffset: 0,
            dataStride: 12
        )
        let elem = SCNGeometryElement(
            data: idxData,
            primitiveType: .line,
            primitiveCount: indices.count / 2,
            bytesPerIndex: 2
        )
        let geom = SCNGeometry(sources: [vSrc, nSrc], elements: [elem])
        geom.materials = [material]
        return geom
    }
}

// MARK: - Procedural CoreGraphics Textures (Checkerboard Grass, Cobble, River, Wood, Track)

enum ProceduralTextures {
    static func makeGrassTexture() -> CGImage? {
        let size = 256
        guard let ctx = makeContext(width: size, height: size) else { return nil }
        let half = size / 2

        // 2x2 checkerboard lawn tiles
        let light = NSColor(hex: CampusPalette.grassLight).cgColor
        let dark = NSColor(hex: CampusPalette.grassDark).cgColor
        ctx.setFillColor(light)
        ctx.fill(CGRect(x: 0, y: 0, width: half, height: half))
        ctx.fill(CGRect(x: half, y: half, width: half, height: half))
        ctx.setFillColor(dark)
        ctx.fill(CGRect(x: half, y: 0, width: half, height: half))
        ctx.fill(CGRect(x: 0, y: half, width: half, height: half))

        // Subtle organic grass blade speckles
        for i in 0..<320 {
            let x = CGFloat((i * 73 + 19) % size)
            let y = CGFloat((i * 137 + 41) % size)
            let w = CGFloat(2 + (i % 3))
            let h = CGFloat(3 + (i % 4))
            ctx.setFillColor(
                NSColor(hex: i % 2 == 0 ? 0x68C43C : 0x428524, alpha: 0.26).cgColor
            )
            ctx.fill(CGRect(x: x, y: y, width: w, height: h))
        }
        return ctx.makeImage()
    }

    static func makeCobbleTexture() -> CGImage? {
        let size = 256
        guard let ctx = makeContext(width: size, height: size) else { return nil }

        ctx.setFillColor(NSColor(hex: CampusPalette.mortarDark).cgColor)
        ctx.fill(CGRect(x: 0, y: 0, width: size, height: size))

        let pavers: [UInt32] = [0xEFE8D8, 0xE6DECB, 0xDCD3BE, 0xF4EDD8]
        let rows = 8
        let cols = 4
        let rowH = size / rows
        let colW = size / cols

        for r in 0..<rows {
            let offsetX = (r % 2 == 1) ? (colW / 2) : 0
            for c in -1...cols {
                let px = c * colW + offsetX + 2
                let py = r * rowH + 2
                let colHex = pavers[(r * 7 + c * 13 + 32) % pavers.count]
                ctx.setFillColor(NSColor(hex: colHex).cgColor)
                ctx.fill(CGRect(x: px, y: py, width: colW - 4, height: rowH - 4))
            }
        }
        return ctx.makeImage()
    }

    static func makeWaterTexture() -> CGImage? {
        let width = 256
        let height = 128
        guard let ctx = makeContext(width: width, height: height) else { return nil }

        let colors = [
            NSColor(hex: 0x1E7E96).cgColor,
            NSColor(hex: CampusPalette.riverWater).cgColor,
            NSColor(hex: 0x39BDD3).cgColor,
            NSColor(hex: CampusPalette.riverWater).cgColor,
            NSColor(hex: 0x1E7E96).cgColor
        ] as CFArray
        let locations: [CGFloat] = [0.0, 0.25, 0.5, 0.75, 1.0]
        if let grad = CGGradient(
            colorsSpace: CGColorSpaceCreateDeviceRGB(),
            colors: colors,
            locations: locations
        ) {
            ctx.drawLinearGradient(
                grad,
                start: CGPoint(x: 0, y: 0),
                end: CGPoint(x: 0, y: CGFloat(height)),
                options: []
            )
        }

        // Flowing ripple highlights
        for i in 0..<36 {
            let rx = CGFloat((i * 53) % width)
            let ry = CGFloat(14 + (i * 29) % (height - 28))
            let rw = CGFloat(18 + (i % 4) * 10)
            ctx.setFillColor(NSColor(hex: CampusPalette.riverFoam, alpha: 0.22).cgColor)
            ctx.fill(CGRect(x: rx, y: ry, width: rw, height: 3))
        }
        return ctx.makeImage()
    }

    static func makeWoodBridgeTexture() -> CGImage? {
        let size = 256
        guard let ctx = makeContext(width: size, height: size) else { return nil }

        ctx.setFillColor(NSColor(hex: CampusPalette.barkDark).cgColor)
        ctx.fill(CGRect(x: 0, y: 0, width: size, height: size))

        let planks = 12
        let plankH = size / planks
        let tones: [UInt32] = [0xB66B30, 0xC4793B, 0xA85F28, 0xCD8344]
        for i in 0..<planks {
            let y = i * plankH + 2
            ctx.setFillColor(NSColor(hex: tones[i % tones.count]).cgColor)
            ctx.fill(CGRect(x: 0, y: y, width: size, height: plankH - 3))
            // Subtle wood grain streak
            ctx.setFillColor(NSColor(hex: 0x7C431C, alpha: 0.22).cgColor)
            ctx.fill(CGRect(x: 0, y: y + plankH / 3, width: size, height: 2))
        }
        return ctx.makeImage()
    }

    static func makeContactShadowTexture() -> CGImage? {
        let size = 64
        guard let ctx = makeContext(width: size, height: size) else { return nil }
        let colors = [
            NSColor(white: 0.0, alpha: 0.55).cgColor,
            NSColor(white: 0.0, alpha: 0.22).cgColor,
            NSColor(white: 0.0, alpha: 0.0).cgColor
        ] as CFArray
        let locs: [CGFloat] = [0.0, 0.55, 1.0]
        if let grad = CGGradient(
            colorsSpace: CGColorSpaceCreateDeviceRGB(),
            colors: colors,
            locations: locs
        ) {
            let center = CGPoint(x: CGFloat(size) * 0.5, y: CGFloat(size) * 0.5)
            ctx.drawRadialGradient(
                grad,
                startCenter: center,
                startRadius: 0,
                endCenter: center,
                endRadius: CGFloat(size) * 0.5,
                options: []
            )
        }
        return ctx.makeImage()
    }

    private static func makeContext(width: Int, height: Int) -> CGContext? {
        CGContext(
            data: nil,
            width: width,
            height: height,
            bitsPerComponent: 8,
            bytesPerRow: width * 4,
            space: CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        )
    }
}

// MARK: - Campus Scene Builder

@MainActor
final class CampusEnvironment {
    struct AnimatedWave {
        let node: SCNNode
        let baseX: Double
        let baseZ: Double
        let speed: Double
        let phase: Double
        let isRipple: Bool
    }

    let rootNode = SCNNode()
    private let waterMaterial: SCNMaterial
    private var waves: [AnimatedWave] = []

    private init(waterMaterial: SCNMaterial) {
        self.waterMaterial = waterMaterial
        self.rootNode.name = "CampusMap"
    }

    func update(timeSec: Double) {
        let shift = CGFloat((timeSec * 0.045).truncatingRemainder(dividingBy: 1.0))
        waterMaterial.diffuse.contentsTransform = SCNMatrix4Mult(
            SCNMatrix4MakeScale(6.0, 1.0, 1.0),
            SCNMatrix4MakeTranslation(shift, 0, 0)
        )

        for w in waves {
            if w.isRipple {
                let span = 22.4
                let shifted = ((w.baseX + 11.2 + timeSec * w.speed).truncatingRemainder(dividingBy: span)) - 11.2
                w.node.position = SCNVector3(
                    CGFloat(shifted),
                    CGFloat(-0.18 + sin(timeSec * 3.4 + w.phase) * 0.016),
                    CGFloat(w.baseZ)
                )
            } else {
                w.node.position = SCNVector3(
                    CGFloat(w.baseX + sin(timeSec * 2.5 + w.phase) * 0.12),
                    CGFloat(-0.17 + cos(timeSec * 4.2 + w.phase) * 0.015),
                    CGFloat(w.baseZ)
                )
            }
        }
    }

    @discardableResult
    static func setupLighting(in scene: SCNScene) -> SCNLight {
        scene.background.contents = NSColor(hex: 0x8EC5E8)
        scene.fogColor = NSColor(hex: 0xCDE4F5)
        // Push fog well behind the portrait camera frustum so enemy towers & turf never wash out
        scene.fogStartDistance = 128.0
        scene.fogEndDistance = 220.0
        scene.fogDensityExponent = 1.0

        // Balanced Campus Ambient Fill (prevents milky overexposure, preserves deep saturated turf & shadows)
        let ambientNode = SCNNode()
        let ambient = SCNLight()
        ambient.type = .ambient
        ambient.color = NSColor(hex: 0xDCE8EE)
        ambient.intensity = 370.0
        ambientNode.light = ambient
        scene.rootNode.addChildNode(ambientNode)

        // Primary Sun Directional Light with Crisp Grounded Shadows covering all 4 arena corners
        let sunNode = SCNNode()
        sunNode.position = SCNVector3(CGFloat(18.0), CGFloat(28.0), CGFloat(15.0))
        sunNode.look(at: SCNVector3(CGFloat(0.0), CGFloat(0.0), CGFloat(0.0)))
        let sun = SCNLight()
        sun.type = .directional
        sun.color = NSColor(hex: 0xFFF0D0)
        sun.intensity = 1220.0
        sun.castsShadow = true
        sun.shadowMode = .forward
        sun.shadowColor = NSColor(white: 0.0, alpha: 0.46)
        sun.shadowMapSize = CGSize(width: 2048, height: 2048)
        sun.shadowRadius = 2.1
        sun.shadowSampleCount = 8
        sun.automaticallyAdjustsShadowProjection = false
        sun.orthographicScale = 23.0
        sun.zNear = 4.0
        sun.zFar = 95.0
        sunNode.light = sun
        scene.rootNode.addChildNode(sunNode)

        // Subtle Cool Sky Rim Light
        let rimNode = SCNNode()
        rimNode.position = SCNVector3(CGFloat(-14.0), CGFloat(12.0), CGFloat(-16.0))
        rimNode.look(at: SCNVector3(CGFloat(0.0), CGFloat(0.0), CGFloat(0.0)))
        let rim = SCNLight()
        rim.type = .directional
        rim.color = NSColor(hex: 0x7DB3E8)
        rim.intensity = 240.0
        rim.castsShadow = false
        rimNode.light = rim
        scene.rootNode.addChildNode(rimNode)
        return sun
    }

    static func build(materials: MaterialBank) -> CampusEnvironment {
        let waterMat = SCNMaterial()
        waterMat.lightingModel = .physicallyBased
        if let waterImg = ProceduralTextures.makeWaterTexture() {
            waterMat.diffuse.contents = waterImg
        } else {
            waterMat.diffuse.contents = NSColor(hex: CampusPalette.riverWater)
        }
        waterMat.diffuse.wrapS = .repeat
        waterMat.diffuse.wrapT = .repeat
        waterMat.diffuse.contentsTransform = SCNMatrix4MakeScale(6.0, 1.0, 1.0)
        waterMat.roughness.contents = NSNumber(value: 0.22)
        waterMat.metalness.contents = NSNumber(value: 0.08)
        waterMat.transparency = 0.92

        let env = CampusEnvironment(waterMaterial: waterMat)
        let shadowStaticContainer = SCNNode()
        shadowStaticContainer.name = "CampusStaticShadowProps"
        let noShadowStaticContainer = SCNNode()
        noShadowStaticContainer.name = "CampusStaticNoShadowProps"

        func addBox(
            _ x: Double, _ y: Double, _ z: Double,
            _ w: Double, _ h: Double, _ d: Double,
            hex: UInt32,
            castShadow: Bool = true,
            roughness: Float = 0.88,
            metalness: Float = 0.02,
            emissiveHex: UInt32? = nil,
            emissiveIntensity: CGFloat = 0.0
        ) {
            let geom = SCNBox(width: CGFloat(w), height: CGFloat(h), length: CGFloat(d), chamferRadius: 0)
            geom.materials = [
                materials.voxel(
                    hex: hex,
                    roughness: roughness,
                    metalness: metalness,
                    emissiveHex: emissiveHex,
                    emissiveIntensity: emissiveIntensity
                )
            ]
            let node = SCNNode(geometry: geom)
            node.position = SCNVector3(CGFloat(x), CGFloat(y), CGFloat(z))
            node.castsShadow = castShadow
            if castShadow {
                shadowStaticContainer.addChildNode(node)
            } else {
                noShadowStaticContainer.addChildNode(node)
            }
        }

        func hash2(_ a: Double, _ b: Double) -> Double {
            let s = sin(a * 127.1 + b * 311.7) * 43758.5453123
            return s - floor(s)
        }

        // 1. Floating Diorama Plinth Cutaway
        addBox(0, -1.9, 0, 25.4, 1.2, 38.6, hex: CampusPalette.plinthDark, castShadow: false)
        addBox(0, -1.16, 0, 24.8, 0.36, 38.0, hex: CampusPalette.soilDark, castShadow: false)
        addBox(0, -0.84, 0, 24.4, 0.32, 37.6, hex: CampusPalette.plinthStone, castShadow: false)
        addBox(0, -0.42, -9.85, 24.1, 0.78, 17.6, hex: CampusPalette.grassDeep, castShadow: false)
        addBox(0, -0.42, 9.85, 24.1, 0.78, 17.6, hex: CampusPalette.grassDeep, castShadow: false)

        // 2. Checkerboard Meadow Turf (North & South halves)
        let grassImg = ProceduralTextures.makeGrassTexture()
        for lz in [-9.85, 9.85] {
            let mat = SCNMaterial()
            mat.lightingModel = .physicallyBased
            if let img = grassImg {
                mat.diffuse.contents = img
            } else {
                mat.diffuse.contents = NSColor(hex: CampusPalette.grassLight)
            }
            mat.diffuse.wrapS = .repeat
            mat.diffuse.wrapT = .repeat
            mat.diffuse.contentsTransform = SCNMatrix4MakeScale(12.05, 8.8, 1.0)
            mat.roughness.contents = NSNumber(value: 0.94)
            mat.metalness.contents = NSNumber(value: 0.0)

            let plane = SCNPlane(width: 24.1, height: 17.6)
            plane.materials = [mat]
            let mesh = SCNNode(geometry: plane)
            mesh.eulerAngles.x = -.pi / 2.0
            mesh.position = SCNVector3(CGFloat(0.0), CGFloat(0.042), CGFloat(lz))
            mesh.castsShadow = false
            env.rootNode.addChildNode(mesh)
        }

        // Cobblestone Walkways & Plazas
        let cobbleImg = ProceduralTextures.makeCobbleTexture()
        func addCobbleStrip(w: Double, d: Double, cx: Double, cz: Double) {
            let mat = SCNMaterial()
            mat.lightingModel = .physicallyBased
            if let img = cobbleImg {
                mat.diffuse.contents = img
            } else {
                mat.diffuse.contents = NSColor(hex: CampusPalette.stoneTrim)
            }
            mat.diffuse.wrapS = .repeat
            mat.diffuse.wrapT = .repeat
            mat.diffuse.contentsTransform = SCNMatrix4MakeScale(CGFloat(w / 2.0), CGFloat(d / 2.0), 1.0)
            mat.roughness.contents = NSNumber(value: 0.9)
            mat.metalness.contents = NSNumber(value: 0.02)

            let plane = SCNPlane(width: CGFloat(w), height: CGFloat(d))
            plane.materials = [mat]
            let node = SCNNode(geometry: plane)
            node.eulerAngles.x = -.pi / 2.0
            node.position = SCNVector3(CGFloat(cx), CGFloat(0.048), CGFloat(cz))
            node.castsShadow = false
            env.rootNode.addChildNode(node)
        }

        for laneX in [-5.0, 5.0] {
            addBox(laneX, -0.015, -5.55, 2.24, 0.08, 8.95, hex: CampusPalette.mortarDark, castShadow: false)
            addBox(laneX, -0.015, 5.55, 2.24, 0.08, 8.95, hex: CampusPalette.mortarDark, castShadow: false)
            addCobbleStrip(w: 2.08, d: 8.9, cx: laneX, cz: -5.55)
            addCobbleStrip(w: 2.08, d: 8.9, cx: laneX, cz: 5.55)
        }
        addBox(0, -0.015, -9.0, 11.4, 0.08, 2.16, hex: CampusPalette.mortarDark, castShadow: false)
        addBox(0, -0.015, 9.0, 11.4, 0.08, 2.16, hex: CampusPalette.mortarDark, castShadow: false)
        addCobbleStrip(w: 11.2, d: 2.04, cx: 0, cz: -9.0)
        addCobbleStrip(w: 11.2, d: 2.04, cx: 0, cz: 9.0)

        // Stone curb edging along walkways
        for curbX in [-6.06, -3.94, 3.94, 6.06] {
            addBox(curbX, 0.045, -5.55, 0.12, 0.09, 8.9, hex: CampusPalette.curbStone, castShadow: false)
            addBox(curbX, 0.045, 5.55, 0.12, 0.09, 8.9, hex: CampusPalette.curbStone, castShadow: false)
        }

        // 3. River Bed, Stone Embankments & Flowing Water Surface
        addBox(0, -0.86, 0, 24.0, 0.22, 2.4, hex: CampusPalette.riverBed, castShadow: false)

        for bankZ in [-1.06, 1.06] {
            addBox(0, 0.04, bankZ, 23.8, 0.16, 0.22, hex: CampusPalette.stoneWall)
            addBox(0, -0.22, bankZ * 0.96, 23.8, 0.36, 0.16, hex: CampusPalette.slate, castShadow: false)
        }
        // Riverbank moss accent blocks
        var bx = -11.2
        while bx <= 11.2 {
            for bankZ in [-1.06, 1.06] {
                let n = hash2(bx * 2.0, bankZ)
                if n > 0.62 {
                    addBox(
                        bx, 0.055, bankZ, 0.46, 0.16, 0.24,
                        hex: n > 0.8 ? CampusPalette.mossStone : CampusPalette.stoneTrim,
                        castShadow: false
                    )
                }
            }
            bx += 0.96
        }

        let waterPlane = SCNPlane(width: 23.9, height: 1.94)
        waterPlane.materials = [waterMat]
        let waterNode = SCNNode(geometry: waterPlane)
        waterNode.eulerAngles.x = -.pi / 2.0
        waterNode.position = SCNVector3(CGFloat(0.0), CGFloat(-0.2), CGFloat(0.0))
        waterNode.castsShadow = false
        env.rootNode.addChildNode(waterNode)

        // Animated water shimmer ripples
        let rippleMat = materials.voxel(hex: CampusPalette.riverFoam, roughness: 0.3, opacity: 0.48)
        for i in 0..<14 {
            let wLen = 0.24 + Double(i % 3) * 0.1
            let box = SCNBox(width: CGFloat(wLen), height: 0.02, length: 0.05, chamferRadius: 0)
            box.materials = [rippleMat]
            let waveNode = SCNNode(geometry: box)
            let baseX = -10.5 + Double(i) * 1.6
            let baseZ = Double((i % 5) - 2) * 0.28
            waveNode.position = SCNVector3(CGFloat(baseX), CGFloat(-0.18), CGFloat(baseZ))
            waveNode.castsShadow = false
            env.rootNode.addChildNode(waveNode)
            env.waves.append(
                AnimatedWave(
                    node: waveNode,
                    baseX: baseX,
                    baseZ: baseZ,
                    speed: 0.55 + Double(i % 4) * 0.12,
                    phase: Double(i) * 0.9,
                    isRipple: true
                )
            )
        }

        // 4. Twin Arched Cedar Timber Bridges
        let woodMat = SCNMaterial()
        woodMat.lightingModel = .physicallyBased
        if let woodImg = ProceduralTextures.makeWoodBridgeTexture() {
            woodMat.diffuse.contents = woodImg
        } else {
            woodMat.diffuse.contents = NSColor(hex: CampusPalette.bridgeWood)
        }
        woodMat.roughness.contents = NSNumber(value: 0.88)
        woodMat.metalness.contents = NSNumber(value: 0.02)

        for bridge in GameConstants.bridges {
            let bridgeX = bridge.centerX - 9.0
            let bridgeW = bridge.xMax - bridge.xMin

            // Stone piers in river + foam
            for pz in [-0.72, 0.72] {
                for sx in -1...1 {
                    addBox(
                        bridgeX + Double(sx) * 0.78, -0.34, pz, 0.68, 0.84, 0.36,
                        hex: sx == 0 ? CampusPalette.stoneWall : CampusPalette.mossStone
                    )
                }
                let foamBox = SCNBox(width: 0.24, height: 0.03, length: 0.1, chamferRadius: 0)
                foamBox.materials = [rippleMat]
                let foamNode = SCNNode(geometry: foamBox)
                foamNode.position = SCNVector3(CGFloat(bridgeX), CGFloat(-0.17), CGFloat(pz * 1.32))
                foamNode.castsShadow = false
                env.rootNode.addChildNode(foamNode)
                env.waves.append(
                    AnimatedWave(
                        node: foamNode,
                        baseX: bridgeX,
                        baseZ: pz * 1.32,
                        speed: 0,
                        phase: bridgeX + pz,
                        isRipple: false
                    )
                )
            }

            // Sub-deck cedar stringers
            for sx in [bridgeX - bridgeW / 2.0 + 0.24, bridgeX, bridgeX + bridgeW / 2.0 - 0.24] {
                addBox(sx, 0.08, 0, 0.22, 0.16, 2.58, hex: CampusPalette.barkDark)
            }

            // Arched cedar deck matching getTerrainHeight (0.21..0.38)
            let deckGeom = ProceduralGeometry.makeArchedBridgeDeck(
                width: bridgeW - 0.08,
                thickness: 0.08,
                length: 2.54,
                zSegments: 16,
                material: woodMat
            )
            let deckNode = SCNNode(geometry: deckGeom)
            deckNode.position = SCNVector3(CGFloat(bridgeX), CGFloat(0.17), CGFloat(0.0))
            deckNode.castsShadow = true
            env.rootNode.addChildNode(deckNode)

            // Side railings, balusters, corner bollards & warm bridge lanterns
            for rx in [bridgeX - bridgeW / 2.0 + 0.1, bridgeX + bridgeW / 2.0 - 0.1] {
                addBox(rx, 0.49, 0, 0.09, 0.07, 2.48, hex: CampusPalette.bridgeSteel)
                addBox(rx, 0.34, 0, 0.06, 0.04, 2.44, hex: CampusPalette.slate)

                var bz = -1.12
                while bz <= 1.13 {
                    let t = bz / 2.52
                    let lift = (1.0 - 4.0 * t * t) * 0.14
                    addBox(rx, 0.32 + lift, bz, 0.07, 0.28, 0.07, hex: CampusPalette.charcoal)
                    bz += 0.28
                }

                for cornerZ in [-1.24, 1.24] {
                    addBox(rx, 0.3, cornerZ, 0.24, 0.34, 0.24, hex: CampusPalette.stoneWall)
                    addBox(rx, 0.5, cornerZ, 0.28, 0.08, 0.28, hex: CampusPalette.stoneTrim)
                    addBox(
                        rx, 0.64, cornerZ, 0.18, 0.2, 0.18,
                        hex: CampusPalette.warmLamp,
                        castShadow: false,
                        roughness: 0.25,
                        emissiveHex: CampusPalette.warmLamp,
                        emissiveIntensity: 0.85
                    )
                    addBox(rx, 0.77, cornerZ, 0.24, 0.06, 0.24, hex: CampusPalette.charcoal)
                }
            }
        }

        // 5. Campus Perimeter (Running tracks, hedges, bleachers, benches, trees, lamps, walls)
        func addCampusLamp(x: Double, z: Double) {
            addBox(x, 0.09, z, 0.26, 0.18, 0.26, hex: CampusPalette.charcoal)
            addBox(x, 0.86, z, 0.09, 1.2, 0.09, hex: CampusPalette.charcoal)
            addBox(x, 1.5, z, 0.28, 0.08, 0.28, hex: CampusPalette.charcoal)
            addBox(
                x, 1.63, z, 0.22, 0.22, 0.22,
                hex: CampusPalette.warmLamp,
                castShadow: false,
                roughness: 0.25,
                emissiveHex: CampusPalette.warmLamp,
                emissiveIntensity: 0.9
            )
            addBox(x, 1.78, z, 0.3, 0.07, 0.3, hex: CampusPalette.charcoal)
            addBox(x, 1.84, z, 0.14, 0.07, 0.14, hex: CampusPalette.goldDark)
        }

        func addBleachers(x: Double, z: Double, facingSign: Double) {
            addBox(x + facingSign * 0.4, 0.08, z, 1.6, 0.16, 4.6, hex: CampusPalette.plinthStone)
            for tier in 0..<4 {
                let tx = x + facingSign * Double(tier) * 0.38
                let th = 0.22 + Double(tier) * 0.22
                addBox(tx, th * 0.5 + 0.1, z, 0.36, th, 4.4, hex: CampusPalette.stoneWall)
                let seatHex: UInt32 = (tier == 1) ? CampusPalette.blueMain : (tier == 2 ? CampusPalette.redMain : CampusPalette.gold)
                addBox(tx, th + 0.14, z, 0.26, 0.07, 4.2, hex: seatHex)
            }
            for rz in [-2.22, 2.22] {
                addBox(x + facingSign * 0.55, 0.72, z + rz, 1.4, 0.07, 0.07, hex: CampusPalette.chrome)
            }
        }

        func addBench(x: Double, z: Double) {
            addBox(x, 0.1, z - 0.34, 0.34, 0.18, 0.07, hex: CampusPalette.charcoal)
            addBox(x, 0.1, z + 0.34, 0.34, 0.18, 0.07, hex: CampusPalette.charcoal)
            addBox(x, 0.22, z, 0.28, 0.05, 0.84, hex: CampusPalette.benchWood)
            addBox(x + 0.13, 0.4, z, 0.05, 0.14, 0.84, hex: CampusPalette.benchWood)
        }

        func addVoxelTree(cx: Double, cz: Double, sakura: Bool, scale: Double) {
            // Trunk
            addBox(cx, 0.56 * scale, cz, 0.22 * scale, 1.12 * scale, 0.22 * scale, hex: CampusPalette.barkWood)
            addBox(cx, 0.09 * scale, cz, 0.34 * scale, 0.18 * scale, 0.34 * scale, hex: CampusPalette.barkDark)

            // Clustered foliage canopy voxels
            let colA = sakura ? CampusPalette.sakuraDeep : CampusPalette.leafShadow
            let colB = sakura ? CampusPalette.sakuraMid : CampusPalette.leafMid
            let colC = sakura ? CampusPalette.sakuraPale : CampusPalette.leafSun

            let clusters: [(Double, Double, Double, Double)] = [
                (0.0, 1.38, 0.0, 0.52),
                (-0.36, 1.32, 0.2, 0.42),
                (0.36, 1.34, -0.18, 0.42),
                (0.16, 1.3, 0.36, 0.4),
                (-0.18, 1.3, -0.36, 0.4),
                (-0.42, 1.54, -0.2, 0.38),
                (0.42, 1.52, 0.22, 0.38),
                (0.0, 1.66, 0.0, 0.48),
                (-0.26, 1.72, 0.22, 0.34),
                (0.26, 1.74, -0.22, 0.34),
                (0.0, 1.98, 0.0, 0.38),
                (0.0, 2.16, 0.0, 0.24)
            ]
            for (idx, c) in clusters.enumerated() {
                let col = c.1 > 1.78 ? colC : (idx % 3 == 0 ? colA : colB)
                addBox(
                    cx + c.0 * scale,
                    c.1 * scale,
                    cz + c.2 * scale,
                    c.3 * scale,
                    c.3 * 0.92 * scale,
                    c.3 * scale,
                    hex: col
                )
            }
        }

        for sideSign in [-1.0, 1.0] {
            let trackX = sideSign * 10.1
            for halfZ in [-9.0, 9.0] {
                addBox(trackX, 0.032, halfZ, 1.85, 0.04, 15.8, hex: CampusPalette.trackRed, castShadow: false)
                addBox(trackX + sideSign * 0.45, 0.025, halfZ, 0.82, 0.05, 15.6, hex: CampusPalette.trackDark, castShadow: false)
                addBox(trackX - 0.86, 0.056, halfZ, 0.06, 0.02, 15.6, hex: CampusPalette.trackLine, castShadow: false)
                addBox(trackX + 0.86, 0.056, halfZ, 0.06, 0.02, 15.6, hex: CampusPalette.trackLine, castShadow: false)
                var dz = -7.2
                while dz <= 7.2 {
                    addBox(trackX, 0.058, halfZ + dz, 0.06, 0.02, 0.48, hex: CampusPalette.trackLine, castShadow: false)
                    dz += 0.9
                }
            }

            // Hedges with flowers
            var hz = -15.2
            while hz <= 15.2 {
                if abs(hz) >= 1.9 {
                    let hx = sideSign * 9.12
                    addBox(hx, 0.14, hz, 0.38, 0.26, 1.15, hex: CampusPalette.leafShadow)
                    addBox(hx, 0.3, hz, 0.26, 0.16, 0.95, hex: CampusPalette.hedgeGreen)
                    if abs(Int((hz * 2.0).rounded())) % 3 == 0 {
                        addBox(
                            hx - sideSign * 0.06, 0.4, hz + 0.18, 0.1, 0.08, 0.1,
                            hex: hz > 0 ? CampusPalette.flowerYellow : CampusPalette.flowerRed,
                            castShadow: false
                        )
                    }
                }
                hz += 1.45
            }

            addBleachers(x: sideSign * 11.15, z: -7.2, facingSign: sideSign)
            addBleachers(x: sideSign * 11.15, z: 7.2, facingSign: sideSign)
            addBench(x: sideSign * 11.2, z: -2.5)
            addBench(x: sideSign * 11.2, z: 2.5)

            let treeSpots: [Double] = [-14.4, -11.2, -3.7, 3.7, 11.2, 14.4]
            for (idx, tz) in treeSpots.enumerated() {
                addVoxelTree(cx: sideSign * 11.35, cz: tz, sakura: idx % 2 == 1, scale: 0.92 + Double(idx % 2) * 0.14)
            }

            addCampusLamp(x: sideSign * 9.25, z: -2.1)
            addCampusLamp(x: sideSign * 9.25, z: 2.1)
            addCampusLamp(x: sideSign * 9.25, z: -11.0)
            addCampusLamp(x: sideSign * 9.25, z: 11.0)
        }

        // End-zone stone walls, trees & lamps
        for zSign in [-1.0, 1.0] {
            let wz = zSign * 16.35
            addBox(0, 0.14, wz, 18.2, 0.28, 0.44, hex: CampusPalette.stoneWall)
            addBox(0, 0.34, wz, 18.4, 0.1, 0.5, hex: CampusPalette.stoneTrim)
            var px = -8.5
            while px <= 8.5 {
                addBox(px, 0.32, wz, 0.34, 0.44, 0.56, hex: CampusPalette.plinthStone)
                px += 1.7
            }

            for tx in [-7.8, -4.6, 4.6, 7.8] {
                addVoxelTree(cx: tx, cz: zSign * 17.65, sakura: abs(tx) > 6.0, scale: 0.95)
            }
            addCampusLamp(x: -2.6, z: zSign * 16.75)
            addCampusLamp(x: 2.6, z: zSign * 16.75)
        }

        // Flatten static campus props cleanly separated by shadow-casting state
        let flattenedShadow = shadowStaticContainer.flattenedClone()
        flattenedShadow.name = "CampusStaticShadowFlattened"
        flattenedShadow.castsShadow = true
        env.rootNode.addChildNode(flattenedShadow)

        let flattenedNoShadow = noShadowStaticContainer.flattenedClone()
        flattenedNoShadow.name = "CampusStaticNoShadowFlattened"
        flattenedNoShadow.castsShadow = false
        env.rootNode.addChildNode(flattenedNoShadow)

        return env
    }
}
