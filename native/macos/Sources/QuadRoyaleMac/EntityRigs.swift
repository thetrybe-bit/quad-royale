import AppKit
import Foundation
import SceneKit

// MARK: - Math Utilities

private func lerpAngle(_ current: Double, _ target: Double, _ alpha: Double) -> Double {
    let twoPi = Double.pi * 2.0
    var diff = (target - current + Double.pi).truncatingRemainder(dividingBy: twoPi)
    if diff < 0 { diff += twoPi }
    diff -= Double.pi
    return current + diff * alpha
}

@MainActor
private func makeVoxelBox(
    w: Double,
    h: Double,
    d: Double,
    hex: UInt32,
    materials: MaterialBank,
    castShadow: Bool = true,
    roughness: Float = 0.88,
    metalness: Float = 0.02,
    emissiveHex: UInt32? = nil,
    emissiveIntensity: CGFloat = 0.0
) -> SCNNode {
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
    node.castsShadow = castShadow
    return node
}

@MainActor
private func makeContactShadowNode(radiusX: Double, radiusZ: Double, opacity: CGFloat, yOffset: Double) -> SCNNode {
    let mat = SCNMaterial()
    mat.lightingModel = .constant
    if let img = ProceduralTextures.makeContactShadowTexture() {
        mat.diffuse.contents = img
    } else {
        mat.diffuse.contents = NSColor(white: 0.0, alpha: 0.35)
    }
    mat.transparency = opacity
    mat.writesToDepthBuffer = false
    mat.isDoubleSided = true

    let plane = SCNPlane(width: CGFloat(radiusX * 2.0), height: CGFloat(radiusZ * 2.0))
    plane.materials = [mat]
    let node = SCNNode(geometry: plane)
    node.eulerAngles.x = -.pi / 2.0
    node.position = SCNVector3(CGFloat(0.0), CGFloat(yOffset), CGFloat(0.0))
    node.castsShadow = false
    return node
}

// MARK: - Tower Rig (6 GLB Towers + Procedural Fallback + Recoil/Sleep/Smoke)

struct TowerUpdateResult: Sendable {
    let justDestroyed: Bool
    let justWokeUp: Bool
}

@MainActor
final class TowerRig {
    let rootNode = SCNNode()
    private let intactNode = SCNNode()
    private let fallbackNode = SCNNode()
    private let glbContainer = SCNNode()
    private let rubbleNode = SCNNode()
    private let turretPivot = SCNNode()
    private let barrelGroup = SCNNode()
    private let fallbackMuzzleFlash: SCNNode
    private var glbMuzzleFlash: SCNNode?
    private var awakeRingNode: SCNNode?
    private var glbRig: LoadedJointRig?
    private let materials: MaterialBank
    private var glbFlashTargets: [(node: SCNNode, original: SCNGeometry, flash: SCNGeometry)] = []
    private var fallbackFlashTargets: [(geom: SCNGeometry, originalMaterials: [SCNMaterial])] = []

    let role: TowerRole
    let isMine: Bool
    private let baseFacingYaw: Double
    private var turretYaw: Double
    private var baseTurretY: Double = 2.68
    private var lastHp: Double
    private(set) var trailHp: Double
    private var drainHoldTimer: Double = 0.0
    private(set) var wasDestroyed: Bool
    private var wasAwake: Bool
    private var wakeBounceTimer: Double = 0.0
    private var recoil: Double = 0.0
    private var hitFlashTimer: Double = 0.0
    private var isHitFlashing: Bool = false
    private var smokeTimer: Double = 0.0

    init(
        tower: TowerSnapshot,
        isMine: Bool,
        glbLibrary: GLBModelLibrary,
        materials: MaterialBank
    ) {
        let initialFacingYaw: Double = (tower.owner == 0) ? Double.pi : 0.0
        let flash = makeVoxelBox(
            w: 0.4, h: 0.4, d: 0.4,
            hex: CampusPalette.warmLamp,
            materials: materials,
            castShadow: false,
            roughness: 0.2,
            emissiveHex: CampusPalette.gold,
            emissiveIntensity: 1.5
        )
        flash.position = SCNVector3(CGFloat(0), CGFloat(0), CGFloat(0.94))
        flash.isHidden = true

        self.materials = materials
        self.role = tower.role
        self.isMine = isMine
        self.lastHp = tower.hp
        self.trailHp = tower.hp
        self.wasDestroyed = tower.destroyed
        self.wasAwake = tower.awake
        self.baseFacingYaw = initialFacingYaw
        self.turretYaw = initialFacingYaw
        self.fallbackMuzzleFlash = flash

        let s = GameConstants.towerVisualScale
        rootNode.position = GameConstants.worldToScene(wx: tower.x, wy: tower.y, elevation: 0.0)
        rootNode.scale = SCNVector3(CGFloat(s), CGFloat(s), CGFloat(s))

        let frontDir: Double = (tower.owner == 0) ? -1.0 : 1.0

        // Contact shadow + grounded stone pad
        let ao = makeContactShadowNode(
            radiusX: tower.role == .king ? 2.45 : 2.02,
            radiusZ: tower.role == .king ? 2.45 : 2.02,
            opacity: 0.56,
            yOffset: 0.052 / s
        )
        intactNode.addChildNode(ao)

        let padSize = (tower.role == .king) ? 3.2 : 2.62
        let pad = makeVoxelBox(
            w: padSize, h: 0.06, d: padSize,
            hex: CampusPalette.mortarDark,
            materials: materials,
            castShadow: false,
            roughness: 0.94,
            metalness: 0.0
        )
        pad.position = SCNVector3(CGFloat(0.0), CGFloat(0.044 / s), CGFloat(0.0))
        intactNode.addChildNode(pad)

        // Elevated team identification ring (clearly above courtyard pad)
        let teamRingGeom = ProceduralGeometry.makeFlatRing(
            innerRadius: tower.role == .king ? 1.66 : 1.32,
            outerRadius: tower.role == .king ? 1.84 : 1.48,
            segments: 40,
            material: materials.unlit(hex: isMine ? CampusPalette.blueLight : CampusPalette.redLight, opacity: 0.62)
        )
        let teamRingNode = SCNNode(geometry: teamRingGeom)
        teamRingNode.position = SCNVector3(CGFloat(0.0), CGFloat(0.088 / s), CGFloat(0.0))
        teamRingNode.castsShadow = false
        intactNode.addChildNode(teamRingNode)

        if tower.role == .king {
            let awakeGeom = ProceduralGeometry.makeFlatRing(
                innerRadius: 1.86,
                outerRadius: 2.04,
                segments: 40,
                material: materials.unlit(hex: CampusPalette.gold, opacity: 0.72)
            )
            let awakeNode = SCNNode(geometry: awakeGeom)
            awakeNode.position = SCNVector3(CGFloat(0.0), CGFloat(0.096 / s), CGFloat(0.0))
            awakeNode.castsShadow = false
            awakeNode.isHidden = !tower.awake
            intactNode.addChildNode(awakeNode)
            self.awakeRingNode = awakeNode
        }

        let teamMain = isMine ? CampusPalette.blueMain : CampusPalette.redMain
        let teamDark = isMine ? CampusPalette.blueDark : CampusPalette.redDark
        let roofLight = isMine ? CampusPalette.roofBlueLight : CampusPalette.roofRedLight

        // Procedural Fallback Architecture
        if tower.role == .king {
            baseTurretY = 2.78
            Self.buildKingFallback(
                into: fallbackNode,
                teamMain: teamMain,
                teamDark: teamDark,
                roofLight: roofLight,
                frontDir: frontDir,
                materials: materials
            )
        } else {
            baseTurretY = 2.68
            Self.buildPrincessFallback(
                into: fallbackNode,
                teamMain: teamMain,
                teamDark: teamDark,
                roofLight: roofLight,
                frontDir: frontDir,
                materials: materials
            )
        }

        // Procedural Rooftop Turret + Recoiling Barrel
        let initialTurretY = (tower.role == .king && !tower.awake) ? (baseTurretY - 0.85) : baseTurretY
        turretPivot.position = SCNVector3(CGFloat(0.0), CGFloat(initialTurretY), CGFloat(0.0))
        turretPivot.eulerAngles.y = CGFloat(turretYaw)
        turretPivot.isHidden = (tower.role == .king && !tower.awake)

        let tRing = makeVoxelBox(w: 0.84, h: 0.14, d: 0.84, hex: CampusPalette.slate, materials: materials)
        tRing.position = SCNVector3(CGFloat(0), CGFloat(0.07), CGFloat(0))
        let tBase = makeVoxelBox(w: 0.72, h: 0.24, d: 0.72, hex: CampusPalette.charcoal, materials: materials)
        tBase.position = SCNVector3(CGFloat(0), CGFloat(0.24), CGFloat(0))
        let tArmor = makeVoxelBox(w: 0.62, h: 0.2, d: 0.62, hex: teamMain, materials: materials)
        tArmor.position = SCNVector3(CGFloat(0), CGFloat(0.42), CGFloat(0))
        turretPivot.addChildNode(tRing)
        turretPivot.addChildNode(tBase)
        turretPivot.addChildNode(tArmor)

        barrelGroup.position = SCNVector3(CGFloat(0), CGFloat(0.38), CGFloat(0.24))
        let barrel = makeVoxelBox(w: 0.22, h: 0.2, d: 0.72, hex: CampusPalette.slate, materials: materials, metalness: 0.75)
        barrel.position = SCNVector3(CGFloat(0), CGFloat(0), CGFloat(0.34))
        let muzzle = makeVoxelBox(w: 0.28, h: 0.26, d: 0.1, hex: CampusPalette.gold, materials: materials, metalness: 0.7)
        muzzle.position = SCNVector3(CGFloat(0), CGFloat(0), CGFloat(0.72))
        barrelGroup.addChildNode(barrel)
        barrelGroup.addChildNode(muzzle)
        barrelGroup.addChildNode(fallbackMuzzleFlash)
        turretPivot.addChildNode(barrelGroup)
        fallbackNode.addChildNode(turretPivot)
        intactNode.addChildNode(fallbackNode)

        // Custom GLB Model Attachment
        glbContainer.eulerAngles.y = CGFloat(baseFacingYaw)
        intactNode.addChildNode(glbContainer)

        let modelId = (tower.role == .king) ? "tower_king" : "tower_princess"
        if let rig = glbLibrary.instantiate(modelId: modelId, isMine: isMine) {
            self.glbRig = rig
            // Cache zero-clone hit-flash geometry bindings before attaching muzzle flash
            var targets: [(node: SCNNode, original: SCNGeometry, flash: SCNGeometry)] = []
            if let g = rig.root.geometry {
                targets.append((rig.root, g, glbLibrary.hitFlashGeometry(for: g, flashMaterial: materials.hitFlashMaterial)))
            }
            rig.root.enumerateChildNodes { child, _ in
                if let g = child.geometry {
                    targets.append((child, g, glbLibrary.hitFlashGeometry(for: g, flashMaterial: materials.hitFlashMaterial)))
                }
            }
            self.glbFlashTargets = targets

            glbContainer.addChildNode(rig.root)
            fallbackNode.isHidden = true

            // First-frame sleeping King Tower starts retracted (no flash-drop)
            if tower.role == .king, let turret = rig.turret, !tower.awake {
                let restY = Double(rig.restPoses["turret"]?.position.y ?? 2.82)
                turret.position.y = CGFloat(restY - 0.72)
                turret.isHidden = true
            }
            if let barrelNode = rig.barrel {
                let gFlash = makeVoxelBox(
                    w: 0.38, h: 0.38, d: 0.38,
                    hex: CampusPalette.warmLamp,
                    materials: materials,
                    castShadow: false,
                    roughness: 0.2,
                    emissiveHex: CampusPalette.gold,
                    emissiveIntensity: 1.5
                )
                gFlash.position = SCNVector3(CGFloat(0), CGFloat(0), CGFloat(tower.role == .king ? 0.8 : 0.72))
                gFlash.isHidden = true
                barrelNode.addChildNode(gFlash)
                self.glbMuzzleFlash = gFlash
            }
        } else {
            var fbTargets: [(geom: SCNGeometry, originalMaterials: [SCNMaterial])] = []
            fallbackNode.enumerateChildNodes { child, _ in
                if child === flash { return }
                if let g = child.geometry {
                    fbTargets.append((g, g.materials))
                }
            }
            self.fallbackFlashTargets = fbTargets
        }

        // Destroyed Rubble Group
        Self.buildRubble(into: rubbleNode, teamMain: teamMain, materials: materials)
        rubbleNode.isHidden = !tower.destroyed
        intactNode.isHidden = tower.destroyed

        rootNode.addChildNode(intactNode)
        rootNode.addChildNode(rubbleNode)
    }

