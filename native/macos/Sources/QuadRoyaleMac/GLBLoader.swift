import AppKit
import Foundation
import SceneKit
import simd

// MARK: - Joint Binding & Rig Structure (21 Standard Joints)

struct JointRestPose {
    let position: SCNVector3
    let eulerAngles: SCNVector3
}

final class LoadedJointRig {
    let root: SCNNode
    var body: SCNNode?
    var turret: SCNNode?
    var barrel: SCNNode?
    var head: SCNNode?
    var jaw: SCNNode?
    var armL: SCNNode?
    var armR: SCNNode?
    var legL: SCNNode?
    var legR: SCNNode?
    var legFL: SCNNode?
    var legFR: SCNNode?
    var legBL: SCNNode?
    var legBR: SCNNode?
    var tail: SCNNode?
    var rotorFL: SCNNode?
    var rotorFR: SCNNode?
    var rotorBL: SCNNode?
    var rotorBR: SCNNode?
    var spikes: SCNNode?
    var ringA: SCNNode?
    var ringB: SCNNode?

    var restPoses: [String: JointRestPose] = [:]
    var instanceMaterials: [SCNMaterial] = []

    init(root: SCNNode) {
        self.root = root
    }

    func resetStandardJoints() {
        let pairs: [(String, SCNNode?)] = [
            ("body", body),
            ("head", head),
            ("jaw", jaw),
            ("armL", armL),
            ("armR", armR),
            ("legL", legL),
            ("legR", legR),
            ("legFL", legFL),
            ("legFR", legFR),
            ("legBL", legBL),
            ("legBR", legBR),
            ("tail", tail),
            ("barrel", barrel)
        ]
        for (key, node) in pairs {
            guard let node, let rest = restPoses[key] else { continue }
            node.position = rest.position
            node.eulerAngles = rest.eulerAngles
        }
    }
}

// MARK: - glTF 2.0 JSON Schema Subset

private struct GLTFDocument: Decodable, Sendable {
    let scene: Int?
    let scenes: [GLTFScene]?
    let nodes: [GLTFNode]?
    let meshes: [GLTFMesh]?
    let materials: [GLTFMaterial]?
    let accessors: [GLTFAccessor]?
    let bufferViews: [GLTFBufferView]?
}

private struct GLTFScene: Decodable, Sendable {
    let nodes: [Int]?
}

private struct GLTFNode: Decodable, Sendable {
    let name: String?
    let children: [Int]?
    let mesh: Int?
    let matrix: [Float]?
    let translation: [Float]?
    let rotation: [Float]?
    let scale: [Float]?
}

private struct GLTFMesh: Decodable, Sendable {
    let name: String?
    let primitives: [GLTFPrimitive]
}

private struct GLTFPrimitive: Decodable, Sendable {
    let attributes: [String: Int]
    let indices: Int?
    let material: Int?
    let mode: Int?
}

private struct GLTFAccessor: Decodable, Sendable {
    let bufferView: Int?
    let byteOffset: Int?
    let componentType: Int
    let count: Int
    let type: String
}

private struct GLTFBufferView: Decodable, Sendable {
    let buffer: Int
    let byteOffset: Int?
    let byteLength: Int
    let byteStride: Int?
}

private struct GLTFEmissiveStrengthExt: Decodable, Sendable {
    let emissiveStrength: Float?
}

private struct GLTFMaterialExtensions: Decodable, Sendable {
    let emissiveStrengthExt: GLTFEmissiveStrengthExt?

    private enum CodingKeys: String, CodingKey {
        case emissiveStrengthExt = "KHR_materials_emissive_strength"
    }
}

private struct GLTFPBRMetallicRoughness: Decodable, Sendable {
    let baseColorFactor: [Float]?
    let metallicFactor: Float?
    let roughnessFactor: Float?
}

private struct GLTFMaterial: Decodable, Sendable {
    let name: String?
    let pbrMetallicRoughness: GLTFPBRMetallicRoughness?
    let emissiveFactor: [Float]?
    let alphaMode: String?
    let alphaCutoff: Float?
    let doubleSided: Bool?
    let extensions: GLTFMaterialExtensions?
}

// MARK: - Enemy Team Color Remapping (protects #334155 metallic gun barrels)

private struct TeamColorSwap {
    let fromHex: UInt32
    let toHex: UInt32
    let emissiveHex: UInt32?
    let maxMetallic: Float
    let tolerance: Int