    @discardableResult
    func update(
        tower: TowerSnapshot,
        dt: Double,
        timeSec: Double,
        onSmoke: ((SCNVector3) -> Void)?
    ) -> TowerUpdateResult {
        let justDestroyed = !wasDestroyed && tower.destroyed
        let justWokeUp = (role == .king) && !wasAwake && tower.awake && !tower.destroyed
        wasDestroyed = tower.destroyed
        wasAwake = tower.awake

        if justWokeUp {
            wakeBounceTimer = 0.50
        }

        if tower.hp < lastHp && !tower.destroyed {
            recoil = 1.0
            hitFlashTimer = 0.08
            drainHoldTimer = 0.12
        }
        lastHp = tower.hp
        if tower.hp > trailHp {
            trailHp = tower.hp
            drainHoldTimer = 0.0
        } else if drainHoldTimer > 0 {
            drainHoldTimer = max(0.0, drainHoldTimer - dt)
        } else {
            trailHp += (tower.hp - trailHp) * (1.0 - exp(-6.5 * dt))
        }
        recoil = max(0.0, recoil - dt * 5.0)
        hitFlashTimer = max(0.0, hitFlashTimer - dt)

        setHitFlashing(hitFlashTimer > 0 && !tower.destroyed)

        intactNode.isHidden = tower.destroyed
        rubbleNode.isHidden = !tower.destroyed
        guard !tower.destroyed else {
            return TowerUpdateResult(justDestroyed: justDestroyed, justWokeUp: false)
        }

        var wakeOvershootY = 0.0
        var wakeRingBoost = 0.0
        if wakeBounceTimer > 0 {
            wakeBounceTimer = max(0.0, wakeBounceTimer - dt)
            let p = 1.0 - (wakeBounceTimer / 0.50)
            wakeOvershootY = sin(p * Double.pi) * 0.28
            wakeRingBoost = sin(p * Double.pi) * 0.28
        }

        let shake = recoil * 0.06
        intactNode.position = SCNVector3(
            CGFloat(Double.random(in: -0.5...0.5) * shake),
            CGFloat(-recoil * 0.05),
            CGFloat(Double.random(in: -0.5...0.5) * shake)
        )

        if role == .king, let awakeRing = awakeRingNode {
            awakeRing.isHidden = !tower.awake
            if tower.awake {
                let pulse = CGFloat(1.0 + sin(timeSec * 5.0) * 0.04 + wakeRingBoost)
                awakeRing.scale = SCNVector3(pulse, CGFloat(1.0), pulse)
            }
        }

        if tower.awake, let tx = tower.targetX, let ty = tower.targetY {
            let targetScene = GameConstants.worldToScene(wx: tx, wy: ty, elevation: 0.0)
            let dx = Double(targetScene.x - rootNode.position.x)
            let dz = Double(targetScene.z - rootNode.position.z)
            let desiredYaw = atan2(dx, dz)
            turretYaw = lerpAngle(turretYaw, desiredYaw, min(1.0, dt * 12.0))
        } else if tower.awake {
            let defaultYaw = (tower.owner == 0) ? Double.pi : 0.0
            let idleScan = defaultYaw + sin(timeSec * 1.1 + (isMine ? 0.0 : 1.5)) * 0.25
            turretYaw = lerpAngle(turretYaw, idleScan, min(1.0, dt * 3.0))
        }

        let riseRate = (wakeBounceTimer > 0) ? 14.5 : 8.0
        if let rig = glbRig {
            if role == .king, let turret = rig.turret {
                let restY = Double(rig.restPoses["turret"]?.position.y ?? 2.82)
                let targetY = tower.awake ? (restY + wakeOvershootY) : (restY - 0.72)
                let curY = Double(turret.position.y)
                let nextY = curY + (targetY - curY) * min(1.0, dt * riseRate)
                turret.position.y = CGFloat(nextY)
                turret.isHidden = !(tower.awake || nextY > restY - 0.62)
            }
            if let turret = rig.turret {
                turret.eulerAngles.y = CGFloat(turretYaw - baseFacingYaw)
            }
            if let barrel = rig.barrel {
                let restZ = Double(rig.restPoses["barrel"]?.position.z ?? 0.2)
                let kick = tower.attackAnim > 0 ? sin((tower.attackAnim / 0.22) * Double.pi) * 0.26 : 0.0
                barrel.position.z = CGFloat(restZ - kick)
            }
            glbMuzzleFlash?.isHidden = !(tower.attackAnim > 0.12)
        } else {
            if role == .king {
                let targetY = tower.awake ? (baseTurretY + wakeOvershootY) : (baseTurretY - 0.85)
                let curY = Double(turretPivot.position.y)
                let nextY = curY + (targetY - curY) * min(1.0, dt * riseRate)
                turretPivot.position.y = CGFloat(nextY)
                turretPivot.isHidden = !(tower.awake || nextY > baseTurretY - 0.75)
            }
            turretPivot.eulerAngles.y = CGFloat(turretYaw)
            let kick = tower.attackAnim > 0 ? sin((tower.attackAnim / 0.22) * Double.pi) * 0.28 : 0.0
            barrelGroup.position.z = CGFloat(0.24 - kick)
            fallbackMuzzleFlash.isHidden = !(tower.attackAnim > 0.12)
        }

        if tower.hp < tower.maxHp * 0.5, let onSmoke {
            smokeTimer -= dt
            if smokeTimer <= 0 {
                smokeTimer = 0.22
                let smokePos = SCNVector3(
                    rootNode.position.x + CGFloat(Double.random(in: -0.31...0.31)),
                    CGFloat(2.45 * GameConstants.towerVisualScale),
                    rootNode.position.z + CGFloat(Double.random(in: -0.31...0.31))
                )
                onSmoke(smokePos)
            }
        }
        return TowerUpdateResult(justDestroyed: justDestroyed, justWokeUp: justWokeUp)
    }

    private func setHitFlashing(_ active: Bool) {
        guard active != isHitFlashing else { return }
        isHitFlashing = active
        if !glbFlashTargets.isEmpty {
            for t in glbFlashTargets {
                t.node.geometry = active ? t.flash : t.original
            }
        } else {
            for t in fallbackFlashTargets {
                t.geom.materials = active ? [materials.hitFlashMaterial] : t.originalMaterials
            }
        }
    }

    private static func buildPrincessFallback(
        into parent: SCNNode,
        teamMain: UInt32,
        teamDark: UInt32,
        roofLight: UInt32,
        frontDir: Double,
        materials: MaterialBank
    ) {
        func box(_ x: Double, _ y: Double, _ z: Double, _ w: Double, _ h: Double, _ d: Double, _ hex: UInt32) {
            let n = makeVoxelBox(w: w, h: h, d: d, hex: hex, materials: materials)
            n.position = SCNVector3(CGFloat(x), CGFloat(y), CGFloat(z))
            parent.addChildNode(n)
        }
        box(0, 0.09, 0, 2.52, 0.18, 2.52, CampusPalette.plinthStone)
        box(0, 1.0, 0, 2.1, 1.48, 2.04, CampusPalette.creamBuilding)
        box(0, 1.72, 0, 2.22, 0.16, 2.16, teamMain)
        box(0, 0.58, frontDir * 1.12, 0.88, 0.66, 0.32, CampusPalette.stoneWall)
        for step in 0..<4 {
            let w = 2.38 - Double(step) * 0.26
            let d = 2.32 - Double(step) * 0.26
            let ry = 1.84 + Double(step) * 0.13
            let col = step == 0 ? teamDark : (step % 2 == 1 ? teamMain : roofLight)
            box(0, ry, 0, w, 0.13, d, col)
        }
        box(0, 2.6, 0, 1.24, 0.14, 1.24, CampusPalette.stoneWall)
    }

    private static func buildKingFallback(
        into parent: SCNNode,
        teamMain: UInt32,
        teamDark: UInt32,
        roofLight: UInt32,
        frontDir: Double,
        materials: MaterialBank
    ) {
        func box(_ x: Double, _ y: Double, _ z: Double, _ w: Double, _ h: Double, _ d: Double, _ hex: UInt32) {
            let n = makeVoxelBox(w: w, h: h, d: d, hex: hex, materials: materials)
            n.position = SCNVector3(CGFloat(x), CGFloat(y), CGFloat(z))
            parent.addChildNode(n)
        }
        box(0, 0.1, 0, 3.24, 0.2, 3.24, CampusPalette.plinthStone)
        box(0, 1.12, 0, 2.74, 1.7, 2.64, CampusPalette.creamBuilding)
        box(0, 1.94, 0, 2.88, 0.16, 2.78, teamMain)
        for (bx, bz) in [(-1.26, -1.2), (1.26, -1.2), (-1.26, 1.2), (1.26, 1.2)] {
            box(bx, 1.32, bz, 0.44, 2.08, 0.44, CampusPalette.stoneWall)
            box(bx, 2.46, bz, 0.52, 0.22, 0.52, teamMain)
            box(bx, 2.64, bz, 0.18, 0.12, 0.18, CampusPalette.gold)
        }
        box(0, 0.72, frontDir * 1.34, 0.88, 0.94, 0.18, CampusPalette.stoneWall)
        for step in 0..<4 {
            let w = 2.94 - Double(step) * 0.28
            let d = 2.84 - Double(step) * 0.28
            let ry = 2.08 + Double(step) * 0.14
            let col = step == 0 ? teamDark : (step % 2 == 1 ? teamMain : roofLight)
            box(0, ry, 0, w, 0.14, d, col)
        }
        box(0, 2.74, 0, 1.66, 0.14, 1.66, CampusPalette.stoneWall)
    }

    private static func buildRubble(into parent: SCNNode, teamMain: UInt32, materials: MaterialBank) {
        let base = makeVoxelBox(w: 2.35, h: 0.2, d: 2.35, hex: CampusPalette.slate, materials: materials)
        base.position = SCNVector3(CGFloat(0), CGFloat(0.1), CGFloat(0))
        parent.addChildNode(base)
        let chunks: [(Double, Double, Double, Double, UInt32)] = [
            (-0.6, 0.28, -0.45, 0.42, CampusPalette.stoneWall),
            (0.48, 0.26, 0.38, 0.38, CampusPalette.creamShade),
            (-0.12, 0.3, 0.52, 0.34, teamMain),
            (0.54, 0.22, -0.5, 0.32, CampusPalette.slate),
            (-0.45, 0.22, 0.22, 0.28, CampusPalette.pebbleGray)
        ]
        for c in chunks {
            let n = makeVoxelBox(w: c.3, h: c.3 * 0.7, d: c.3, hex: c.4, materials: materials)
            n.position = SCNVector3(CGFloat(c.0), CGFloat(c.1), CGFloat(c.2))
            n.eulerAngles.y = CGFloat(c.0 + c.2)
            parent.addChildNode(n)
        }
    }
}

// MARK: - Unit Rig (All 10 Unit/Building Kinds + 21 GLB Joints + Terrain Height)

@MainActor
final class UnitRig {
    let rootNode = SCNNode()
    private let bodyGroup = SCNNode()
    private let proceduralGroup = SCNNode()
    private var glbRig: LoadedJointRig?

    // Procedural fallback joint pivots
    private let headPivot = SCNNode()
    private let jawPivot = SCNNode()
    private let legL = SCNNode()
    private let legR = SCNNode()
    private let legBL = SCNNode()
    private let legBR = SCNNode()
    private let armL = SCNNode()
    private let armR = SCNNode()
    private let tailPivot = SCNNode()
    private var procRotors: [SCNNode] = []

    private var radarRing: SCNNode?
    private var chargeAura: SCNNode?
    private var stunRing: SCNNode?
    private var teslaArcs: [SCNNode] = []
    private let materials: MaterialBank
    private let contactShadowNode: SCNNode
    private var glbFlashTargets: [(node: SCNNode, original: SCNGeometry, flash: SCNGeometry)] = []
    private var fallbackFlashTargets: [(geom: SCNGeometry, originalMaterials: [SCNMaterial])] = []

    let kind: UnitKind
    let owner: Side
    let isMine: Bool
    private let isHeavyUnit: Bool
    private(set) var visX: Double
    private(set) var visY: Double
    private var currentYaw: Double
    private var glbTurretYaw: Double
    private var lastHp: Double
    private(set) var trailHp: Double
    private var drainHoldTimer: Double = 0.0
    private var dropAge: Double
    private var didLandImpact: Bool
    private var walkPhase: Double = Double.random(in: 0...(Double.pi * 2.0))
    private var hitFlash: Double = 0.0
    private var isHitFlashing: Bool = false

    init(
        unit: UnitSnapshot,
        isMine: Bool,
        glbLibrary: GLBModelLibrary,
        materials: MaterialBank
    ) {
        self.materials = materials
        self.kind = unit.kind
        self.owner = unit.owner
        self.isMine = isMine
        self.isHeavyUnit = (unit.kind == .peJuggernaut || unit.kind == .discoZombie || unit.kind == .buyiKennel)
        self.visX = unit.x
        self.visY = unit.y
        self.lastHp = unit.hp
        self.trailHp = unit.hp
        self.dropAge = (unit.deployTimer > 0.01) ? 0.0 : 1.0
        self.didLandImpact = (unit.deployTimer <= 0.01)
        self.currentYaw = atan2(cos(unit.facing), sin(unit.facing))
        self.glbTurretYaw = (unit.owner == 0) ? Double.pi : 0.0

        let groundY = GameConstants.getTerrainHeight(wx: unit.x, wy: unit.y)
        rootNode.position = GameConstants.worldToScene(wx: unit.x, wy: unit.y, elevation: groundY)

        let teamColor = isMine ? CampusPalette.blueMain : CampusPalette.redMain
        let teamRingColor = isMine ? CampusPalette.blueLight : CampusPalette.redLight

        // Ground Contact Shadow
        let shadow = makeContactShadowNode(
            radiusX: unit.radius * 1.35,
            radiusZ: unit.radius * 1.35,
            opacity: unit.kind == .clubDrone ? 0.34 : 0.48,
            yOffset: 0.014
        )
        self.contactShadowNode = shadow
        rootNode.addChildNode(shadow)

        // Ground Team Identification Ring
        let ringGeom = ProceduralGeometry.makeFlatRing(
            innerRadius: unit.radius * 0.82,
            outerRadius: unit.radius * 1.02,
            segments: 24,
            material: materials.unlit(hex: teamRingColor, opacity: 0.64)
        )
        let ringNode = SCNNode(geometry: ringGeom)
        ringNode.position = SCNVector3(CGFloat(0.0), CGFloat(0.022), CGFloat(0.0))
        ringNode.castsShadow = false
        rootNode.addChildNode(ringNode)

        bodyGroup.addChildNode(proceduralGroup)

        // Build procedural fallback + auxiliary VFX nodes
        switch unit.kind {
        case .wildDog:
            buildDogFallback(isWeak: false, isBuyi: false, teamColor: teamColor, materials: materials)
        case .weakWildDog:
            buildDogFallback(isWeak: true, isBuyi: false, teamColor: teamColor, materials: materials)
        case .buyiWildDog:
            buildDogFallback(isWeak: false, isBuyi: true, teamColor: teamColor, materials: materials)
            attachChargeAura(inner: 0.42, outer: 0.56, materials: materials)
        case .buyiKennel:
            buildBuyiKennelFallback(teamColor: teamColor, materials: materials)
        case .discoZombie:
            buildDiscoZombieFallback(teamColor: teamColor, materials: materials)
        case .rollerCharger:
            buildRollerChargerFallback(teamColor: teamColor, materials: materials)
            attachChargeAura(inner: 0.55, outer: 0.72, materials: materials)
        case .clubDrone:
            buildClubDroneFallback(teamColor: teamColor, detectRadius: unit.detectRadius ?? 4.5, materials: materials)
        case .peJuggernaut:
            buildPeJuggernautFallback(teamColor: teamColor, materials: materials)
        case .archerySenior:
            buildArcherySeniorFallback(teamColor: teamColor, materials: materials)
        case .campusTesla:
            buildCampusTeslaFallback(teamColor: teamColor, materials: materials)
        default:
            buildPeJuggernautFallback(teamColor: teamColor, materials: materials)
        }

        // Dynamic-height EMP Stun Halo
        let stunGeom = ProceduralGeometry.makeFlatRing(
            innerRadius: unit.radius * 0.65,
            outerRadius: unit.radius * 0.84,
            segments: 20,
            material: materials.unlit(hex: CampusPalette.purpleEmp, opacity: 0.92)
        )
        let stunNode = SCNNode(geometry: stunGeom)
        let stunY: Double
        switch unit.kind {
        case .wildDog, .weakWildDog, .buyiWildDog: stunY = 1.05
        case .clubDrone: stunY = 0.6
        case .peJuggernaut: stunY = 1.75
        case .discoZombie: stunY = 2.0
        case .campusTesla, .buyiKennel: stunY = 2.1
        default: stunY = 1.45
        }
        stunNode.position = SCNVector3(CGFloat(0.0), CGFloat(stunY), CGFloat(0.0))
        stunNode.isHidden = true
        stunNode.castsShadow = false
        bodyGroup.addChildNode(stunNode)
        self.stunRing = stunNode

        rootNode.addChildNode(bodyGroup)

        // Attach GLB model if available
        if let rig = glbLibrary.instantiate(modelId: unit.kind.rawValue, isMine: isMine) {
            self.glbRig = rig
            var targets: [(node: SCNNode, original: SCNGeometry, flash: SCNGeometry)] = []
            if let g = rig.root.geometry {
                targets.append((rig.root, g, glbLibrary.hitFlashGeometry(for: g, flashMaterial: materials.hitFlashMaterial)))
            }
            rig.root.enumerateChildNodes { child, _ in
                if let g = child.geometry {
                    targets.append((child, g, glbLibrary.hitFlashGeometry(for: g, flashMaterial: materials.hitFlashMaterial)))
                }
            }
            self.glbFlashTargets = targets

            bodyGroup.addChildNode(rig.root)
            proceduralGroup.isHidden = true
            if unit.kind == .campusTesla || unit.kind == .buyiKennel {
                bodyGroup.eulerAngles.y = CGFloat(unit.owner == 0 ? Double.pi : 0.0)
            }
        } else {
            var fbTargets: [(geom: SCNGeometry, originalMaterials: [SCNMaterial])] = []
            proceduralGroup.enumerateChildNodes { child, _ in
                if let g = child.geometry {
                    fbTargets.append((g, g.materials))
                }
            }
            self.fallbackFlashTargets = fbTargets
        }
    }