    init(
        fromHex: UInt32,
        toHex: UInt32,
        emissiveHex: UInt32? = nil,
        maxMetallic: Float = 0.45,
        tolerance: Int = 8
    ) {
        self.fromHex = fromHex
        self.toHex = toHex
        self.emissiveHex = emissiveHex
        self.maxMetallic = maxMetallic
        self.tolerance = tolerance
    }
}

private let enemyColorSwapsTable: [String: [TeamColorSwap]] = [
    "tower_princess": [
        TeamColorSwap(fromHex: 0x334768, toHex: 0x991B1B, maxMetallic: 0.45, tolerance: 8),
        TeamColorSwap(fromHex: 0x475F85, toHex: 0xDC2626, maxMetallic: 0.45, tolerance: 8),
        TeamColorSwap(fromHex: 0xE8A838, toHex: 0xEF4444, maxMetallic: 0.45, tolerance: 8),
        TeamColorSwap(fromHex: 0x38BDF8, toHex: 0xFB7185, emissiveHex: 0xE11D48, maxMetallic: 0.45, tolerance: 8)
    ],
    "tower_king": [
        // Tolerance 8 + maxMetallic 0.45 strictly avoids gun barrel #334155 (metallic 0.78)
        TeamColorSwap(fromHex: 0x283C63, toHex: 0x881337, maxMetallic: 0.45, tolerance: 8),
        TeamColorSwap(fromHex: 0x3B5998, toHex: 0xE11D48, maxMetallic: 0.45, tolerance: 8),
        TeamColorSwap(fromHex: 0x38BDF8, toHex: 0xFB7185, emissiveHex: 0xE11D48, maxMetallic: 0.45, tolerance: 8)
    ],
    "campus_tesla": [
        TeamColorSwap(fromHex: 0x36475E, toHex: 0x7F1D1D, maxMetallic: 0.45, tolerance: 8)
    ],
    "pe_juggernaut": [
        TeamColorSwap(fromHex: 0x283852, toHex: 0x7F1D1D, maxMetallic: 0.45, tolerance: 8)
    ],
    "club_drone": [
        TeamColorSwap(fromHex: 0x334155, toHex: 0x7F1D1D, maxMetallic: 0.45, tolerance: 8),
        TeamColorSwap(fromHex: 0x38BDF8, toHex: 0xFB7185, emissiveHex: 0xE11D48, maxMetallic: 0.45, tolerance: 8)
    ],
    "buyi_kennel": [
        TeamColorSwap(fromHex: 0x1E3A8A, toHex: 0x7F1D1D, maxMetallic: 0.45, tolerance: 8),
        TeamColorSwap(fromHex: 0x2563EB, toHex: 0xDC2626, maxMetallic: 0.45, tolerance: 8)
    ],
    "buyi_wild_dog": [
        TeamColorSwap(fromHex: 0x1E3A8A, toHex: 0x7F1D1D, maxMetallic: 0.45, tolerance: 8),
        TeamColorSwap(fromHex: 0x2563EB, toHex: 0xDC2626, maxMetallic: 0.45, tolerance: 8)
    ],
    "disco_zombie": [
        TeamColorSwap(fromHex: 0x10B981, toHex: 0xDC2626, maxMetallic: 0.45, tolerance: 8),
        TeamColorSwap(fromHex: 0x34D399, toHex: 0xFB7185, emissiveHex: 0xE11D48, maxMetallic: 0.45, tolerance: 8)
    ],
    "archery_senior": [
        TeamColorSwap(fromHex: 0x312E81, toHex: 0x991B1B, maxMetallic: 0.45, tolerance: 8),
        TeamColorSwap(fromHex: 0x9333EA, toHex: 0xDC2626, maxMetallic: 0.45, tolerance: 8)
    ],
    "roller_charger": [
        TeamColorSwap(fromHex: 0x22D3EE, toHex: 0xFB7185, emissiveHex: 0xE11D48, maxMetallic: 0.45, tolerance: 8)
    ],
    "wild_dog": [
        TeamColorSwap(fromHex: 0xF59E0B, toHex: 0xDC2626, maxMetallic: 0.45, tolerance: 8),
        TeamColorSwap(fromHex: 0x2563EB, toHex: 0xDC2626, maxMetallic: 0.45, tolerance: 8),
        TeamColorSwap(fromHex: 0x3B82F6, toHex: 0xEF4444, maxMetallic: 0.45, tolerance: 8)
    ],
    "weak_wild_dog": [
        TeamColorSwap(fromHex: 0x34D399, toHex: 0xFB7185, emissiveHex: 0xE11D48, maxMetallic: 0.45, tolerance: 8)
    ],
    "hidden_spikes": [
        TeamColorSwap(fromHex: 0x22D3EE, toHex: 0xF87171, emissiveHex: 0xDC2626, maxMetallic: 0.45, tolerance: 8)
    ]
]