    func clearHitFlash() {
        hitFlash = 0.0
        setHitFlashing(false)
    }

    private func setHitFlashing(_ active: Bool) {
        guard active != isHitFlashing else { return }
        isHitFlashing = active
        if !glbFlashTargets.isEmpty {
            for t in glbFlashTargets {
                t.node.geometry = active ? t.flash : t.original
            }
        } else {
            for t in fallbackFlashTargets {
                t.geom.materials = active ? [materials.hitFlashMaterial] : t.originalMaterials
            }
        }
    }

    func update(
        unit: UnitSnapshot,
        dt: Double,
        timeSec: Double,
        onLandImpact: ((SCNVector3, Bool) -> Void)? = nil
    ) {
        let lerpAlpha = 1.0 - exp(-18.0 * dt)
        let jump = hypot(unit.x - visX, unit.y - visY)
        if jump > 4.0 {
            visX = unit.x
            visY = unit.y
        } else {
            visX += (unit.x - visX) * lerpAlpha
            visY += (unit.y - visY) * lerpAlpha
            if jump > 0.012 && unit.deployTimer <= 0 && unit.stunTimer <= 0 {
                walkPhase += dt * (unit.charging ? 18.0 : 11.0)
            }
        }

        if unit.hp < lastHp {
            hitFlash = 0.08
            drainHoldTimer = 0.12
        }
        lastHp = unit.hp
        if unit.hp > trailHp {
            trailHp = unit.hp
            drainHoldTimer = 0.0
        } else if drainHoldTimer > 0 {
            drainHoldTimer = max(0.0, drainHoldTimer - dt)
        } else {
            trailHp += (unit.hp - trailHp) * (1.0 - exp(-6.5 * dt))
        }
        hitFlash = max(0.0, hitFlash - dt)
        setHitFlashing(hitFlash > 0)

        // Exact terrain height conformance (bridges 0.21..0.38, walkways 0.048, grass 0.042)
        let groundY = GameConstants.getTerrainHeight(wx: visX, wy: visY)
        rootNode.position = GameConstants.worldToScene(wx: visX, wy: visY, elevation: groundY)

        if unit.layer != .building {
            let targetYaw = atan2(cos(unit.facing), sin(unit.facing))
            currentYaw = lerpAngle(currentYaw, targetYaw, min(1.0, dt * 15.0))
            bodyGroup.eulerAngles.y = CGFloat(currentYaw)
        } else if kind == .campusTesla || kind == .buyiKennel {
            bodyGroup.eulerAngles.y = CGFloat(owner == 0 ? Double.pi : 0.0)
        }

        // Clash Royale Drop-In Slam (Y + 1.8 gravity drop over 0.22s + 0.20s squash-and-stretch + shadow expansion)
        if dropAge < 0.65 {
            dropAge += dt
        }
        var dropOffsetY = 0.0
        var dropOffsetX = 0.0
        var squashY = 1.0
        var squashXZ = 1.0
        var shadowScale = 1.0

        if kind == .clubDrone {
            let swoopDur = 0.35
            if dropAge < swoopDur {
                let p = max(0.0, min(1.0, dropAge / swoopDur))
                let inv = 1.0 - p
                let ease = inv * inv * inv
                dropOffsetY = 1.65 * ease
                dropOffsetX = (isMine ? -1.1 : 1.1) * ease
                shadowScale = 0.45 + 0.55 * (1.0 - ease)
            } else {
                didLandImpact = true
            }
        } else {
            let dropDur = 0.22
            let squashDur = 0.20
            if dropAge < dropDur {
                let p = max(0.0, min(1.0, dropAge / dropDur))
                dropOffsetY = 1.8 * (1.0 - p * p)
                squashY = 1.0 + 0.10 * (1.0 - p)
                squashXZ = 1.0 - 0.05 * (1.0 - p)
                shadowScale = 0.38 + 0.62 * (p * p)
            } else {
                if !didLandImpact {
                    didLandImpact = true
                    onLandImpact?(rootNode.position, isHeavyUnit)
                }
                let sqAge = dropAge - dropDur
                if sqAge < squashDur {
                    let q = max(0.0, min(1.0, sqAge / squashDur))
                    if q < 0.40 {
                        let t = q / 0.40
                        let s = sin(t * Double.pi * 0.5)
                        squashY = 1.0 - 0.16 * s     // 1.0 -> 0.84
                        squashXZ = 1.0 + 0.12 * s    // 1.0 -> 1.12
                    } else if q < 0.75 {
                        let t = (q - 0.40) / 0.35
                        let s = 0.5 - 0.5 * cos(t * Double.pi)
                        squashY = 0.84 + 0.22 * s    // 0.84 -> 1.06
                        squashXZ = 1.12 - 0.15 * s   // 1.12 -> 0.97
                    } else {
                        let t = (q - 0.75) / 0.25
                        let s = 0.5 - 0.5 * cos(t * Double.pi)
                        squashY = 1.06 - 0.06 * s    // 1.06 -> 1.00
                        squashXZ = 0.97 + 0.03 * s   // 0.97 -> 1.00
                    }
                    shadowScale = 1.0 + max(0.0, squashXZ - 1.0) * 1.4
                }
            }
        }

        let deployScale = (unit.deployTimer > 0 && dropAge >= 0.22)
            ? (0.94 + 0.06 * (1.0 - unit.deployTimer / max(0.1, unit.maxDeployTime)))
            : 1.0
        let hitScale = (hitFlash > 0) ? 1.09 : 1.0
        let baseScale: Double
        if glbRig != nil {
            baseScale = 1.0
        } else if kind == .weakWildDog {
            baseScale = 0.78
        } else if kind == .wildDog {
            baseScale = 0.96
        } else {
            baseScale = 1.0
        }
        let sXZ = CGFloat(baseScale * deployScale * hitScale * squashXZ)
        let sY = CGFloat(baseScale * deployScale * hitScale * squashY)
        bodyGroup.scale = SCNVector3(sXZ, sY, sXZ)
        let shScale = CGFloat(shadowScale)
        contactShadowNode.scale = SCNVector3(shScale, shScale, CGFloat(1.0))

        stunRing?.isHidden = !(unit.stunTimer > 0)
        if let stun = stunRing, !stun.isHidden {
            stun.eulerAngles.y = CGFloat(timeSec * 6.0)
        }
        chargeAura?.isHidden = !unit.charging

        let atkWave = unit.attackAnim > 0 ? sin((unit.attackAnim / 0.25) * Double.pi) : 0.0
        let isMoving = jump > 0.01 && unit.deployTimer <= 0 && unit.stunTimer <= 0 && unit.attackAnim <= 0
        let legSwing = isMoving ? sin(walkPhase) * 0.65 : 0.0

        if let rig = glbRig {
            updateGLBAnimation(rig: rig, unit: unit, dt: dt, timeSec: timeSec, atkWave: atkWave, isMoving: isMoving, legSwing: legSwing, groundY: groundY)
        } else {
            updateProceduralAnimation(unit: unit, dt: dt, timeSec: timeSec, atkWave: atkWave, isMoving: isMoving, legSwing: legSwing, groundY: groundY)
        }
        bodyGroup.position.x = CGFloat(dropOffsetX)
        bodyGroup.position.y += CGFloat(dropOffsetY)
    }

    private func updateGLBAnimation(
        rig: LoadedJointRig,
        unit: UnitSnapshot,
        dt: Double,
        timeSec: Double,
        atkWave: Double,
        isMoving: Bool,
        legSwing: Double,
        groundY: Double
    ) {
        rig.resetStandardJoints()

        switch kind {
        case .wildDog, .weakWildDog, .buyiWildDog:
            bodyGroup.position.y = 0
            rig.legFL?.eulerAngles.x += CGFloat(legSwing)
            rig.legBR?.eulerAngles.x += CGFloat(legSwing)
            rig.legFR?.eulerAngles.x -= CGFloat(legSwing)
            rig.legBL?.eulerAngles.x -= CGFloat(legSwing)
            if let body = rig.body {
                body.position.y += CGFloat(isMoving ? abs(sin(walkPhase)) * 0.11 : 0.0)
                if kind == .buyiWildDog && unit.charging {
                    body.eulerAngles.x += CGFloat(0.14)
                }
            }
            if let jaw = rig.jaw {
                let jawAngle = unit.attackAnim > 0 ? atkWave * 0.8 : (0.1 + abs(sin(unit.bitePhase)) * 0.14)
                jaw.eulerAngles.x += CGFloat(jawAngle)
            }
            rig.head?.eulerAngles.x -= CGFloat(atkWave * 0.12)
            rig.tail?.eulerAngles.y += CGFloat(sin(timeSec * 12.0) * 0.45)

        case .buyiKennel:
            bodyGroup.position.y = 0
            if let body = rig.body, unit.summonTimer > 0 && unit.summonTimer < 0.85 {
                let pulse = CGFloat(1.0 + sin(timeSec * 16.0) * 0.035)
                body.scale = SCNVector3(pulse, CGFloat(1.0 + (1.0 - Double(pulse)) * 0.6), pulse)
            } else if let body = rig.body {
                body.scale = SCNVector3(CGFloat(1), CGFloat(1), CGFloat(1))
            }

        case .discoZombie:
            bodyGroup.position.y = 0
            rig.legL?.eulerAngles.x += CGFloat(legSwing)
            rig.legR?.eulerAngles.x -= CGFloat(legSwing)
            let sway = sin(unit.dancePhase) * 0.14
            rig.armL?.eulerAngles.z += CGFloat(sway)
            rig.armR?.eulerAngles.z += CGFloat(sway)
            rig.head?.eulerAngles.z -= CGFloat(sway * 0.7)
            rig.body?.position.y += CGFloat(abs(cos(unit.dancePhase)) * 0.08)
            rig.body?.eulerAngles.x += CGFloat(atkWave * 0.22)

        case .clubDrone:
            bodyGroup.position.y = CGFloat(2.0 - groundY + sin(timeSec * 4.5) * 0.14)
            let spd = unit.attackAnim > 0 ? 34.0 : 22.0
            for rotor in [rig.rotorFL, rig.rotorFR, rig.rotorBL, rig.rotorBR] {
                rotor?.eulerAngles.y += CGFloat(dt * spd)
            }
            rig.turret?.eulerAngles.y = CGFloat(sin(timeSec * 1.8) * 0.55)
            if let radar = radarRing {
                radar.isHidden = unit.deployTimer > 0
                let pulse = CGFloat(0.96 + sin(timeSec * 4.0) * 0.04)
                radar.scale = SCNVector3(pulse, CGFloat(1.0), pulse)
            }

        case .campusTesla:
            bodyGroup.position.y = 0
            let bodyYaw = (owner == 0) ? Double.pi : 0.0
            let desiredWorldYaw = atan2(cos(unit.facing), sin(unit.facing))
            glbTurretYaw = lerpAngle(glbTurretYaw, desiredWorldYaw, min(1.0, dt * 12.0))
            rig.turret?.eulerAngles.y = CGFloat(glbTurretYaw - bodyYaw)
            if let barrel = rig.barrel {
                let restZ = Double(rig.restPoses["barrel"]?.position.z ?? 0.14)
                barrel.position.z = CGFloat(restZ - atkWave * 0.22)
            }
            for (idx, arc) in teslaArcs.enumerated() {
                let angle = timeSec * 7.0 + Double(idx) * 2.1
                arc.position = SCNVector3(
                    CGFloat(cos(angle) * 0.42),
                    CGFloat(2.08 + sin(angle * 2.0) * 0.1),
                    CGFloat(sin(angle) * 0.42)
                )
            }

        default:
            // Standard humanoids: pe_juggernaut, archery_senior, roller_charger
            bodyGroup.position.y = 0
            rig.legL?.eulerAngles.x += CGFloat(legSwing)
            rig.legR?.eulerAngles.x -= CGFloat(legSwing)
            if let body = rig.body {
                body.position.y += CGFloat(isMoving ? abs(sin(walkPhase)) * 0.07 : 0.0)
                if kind == .rollerCharger && unit.charging {
                    body.eulerAngles.x += CGFloat(0.16)
                }
            }
            if unit.attackAnim > 0 {
                if kind == .archerySenior {
                    rig.armR?.eulerAngles.x -= CGFloat(0.8 + atkWave * 0.5)
                    rig.armL?.eulerAngles.x -= CGFloat(0.18)
                } else {
                    rig.armR?.eulerAngles.x -= CGFloat(atkWave * 1.4)
                    rig.armL?.eulerAngles.x -= CGFloat(atkWave * 0.85)
                }
            } else {
                rig.armR?.eulerAngles.x -= CGFloat(legSwing * 0.55)
                if kind != .archerySenior {
                    rig.armL?.eulerAngles.x += CGFloat(legSwing * 0.55)
                }
            }
        }
    }

    private func updateProceduralAnimation(
        unit: UnitSnapshot,
        dt: Double,
        timeSec: Double,
        atkWave: Double,
        isMoving: Bool,
        legSwing: Double,
        groundY: Double
    ) {
        legL.eulerAngles.x = CGFloat(legSwing)
        legR.eulerAngles.x = CGFloat(-legSwing)
        legBL.eulerAngles.x = CGFloat(-legSwing)
        legBR.eulerAngles.x = CGFloat(legSwing)

        switch kind {
        case .wildDog, .weakWildDog, .buyiWildDog:
            let jawAngle = unit.attackAnim > 0 ? atkWave * 0.85 : (0.08 + abs(sin(unit.bitePhase)) * 0.15)
            jawPivot.eulerAngles.x = CGFloat(jawAngle)
            tailPivot.eulerAngles.y = CGFloat(sin(timeSec * 12.0) * 0.45)
            bodyGroup.position.y = CGFloat(isMoving ? abs(sin(walkPhase)) * 0.14 : 0.0)
            bodyGroup.eulerAngles.x = CGFloat((kind == .buyiWildDog && unit.charging) ? 0.14 : 0.0)
        case .buyiKennel:
            bodyGroup.position.y = 0
        case .discoZombie:
            let sway = sin(unit.dancePhase) * 0.14
            armL.eulerAngles.z = CGFloat(sway)
            armR.eulerAngles.z = CGFloat(sway)
            headPivot.eulerAngles.z = CGFloat(-sway * 0.8)
            bodyGroup.position.y = CGFloat(abs(cos(unit.dancePhase)) * 0.12)
            bodyGroup.eulerAngles.x = CGFloat(atkWave * 0.24)
        case .clubDrone:
            bodyGroup.position.y = CGFloat(2.0 - groundY + sin(timeSec * 5.0) * 0.16)
            for rotor in procRotors {
                rotor.eulerAngles.y += CGFloat(dt * 28.0)
            }
            if let radar = radarRing {
                radar.isHidden = unit.deployTimer > 0
                let pulse = CGFloat(0.96 + sin(timeSec * 4.0) * 0.04)
                radar.scale = SCNVector3(pulse, CGFloat(1.0), pulse)
            }
        case .campusTesla:
            bodyGroup.position.y = 0
            for (idx, arc) in teslaArcs.enumerated() {
                let angle = timeSec * 7.0 + Double(idx) * 2.1
                arc.position = SCNVector3(
                    CGFloat(cos(angle) * 0.42),
                    CGFloat(2.08 + sin(angle * 2.0) * 0.12),
                    CGFloat(sin(angle) * 0.42)
                )
            }
        default:
            bodyGroup.position.y = CGFloat(isMoving ? abs(sin(walkPhase)) * 0.08 : 0.0)
            bodyGroup.eulerAngles.x = CGFloat((kind == .rollerCharger && unit.charging) ? 0.16 : 0.0)
            if unit.attackAnim > 0 {
                armR.eulerAngles.x = CGFloat(-atkWave * 1.45)
                armL.eulerAngles.x = CGFloat(kind == .archerySenior ? -0.25 : -atkWave * 0.85)
            } else {
                armR.eulerAngles.x = CGFloat(-legSwing * 0.5)
                armL.eulerAngles.x = CGFloat(kind == .archerySenior ? 0.0 : legSwing * 0.5)
            }
        }
    }

    // MARK: - Procedural Fallback Models

    private func attachChargeAura(inner: Double, outer: Double, materials: MaterialBank) {
        let geom = ProceduralGeometry.makeFlatRing(
            innerRadius: inner,
            outerRadius: outer,
            segments: 24,
            material: materials.unlit(hex: CampusPalette.gold, opacity: 0.9)
        )
        let aura = SCNNode(geometry: geom)
        aura.position = SCNVector3(CGFloat(0), CGFloat(0.032), CGFloat(0))
        aura.isHidden = true
        aura.castsShadow = false
        rootNode.addChildNode(aura)
        self.chargeAura = aura
    }

    private func buildDogFallback(isWeak: Bool, isBuyi: Bool, teamColor: UInt32, materials: MaterialBank) {
        let furMain: UInt32 = isWeak ? 0xA3C99A : 0xC67D3B
        let furDark: UInt32 = isWeak ? 0x5C7D56 : 0x78431B
        let torso = makeVoxelBox(w: 0.46, h: 0.36, d: 0.72, hex: furMain, materials: materials)
        torso.position = SCNVector3(CGFloat(0), CGFloat(0.42), CGFloat(0))
        proceduralGroup.addChildNode(torso)

        if isBuyi {
            // Batik vest for Buyi Wild Dog
            let vest = makeVoxelBox(w: 0.5, h: 0.3, d: 0.46, hex: isMine ? 0x2563EB : 0xDC2626, materials: materials)
            vest.position = SCNVector3(CGFloat(0), CGFloat(0.45), CGFloat(-0.02))
            proceduralGroup.addChildNode(vest)
        }

        let collar = makeVoxelBox(w: 0.5, h: 0.14, d: 0.16, hex: isWeak ? 0x34D399 : teamColor, materials: materials)
        collar.position = SCNVector3(CGFloat(0), CGFloat(0.45), CGFloat(0.3))
        proceduralGroup.addChildNode(collar)

        let legSpecs: [(SCNNode, Double, Double)] = [
            (legL, -0.16, 0.24), (legR, 0.16, 0.24),
            (legBL, -0.16, -0.24), (legBR, 0.16, -0.24)
        ]
        for (pivot, lx, lz) in legSpecs {
            pivot.position = SCNVector3(CGFloat(lx), CGFloat(0.32), CGFloat(lz))
            let leg = makeVoxelBox(w: 0.14, h: 0.32, d: 0.14, hex: furDark, materials: materials)
            leg.position = SCNVector3(CGFloat(0), CGFloat(-0.16), CGFloat(0))
            pivot.addChildNode(leg)
            proceduralGroup.addChildNode(pivot)
        }

        headPivot.position = SCNVector3(CGFloat(0), CGFloat(0.56), CGFloat(0.42))
        let skull = makeVoxelBox(w: 0.42, h: 0.32, d: 0.38, hex: furMain, materials: materials)
        skull.position = SCNVector3(CGFloat(0), CGFloat(0.1), CGFloat(0.08))
        let snout = makeVoxelBox(w: 0.24, h: 0.12, d: 0.22, hex: furDark, materials: materials)
        snout.position = SCNVector3(CGFloat(0), CGFloat(0.06), CGFloat(0.32))
        jawPivot.position = SCNVector3(CGFloat(0), CGFloat(0.0), CGFloat(0.2))
        let jaw = makeVoxelBox(w: 0.2, h: 0.09, d: 0.2, hex: 0xFEF2F2, materials: materials)
        jaw.position = SCNVector3(CGFloat(0), CGFloat(-0.04), CGFloat(0.12))
        jawPivot.addChildNode(jaw)
        headPivot.addChildNode(skull)
        headPivot.addChildNode(snout)
        headPivot.addChildNode(jawPivot)
        proceduralGroup.addChildNode(headPivot)

        tailPivot.position = SCNVector3(CGFloat(0), CGFloat(0.55), CGFloat(-0.36))
        let tail = makeVoxelBox(w: 0.12, h: 0.28, d: 0.12, hex: furDark, materials: materials)
        tail.position = SCNVector3(CGFloat(0), CGFloat(0.12), CGFloat(-0.08))
        tail.eulerAngles.x = CGFloat(-0.5)
        tailPivot.addChildNode(tail)
        proceduralGroup.addChildNode(tailPivot)
    }