// MARK: - Pure Swift Binary glTF 2.0 (.glb) Loader & Cache

@MainActor
final class GLBModelLibrary {
    private struct TemplateKey: Hashable {
        let modelId: String
        let isMine: Bool
    }

    private struct ParsedGLB: Sendable {
        let doc: GLTFDocument
        let bin: [UInt8]
    }

    private let assets: AssetRepository
    private var parsedCache: [String: ParsedGLB] = [:]
    private var failedIds: Set<String> = []
    private var templateCache: [TemplateKey: SCNNode] = [:]
    private var flashGeometryCache: [ObjectIdentifier: SCNGeometry] = [:]

    init(assets: AssetRepository) {
        self.assets = assets
    }

    func preloadAll() {
        for modelId in GameConstants.allModelIds {
            _ = templateNode(modelId: modelId, isMine: true)
            _ = templateNode(modelId: modelId, isMine: false)
        }
    }

    /// Non-blocking asynchronous warm-up of all 14 GLB models: disk I/O and binary glTF parsing
    /// run off the main thread while SceneKit templates build incrementally on @MainActor.
    func preloadAllAsync(onProgress: @escaping @MainActor (Int, Int) -> Void) async {
        let ids = GameConstants.allModelIds
        let total = ids.count
        var loaded = 0
        let publicRoot = assets.publicRoot

        for modelId in ids {
            let mineKey = TemplateKey(modelId: modelId, isMine: true)
            let enemyKey = TemplateKey(modelId: modelId, isMine: false)
            if templateCache[mineKey] != nil && templateCache[enemyKey] != nil {
                loaded += 1
                onProgress(loaded, total)
                continue
            }

            if parsedCache[modelId] == nil && !failedIds.contains(modelId), let root = publicRoot {
                let url = root.appendingPathComponent("models/\(modelId).glb")
                let parsed: ParsedGLB? = await Task.detached(priority: .userInitiated) { () -> ParsedGLB? in
                    guard let data = try? Data(contentsOf: url) else { return nil }
                    return GLBModelLibrary.parseGLBDataStatic(data)
                }.value
                if let parsed {
                    parsedCache[modelId] = parsed
                } else {
                    failedIds.insert(modelId)
                }
            }

            _ = templateNode(modelId: modelId, isMine: true)
            _ = templateNode(modelId: modelId, isMine: false)
            loaded += 1
            onProgress(loaded, total)
            await Task.yield()
        }
    }

    func instantiate(
        modelId: String,
        isMine: Bool,
        cloneMaterialsPerInstance: Bool = false
    ) -> LoadedJointRig? {
        guard let template = templateNode(modelId: modelId, isMine: isMine) else {
            return nil
        }

        let root = template.clone()
        var ownedMats: [SCNMaterial] = []

        if cloneMaterialsPerInstance {
            root.enumerateChildNodes { node, _ in
                if let geom = node.geometry, let geomCopy = geom.copy() as? SCNGeometry {
                    let matCopies = geom.materials.compactMap { $0.copy() as? SCNMaterial }
                    geomCopy.materials = matCopies
                    ownedMats.append(contentsOf: matCopies)
                    node.geometry = geomCopy
                }
            }
            if let rootGeom = root.geometry, let geomCopy = rootGeom.copy() as? SCNGeometry {
                let matCopies = rootGeom.materials.compactMap { $0.copy() as? SCNMaterial }
                geomCopy.materials = matCopies
                ownedMats.append(contentsOf: matCopies)
                root.geometry = geomCopy
            }
        }

        let rig = bindStandardJoints(root: root)
        rig.instanceMaterials = ownedMats
        return rig
    }

    /// Returns a cached shallow SCNGeometry copy bound to the single shared hit-flash material.
    /// Shares GPU vertex/index buffers with the template geometry (zero material cloning, zero per-hit allocation).
    func hitFlashGeometry(for original: SCNGeometry, flashMaterial: SCNMaterial) -> SCNGeometry {
        let key = ObjectIdentifier(original)
        if let cached = flashGeometryCache[key] {
            return cached
        }
        if let shallowCopy = original.copy() as? SCNGeometry {
            shallowCopy.materials = [flashMaterial]
            flashGeometryCache[key] = shallowCopy
            return shallowCopy
        }
        return original
    }

    // MARK: - Template Building & Caching