    private func buildBuyiKennelFallback(teamColor: UInt32, materials: MaterialBank) {
        let base = makeVoxelBox(w: 1.5, h: 0.24, d: 1.5, hex: CampusPalette.plinthStone, materials: materials)
        base.position = SCNVector3(CGFloat(0), CGFloat(0.12), CGFloat(0))
        let cabin = makeVoxelBox(w: 1.16, h: 0.84, d: 1.12, hex: CampusPalette.barkWood, materials: materials)
        cabin.position = SCNVector3(CGFloat(0), CGFloat(0.66), CGFloat(0))
        let curtain = makeVoxelBox(w: 0.56, h: 0.56, d: 0.1, hex: teamColor, materials: materials)
        curtain.position = SCNVector3(CGFloat(0), CGFloat(0.58), CGFloat(0.56))
        let roof = makeVoxelBox(w: 1.46, h: 0.34, d: 1.38, hex: CampusPalette.slate, materials: materials)
        roof.position = SCNVector3(CGFloat(0), CGFloat(1.24), CGFloat(0))
        for n in [base, cabin, curtain, roof] { proceduralGroup.addChildNode(n) }
    }

    private func buildDiscoZombieFallback(teamColor: UInt32, materials: MaterialBank) {
        let skin: UInt32 = 0x5EEAD4
        for (pivot, lx) in [(legL, -0.18), (legR, 0.18)] {
            pivot.position = SCNVector3(CGFloat(lx), CGFloat(0.45), CGFloat(0))
            let pants = makeVoxelBox(w: 0.22, h: 0.34, d: 0.22, hex: CampusPalette.charcoal, materials: materials)
            pants.position = SCNVector3(CGFloat(0), CGFloat(-0.17), CGFloat(0))
            pivot.addChildNode(pants)
            proceduralGroup.addChildNode(pivot)
        }
        let torso = makeVoxelBox(w: 0.62, h: 0.62, d: 0.38, hex: teamColor, materials: materials)
        torso.position = SCNVector3(CGFloat(0), CGFloat(0.78), CGFloat(0))
        proceduralGroup.addChildNode(torso)

        headPivot.position = SCNVector3(CGFloat(0), CGFloat(1.12), CGFloat(0))
        let head = makeVoxelBox(w: 0.5, h: 0.48, d: 0.48, hex: skin, materials: materials)
        head.position = SCNVector3(CGFloat(0), CGFloat(0.24), CGFloat(0))
        headPivot.addChildNode(head)
        proceduralGroup.addChildNode(headPivot)

        for (pivot, ax) in [(armL, -0.38), (armR, 0.38)] {
            pivot.position = SCNVector3(CGFloat(ax), CGFloat(1.02), CGFloat(0))
            let sleeve = makeVoxelBox(w: 0.18, h: 0.56, d: 0.18, hex: skin, materials: materials)
            sleeve.position = SCNVector3(CGFloat(0), CGFloat(0.34), CGFloat(0))
            pivot.addChildNode(sleeve)
            proceduralGroup.addChildNode(pivot)
        }
        let ball = makeVoxelBox(w: 0.46, h: 0.46, d: 0.46, hex: 0xFFFFFF, materials: materials)
        ball.position = SCNVector3(CGFloat(0), CGFloat(1.82), CGFloat(0))
        proceduralGroup.addChildNode(ball)
    }

    private func buildRollerChargerFallback(teamColor: UInt32, materials: MaterialBank) {
        for (pivot, lx) in [(legL, -0.16), (legR, 0.16)] {
            pivot.position = SCNVector3(CGFloat(lx), CGFloat(0.46), CGFloat(0))
            let leg = makeVoxelBox(w: 0.18, h: 0.34, d: 0.18, hex: CampusPalette.charcoal, materials: materials)
            leg.position = SCNVector3(CGFloat(0), CGFloat(-0.17), CGFloat(0))
            let skate = makeVoxelBox(w: 0.2, h: 0.12, d: 0.34, hex: 0xEC4899, materials: materials)
            skate.position = SCNVector3(CGFloat(0), CGFloat(-0.39), CGFloat(0.04))
            pivot.addChildNode(leg)
            pivot.addChildNode(skate)
            proceduralGroup.addChildNode(pivot)
        }
        let torso = makeVoxelBox(w: 0.5, h: 0.56, d: 0.34, hex: teamColor, materials: materials)
        torso.position = SCNVector3(CGFloat(0), CGFloat(0.76), CGFloat(0))
        proceduralGroup.addChildNode(torso)

        headPivot.position = SCNVector3(CGFloat(0), CGFloat(1.06), CGFloat(0))
        let helmet = makeVoxelBox(w: 0.48, h: 0.36, d: 0.46, hex: 0xEC4899, materials: materials)
        helmet.position = SCNVector3(CGFloat(0), CGFloat(0.24), CGFloat(0))
        headPivot.addChildNode(helmet)
        proceduralGroup.addChildNode(headPivot)

        for (pivot, ax) in [(armL, -0.34), (armR, 0.34)] {
            pivot.position = SCNVector3(CGFloat(ax), CGFloat(0.96), CGFloat(0))
            let arm = makeVoxelBox(w: 0.16, h: 0.44, d: 0.16, hex: CampusPalette.stoneTrim, materials: materials)
            arm.position = SCNVector3(CGFloat(0), CGFloat(-0.18), CGFloat(0))
            pivot.addChildNode(arm)
            proceduralGroup.addChildNode(pivot)
        }
    }

    private func buildClubDroneFallback(teamColor: UInt32, detectRadius: Double, materials: MaterialBank) {
        let hull = makeVoxelBox(w: 0.64, h: 0.36, d: 0.64, hex: CampusPalette.stoneTrim, materials: materials)
        let cap = makeVoxelBox(w: 0.54, h: 0.16, d: 0.54, hex: teamColor, materials: materials)
        cap.position = SCNVector3(CGFloat(0), CGFloat(0.22), CGFloat(0))
        proceduralGroup.addChildNode(hull)
        proceduralGroup.addChildNode(cap)

        for (rx, rz) in [(-0.48, -0.48), (0.48, -0.48), (-0.48, 0.48), (0.48, 0.48)] {
            let rp = SCNNode()
            rp.position = SCNVector3(CGFloat(rx), CGFloat(0.14), CGFloat(rz))
            let b1 = makeVoxelBox(w: 0.46, h: 0.03, d: 0.08, hex: CampusPalette.cyanGlow, materials: materials)
            let b2 = makeVoxelBox(w: 0.08, h: 0.03, d: 0.46, hex: CampusPalette.cyanGlow, materials: materials)
            rp.addChildNode(b1)
            rp.addChildNode(b2)
            proceduralGroup.addChildNode(rp)
            procRotors.append(rp)
        }

        let radGeom = ProceduralGeometry.makeFlatRing(
            innerRadius: max(0.2, detectRadius - 0.1),
            outerRadius: detectRadius,
            segments: 48,
            material: materials.unlit(hex: CampusPalette.cyanGlow, opacity: 0.36)
        )
        let radNode = SCNNode(geometry: radGeom)
        radNode.position = SCNVector3(CGFloat(0), CGFloat(0.036), CGFloat(0))
        radNode.castsShadow = false
        rootNode.addChildNode(radNode)
        self.radarRing = radNode
    }

    private func buildPeJuggernautFallback(teamColor: UInt32, materials: MaterialBank) {
        for (pivot, lx) in [(legL, -0.24), (legR, 0.24)] {
            pivot.position = SCNVector3(CGFloat(lx), CGFloat(0.52), CGFloat(0))
            let leg = makeVoxelBox(w: 0.28, h: 0.44, d: 0.28, hex: CampusPalette.plinthStone, materials: materials)
            leg.position = SCNVector3(CGFloat(0), CGFloat(-0.22), CGFloat(0))
            pivot.addChildNode(leg)
            proceduralGroup.addChildNode(pivot)
        }
        let torso = makeVoxelBox(w: 0.84, h: 0.74, d: 0.54, hex: teamColor, materials: materials)
        torso.position = SCNVector3(CGFloat(0), CGFloat(0.9), CGFloat(0))
        let pads = makeVoxelBox(w: 1.16, h: 0.32, d: 0.6, hex: 0xF97316, materials: materials)
        pads.position = SCNVector3(CGFloat(0), CGFloat(1.16), CGFloat(0))
        proceduralGroup.addChildNode(torso)
        proceduralGroup.addChildNode(pads)

        headPivot.position = SCNVector3(CGFloat(0), CGFloat(1.32), CGFloat(0))
        let helmet = makeVoxelBox(w: 0.52, h: 0.38, d: 0.5, hex: 0xEA580C, materials: materials)
        helmet.position = SCNVector3(CGFloat(0), CGFloat(0.22), CGFloat(0))
        headPivot.addChildNode(helmet)
        proceduralGroup.addChildNode(headPivot)

        for (pivot, ax) in [(armL, -0.62), (armR, 0.62)] {
            pivot.position = SCNVector3(CGFloat(ax), CGFloat(1.12), CGFloat(0))
            let arm = makeVoxelBox(w: 0.26, h: 0.58, d: 0.26, hex: 0xFBD3B5, materials: materials)
            arm.position = SCNVector3(CGFloat(0), CGFloat(-0.26), CGFloat(0))
            pivot.addChildNode(arm)
            proceduralGroup.addChildNode(pivot)
        }
    }