    private func templateNode(modelId: String, isMine: Bool) -> SCNNode? {
        let key = TemplateKey(modelId: modelId, isMine: isMine)
        if let existing = templateCache[key] {
            return existing
        }
        if failedIds.contains(modelId) {
            return nil
        }

        let parsed: ParsedGLB
        if let cached = parsedCache[modelId] {
            parsed = cached
        } else {
            guard let url = assets.modelURL(id: modelId),
                  let data = try? Data(contentsOf: url),
                  let loaded = parseGLBData(data) else {
                failedIds.insert(modelId)
                return nil
            }
            parsedCache[modelId] = loaded
            parsed = loaded
        }

        let built = buildSceneKitHierarchy(parsed: parsed, modelId: modelId, isMine: isMine)
        templateCache[key] = built
        return built
    }

    private func parseGLBData(_ data: Data) -> ParsedGLB? {
        Self.parseGLBDataStatic(data)
    }

    private nonisolated static func parseGLBDataStatic(_ data: Data) -> ParsedGLB? {
        let bytes = [UInt8](data)
        guard bytes.count >= 20 else { return nil }

        let magic = readUInt32LEStatic(bytes, at: 0)
        let version = readUInt32LEStatic(bytes, at: 4)
        let declaredLength = Int(readUInt32LEStatic(bytes, at: 8))
        guard magic == 0x46546C67, version == 2, declaredLength >= 20, declaredLength <= bytes.count else {
            return nil
        }

        var jsonData: Data?
        var binBytes: [UInt8] = []
        var offset = 12

        while offset + 8 <= declaredLength {
            let chunkLength = Int(readUInt32LEStatic(bytes, at: offset))
            let chunkType = readUInt32LEStatic(bytes, at: offset + 4)
            let payloadStart = offset + 8
            let payloadEnd = payloadStart + chunkLength
            guard chunkLength >= 0, payloadEnd <= declaredLength else {
                break
            }

            if chunkType == 0x4E4F534A {
                // JSON chunk
                jsonData = Data(bytes[payloadStart..<payloadEnd])
            } else if chunkType == 0x004E4942 {
                // BIN chunk
                binBytes = Array(bytes[payloadStart..<payloadEnd])
            }
            offset = payloadEnd
        }

        guard let validJson = jsonData,
              let doc = try? JSONDecoder().decode(GLTFDocument.self, from: validJson) else {
            return nil
        }

        return ParsedGLB(doc: doc, bin: binBytes)
    }

    private func buildSceneKitHierarchy(parsed: ParsedGLB, modelId: String, isMine: Bool) -> SCNNode {
        let doc = parsed.doc
        let bin = parsed.bin
        let rootNode = SCNNode()
        rootNode.name = "GLB_\(modelId)"

        // Build team-mapped SCNMaterials once per template
        let scnMaterials: [SCNMaterial] = (doc.materials ?? []).map { matDef in
            makeSCNMaterial(from: matDef, modelId: modelId, isMine: isMine)
        }
        let defaultMat = SCNMaterial()
        defaultMat.lightingModel = .physicallyBased
        defaultMat.diffuse.contents = NSColor(hex: 0xCBD5E1)
        defaultMat.roughness.contents = NSNumber(value: 0.85)
        defaultMat.metalness.contents = NSNumber(value: 0.04)

        // Build SCNGeometries per mesh/primitive
        let meshGeometries: [[SCNGeometry]] = (doc.meshes ?? []).map { meshDef in
            var geoms: [SCNGeometry] = []
            for prim in meshDef.primitives {
                if let geom = makeSCNGeometry(primitive: prim, doc: doc, bin: bin) {
                    if let matIdx = prim.material, matIdx >= 0, matIdx < scnMaterials.count {
                        geom.materials = [scnMaterials[matIdx]]
                    } else {
                        geom.materials = [defaultMat]
                    }
                    geoms.append(geom)
                }
            }
            return geoms
        }

        let nodesDef = doc.nodes ?? []

        func buildNode(index: Int, visited: inout Set<Int>) -> SCNNode? {
            guard index >= 0, index < nodesDef.count, !visited.contains(index) else {
                return nil
            }
            visited.insert(index)
            let def = nodesDef[index]
            let node = SCNNode()
            node.name = def.name

            applyTransform(def: def, to: node)

            if let meshIdx = def.mesh, meshIdx >= 0, meshIdx < meshGeometries.count {
                let geoms = meshGeometries[meshIdx]
                if geoms.count == 1 {
                    node.geometry = geoms[0]
                    node.castsShadow = true
                } else if geoms.count > 1 {
                    for (pIdx, geom) in geoms.enumerated() {
                        let primNode = SCNNode(geometry: geom)
                        primNode.name = "\(def.name ?? "mesh")_p\(pIdx)"
                        primNode.castsShadow = true
                        node.addChildNode(primNode)
                    }
                }
            }

            if let children = def.children {
                for childIdx in children {
                    if let childNode = buildNode(index: childIdx, visited: &visited) {
                        node.addChildNode(childNode)
                    }
                }
            }
            return node
        }

        var rootIndices: [Int] = []
        if let scenes = doc.scenes, !scenes.isEmpty {
            let sceneIdx = doc.scene ?? 0
            if sceneIdx >= 0 && sceneIdx < scenes.count {
                rootIndices = scenes[sceneIdx].nodes ?? []
            } else {
                rootIndices = scenes[0].nodes ?? []
            }
        } else if !nodesDef.isEmpty {
            var referenced = Set<Int>()
            for n in nodesDef {
                for c in n.children ?? [] {
                    referenced.insert(c)
                }
            }
            rootIndices = nodesDef.indices.filter { !referenced.contains($0) }
        }

        var visited = Set<Int>()
        for rIdx in rootIndices {
            if let child = buildNode(index: rIdx, visited: &visited) {
                rootNode.addChildNode(child)
            }
        }

        return rootNode
    }