    private func buildArcherySeniorFallback(teamColor: UInt32, materials: MaterialBank) {
        for (pivot, lx) in [(legL, -0.14), (legR, 0.14)] {
            pivot.position = SCNVector3(CGFloat(lx), CGFloat(0.44), CGFloat(0))
            let leg = makeVoxelBox(w: 0.16, h: 0.38, d: 0.16, hex: 0xFBD3B5, materials: materials)
            leg.position = SCNVector3(CGFloat(0), CGFloat(-0.19), CGFloat(0))
            pivot.addChildNode(leg)
            proceduralGroup.addChildNode(pivot)
        }
        let skirt = makeVoxelBox(w: 0.5, h: 0.28, d: 0.36, hex: CampusPalette.blueDark, materials: materials)
        skirt.position = SCNVector3(CGFloat(0), CGFloat(0.54), CGFloat(0))
        let shirt = makeVoxelBox(w: 0.44, h: 0.46, d: 0.3, hex: CampusPalette.stoneTrim, materials: materials)
        shirt.position = SCNVector3(CGFloat(0), CGFloat(0.88), CGFloat(0))
        let tie = makeVoxelBox(w: 0.12, h: 0.24, d: 0.32, hex: teamColor, materials: materials)
        tie.position = SCNVector3(CGFloat(0), CGFloat(0.92), CGFloat(0))
        for n in [skirt, shirt, tie] { proceduralGroup.addChildNode(n) }

        headPivot.position = SCNVector3(CGFloat(0), CGFloat(1.14), CGFloat(0))
        let head = makeVoxelBox(w: 0.42, h: 0.42, d: 0.4, hex: 0xFBD3B5, materials: materials)
        head.position = SCNVector3(CGFloat(0), CGFloat(0.2), CGFloat(0))
        headPivot.addChildNode(head)
        proceduralGroup.addChildNode(headPivot)

        armL.position = SCNVector3(CGFloat(-0.28), CGFloat(1.02), CGFloat(0.12))
        let bow = makeVoxelBox(w: 0.08, h: 0.72, d: 0.12, hex: 0x9333EA, materials: materials)
        bow.position = SCNVector3(CGFloat(0), CGFloat(0), CGFloat(0.42))
        armL.addChildNode(bow)
        proceduralGroup.addChildNode(armL)

        armR.position = SCNVector3(CGFloat(0.28), CGFloat(1.02), CGFloat(0))
        let armRBox = makeVoxelBox(w: 0.14, h: 0.4, d: 0.14, hex: 0xFBD3B5, materials: materials)
        armRBox.position = SCNVector3(CGFloat(0), CGFloat(-0.16), CGFloat(0))
        armR.addChildNode(armRBox)
        proceduralGroup.addChildNode(armR)
    }

    private func buildCampusTeslaFallback(teamColor: UInt32, materials: MaterialBank) {
        let base = makeVoxelBox(w: 1.45, h: 0.35, d: 1.45, hex: CampusPalette.plinthStone, materials: materials)
        base.position = SCNVector3(CGFloat(0), CGFloat(0.175), CGFloat(0))
        let kiosk = makeVoxelBox(w: 1.18, h: 0.85, d: 1.18, hex: CampusPalette.charcoal, materials: materials)
        kiosk.position = SCNVector3(CGFloat(0), CGFloat(0.78), CGFloat(0))
        let trim = makeVoxelBox(w: 1.26, h: 0.14, d: 1.26, hex: teamColor, materials: materials)
        trim.position = SCNVector3(CGFloat(0), CGFloat(1.22), CGFloat(0))
        let mast = makeVoxelBox(w: 0.28, h: 0.65, d: 0.28, hex: 0xD97706, materials: materials)
        mast.position = SCNVector3(CGFloat(0), CGFloat(1.58), CGFloat(0))
        let coil = makeVoxelBox(w: 0.68, h: 0.2, d: 0.68, hex: 0xB45309, materials: materials)
        coil.position = SCNVector3(CGFloat(0), CGFloat(1.94), CGFloat(0))
        for n in [base, kiosk, trim, mast, coil] { proceduralGroup.addChildNode(n) }

        for _ in 0..<3 {
            let arc = makeVoxelBox(
                w: 0.14, h: 0.14, d: 0.14,
                hex: CampusPalette.cyanGlow,
                materials: materials,
                castShadow: false,
                emissiveHex: CampusPalette.cyanGlow,
                emissiveIntensity: 1.2
            )
            arc.position = SCNVector3(CGFloat(0), CGFloat(2.08), CGFloat(0))
            bodyGroup.addChildNode(arc)
            teslaArcs.append(arc)
        }
    }
}

// MARK: - Hidden Spikes Trap Rig

@MainActor
final class TrapRig {
    let rootNode = SCNNode()
    private let proceduralGroup = SCNNode()
    private let spikesGroup = SCNNode()
    private let plateMat: SCNMaterial
    private var glbRig: LoadedJointRig?
    private var lastStealthDim: Bool?

    init(
        trap: TrapSnapshot,
        isMine: Bool,
        glbLibrary: GLBModelLibrary,
        materials: MaterialBank
    ) {
        // Independent instance material for procedural plate (initialized before accessing self)
        let pMat = SCNMaterial()
        pMat.lightingModel = .physicallyBased
        pMat.diffuse.contents = NSColor(hex: CampusPalette.slate)
        pMat.roughness.contents = NSNumber(value: 0.85)
        pMat.metalness.contents = NSNumber(value: 0.15)
        pMat.transparency = (isMine && !trap.revealed) ? 0.55 : 1.0
        self.plateMat = pMat

        let groundY = GameConstants.getTerrainHeight(wx: trap.x, wy: trap.y)
        rootNode.position = GameConstants.worldToScene(wx: trap.x, wy: trap.y, elevation: groundY)

        let plateGeom = SCNBox(width: 1.3, height: 0.08, length: 1.3, chamferRadius: 0)
        plateGeom.materials = [pMat]
        let plateNode = SCNNode(geometry: plateGeom)
        plateNode.position = SCNVector3(CGFloat(0), CGFloat(0.04), CGFloat(0))
        proceduralGroup.addChildNode(plateNode)

        for sx in [-0.36, 0.0, 0.36] {
            for sz in [-0.36, 0.0, 0.36] {
                let spike = makeVoxelBox(
                    w: 0.14, h: 0.52, d: 0.14,
                    hex: CampusPalette.chrome,
                    materials: materials,
                    roughness: 0.3,
                    metalness: 0.5
                )
                spike.position = SCNVector3(CGFloat(sx), CGFloat(0.26), CGFloat(sz))
                spikesGroup.addChildNode(spike)
            }
        }
        spikesGroup.position.y = CGFloat(trap.revealed ? 0.05 : -0.42)
        proceduralGroup.addChildNode(spikesGroup)
        rootNode.addChildNode(proceduralGroup)

        let ringGeom = ProceduralGeometry.makeFlatRing(
            innerRadius: max(0.2, trap.triggerRadius - 0.08),
            outerRadius: trap.triggerRadius,
            segments: 32,
            material: materials.unlit(hex: isMine ? CampusPalette.cyanGlow : CampusPalette.redLight, opacity: 0.6)
        )
        let ringNode = SCNNode(geometry: ringGeom)
        ringNode.position = SCNVector3(CGFloat(0), CGFloat(0.025), CGFloat(0))
        ringNode.castsShadow = false
        rootNode.addChildNode(ringNode)

        if let rig = glbLibrary.instantiate(modelId: "hidden_spikes", isMine: isMine, cloneMaterialsPerInstance: true) {
            self.glbRig = rig
            proceduralGroup.isHidden = true
            rootNode.addChildNode(rig.root)
            if let spikes = rig.spikes {
                let restY = Double(rig.restPoses["spikes"]?.position.y ?? 0.0)
                spikes.position.y = CGFloat(restY + (trap.revealed ? 0.02 : -0.44))
            }
            applyStealthOpacity(dim: isMine && !trap.revealed)
        }
    }

    func update(trap: TrapSnapshot, isMine: Bool) {
        let groundY = GameConstants.getTerrainHeight(wx: trap.x, wy: trap.y)
        rootNode.position = GameConstants.worldToScene(wx: trap.x, wy: trap.y, elevation: groundY)

        if let rig = glbRig {
            if let spikes = rig.spikes {
                let restY = Double(rig.restPoses["spikes"]?.position.y ?? 0.0)
                let targetY = restY + (trap.revealed ? (trap.triggeredFlash > 0 ? 0.09 : 0.02) : -0.44)
                let curY = Double(spikes.position.y)
                spikes.position.y = CGFloat(curY + (targetY - curY) * 0.35)
            }
            applyStealthOpacity(dim: isMine && !trap.revealed)
        } else {
            let targetY = trap.revealed ? (trap.triggeredFlash > 0 ? 0.24 : 0.05) : -0.42
            let curY = Double(spikesGroup.position.y)
            spikesGroup.position.y = CGFloat(curY + (targetY - curY) * 0.35)
            plateMat.transparency = (isMine && !trap.revealed) ? 0.52 : 1.0
        }
    }

    private func applyStealthOpacity(dim: Bool) {
        guard let rig = glbRig, lastStealthDim != dim else { return }
        lastStealthDim = dim
        for mat in rig.instanceMaterials {
            mat.transparency = dim ? 0.55 : 1.0
            mat.writesToDepthBuffer = !dim
        }
    }
}

// MARK: - Projectile Rig

@MainActor
final class ProjectileRig {
    let rootNode = SCNNode()
    let empRig: LoadedJointRig?
    var visX: Double
    var visY: Double