    private func applyTransform(def: GLTFNode, to node: SCNNode) {
        if let m = def.matrix, m.count == 16 {
            let mat = simd_float4x4(
                columns: (
                    SIMD4<Float>(m[0], m[1], m[2], m[3]),
                    SIMD4<Float>(m[4], m[5], m[6], m[7]),
                    SIMD4<Float>(m[8], m[9], m[10], m[11]),
                    SIMD4<Float>(m[12], m[13], m[14], m[15])
                )
            )
            node.simdTransform = mat
            return
        }

        if let t = def.translation, t.count == 3 {
            node.simdPosition = SIMD3<Float>(t[0], t[1], t[2])
        }
        if let r = def.rotation, r.count == 4 {
            node.simdOrientation = simd_quatf(ix: r[0], iy: r[1], iz: r[2], r: r[3])
        }
        if let s = def.scale, s.count == 3 {
            node.simdScale = SIMD3<Float>(s[0], s[1], s[2])
        }
    }

    // MARK: - Geometry Source & Index Element Extraction

    private func makeSCNGeometry(
        primitive: GLTFPrimitive,
        doc: GLTFDocument,
        bin: [UInt8]
    ) -> SCNGeometry? {
        let mode = primitive.mode ?? 4
        guard mode == 4 else { return nil } // TRIANGLES

        guard let posAccIdx = primitive.attributes["POSITION"],
              let posResult = extractFloatAttribute(
                  accessorIndex: posAccIdx,
                  expectedComponents: 3,
                  doc: doc,
                  bin: bin
              ) else {
            return nil
        }

        let vertexCount = posResult.count
        guard vertexCount > 0 else { return nil }

        var sources: [SCNGeometrySource] = []
        sources.append(
            SCNGeometrySource(
                data: posResult.data,
                semantic: .vertex,
                vectorCount: vertexCount,
                usesFloatComponents: true,
                componentsPerVector: 3,
                bytesPerComponent: 4,
                dataOffset: 0,
                dataStride: 12
            )
        )

        if let normAccIdx = primitive.attributes["NORMAL"],
           let normResult = extractFloatAttribute(
               accessorIndex: normAccIdx,
               expectedComponents: 3,
               doc: doc,
               bin: bin
           ),
           normResult.count == vertexCount {
            sources.append(
                SCNGeometrySource(
                    data: normResult.data,
                    semantic: .normal,
                    vectorCount: vertexCount,
                    usesFloatComponents: true,
                    componentsPerVector: 3,
                    bytesPerComponent: 4,
                    dataOffset: 0,
                    dataStride: 12
                )
            )
        }

        if let uvAccIdx = primitive.attributes["TEXCOORD_0"],
           let uvResult = extractFloatAttribute(
               accessorIndex: uvAccIdx,
               expectedComponents: 2,
               doc: doc,
               bin: bin
           ),
           uvResult.count == vertexCount {
            sources.append(
                SCNGeometrySource(
                    data: uvResult.data,
                    semantic: .texcoord,
                    vectorCount: vertexCount,
                    usesFloatComponents: true,
                    componentsPerVector: 2,
                    bytesPerComponent: 4,
                    dataOffset: 0,
                    dataStride: 8
                )
            )
        }

        guard let element = makeIndexElement(
            indicesAccessorIndex: primitive.indices,
            vertexCount: vertexCount,
            doc: doc,
            bin: bin
        ) else {
            return nil
        }

        return SCNGeometry(sources: sources, elements: [element])
    }

    private func extractFloatAttribute(
        accessorIndex: Int,
        expectedComponents: Int,
        doc: GLTFDocument,
        bin: [UInt8]
    ) -> (data: Data, count: Int)? {
        guard let accessors = doc.accessors,
              let bufferViews = doc.bufferViews,
              accessorIndex >= 0, accessorIndex < accessors.count else {
            return nil
        }
        let acc = accessors[accessorIndex]
        guard acc.componentType == 5126, // FLOAT
              let bvIdx = acc.bufferView,
              bvIdx >= 0, bvIdx < bufferViews.count,
              acc.count > 0 else {
            return nil
        }

        let bv = bufferViews[bvIdx]
        let elemSize = expectedComponents * 4
        let stride = (bv.byteStride ?? 0) > 0 ? bv.byteStride! : elemSize
        let start = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0)
        let lastByte = start + (acc.count - 1) * stride + elemSize
        guard start >= 0, stride >= elemSize, lastByte <= bin.count else {
            return nil
        }

        if stride == elemSize {
            return (Data(bin[start..<(start + acc.count * elemSize)]), acc.count)
        }

        var packed = [UInt8](repeating: 0, count: acc.count * elemSize)
        for i in 0..<acc.count {
            let src = start + i * stride
            let dst = i * elemSize
            for b in 0..<elemSize {
                packed[dst + b] = bin[src + b]
            }
        }
        return (Data(packed), acc.count)
    }

    private func makeIndexElement(
        indicesAccessorIndex: Int?,
        vertexCount: Int,
        doc: GLTFDocument,
        bin: [UInt8]
    ) -> SCNGeometryElement? {
        if let accIdx = indicesAccessorIndex {
            guard let accessors = doc.accessors,
                  let bufferViews = doc.bufferViews,
                  accIdx >= 0, accIdx < accessors.count else {
                return nil
            }
            let acc = accessors[accIdx]
            guard let bvIdx = acc.bufferView,
                  bvIdx >= 0, bvIdx < bufferViews.count,
                  acc.count >= 3 else {
                return nil
            }
            let bv = bufferViews[bvIdx]
            let start = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0)
            let count = acc.count
            let triCount = count / 3

            switch acc.componentType {
            case 5121: // UNSIGNED_BYTE -> promote to UInt16 for full Metal compatibility
                let stride = (bv.byteStride ?? 0) > 0 ? bv.byteStride! : 1
                guard start >= 0, start + (count - 1) * stride + 1 <= bin.count else { return nil }
                var out = [UInt8](repeating: 0, count: count * 2)
                for i in 0..<count {
                    out[i * 2] = bin[start + i * stride]
                    out[i * 2 + 1] = 0
                }
                return SCNGeometryElement(
                    data: Data(out),
                    primitiveType: .triangles,
                    primitiveCount: triCount,
                    bytesPerIndex: 2
                )

            case 5123: // UNSIGNED_SHORT
                let stride = (bv.byteStride ?? 0) > 0 ? bv.byteStride! : 2
                guard start >= 0, start + (count - 1) * stride + 2 <= bin.count else { return nil }
                if stride == 2 {
                    return SCNGeometryElement(
                        data: Data(bin[start..<(start + count * 2)]),
                        primitiveType: .triangles,
                        primitiveCount: triCount,
                        bytesPerIndex: 2
                    )
                }
                var out = [UInt8](repeating: 0, count: count * 2)
                for i in 0..<count {
                    let s = start + i * stride
                    out[i * 2] = bin[s]
                    out[i * 2 + 1] = bin[s + 1]
                }
                return SCNGeometryElement(
                    data: Data(out),
                    primitiveType: .triangles,
                    primitiveCount: triCount,
                    bytesPerIndex: 2
                )

            case 5125: // UNSIGNED_INT
                let stride = (bv.byteStride ?? 0) > 0 ? bv.byteStride! : 4
                guard start >= 0, start + (count - 1) * stride + 4 <= bin.count else { return nil }
                if stride == 4 {
                    return SCNGeometryElement(
                        data: Data(bin[start..<(start + count * 4)]),
                        primitiveType: .triangles,
                        primitiveCount: triCount,
                        bytesPerIndex: 4
                    )
                }
                var out = [UInt8](repeating: 0, count: count * 4)
                for i in 0..<count {
                    let s = start + i * stride
                    let d = i * 4
                    out[d] = bin[s]
                    out[d + 1] = bin[s + 1]
                    out[d + 2] = bin[s + 2]
                    out[d + 3] = bin[s + 3]
                }
                return SCNGeometryElement(
                    data: Data(out),
                    primitiveType: .triangles,
                    primitiveCount: triCount,
                    bytesPerIndex: 4
                )

            default:
                return nil
            }
        }

        // Non-indexed triangle soup -> explicit sequential index buffer
        guard vertexCount >= 3 else { return nil }
        let triCount = vertexCount / 3
        let usedCount = triCount * 3
        if usedCount <= 65535 {
            var indices = [UInt16](repeating: 0, count: usedCount)
            for i in 0..<usedCount {
                indices[i] = UInt16(i)
            }
            let data = indices.withUnsafeBufferPointer { Data(buffer: $0) }
            return SCNGeometryElement(
                data: data,
                primitiveType: .triangles,
                primitiveCount: triCount,
                bytesPerIndex: 2
            )
        } else {
            var indices = [UInt32](repeating: 0, count: usedCount)
            for i in 0..<usedCount {
                indices[i] = UInt32(i)
            }
            let data = indices.withUnsafeBufferPointer { Data(buffer: $0) }
            return SCNGeometryElement(
                data: data,
                primitiveType: .triangles,
                primitiveCount: triCount,
                bytesPerIndex: 4
            )
        }
    }

    // MARK: - PBR Material & Enemy Color Swap

    private func makeSCNMaterial(from def: GLTFMaterial, modelId: String, isMine: Bool) -> SCNMaterial {
        let mat = SCNMaterial()
        mat.lightingModel = .physicallyBased
        mat.isDoubleSided = def.doubleSided ?? false

        let pbr = def.pbrMetallicRoughness
        let baseFactor = pbr?.baseColorFactor ?? [1.0, 1.0, 1.0, 1.0]
        let linR = baseFactor.count > 0 ? baseFactor[0] : 1.0
        let linG = baseFactor.count > 1 ? baseFactor[1] : 1.0
        let linB = baseFactor.count > 2 ? baseFactor[2] : 1.0
        let alpha = baseFactor.count > 3 ? baseFactor[3] : 1.0

        var sR = linearToSrgb(linR)
        var sG = linearToSrgb(linG)
        var sB = linearToSrgb(linB)

        var metallic = pbr?.metallicFactor ?? 1.0
        var roughness = pbr?.roughnessFactor ?? 1.0

        let emFactor = def.emissiveFactor ?? [0.0, 0.0, 0.0]
        var emR = emFactor.count > 0 ? linearToSrgb(emFactor[0]) : 0.0
        var emG = emFactor.count > 1 ? linearToSrgb(emFactor[1]) : 0.0
        var emB = emFactor.count > 2 ? linearToSrgb(emFactor[2]) : 0.0
        var hasEmissive = (emFactor.count >= 3) && (emFactor[0] > 0.001 || emFactor[1] > 0.001 || emFactor[2] > 0.001)
        var emissiveStrength = def.extensions?.emissiveStrengthExt?.emissiveStrength ?? 1.0

        // Apply enemy team color swaps (with strict tolerance & metallic protection for #334155 gun barrels)
        if !isMine, let swaps = enemyColorSwapsTable[modelId] {
            let rByte = Int((sR * 255.0).rounded())
            let gByte = Int((sG * 255.0).rounded())
            let bByte = Int((sB * 255.0).rounded())

            for swap in swaps {
                guard metallic <= swap.maxMetallic else { continue }
                let tr = Int((swap.fromHex >> 16) & 0xFF)
                let tg = Int((swap.fromHex >> 8) & 0xFF)
                let tb = Int(swap.fromHex & 0xFF)
                if abs(rByte - tr) <= swap.tolerance
                    && abs(gByte - tg) <= swap.tolerance
                    && abs(bByte - tb) <= swap.tolerance {
                    sR = Float((swap.toHex >> 16) & 0xFF) / 255.0
                    sG = Float((swap.toHex >> 8) & 0xFF) / 255.0
                    sB = Float(swap.toHex & 0xFF) / 255.0
                    if let emHex = swap.emissiveHex {
                        emR = Float((emHex >> 16) & 0xFF) / 255.0
                        emG = Float((emHex >> 8) & 0xFF) / 255.0
                        emB = Float(emHex & 0xFF) / 255.0
                        hasEmissive = true
                        if emissiveStrength < 0.5 {
                            emissiveStrength = 0.8
                        }
                    }
                    break
                }
            }
        }

        // Preserve glossy glass (roughness < 0.25) and emissive surfaces; matte-finish painted voxels
        if metallic < 0.4 && roughness >= 0.25 && !hasEmissive {
            roughness = max(roughness, 0.84)
            metallic = min(metallic, 0.04)
        }

        let isBlend = (def.alphaMode == "BLEND")
        mat.diffuse.contents = NSColor(
            srgbRed: CGFloat(sR),
            green: CGFloat(sG),
            blue: CGFloat(sB),
            alpha: isBlend ? 1.0 : CGFloat(alpha)
        )
        mat.metalness.contents = NSNumber(value: metallic)
        mat.roughness.contents = NSNumber(value: roughness)

        if hasEmissive {
            mat.emission.contents = NSColor(
                srgbRed: CGFloat(emR),
                green: CGFloat(emG),
                blue: CGFloat(emB),
                alpha: 1.0
            )
            mat.emission.intensity = CGFloat(emissiveStrength)
        }

        if let alphaMode = def.alphaMode {
            if alphaMode == "BLEND" {
                mat.transparency = CGFloat(alpha)
                mat.writesToDepthBuffer = alpha >= 0.95
            } else if alphaMode == "MASK" {
                mat.transparencyMode = .aOne
            }
        }

        return mat
    }

    // MARK: - 21 Joint Binding

    private func bindStandardJoints(root: SCNNode) -> LoadedJointRig {
        let rig = LoadedJointRig(root: root)

        func findJoint(_ primary: String, alt: String? = nil) -> SCNNode? {
            if let n = root.childNode(withName: primary, recursively: true) {
                return n
            }
            if let alt, let n = root.childNode(withName: alt, recursively: true) {
                return n
            }
            return nil
        }

        func capture(_ key: String, _ node: SCNNode?) {
            guard let node else { return }
            rig.restPoses[key] = JointRestPose(position: node.position, eulerAngles: node.eulerAngles)
        }

        rig.body = findJoint("Body")
        rig.turret = findJoint("Turret")
        rig.barrel = findJoint("Barrel")
        rig.head = findJoint("Head")
        rig.jaw = findJoint("Jaw")
        rig.armL = findJoint("Arm_L", alt: "ArmL")
        rig.armR = findJoint("Arm_R", alt: "ArmR")
        rig.legL = findJoint("Leg_L", alt: "LegL")
        rig.legR = findJoint("Leg_R", alt: "LegR")
        rig.legFL = findJoint("Leg_FL", alt: "LegFL")
        rig.legFR = findJoint("Leg_FR", alt: "LegFR")
        rig.legBL = findJoint("Leg_BL", alt: "LegBL")
        rig.legBR = findJoint("Leg_BR", alt: "LegBR")
        rig.tail = findJoint("Tail")
        rig.rotorFL = findJoint("Rotor_FL", alt: "RotorFL")
        rig.rotorFR = findJoint("Rotor_FR", alt: "RotorFR")
        rig.rotorBL = findJoint("Rotor_BL", alt: "RotorBL")
        rig.rotorBR = findJoint("Rotor_BR", alt: "RotorBR")
        rig.spikes = findJoint("Spikes")
        rig.ringA = findJoint("Ring_A", alt: "RingA")
        rig.ringB = findJoint("Ring_B", alt: "RingB")

        capture("body", rig.body)
        capture("turret", rig.turret)
        capture("barrel", rig.barrel)
        capture("head", rig.head)
        capture("jaw", rig.jaw)
        capture("armL", rig.armL)
        capture("armR", rig.armR)
        capture("legL", rig.legL)
        capture("legR", rig.legR)
        capture("legFL", rig.legFL)
        capture("legFR", rig.legFR)
        capture("legBL", rig.legBL)
        capture("legBR", rig.legBR)
        capture("tail", rig.tail)
        capture("rotorFL", rig.rotorFL)
        capture("rotorFR", rig.rotorFR)
        capture("rotorBL", rig.rotorBL)
        capture("rotorBR", rig.rotorBR)
        capture("spikes", rig.spikes)
        capture("ringA", rig.ringA)
        capture("ringB", rig.ringB)

        return rig
    }

    // MARK: - Byte & Color Helpers

    private nonisolated static func readUInt32LEStatic(_ bytes: [UInt8], at offset: Int) -> UInt32 {
        let b0 = UInt32(bytes[offset])
        let b1 = UInt32(bytes[offset + 1]) << 8
        let b2 = UInt32(bytes[offset + 2]) << 16
        let b3 = UInt32(bytes[offset + 3]) << 24
        return b0 | b1 | b2 | b3
    }

    private func linearToSrgb(_ c: Float) -> Float {
        let clamped = max(0.0, min(1.0, c))
        if clamped <= 0.0031308 {
            return 12.92 * clamped
        }
        return Float(1.055 * pow(Double(clamped), 1.0 / 2.4) - 0.055)
    }
}