    init(
        proj: ProjectileSnapshot,
        isMine: Bool,
        glbLibrary: GLBModelLibrary,
        materials: MaterialBank
    ) {
        self.visX = proj.x
        self.visY = proj.y

        if proj.style == .empPulse,
           let rig = glbLibrary.instantiate(modelId: "emp_pulse", isMine: isMine) {
            self.empRig = rig
            rig.root.position = SCNVector3(CGFloat(0), CGFloat(-0.42), CGFloat(0))
            rootNode.addChildNode(rig.root)
            return
        }

        self.empRig = nil
        switch proj.style {
        case .empPulse:
            let orb = makeVoxelBox(
                w: 0.55, h: 0.55, d: 0.55,
                hex: CampusPalette.purpleEmp,
                materials: materials,
                emissiveHex: CampusPalette.cyanGlow,
                emissiveIntensity: 0.9
            )
            rootNode.addChildNode(orb)
        case .soccer:
            let ball = makeVoxelBox(w: 0.36, h: 0.36, d: 0.36, hex: 0xFFFFFF, materials: materials)
            let patch = makeVoxelBox(w: 0.38, h: 0.14, d: 0.14, hex: CampusPalette.charcoal, materials: materials)
            rootNode.addChildNode(ball)
            rootNode.addChildNode(patch)
        case .empBolt:
            let bolt = makeVoxelBox(
                w: 0.34, h: 0.34, d: 0.34,
                hex: CampusPalette.cyanGlow,
                materials: materials,
                emissiveHex: CampusPalette.cyanGlow,
                emissiveIntensity: 1.0
            )
            rootNode.addChildNode(bolt)
        case .towerShot:
            let shot = makeVoxelBox(
                w: 0.34, h: 0.34, d: 0.34,
                hex: CampusPalette.gold,
                materials: materials,
                emissiveHex: CampusPalette.gold,
                emissiveIntensity: 1.1
            )
            rootNode.addChildNode(shot)
        case .arrow:
            let arrow = makeVoxelBox(w: 0.14, h: 0.14, d: 0.48, hex: 0xF8FAFC, materials: materials)
            rootNode.addChildNode(arrow)
        }
    }

    func update(proj: ProjectileSnapshot, dt: Double, timeSec: Double) {
        let alpha = 1.0 - exp(-22.0 * dt)
        if hypot(proj.x - visX, proj.y - visY) > 4.0 {
            visX = proj.x
            visY = proj.y
        } else {
            visX += (proj.x - visX) * alpha
            visY += (proj.y - visY) * alpha
        }

        let arc: Double
        switch proj.style {
        case .empPulse:
            arc = sin(proj.progress * Double.pi) * 5.2 + 1.2
        case .towerShot:
            let startH = 2.4 * GameConstants.towerVisualScale
            arc = startH - proj.progress * (startH - 0.95)
        default:
            arc = 1.0 + sin(proj.progress * Double.pi) * 0.8
        }
        rootNode.position = GameConstants.worldToScene(wx: visX, wy: visY, elevation: arc)

        if let rig = empRig {
            rootNode.eulerAngles = SCNVector3(CGFloat(0), CGFloat(0), CGFloat(0))
            if let ringA = rig.ringA {
                ringA.eulerAngles.y = CGFloat(timeSec * 4.5)
                ringA.eulerAngles.z = CGFloat(timeSec * 2.4)
            }
            if let ringB = rig.ringB {
                ringB.eulerAngles.x = CGFloat(-timeSec * 4.0)
                ringB.eulerAngles.y = CGFloat(-timeSec * 3.0)
            }
        } else if proj.style == .arrow {
            let dx = proj.targetX - visX
            let dz = proj.targetY - visY
            rootNode.eulerAngles = SCNVector3(CGFloat(0), CGFloat(atan2(dx, dz)), CGFloat(0))
        } else {
            rootNode.eulerAngles = SCNVector3(CGFloat(timeSec * 8.0), CGFloat(timeSec * 12.0), CGFloat(0))
        }
    }
}

// MARK: - 3D Particle Burst & Shockwave Ring VFX Pools

@MainActor
final class ParticleAndWaveSystem {
    private final class ParticleSlot {
        let node: SCNNode
        let box: SCNBox
        var active = false
        var baseSize: Double = 0.2
        var vx: Double = 0
        var vy: Double = 0
        var vz: Double = 0
        var gravity: Double = 9.5
        var life: Double = 0
        var maxLife: Double = 1
        var vRot: Double = 0

        init(box: SCNBox, node: SCNNode) {
            self.box = box
            self.node = node
        }
    }

    private final class ShockwaveSlot {
        let node: SCNNode
        let material: SCNMaterial
        var active = false
        var life: Double = 0
        var maxLife: Double = 0.5
        var startRadius: Double = 0.3
        var endRadius: Double = 3.0

        init(node: SCNNode, material: SCNMaterial) {
            self.node = node
            self.material = material
        }
    }

    private let parentNode: SCNNode
    private let materials: MaterialBank
    private var particles: [ParticleSlot] = []
    private var waves: [ShockwaveSlot] = []
    private var maxParticles: Int = 180
    private let maxWaves = 28

    init(parentNode: SCNNode, materials: MaterialBank) {
        self.parentNode = parentNode
        self.materials = materials
    }

    func setMaxParticles(_ limit: Int) {
        maxParticles = max(20, limit)
        var activeCount = 0
        for p in particles where p.active {
            activeCount += 1
            if activeCount > maxParticles {
                p.active = false
                p.node.isHidden = true
            }
        }
    }

    func reset() {
        for p in particles {
            p.active = false
            p.node.isHidden = true
        }
        for w in waves {
            w.active = false
            w.node.isHidden = true
        }
    }

    func spawnBurst(
        origin: SCNVector3,
        count: Int,
        hex: UInt32,
        size: Double,
        speed: Double,
        life: Double,
        gravity: Double = 9.5
    ) {
        let mat = materials.voxel(hex: hex, roughness: 0.78, metalness: 0.05)
        for _ in 0..<count {
            guard let slot = acquireParticle(material: mat) else { break }
            slot.active = true
            slot.baseSize = size
            slot.node.position = origin
            slot.node.eulerAngles = SCNVector3(CGFloat(0), CGFloat(0), CGFloat(0))
            let s = CGFloat(size)
            slot.node.scale = SCNVector3(s, s, s)
            slot.node.isHidden = false

            let angle = Double.random(in: 0...(Double.pi * 2.0))
            let spd = speed * Double.random(in: 0.45...1.15)
            slot.vx = cos(angle) * spd
            slot.vy = 1.5 + Double.random(in: 0...(speed * 0.7))
            slot.vz = sin(angle) * spd
            slot.gravity = gravity
            slot.life = life
            slot.maxLife = life
            slot.vRot = Double.random(in: -5.0...5.0)
        }
    }

    func spawnShockwave(
        wx: Double,
        wy: Double,
        startRadius: Double,
        endRadius: Double,
        hex: UInt32,
        duration: Double
    ) {
        guard let slot = acquireWave() else { return }
        let groundY = GameConstants.getTerrainHeight(wx: wx, wy: wy)
        slot.active = true
        slot.life = duration
        slot.maxLife = max(0.08, duration)
        slot.startRadius = startRadius
        slot.endRadius = endRadius
        slot.material.diffuse.contents = NSColor(hex: hex, alpha: 0.85)
        slot.node.position = GameConstants.worldToScene(wx: wx, wy: wy, elevation: groundY + 0.08)
        let s = CGFloat(startRadius)
        slot.node.scale = SCNVector3(s, CGFloat(1.0), s)
        slot.node.isHidden = false
    }

    func update(dt: Double) {
        for p in particles where p.active {
            p.life -= dt
            if p.life <= 0 {
                p.active = false
                p.node.isHidden = true
                continue
            }
            p.vy -= p.gravity * dt
            let nx = Double(p.node.position.x) + p.vx * dt
            let ny = max(0.08, Double(p.node.position.y) + p.vy * dt)
            let nz = Double(p.node.position.z) + p.vz * dt
            p.node.position = SCNVector3(CGFloat(nx), CGFloat(ny), CGFloat(nz))
            p.node.eulerAngles.x += CGFloat(p.vRot * dt)
            p.node.eulerAngles.y += CGFloat(p.vRot * dt)
            let sc = CGFloat(p.baseSize * max(0.05, p.life / p.maxLife))
            p.node.scale = SCNVector3(sc, sc, sc)
        }

        for w in waves where w.active {
            w.life -= dt
            if w.life <= 0 {
                w.active = false
                w.node.isHidden = true
                continue
            }
            let progress = 1.0 - (w.life / w.maxLife)
            let radius = w.startRadius + (w.endRadius - w.startRadius) * progress
            let s = CGFloat(radius)
            w.node.scale = SCNVector3(s, CGFloat(1.0), s)
            w.material.transparency = CGFloat(max(0.0, (1.0 - progress) * 0.85))
        }
    }

    private func acquireParticle(material: SCNMaterial) -> ParticleSlot? {
        var activeCount = 0
        var freeSlot: ParticleSlot?
        for slot in particles {
            if slot.active {
                activeCount += 1
            } else if freeSlot == nil {
                freeSlot = slot
            }
        }
        guard activeCount < maxParticles else { return nil }
        if let slot = freeSlot {
            slot.box.materials = [material]
            return slot
        }
        let box = SCNBox(width: 1.0, height: 1.0, length: 1.0, chamferRadius: 0)
        box.materials = [material]
        let node = SCNNode(geometry: box)
        node.castsShadow = false
        node.isHidden = true
        parentNode.addChildNode(node)
        let slot = ParticleSlot(box: box, node: node)
        particles.append(slot)
        return slot
    }

    private func acquireWave() -> ShockwaveSlot? {
        for slot in waves where !slot.active {
            return slot
        }
        guard waves.count < maxWaves else { return nil }
        let mat = SCNMaterial()
        mat.lightingModel = .constant
        mat.diffuse.contents = NSColor(hex: CampusPalette.cyanGlow)
        mat.isDoubleSided = true
        mat.writesToDepthBuffer = false
        let geom = ProceduralGeometry.makeFlatRing(innerRadius: 0.84, outerRadius: 1.0, segments: 36, material: mat)
        let node = SCNNode(geometry: geom)
        node.castsShadow = false
        node.isHidden = true
        parentNode.addChildNode(node)
        let slot = ShockwaveSlot(node: node, material: mat)
        waves.append(slot)
        return slot
    }
}
