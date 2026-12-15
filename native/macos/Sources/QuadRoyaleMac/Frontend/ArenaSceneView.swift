import AppKit
import CoreGraphics
import Foundation
import SceneKit
import simd

// MARK: - Deploy Preview Model & Projected 2D HUD Overlay

struct DeployPreview {
    let cardId: CardId
    let worldX: Double
    let worldY: Double
}

struct ProjectedHpBar {
    let centerX: CGFloat
    let topY: CGFloat
    let width: CGFloat
    let height: CGFloat
    let hp: Double
    let trailHp: Double
    let maxHp: Double
    let isMine: Bool
    let showNumber: Bool
}

struct ProjectedPill {
    let centerX: CGFloat
    let centerY: CGFloat
    let text: String
    let textColor: NSColor
    let bgColor: NSColor
    let borderColor: NSColor
    let fontSize: CGFloat
    let height: CGFloat
    let dotColor: NSColor?
}

struct ProjectedDeployPin {
    let point: CGPoint
    let ok: Bool
    let label: String
}

struct ProjectedCallout {
    let point: CGPoint
    let text: String
    let color: NSColor
    let alpha: CGFloat
    let scale: CGFloat
}

struct ProjectedDeployClock {
    let center: CGPoint
    let progress: CGFloat // Remaining deploy fraction 1.0 -> 0.0
    let isMine: Bool
}

struct ProjectedDeployFloat {
    let point: CGPoint
    let cardName: String
    let cost: Int
    let alpha: CGFloat
    let scale: CGFloat
}

struct ArenaOverlayFrameData {
    var hpBars: [ProjectedHpBar] = []
    var deployClocks: [ProjectedDeployClock] = []
    var pills: [ProjectedPill] = []
    var deployPin: ProjectedDeployPin?
    var callouts: [ProjectedCallout] = []
    var deployFloats: [ProjectedDeployFloat] = []
}

@MainActor
final class ArenaHUDOverlayView: NSView {
    private var frameData = ArenaOverlayFrameData()

    override var isFlipped: Bool { true }

    override func hitTest(_ point: NSPoint) -> NSView? {
        nil // Always transparent to mouse events
    }

    func update(frameData: ArenaOverlayFrameData) {
        self.frameData = frameData
        needsDisplay = true
    }

    override func draw(_ dirtyRect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext else { return }
        ctx.clear(dirtyRect)

        for bar in frameData.hpBars {
            drawHpBar(ctx: ctx, bar: bar)
        }
        for clock in frameData.deployClocks {
            drawDeployClock(ctx: ctx, clock: clock)
        }
        for pill in frameData.pills {
            drawGlassPill(ctx: ctx, pill: pill)
        }
        if let pin = frameData.deployPin {
            drawDeployPin(ctx: ctx, pin: pin)
        }
        for callout in frameData.callouts {
            drawCallout(ctx: ctx, callout: callout)
        }
        for df in frameData.deployFloats {
            drawDeployFloat(ctx: ctx, item: df)
        }
    }

    private func safeRoundedRectPath(rect: CGRect, radius: CGFloat) -> CGPath {
        guard rect.origin.x.isFinite, rect.origin.y.isFinite,
              rect.size.width.isFinite, rect.size.height.isFinite,
              rect.size.width > 0.0, rect.size.height > 0.0 else {
            return CGMutablePath()
        }
        let maxR = min(rect.size.width, rect.size.height) * 0.5
        let clampedR = max(0.0, min(radius, maxR))
        if clampedR <= 0.0 {
            return CGPath(rect: rect, transform: nil)
        }
        return CGPath(roundedRect: rect, cornerWidth: clampedR, cornerHeight: clampedR, transform: nil)
    }

    private func drawHpBar(ctx: CGContext, bar: ProjectedHpBar) {
        let ratio = CGFloat(max(0.0, min(1.0, bar.hp / max(1.0, bar.maxHp))))
        let trailRatio = CGFloat(max(Double(ratio), min(1.0, bar.trailHp / max(1.0, bar.maxHp))))
        let x = bar.centerX - bar.width * 0.5
        let y = bar.topY
        let radius: CGFloat = bar.showNumber ? 3.2 : 1.8

        ctx.saveGState()

        // Crisp dark Clash Royale bezel matching cr_ref_action.png
        let bezelPad: CGFloat = bar.showNumber ? 1.8 : 1.2
        let bezelRect = CGRect(
            x: x - bezelPad,
            y: y - bezelPad,
            width: bar.width + bezelPad * 2.0,
            height: bar.height + bezelPad * 2.0
        )
        let bezelPath = safeRoundedRectPath(rect: bezelRect, radius: radius + 1.2)
        ctx.setFillColor(NSColor(srgbRed: 0.03, green: 0.04, blue: 0.07, alpha: 0.96).cgColor)
        ctx.addPath(bezelPath)
        ctx.fillPath()
        ctx.setStrokeColor(NSColor(white: 1.0, alpha: bar.showNumber ? 0.20 : 0.14).cgColor)
        ctx.setLineWidth(bar.showNumber ? 0.8 : 0.6)
        ctx.addPath(bezelPath)
        ctx.strokePath()

        // Empty trough
        let troughRect = CGRect(x: x, y: y, width: bar.width, height: bar.height)
        let troughPath = safeRoundedRectPath(rect: troughRect, radius: radius)
        ctx.setFillColor(NSColor(srgbRed: 0.08, green: 0.09, blue: 0.14, alpha: 0.96).cgColor)
        ctx.addPath(troughPath)
        ctx.fillPath()

        // Pure crisp white 120ms held damage drain segment (Clash Royale white drain)
        if trailRatio > ratio {
            let trailW = bar.width * trailRatio
            if trailW > 0.5 {
                let trailRect = CGRect(x: x, y: y, width: trailW, height: bar.height)
                let trailPath = safeRoundedRectPath(rect: trailRect, radius: radius)
                ctx.setFillColor(NSColor(srgbRed: 1.0, green: 1.0, blue: 1.0, alpha: 0.98).cgColor)
                ctx.addPath(trailPath)
                ctx.fillPath()
            }
        }

        // Authentic Clash Royale health fill (#269BFF blue / #EB3858 rose-red + glossy top specular)
        if ratio > 0 {
            let fillW = max(1.8, bar.width * ratio)
            let fillRect = CGRect(x: x, y: y, width: fillW, height: bar.height)
            let fillPath = safeRoundedRectPath(rect: fillRect, radius: radius)
            ctx.saveGState()
            ctx.addPath(fillPath)
            ctx.clip()

            let topCol = bar.isMine ? NSColor(hex: 0x38B6FF).cgColor : NSColor(hex: 0xFF4D6D).cgColor
            let midCol = bar.isMine ? NSColor(hex: 0x269BFF).cgColor : NSColor(hex: 0xEB3858).cgColor
            let botCol = bar.isMine ? NSColor(hex: 0x155ED9).cgColor : NSColor(hex: 0xB31538).cgColor
            if let grad = CGGradient(
                colorsSpace: CGColorSpaceCreateDeviceRGB(),
                colors: [topCol, midCol, botCol] as CFArray,
                locations: [0.0, 0.45, 1.0]
            ) {
                ctx.drawLinearGradient(
                    grad,
                    start: CGPoint(x: x, y: y),
                    end: CGPoint(x: x, y: y + bar.height),
                    options: []
                )
            }
            // Crisp glossy top specular strip
            ctx.setFillColor(NSColor(white: 1.0, alpha: bar.showNumber ? 0.44 : 0.28).cgColor)
            ctx.fill(CGRect(x: x + 0.5, y: y + 0.4, width: max(0.0, fillW - 1.0), height: bar.showNumber ? 1.8 : 1.0))
            ctx.restoreGState()
        }

        if bar.showNumber {
            // Left gold-rimmed miniature crown/team shield emblem overlapping left edge (cr_ref_action.png)
            let emblemSize: CGFloat = 14.5
            let ex = x - emblemSize * 0.68
            let ey = y + (bar.height - emblemSize) * 0.5
            let eRect = CGRect(x: ex, y: ey, width: emblemSize, height: emblemSize)
            let ePath = safeRoundedRectPath(rect: eRect, radius: 3.6)

            ctx.saveGState()
            ctx.setShadow(offset: CGSize(width: 0.0, height: 1.2), blur: 2.0, color: NSColor(white: 0.0, alpha: 0.72).cgColor)
            ctx.addPath(ePath)
            ctx.setFillColor(NSColor(hex: bar.isMine ? 0x1E65D6 : 0xC81D46).cgColor)
            ctx.fillPath()
            ctx.restoreGState()

            ctx.saveGState()
            ctx.addPath(ePath)
            ctx.setStrokeColor(NSColor(hex: 0xFACC15).cgColor)
            ctx.setLineWidth(1.5)
            ctx.strokePath()

            // Mini 3-peak gold crown glyph inside emblem (flipped coords: smaller Y is UP)
            let cx = eRect.midX
            let cy = eRect.midY
            let cw: CGFloat = 7.6
            let ch: CGFloat = 5.4
            let cBot = cy + ch * 0.48
            let cTop = cy - ch * 0.52
            let cMid = cy - ch * 0.02
            let crownPath = CGMutablePath()
            crownPath.move(to: CGPoint(x: cx - cw * 0.44, y: cBot))
            crownPath.addLine(to: CGPoint(x: cx - cw * 0.52, y: cTop + 1.1))
            crownPath.addLine(to: CGPoint(x: cx - cw * 0.20, y: cMid))
            crownPath.addLine(to: CGPoint(x: cx, y: cTop))
            crownPath.addLine(to: CGPoint(x: cx + cw * 0.20, y: cMid))
            crownPath.addLine(to: CGPoint(x: cx + cw * 0.52, y: cTop + 1.1))
            crownPath.addLine(to: CGPoint(x: cx + cw * 0.44, y: cBot))
            crownPath.closeSubpath()
            ctx.addPath(crownPath)
            ctx.setFillColor(NSColor(hex: 0xFEF08A).cgColor)
            ctx.fillPath()
            ctx.restoreGState()

            // Bold white-with-black-stroke HP number floating cleanly ABOVE the slim bar
            let text = "\(max(0, Int(bar.hp.rounded())))"
            let font = GameFont.display(size: 12.0, fallbackWeight: .heavy)
            let shadow = NSShadow()
            shadow.shadowColor = NSColor(white: 0.0, alpha: 0.88)
            shadow.shadowBlurRadius = 1.8
            shadow.shadowOffset = NSSize(width: 0.0, height: -1.2)
            let attrs: [NSAttributedString.Key: Any] = [
                .font: font,
                .foregroundColor: NSColor.white,
                .strokeColor: NSColor(hex: 0x05070D),
                .strokeWidth: NSNumber(value: -4.2),
                .shadow: shadow
            ]
            let attrStr = NSAttributedString(string: text, attributes: attrs)
            let sz = attrStr.size()
            attrStr.draw(at: NSPoint(x: bar.centerX - sz.width * 0.5 + 3.0, y: y - sz.height - 1.5))
        } else {
            // Tiny team-color square badge anchored on the left of unit slim bar (cr_ref_action.png)
            let pipSize: CGFloat = bar.height + 2.4
            let pipRect = CGRect(x: x - pipSize - 1.0, y: y - 1.2, width: pipSize, height: pipSize)
            let pipPath = safeRoundedRectPath(rect: pipRect, radius: 1.4)
            ctx.addPath(pipPath)
            ctx.setFillColor(NSColor(hex: bar.isMine ? 0x269BFF : 0xEB3858).cgColor)
            ctx.fillPath()
            ctx.addPath(pipPath)
            ctx.setStrokeColor(NSColor(hex: 0x05070D).cgColor)
            ctx.setLineWidth(1.0)
            ctx.strokePath()
        }

        ctx.restoreGState()
    }

    private func drawOutlinedSupercellText(
        ctx: CGContext,
        text: String,
        centerX: CGFloat,
        centerY: CGFloat,
        fontSize: CGFloat,
        color: NSColor,
        strokeWidth: CGFloat = -5.0,
        alpha: CGFloat = 1.0,
        scale: CGFloat = 1.0
    ) {
        guard alpha > 0.02, !text.isEmpty else { return }
        let shadow = NSShadow()
        shadow.shadowColor = NSColor(white: 0.0, alpha: 0.92)
        shadow.shadowBlurRadius = 2.0
        shadow.shadowOffset = NSSize(width: 0.0, height: -1.4)

        let attrs: [NSAttributedString.Key: Any] = [
            .font: GameFont.display(size: fontSize, fallbackWeight: .heavy),
            .foregroundColor: color,
            .strokeColor: NSColor(hex: 0x05070D),
            .strokeWidth: NSNumber(value: Double(strokeWidth)),
            .shadow: shadow
        ]
        let attrStr = NSAttributedString(string: text, attributes: attrs)
        let sz = attrStr.size()

        ctx.saveGState()
        ctx.setAlpha(alpha)
        ctx.translateBy(x: centerX, y: centerY)
        ctx.scaleBy(x: scale, y: scale)
        attrStr.draw(at: NSPoint(x: -sz.width * 0.5, y: -sz.height * 0.5))
        ctx.restoreGState()
    }

    private func drawGlassPill(ctx: CGContext, pill: ProjectedPill) {
        // Frameless Clash Royale / Supercell outlined typography (no rounded black pill frame)
        drawOutlinedSupercellText(
            ctx: ctx,
            text: pill.text,
            centerX: pill.centerX,
            centerY: pill.centerY,
            fontSize: max(11.0, pill.fontSize + 1.5),
            color: pill.textColor,
            strokeWidth: -5.2
        )
    }

    private func drawDeployPin(ctx: CGContext, pin: ProjectedDeployPin) {
        let pinColor = pin.ok ? NSColor(hex: 0x5AC8FA) : NSColor(hex: 0xFF453A)
        let r: CGFloat = 6.0
        let dotRect = CGRect(x: pin.point.x - r, y: pin.point.y - r, width: r * 2.0, height: r * 2.0)

        ctx.saveGState()
        ctx.setFillColor(pinColor.cgColor)
        ctx.fillEllipse(in: dotRect)
        ctx.setStrokeColor(NSColor(srgbRed: 0.05, green: 0.05, blue: 0.07, alpha: 0.85).cgColor)
        ctx.setLineWidth(2.0)
        ctx.strokeEllipse(in: dotRect)

        ctx.setFillColor(NSColor.white.cgColor)
        ctx.fillEllipse(in: CGRect(x: pin.point.x - 3.3, y: pin.point.y - 3.3, width: 4.0, height: 4.0))
        ctx.restoreGState()

        drawOutlinedSupercellText(
            ctx: ctx,
            text: pin.label,
            centerX: pin.point.x,
            centerY: pin.point.y - 22.0,
            fontSize: 12.5,
            color: pin.ok ? NSColor(hex: 0xE0F2FE) : NSColor(hex: 0xFCA5A5),
            strokeWidth: -5.2
        )
    }

    private func drawCallout(ctx: CGContext, callout: ProjectedCallout) {
        drawOutlinedSupercellText(
            ctx: ctx,
            text: callout.text,
            centerX: callout.point.x,
            centerY: callout.point.y,
            fontSize: 14.5,
            color: callout.color,
            strokeWidth: -5.4,
            alpha: callout.alpha,
            scale: callout.scale
        )
    }

    private func drawDeployClock(ctx: CGContext, clock: ProjectedDeployClock) {
        let r: CGFloat = 11.2
        let c = clock.center
        let frac = max(0.0, min(1.0, clock.progress))
        guard frac > 0.01 else { return }

        ctx.saveGState()

        // Soft ambient team/gold halo glow matching cr_ref_action.png & cr_ref_battle_hud.png
        let outerRect = CGRect(x: c.x - r, y: c.y - r, width: r * 2.0, height: r * 2.0)
        ctx.saveGState()
        ctx.setShadow(
            offset: .zero,
            blur: 5.5,
            color: NSColor(hex: clock.isMine ? 0x38B6FF : 0xFF4D6D, alpha: 0.72).cgColor
        )
        ctx.setFillColor(NSColor(srgbRed: 0.06, green: 0.09, blue: 0.16, alpha: 0.94).cgColor)
        ctx.fillEllipse(in: outerRect)
        ctx.restoreGState()

        // Sweeping remaining pie wedge (in flipped coords, increasing angle sweeps clockwise)
        let startAngle = -CGFloat.pi * 0.5
        let endAngle = startAngle + frac * CGFloat.pi * 2.0
        let wedgeColor = clock.isMine
            ? NSColor(hex: 0x38B6FF, alpha: 0.96).cgColor
            : NSColor(hex: 0xFF4458, alpha: 0.96).cgColor
        ctx.setFillColor(wedgeColor)
        ctx.beginPath()
        ctx.move(to: c)
        ctx.addArc(center: c, radius: r - 2.3, startAngle: startAngle, endAngle: endAngle, clockwise: false)
        ctx.closePath()
        ctx.fillPath()

        // Subtle inner rim contrast ring
        ctx.setStrokeColor(NSColor(hex: 0x05070D, alpha: 0.85).cgColor)
        ctx.setLineWidth(1.0)
        ctx.strokeEllipse(in: outerRect.insetBy(dx: 2.2, dy: 2.2))

        // Metallic gold Clash Royale outer clock bezel + top crown stud
        ctx.setStrokeColor(NSColor(hex: 0x78350F, alpha: 0.92).cgColor)
        ctx.setLineWidth(2.6)
        ctx.strokeEllipse(in: outerRect.insetBy(dx: 0.6, dy: 0.6))

        ctx.setStrokeColor(NSColor(hex: 0xFACC15, alpha: 0.98).cgColor)
        ctx.setLineWidth(1.8)
        ctx.strokeEllipse(in: outerRect.insetBy(dx: 0.9, dy: 0.9))

        ctx.setStrokeColor(NSColor(hex: 0xFEF9C3, alpha: 0.72).cgColor)
        ctx.setLineWidth(0.75)
        ctx.strokeEllipse(in: outerRect.insetBy(dx: 1.6, dy: 1.6))

        // Top 12-o'clock golden pocket-watch crown stud (flipped coords: smaller Y is UP)
        let studRect = CGRect(x: c.x - 2.4, y: c.y - r - 2.2, width: 4.8, height: 3.0)
        let studPath = safeRoundedRectPath(rect: studRect, radius: 1.2)
        ctx.addPath(studPath)
        ctx.setFillColor(NSColor(hex: 0xFDE047).cgColor)
        ctx.fillPath()
        ctx.addPath(studPath)
        ctx.setStrokeColor(NSColor(hex: 0x78350F).cgColor)
        ctx.setLineWidth(0.8)
        ctx.strokePath()

        // Crisp white sweeping clock hand + gold pivot pin
        let handX = c.x + cos(endAngle) * (r - 2.6)
        let handY = c.y + sin(endAngle) * (r - 2.6)
        ctx.setStrokeColor(NSColor.white.cgColor)
        ctx.setLineWidth(1.5)
        ctx.setLineCap(.round)
        ctx.beginPath()
        ctx.move(to: c)
        ctx.addLine(to: CGPoint(x: handX, y: handY))
        ctx.strokePath()

        ctx.setFillColor(NSColor(hex: 0xFEF08A).cgColor)
        ctx.fillEllipse(in: CGRect(x: c.x - 1.9, y: c.y - 1.9, width: 3.8, height: 3.8))

        ctx.restoreGState()
    }

    /// Borderless Clash Royale Deploy Cost Float ("Card Name" + glowing magenta droplet "-N", cr_live_match1.mp4 00:28)
    private func drawDeployFloat(ctx: CGContext, item: ProjectedDeployFloat) {
        guard item.alpha > 0.02 else { return }

        ctx.saveGState()
        ctx.setAlpha(item.alpha)
        ctx.translateBy(x: item.point.x, y: item.point.y)
        ctx.scaleBy(x: item.scale, y: item.scale)

        // 1. Borderless thick-black-stroked white Card Name on top (flipped CG: smaller Y is UP)
        let shadow = NSShadow()
        shadow.shadowColor = NSColor(white: 0.0, alpha: 0.88)
        shadow.shadowBlurRadius = 2.6
        shadow.shadowOffset = NSSize(width: 0.0, height: -1.4)

        let nameAttrs: [NSAttributedString.Key: Any] = [
            .font: GameFont.display(size: 13.5, fallbackWeight: .black),
            .foregroundColor: NSColor.white,
            .strokeColor: NSColor(hex: 0x05070E),
            .strokeWidth: NSNumber(value: -4.6),
            .shadow: shadow
        ]
        let nameStr = NSAttributedString(string: item.cardName, attributes: nameAttrs)
        let nSz = nameStr.size()
        nameStr.draw(at: NSPoint(x: -nSz.width * 0.5, y: -nSz.height - 2.0))

        // 2. Glowing magenta elixir droplet right below the card name with "-N" inside (flip-proof Bezier teardrop)
        let dropH: CGFloat = 21.0
        let r: CGFloat = 8.4
        let k: CGFloat = 0.55228475 * r
        let topY: CGFloat = 0.5
        let bellyY: CGFloat = topY + dropH - r

        let drop = CGMutablePath()
        drop.move(to: CGPoint(x: 0.0, y: topY))
        drop.addCurve(
            to: CGPoint(x: -r, y: bellyY),
            control1: CGPoint(x: -r * 0.22, y: topY + dropH * 0.26),
            control2: CGPoint(x: -r, y: bellyY - r * 0.65)
        )
        drop.addCurve(
            to: CGPoint(x: 0.0, y: bellyY + r),
            control1: CGPoint(x: -r, y: bellyY + k),
            control2: CGPoint(x: -k, y: bellyY + r)
        )
        drop.addCurve(
            to: CGPoint(x: r, y: bellyY),
            control1: CGPoint(x: k, y: bellyY + r),
            control2: CGPoint(x: r, y: bellyY + k)
        )
        drop.addCurve(
            to: CGPoint(x: 0.0, y: topY),
            control1: CGPoint(x: r, y: bellyY - r * 0.65),
            control2: CGPoint(x: r * 0.22, y: topY + dropH * 0.26)
        )
        drop.closeSubpath()

        ctx.saveGState()
        ctx.setShadow(offset: .zero, blur: 6.5, color: NSColor(hex: 0xEC3AE8, alpha: 0.90).cgColor)
        ctx.addPath(drop)
        ctx.setFillColor(NSColor(hex: 0xD946EF).cgColor)
        ctx.fillPath()
        ctx.restoreGState()

        ctx.saveGState()
        ctx.addPath(drop)
        ctx.clip()
        let space = CGColorSpaceCreateDeviceRGB()
        let cols: CFArray = [
            NSColor(hex: 0xFF9BFF).cgColor,
            NSColor(hex: 0xEC3AE8).cgColor,
            NSColor(hex: 0x861099).cgColor
        ] as CFArray
        if let grad = CGGradient(colorsSpace: space, colors: cols, locations: [0.0, 0.45, 1.0]) {
            ctx.drawLinearGradient(
                grad,
                start: CGPoint(x: 0.0, y: topY),
                end: CGPoint(x: 0.0, y: bellyY + r),
                options: []
            )
        }
        ctx.restoreGState()

        ctx.saveGState()
        ctx.addPath(drop)
        ctx.setStrokeColor(NSColor(hex: 0x3B0764).cgColor)
        ctx.setLineWidth(1.4)
        ctx.strokePath()
        ctx.restoreGState()

        let costAttrs: [NSAttributedString.Key: Any] = [
            .font: GameFont.display(size: 11.5, fallbackWeight: .black),
            .foregroundColor: NSColor.white,
            .strokeColor: NSColor(hex: 0x2E064E),
            .strokeWidth: NSNumber(value: -4.2),
            .shadow: shadow
        ]
        let costStr = NSAttributedString(string: "-\(item.cost)", attributes: costAttrs)
        let cSz = costStr.size()
        costStr.draw(at: NSPoint(x: -cSz.width * 0.5, y: bellyY - cSz.height * 0.5))

        ctx.restoreGState()
    }
}

// MARK: - SceneKit 3D Arena View

@MainActor
protocol ArenaSceneViewDelegate: AnyObject {
    func arenaSceneView(_ view: ArenaSceneView, didHoverWorld wx: Double, wy: Double)
    func arenaSceneViewDidExitHover(_ view: ArenaSceneView)
    func arenaSceneView(_ view: ArenaSceneView, didClickWorld wx: Double, wy: Double)
    func arenaSceneViewDidRightClick(_ view: ArenaSceneView)
}

@MainActor
final class ArenaSceneView: SCNView {
    private final class DyingVisual {
        let node: SCNNode
        var timer: Double = 0.25
        let duration: Double = 0.25
        let startScale: SCNVector3
        let startY: CGFloat

        init(node: SCNNode) {
            self.node = node
            self.startScale = node.scale
            self.startY = node.position.y
        }
    }

    private struct LocalCallout {
        let wx: Double
        let wy: Double
        let text: String
        let colorHex: UInt32
        var age: Double = 0.0
        let duration: Double
    }

    private struct ActiveDeployFloat {
        let wx: Double
        let wy: Double
        let elevation: Double
        let screenOffsetY: CGFloat
        let cardName: String
        let cost: Int
        var age: Double = 0.0
        let duration: Double = 0.95
    }

    weak var interactionDelegate: ArenaSceneViewDelegate?
    var onTowerDestroyed: ((String, Side, TowerRole, CGPoint?) -> Void)?
    var onKingTowerWokeUp: ((String, Side) -> Void)?

    let glbLibrary: GLBModelLibrary
    let materials: MaterialBank
    private let arenaScene = SCNScene()
    private let cameraNode = SCNNode()
    private let cameraObj = SCNCamera()
    private var sunLight: SCNLight?
    private var graphicsSettings: GraphicsQualitySettings = .highDefault
    private var campusEnv: CampusEnvironment!
    private var particleSystem: ParticleAndWaveSystem!

    private struct HoloPreviewEntry {
        let node: SCNNode
        let materials: [SCNMaterial]
    }

    private final class TransientVfxVisual {
        enum Kind {
            case elixirPuff(mainSphere: SCNNode, droplets: [(node: SCNNode, dir: SIMD3<Float>)])
            case empDome(domeNode: SCNNode, boltSegments: [SCNNode], maxRadius: Double)
        }

        let node = SCNNode()
        let kind: Kind
        var age: Double = 0.0
        let duration: Double

        init(kind: Kind, duration: Double) {
            self.kind = kind
            self.duration = duration
        }
    }

    @MainActor
    private final class BattleProjectileVisual {
        let rootNode = SCNNode()
        let style: ProjectileStyle
        let isMine: Bool
        var visX: Double
        var visY: Double
        let originX: Double
        let originY: Double
        private var trailTimer: Double = 0.0
        private var spinNode: SCNNode?
        private var empRig: LoadedJointRig?
        private var arcSegments: [SCNNode] = []
        private var endCapA: SCNNode?
        private var endCapB: SCNNode?
        private var radialBoltSegments: [(segA: SCNNode, segB: SCNNode, baseAngle: Double, tilt: Double)] = []

        init(
            proj: ProjectileSnapshot,
            isMine: Bool,
            glbLibrary: GLBModelLibrary,
            materials: MaterialBank
        ) {
            self.style = proj.style
            self.isMine = isMine
            self.visX = proj.x
            self.visY = proj.y

            let pClamp = min(0.85, max(0.0, proj.progress))
            if pClamp > 0.02 {
                self.originX = (proj.x - pClamp * proj.targetX) / (1.0 - pClamp)
                self.originY = (proj.y - pClamp * proj.targetY) / (1.0 - pClamp)
            } else {
                self.originX = proj.x
                self.originY = proj.y
            }

            switch proj.style {
            case .arrow:
                let arrowHolder = SCNNode()
                let headCone = SCNCone(topRadius: 0.0, bottomRadius: 0.078, height: 0.24)
                headCone.materials = [materials.voxel(hex: CampusPalette.chrome, roughness: 0.26, metalness: 0.78)]
                let headNode = SCNNode(geometry: headCone)
                headNode.eulerAngles.x = .pi / 2.0
                headNode.position = SCNVector3(CGFloat(0.0), CGFloat(0.0), CGFloat(0.28))
                headNode.castsShadow = false
                arrowHolder.addChildNode(headNode)

                let shaftCyl = SCNCylinder(radius: 0.024, height: 0.52)
                shaftCyl.materials = [materials.voxel(hex: CampusPalette.bridgeWood, roughness: 0.75, metalness: 0.05)]
                let shaftNode = SCNNode(geometry: shaftCyl)
                shaftNode.eulerAngles.x = .pi / 2.0
                shaftNode.position = SCNVector3(CGFloat(0.0), CGFloat(0.0), CGFloat(-0.02))
                shaftNode.castsShadow = false
                arrowHolder.addChildNode(shaftNode)

                let teamHex: UInt32 = isMine ? CampusPalette.blueLight : CampusPalette.redLight
                let finMat = materials.voxel(hex: teamHex, roughness: 0.5, emissiveHex: teamHex, emissiveIntensity: 0.35)
                for rotZ in [-CGFloat.pi * 0.25, CGFloat.pi * 0.25] {
                    let fin = SCNBox(width: 0.14, height: 0.014, length: 0.16, chamferRadius: 0)
                    fin.materials = [finMat]
                    let finNode = SCNNode(geometry: fin)
                    finNode.position = SCNVector3(CGFloat(0.0), CGFloat(0.0), CGFloat(-0.24))
                    finNode.eulerAngles.z = rotZ
                    finNode.castsShadow = false
                    arrowHolder.addChildNode(finNode)
                }
                rootNode.addChildNode(arrowHolder)

            case .towerShot:
                let shell = SCNSphere(radius: 0.20)
                shell.segmentCount = 16
                shell.materials = [materials.voxel(hex: 0x334155, roughness: 0.24, metalness: 0.85)]
                let shellNode = SCNNode(geometry: shell)
                shellNode.castsShadow = false
                let bandGeom = SCNCylinder(radius: 0.22, height: 0.08)
                bandGeom.materials = [
                    materials.voxel(
                        hex: isMine ? CampusPalette.cyanGlow : CampusPalette.gold,
                        roughness: 0.22,
                        metalness: 0.55,
                        emissiveHex: isMine ? CampusPalette.cyanGlow : CampusPalette.gold,
                        emissiveIntensity: 1.05
                    )
                ]
                let bandNode = SCNNode(geometry: bandGeom)
                bandNode.castsShadow = false
                let core = SCNNode()
                core.addChildNode(shellNode)
                core.addChildNode(bandNode)
                self.spinNode = core
                rootNode.addChildNode(core)

            case .soccer:
                let ball = SCNSphere(radius: 0.22)
                ball.segmentCount = 16
                ball.materials = [materials.voxel(hex: 0xF8FAFC, roughness: 0.45, metalness: 0.05)]
                let ballNode = SCNNode(geometry: ball)
                ballNode.castsShadow = false
                let patchMat = materials.voxel(hex: CampusPalette.charcoal, roughness: 0.55)
                for axis in 0..<2 {
                    let band = SCNBox(
                        width: axis == 0 ? 0.46 : 0.14,
                        height: 0.14,
                        length: axis == 0 ? 0.14 : 0.46,
                        chamferRadius: 0.02
                    )
                    band.materials = [patchMat]
                    let pNode = SCNNode(geometry: band)
                    pNode.castsShadow = false
                    ballNode.addChildNode(pNode)
                }
                self.spinNode = ballNode
                rootNode.addChildNode(ballNode)

            case .empBolt:
                // Full 3D jagged chain-lightning arc rendered in world space from source -> target
                let boltMat = materials.unlit(hex: CampusPalette.cyanGlow, opacity: 0.95)
                let coreMat = materials.unlit(hex: 0xE0F2FE, opacity: 0.95)
                var segs: [SCNNode] = []
                for idx in 0..<7 {
                    let cyl = SCNCylinder(radius: idx % 2 == 0 ? 0.055 : 0.038, height: 1.0)
                    cyl.radialSegmentCount = 6
                    cyl.materials = [idx % 2 == 0 ? coreMat : boltMat]
                    let seg = SCNNode(geometry: cyl)
                    seg.castsShadow = false
                    rootNode.addChildNode(seg)
                    segs.append(seg)
                }
                self.arcSegments = segs

                let capGeom = SCNSphere(radius: 0.16)
                capGeom.segmentCount = 10
                capGeom.materials = [coreMat]
                let capA = SCNNode(geometry: capGeom)
                capA.castsShadow = false
                let capB = SCNNode(geometry: capGeom)
                capB.castsShadow = false
                rootNode.addChildNode(capA)
                rootNode.addChildNode(capB)
                self.endCapA = capA
                self.endCapB = capB

            case .empPulse:
                let orbHolder = SCNNode()
                if let rig = glbLibrary.instantiate(modelId: "emp_pulse", isMine: isMine) {
                    self.empRig = rig
                    rig.root.position = SCNVector3(CGFloat(0), CGFloat(-0.42), CGFloat(0))
                    orbHolder.addChildNode(rig.root)
                } else {
                    let orb = SCNSphere(radius: 0.34)
                    orb.segmentCount = 18
                    orb.materials = [
                        materials.voxel(
                            hex: CampusPalette.purpleEmp,
                            roughness: 0.25,
                            metalness: 0.35,
                            emissiveHex: CampusPalette.cyanGlow,
                            emissiveIntensity: 1.0
                        )
                    ]
                    let orbNode = SCNNode(geometry: orb)
                    orbNode.castsShadow = false
                    orbHolder.addChildNode(orbNode)
                }
                rootNode.addChildNode(orbHolder)
                self.spinNode = orbHolder

                // 6 radial 3D jagged lightning bolts flickering around the tumbling orb
                let boltMat = materials.unlit(hex: CampusPalette.cyanGlow, opacity: 0.92)
                for bi in 0..<6 {
                    let cylA = SCNCylinder(radius: 0.036, height: 1.0)
                    cylA.radialSegmentCount = 6
                    cylA.materials = [boltMat]
                    let cylB = SCNCylinder(radius: 0.024, height: 1.0)
                    cylB.radialSegmentCount = 6
                    cylB.materials = [boltMat]
                    let segA = SCNNode(geometry: cylA)
                    let segB = SCNNode(geometry: cylB)
                    segA.castsShadow = false
                    segB.castsShadow = false
                    rootNode.addChildNode(segA)
                    rootNode.addChildNode(segB)
                    let baseAng = (Double(bi) / 6.0) * Double.pi * 2.0
                    let tilt = ((bi % 2 == 0) ? 0.42 : -0.38)
                    radialBoltSegments.append((segA: segA, segB: segB, baseAngle: baseAng, tilt: tilt))
                }
            }
        }

        private func orientCylinderSegment(_ node: SCNNode, from a: SIMD3<Float>, to b: SIMD3<Float>) {
            let d = b - a
            let len = simd_length(d)
            guard len > 0.002 else {
                node.isHidden = true
                return
            }
            node.isHidden = false
            let dir = d / len
            if dir.y < -0.9998 {
                node.simdOrientation = simd_quatf(angle: .pi, axis: SIMD3<Float>(1, 0, 0))
            } else {
                node.simdOrientation = simd_quatf(from: SIMD3<Float>(0, 1, 0), to: dir)
            }
            node.position = SCNVector3(
                CGFloat((a.x + b.x) * 0.5),
                CGFloat((a.y + b.y) * 0.5),
                CGFloat((a.z + b.z) * 0.5)
            )
            node.scale = SCNVector3(CGFloat(1.0), CGFloat(len), CGFloat(1.0))
        }

        func update(
            proj: ProjectileSnapshot,
            dt: Double,
            timeSec: Double,
            particleSystem: ParticleAndWaveSystem
        ) {
            let alpha = 1.0 - exp(-22.0 * dt)
            if hypot(proj.x - visX, proj.y - visY) > 4.0 {
                visX = proj.x
                visY = proj.y
            } else {
                visX += (proj.x - visX) * alpha
                visY += (proj.y - visY) * alpha
            }

            if style == .empBolt {
                rootNode.position = SCNVector3(CGFloat(0.0), CGFloat(0.0), CGFloat(0.0))
                rootNode.eulerAngles = SCNVector3(CGFloat(0.0), CGFloat(0.0), CGFloat(0.0))
                let sG = GameConstants.getTerrainHeight(wx: originX, wy: originY)
                let eG = GameConstants.getTerrainHeight(wx: proj.targetX, wy: proj.targetY)
                let sPos = GameConstants.worldToScene(wx: originX, wy: originY, elevation: sG + 1.55)
                let ePos = GameConstants.worldToScene(wx: proj.targetX, wy: proj.targetY, elevation: eG + 0.92)
                let startV = SIMD3<Float>(Float(sPos.x), Float(sPos.y), Float(sPos.z))
                let endV = SIMD3<Float>(Float(ePos.x), Float(ePos.y), Float(ePos.z))
                endCapA?.position = sPos
                endCapB?.position = ePos

                let count = arcSegments.count
                var prev = startV
                let chord = endV - startV
                var perpA = simd_cross(chord, SIMD3<Float>(0, 1, 0))
                if simd_length(perpA) < 0.01 { perpA = SIMD3<Float>(1, 0, 0) }
                perpA = simd_normalize(perpA)
                let perpB = simd_normalize(simd_cross(perpA, chord + SIMD3<Float>(0.001, 0.001, 0.001)))

                let tickSeed = floor(timeSec * 42.0)
                for i in 0..<count {
                    let nextV: SIMD3<Float>
                    if i == count - 1 {
                        nextV = endV
                    } else {
                        let frac = Float(i + 1) / Float(count)
                        let env = sin(frac * Float.pi)
                        let jA = Float(sin(tickSeed * 7.3 + Double(i) * 2.9 + originX)) * 0.34 * env
                        let jB = Float(cos(tickSeed * 11.1 + Double(i) * 3.7 + proj.targetY)) * 0.28 * env
                        nextV = startV + chord * frac + perpA * jA + perpB * jB
                    }
                    orientCylinderSegment(arcSegments[i], from: prev, to: nextV)
                    prev = nextV
                }
                return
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
            let pos = GameConstants.worldToScene(wx: visX, wy: visY, elevation: arc)
            rootNode.position = pos

            if proj.style == .arrow {
                let dx = proj.targetX - originX
                let dz = proj.targetY - originY
                let totalHoriz = max(0.8, hypot(dx, dz))
                let dArc = cos(proj.progress * Double.pi) * Double.pi * 0.8
                let pitch = -atan2(dArc, totalHoriz)
                let yaw = atan2(dx, dz)
                rootNode.eulerAngles = SCNVector3(CGFloat(pitch), CGFloat(yaw), CGFloat(0.0))

                trailTimer += dt
                if trailTimer >= 0.028 {
                    trailTimer = 0.0
                    let sparkHex: UInt32 = isMine ? 0x93C5FD : 0xFCA5A5
                    particleSystem.spawnBurst(
                        origin: pos,
                        count: 1,
                        hex: sparkHex,
                        size: 0.09,
                        speed: 0.85,
                        life: 0.18,
                        gravity: 0.6
                    )
                }
            } else if proj.style == .empPulse {
                rootNode.eulerAngles = SCNVector3(CGFloat(0.0), CGFloat(0.0), CGFloat(0.0))
                if let rig = empRig {
                    rig.root.eulerAngles.x = CGFloat(timeSec * 3.8)
                    rig.root.eulerAngles.y = CGFloat(timeSec * 5.1)
                    if let ringA = rig.ringA {
                        ringA.eulerAngles.y = CGFloat(timeSec * 5.5)
                        ringA.eulerAngles.z = CGFloat(timeSec * 2.8)
                    }
                    if let ringB = rig.ringB {
                        ringB.eulerAngles.x = CGFloat(-timeSec * 4.6)
                        ringB.eulerAngles.y = CGFloat(-timeSec * 3.4)
                    }
                } else if let s = spinNode {
                    s.eulerAngles.x = CGFloat(timeSec * 4.5)
                    s.eulerAngles.y = CGFloat(timeSec * 6.0)
                }

                // Animate 6 radial 3D lightning bolts flickering around the EMP orb
                let boltSeed = floor(timeSec * 34.0)
                for (bi, bolt) in radialBoltSegments.enumerated() {
                    let ang = bolt.baseAngle + timeSec * 4.8 + sin(boltSeed + Double(bi)) * 0.25
                    let tipR: Float = Float(0.82 + 0.26 * abs(sin(boltSeed * 2.1 + Double(bi) * 1.7)))
                    let midR: Float = tipR * 0.52
                    let midJitterA = Float(sin(boltSeed * 5.3 + Double(bi) * 3.1)) * 0.18
                    let midJitterY = Float(cos(boltSeed * 4.7 + Double(bi) * 2.3)) * 0.16
                    let midPt = SIMD3<Float>(
                        Float(cos(ang)) * midR + midJitterA,
                        Float(sin(bolt.tilt)) * midR + midJitterY,
                        Float(sin(ang)) * midR - midJitterA
                    )
                    let endPt = SIMD3<Float>(
                        Float(cos(ang)) * tipR,
                        Float(sin(bolt.tilt)) * tipR,
                        Float(sin(ang)) * tipR
                    )
                    orientCylinderSegment(bolt.segA, from: .zero, to: midPt)
                    orientCylinderSegment(bolt.segB, from: midPt, to: endPt)
                }
            } else if proj.style == .towerShot {
                rootNode.eulerAngles = SCNVector3(CGFloat(0.0), CGFloat(0.0), CGFloat(0.0))
                spinNode?.eulerAngles.x = CGFloat(timeSec * 7.5)
                spinNode?.eulerAngles.y = CGFloat(timeSec * 9.0)
                trailTimer += dt
                if trailTimer >= 0.045 {
                    trailTimer = 0.0
                    particleSystem.spawnBurst(
                        origin: pos,
                        count: 1,
                        hex: CampusPalette.gold,
                        size: 0.11,
                        speed: 0.7,
                        life: 0.16,
                        gravity: 0.4
                    )
                }
            } else {
                // soccer ball
                rootNode.eulerAngles = SCNVector3(CGFloat(timeSec * 8.0), CGFloat(timeSec * 6.0), CGFloat(0.0))
            }
        }
    }

    // Dynamic entity rigs
    private var towerRigs: [String: TowerRig] = [:]
    private var unitRigs: [String: UnitRig] = [:]
    private var trapRigs: [String: TrapRig] = [:]
    private var battleProjectiles: [String: BattleProjectileVisual] = [:]
    private var dyingVisuals: [DyingVisual] = []
    private var transientVfx: [TransientVfxVisual] = []
    private var ruinSmokeTimers: [String: Double] = [:]
    private var seenVfxIds: Set<String> = []
    private var seenVfxOrder: [String] = []

    // 3D Crimson Spawn-Restriction Overlay (cr_ref_battle_hud.png) + 1x1 Snap Grid + EMP Target Highlights & Preview
    private let maskGroup = SCNNode()
    private let maskBackNode: SCNNode
    private let maskLeftPocketRedNode: SCNNode
    private let maskRightPocketRedNode: SCNNode
    private let borderBackNode: SCNNode
    private let borderBackLeftNode: SCNNode
    private let borderBackRightNode: SCNNode
    private let borderPocketLeftOuterNode: SCNNode
    private let borderPocketRightOuterNode: SCNNode
    private let borderFrontLeftNode: SCNNode
    private let borderFrontRightNode: SCNNode
    private let borderCenterStepNode: SCNNode
    private let deployGridNode: SCNNode
    private let empHighlightMat: SCNMaterial
    private let empTargetRingPool: [SCNNode]

    private let previewGroup = SCNNode()
    private let previewTileNode: SCNNode
    private let previewTileMat: SCNMaterial
    private let previewRingNode: SCNNode
    private let previewRingMat: SCNMaterial
    private let previewDotNode: SCNNode
    private let previewDotMat: SCNMaterial
    private let previewPinNode: SCNNode
    private let previewPinMat: SCNMaterial
    private let previewHoloRoot = SCNNode()
    private var holoPreviewCache: [String: HoloPreviewEntry] = [:]
    private var activeHoloKey: String?
    private var activeHoloOk: Bool?
    private var previewEmpDomeNode: SCNNode?
    private var previewEmpDomeMat: SCNMaterial?
    private var previewEmpEquatorMat: SCNMaterial?

    private var mySide: Side = 0
    private var lobbyShowcase: Bool = false
    private var hasAppliedShowcaseState: Bool = false
    private var previewOrbit: Bool = false
    private var orbitYaw: Double = 0.42
    private var orbitPitch: Double = 0.58
    private var orbitDist: Double = 32.0
    private var orbitTarget = SCNVector3(CGFloat(0.0), CGFloat(0.8), CGFloat(1.5))
    private var isOrbitDragging: Bool = false
    private var lastOrbitDragPoint: NSPoint = .zero

    private var shakeTimer: Double = 0.0
    private var shakeDuration: Double = 0.25
    private var shakeIntensity: Double = 0.0
    private var matchSwoopTimer: Double = 0.0
    private let matchSwoopDuration: Double = 0.90
    private var localCallouts: [LocalCallout] = []
    private var activeDeployFloats: [ActiveDeployFloat] = []
    private var recentCollapsedTowers: [(wx: Double, wy: Double, ttl: Double)] = []
    private var trackingAreaRef: NSTrackingArea?

    init(frame: NSRect, assets: AssetRepository) {
        let materialBank = MaterialBank()
        self.materials = materialBank
        self.glbLibrary = GLBModelLibrary(assets: assets)

        // Build Clash Royale Crimson Spawn-Restriction Overlay + Bright Red Outline (cr_ref_battle_hud.png)
        let maskRedMat = materialBank.unlit(hex: 0xE12436, opacity: 0.28)
        let borderRedMat = materialBank.unlit(hex: 0xFF3B4E, opacity: 0.90)

        func makeFlatStrip(w: CGFloat, h: CGFloat, mat: SCNMaterial) -> SCNNode {
            let p = SCNPlane(width: w, height: h)
            p.materials = [mat]
            let n = SCNNode(geometry: p)
            n.eulerAngles.x = -.pi / 2.0
            n.castsShadow = false
            return n
        }

        // 3 seamless crimson fill panels (back always forbidden; left/right bridge pockets dynamically carved out when enemy princess tower falls)
        self.maskBackNode = makeFlatStrip(w: 17.2, h: 8.5, mat: maskRedMat)
        self.maskLeftPocketRedNode = makeFlatStrip(w: 8.6, h: 8.0, mat: maskRedMat)
        self.maskRightPocketRedNode = makeFlatStrip(w: 8.6, h: 8.0, mat: maskRedMat)

        // 8 bright crimson border contour strips wrapping the exact still-forbidden L-shape / rectangle
        let bThick: CGFloat = 0.24
        self.borderBackNode = makeFlatStrip(w: 17.2 + bThick, h: bThick, mat: borderRedMat)
        self.borderBackLeftNode = makeFlatStrip(w: bThick, h: 8.5, mat: borderRedMat)
        self.borderBackRightNode = makeFlatStrip(w: bThick, h: 8.5, mat: borderRedMat)
        self.borderPocketLeftOuterNode = makeFlatStrip(w: bThick, h: 8.0, mat: borderRedMat)
        self.borderPocketRightOuterNode = makeFlatStrip(w: bThick, h: 8.0, mat: borderRedMat)
        self.borderFrontLeftNode = makeFlatStrip(w: 8.6 + bThick, h: bThick, mat: borderRedMat)
        self.borderFrontRightNode = makeFlatStrip(w: 8.6 + bThick, h: bThick, mat: borderRedMat)
        self.borderCenterStepNode = makeFlatStrip(w: bThick, h: 8.0, mat: borderRedMat)

        // 1x1 Checkerboard Snap Grid shown while selecting/dragging a card
        let gridMat = materialBank.unlit(hex: 0xFFFFFF, opacity: 0.22)
        let gridGeom = ProceduralGeometry.makeDeployGridGeometry(material: gridMat)
        let gridNode = SCNNode(geometry: gridGeom)
        gridNode.position = SCNVector3(CGFloat(0.0), CGFloat(0.088), CGFloat(0.0))
        gridNode.castsShadow = false
        gridNode.isHidden = true
        self.deployGridNode = gridNode

        // Reusable pool of pulsing red rings for EMP Pulse spell target highlighting
        let empMat = SCNMaterial()
        empMat.lightingModel = .constant
        empMat.diffuse.contents = NSColor(hex: 0xFF3B30, alpha: 0.88)
        empMat.isDoubleSided = true
        empMat.writesToDepthBuffer = false
        self.empHighlightMat = empMat
        let empRingGeom = ProceduralGeometry.makeFlatRing(innerRadius: 0.78, outerRadius: 1.0, segments: 28, material: empMat)
        var empPool: [SCNNode] = []
        empPool.reserveCapacity(24)
        for _ in 0..<24 {
            let n = SCNNode(geometry: empRingGeom)
            n.castsShadow = false
            n.isHidden = true
            empPool.append(n)
        }
        self.empTargetRingPool = empPool

        // Deploy preview nodes with dedicated mutable materials (never touches shared MaterialBank)
        let tileMat = SCNMaterial()
        tileMat.lightingModel = .constant
        tileMat.diffuse.contents = NSColor(hex: 0x5AC8FA, alpha: 0.3)
        tileMat.isDoubleSided = true
        tileMat.writesToDepthBuffer = false
        self.previewTileMat = tileMat
        let tilePlane = SCNPlane(width: 1.0, height: 1.0)
        tilePlane.materials = [tileMat]
        let tileNode = SCNNode(geometry: tilePlane)
        tileNode.eulerAngles.x = -.pi / 2.0
        tileNode.castsShadow = false
        self.previewTileNode = tileNode

        let ringMat = SCNMaterial()
        ringMat.lightingModel = .constant
        ringMat.diffuse.contents = NSColor(hex: 0x5AC8FA, alpha: 0.85)
        ringMat.isDoubleSided = true
        ringMat.writesToDepthBuffer = false
        self.previewRingMat = ringMat
        let ringGeom = ProceduralGeometry.makeFlatRing(innerRadius: 0.92, outerRadius: 1.0, segments: 44, material: ringMat)
        let ringNode = SCNNode(geometry: ringGeom)
        ringNode.castsShadow = false
        self.previewRingNode = ringNode

        let dotMat = SCNMaterial()
        dotMat.lightingModel = .constant
        dotMat.diffuse.contents = NSColor.white
        dotMat.isDoubleSided = true
        dotMat.writesToDepthBuffer = false
        self.previewDotMat = dotMat
        let dotGeom = ProceduralGeometry.makeFlatDisc(radius: 0.32, segments: 24, material: dotMat)
        let dotNode = SCNNode(geometry: dotGeom)
        dotNode.castsShadow = false
        self.previewDotNode = dotNode

        let pinMat = SCNMaterial()
        pinMat.lightingModel = .physicallyBased
        pinMat.diffuse.contents = NSColor.white
        pinMat.emission.contents = NSColor(hex: 0x5AC8FA)
        pinMat.emission.intensity = 0.6
        self.previewPinMat = pinMat
        let pinBox = SCNBox(width: 0.28, height: 0.28, length: 0.28, chamferRadius: 0.03)
        pinBox.materials = [pinMat]
        let pinNode = SCNNode(geometry: pinBox)
        pinNode.castsShadow = false
        self.previewPinNode = pinNode

        super.init(frame: frame, options: nil)
        setupScene()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    private func setupScene() {
        self.scene = arenaScene
        self.antialiasingMode = .multisampling4X
        self.preferredFramesPerSecond = 60
        self.isPlaying = true
        self.allowsCameraControl = false
        self.autoenablesDefaultLighting = false
        self.backgroundColor = NSColor(hex: 0x8EC5E8)

        cameraObj.projectionDirection = .vertical
        cameraObj.fieldOfView = 33.0
        cameraObj.zNear = 0.5
        cameraObj.zFar = 280.0
        cameraNode.camera = cameraObj
        arenaScene.rootNode.addChildNode(cameraNode)
        self.pointOfView = cameraNode

        sunLight = CampusEnvironment.setupLighting(in: arenaScene)
        campusEnv = CampusEnvironment.build(materials: materials)
        arenaScene.rootNode.addChildNode(campusEnv.rootNode)

        particleSystem = ParticleAndWaveSystem(parentNode: arenaScene.rootNode, materials: materials)

        for node in [
            maskBackNode,
            maskLeftPocketRedNode,
            maskRightPocketRedNode,
            borderBackNode,
            borderBackLeftNode,
            borderBackRightNode,
            borderPocketLeftOuterNode,
            borderPocketRightOuterNode,
            borderFrontLeftNode,
            borderFrontRightNode,
            borderCenterStepNode
        ] {
            maskGroup.addChildNode(node)
        }
        maskGroup.isHidden = true
        arenaScene.rootNode.addChildNode(maskGroup)
        arenaScene.rootNode.addChildNode(deployGridNode)
        for ring in empTargetRingPool {
            arenaScene.rootNode.addChildNode(ring)
        }

        previewGroup.addChildNode(previewTileNode)
        previewGroup.addChildNode(previewRingNode)
        previewGroup.addChildNode(previewDotNode)
        previewGroup.addChildNode(previewPinNode)
        previewHoloRoot.castsShadow = false
        previewGroup.addChildNode(previewHoloRoot)
        previewGroup.isHidden = true
        arenaScene.rootNode.addChildNode(previewGroup)

        // Defer 14-GLB model loading to async Splash warm-up so the window opens immediately
        applyGraphicsSettings(graphicsSettings)
        updateCamera(dt: 0.0, timeSec: 0.0)
    }

    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        applyRenderScale()
    }

    override func viewDidChangeBackingProperties() {
        super.viewDidChangeBackingProperties()
        applyRenderScale()
    }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let existing = trackingAreaRef {
            removeTrackingArea(existing)
        }
        let area = NSTrackingArea(
            rect: bounds,
            options: [.mouseMoved, .mouseEnteredAndExited, .activeInKeyWindow, .inVisibleRect],
            owner: self,
            userInfo: nil
        )
        addTrackingArea(area)
        trackingAreaRef = area
    }

    // MARK: - Public Controls

    func applyGraphicsSettings(_ settings: GraphicsQualitySettings) {
        graphicsSettings = settings
        if let sun = sunLight {
            switch settings.shadowQuality {
            case .high:
                sun.castsShadow = true
                sun.shadowMapSize = CGSize(width: 2048, height: 2048)
                sun.shadowSampleCount = 8
                sun.shadowRadius = 2.1
            case .medium:
                sun.castsShadow = true
                sun.shadowMapSize = CGSize(width: 1024, height: 1024)
                sun.shadowSampleCount = 4
                sun.shadowRadius = 1.8
            case .off:
                sun.castsShadow = false
            }
        }
        self.antialiasingMode = settings.antialias ? .multisampling4X : .none
        particleSystem?.setMaxParticles(settings.particleDensity.maxParticles)
        applyRenderScale()
    }

    private func applyRenderScale() {
        wantsLayer = true
        let backing = window?.backingScaleFactor ?? NSScreen.main?.backingScaleFactor ?? 2.0
        let targetScale = max(1.0, min(backing, CGFloat(graphicsSettings.renderScale)))
        layer?.contentsScale = targetScale
    }

    func setMySide(_ side: Side) {
        self.mySide = side
        updateCamera(dt: 0.0, timeSec: ProcessInfo.processInfo.systemUptime)
    }

    func setLobbyShowcase(_ enabled: Bool) {
        if hasAppliedShowcaseState && lobbyShowcase == enabled {
            return
        }
        hasAppliedShowcaseState = true
        lobbyShowcase = enabled
        campusEnv.setShowcaseMode(enabled)
        CampusEnvironment.applyAtmosphere(in: arenaScene, showcase: enabled)
        if enabled {
            backgroundColor = NSColor(hex: 0x0D3478)
            cameraObj.fieldOfView = 32.0
            maskGroup.isHidden = true
            deployGridNode.isHidden = true
            previewGroup.isHidden = true
            for ring in empTargetRingPool { ring.isHidden = true }
        } else {
            backgroundColor = NSColor(hex: 0x8EC5E8)
            cameraObj.fieldOfView = 33.0
            cleanupShowcasePatrolUnits()
        }
        updateCamera(dt: 0.0, timeSec: ProcessInfo.processInfo.systemUptime)
    }

    private func cleanupShowcasePatrolUnits() {
        for (id, rig) in unitRigs where id.hasPrefix("showcase_patrol_") {
            rig.rootNode.removeFromParentNode()
            unitRigs.removeValue(forKey: id)
        }
    }

    private func makeShowcasePatrolUnits(timeSec: Double) -> [UnitSnapshot] {
        let dogPhase = timeSec * 0.42
        let dogX = 9.0 + 5.0 * cos(dogPhase)
        let dogY = 16.0 + 4.6 * sin(dogPhase)
        let dogDx = -5.0 * sin(dogPhase) * 0.42
        let dogDy = 4.6 * cos(dogPhase) * 0.42
        let dog = UnitSnapshot(
            id: "showcase_patrol_dog",
            owner: 0,
            kind: .wildDog,
            name: "野狗",
            layer: .ground,
            x: dogX,
            y: dogY,
            hp: 210,
            maxHp: 210,
            radius: 0.45,
            facing: atan2(dogDy, dogDx),
            charging: false,
            chargeProgress: 0,
            attackAnim: 0,
            bitePhase: timeSec * 4.0,
            dancePhase: 0,
            slowTimer: 0,
            stunTimer: 0,
            deployTimer: 0,
            maxDeployTime: 0.5,
            summonTimer: 0,
            tags: ["ground"],
            detectRadius: nil
        )

        let drPhase = timeSec * 0.55
        let drX = 9.0 + 5.4 * sin(drPhase)
        let drY = 16.0 + 3.4 * sin(drPhase * 2.0)
        let drDx = 5.4 * cos(drPhase) * 0.55
        let drDy = 3.4 * cos(drPhase * 2.0) * 1.1
        let drone = UnitSnapshot(
            id: "showcase_patrol_drone",
            owner: 0,
            kind: .clubDrone,
            name: "社团无人机",
            layer: .air,
            x: drX,
            y: drY,
            hp: 360,
            maxHp: 360,
            radius: 0.52,
            facing: atan2(drDy, drDx),
            charging: false,
            chargeProgress: 0,
            attackAnim: 0,
            bitePhase: 0,
            dancePhase: 0,
            slowTimer: 0,
            stunTimer: 0,
            deployTimer: 0,
            maxDeployTime: 0.5,
            summonTimer: 0,
            tags: ["air"],
            detectRadius: nil
        )
        return [dog, drone]
    }

    func setPreviewOrbit(_ enabled: Bool) {
        self.previewOrbit = enabled
        if enabled {
            orbitYaw = 0.42
            orbitPitch = 0.58
            orbitDist = 32.0
            orbitTarget = SCNVector3(CGFloat(0.0), CGFloat(0.8), CGFloat(1.5))
        }
        updateCamera(dt: 0.0, timeSec: ProcessInfo.processInfo.systemUptime)
    }

    func resetMatchState() {
        SCNTransaction.begin()
        SCNTransaction.animationDuration = 0
        for rig in towerRigs.values { rig.rootNode.removeFromParentNode() }
        for rig in unitRigs.values { rig.rootNode.removeFromParentNode() }
        for rig in trapRigs.values { rig.rootNode.removeFromParentNode() }
        for proj in battleProjectiles.values { proj.rootNode.removeFromParentNode() }
        for dying in dyingVisuals { dying.node.removeFromParentNode() }
        for tv in transientVfx { tv.node.removeFromParentNode() }
        towerRigs.removeAll()
        unitRigs.removeAll()
        trapRigs.removeAll()
        battleProjectiles.removeAll()
        dyingVisuals.removeAll()
        transientVfx.removeAll()
        ruinSmokeTimers.removeAll()
        seenVfxIds.removeAll()
        seenVfxOrder.removeAll()
        particleSystem.reset()
        maskGroup.isHidden = true
        deployGridNode.isHidden = true
        previewGroup.isHidden = true
        previewHoloRoot.isHidden = true
        for ring in empTargetRingPool { ring.isHidden = true }
        shakeTimer = 0
        shakeDuration = 0.25
        shakeIntensity = 0
        matchSwoopTimer = 0
        localCallouts.removeAll()
        activeDeployFloats.removeAll()
        recentCollapsedTowers.removeAll()
        SCNTransaction.commit()
    }

    /// Triggers a borderless Clash Royale deploy float ("Card Name / -N") above the landing spot with 0.22s dedupe
    func triggerDeployFloat(
        wx: Double,
        wy: Double,
        cardName: String,
        cost: Int,
        elevation: Double = 1.65,
        screenOffsetY: CGFloat = 52.0
    ) {
        let isDup = activeDeployFloats.contains { existing in
            existing.age < 0.22
                && existing.cardName == cardName
                && existing.cost == cost
                && hypot(existing.wx - wx, existing.wy - wy) < 2.4
        }
        guard !isDup else { return }
        activeDeployFloats.append(
            ActiveDeployFloat(
                wx: wx,
                wy: wy,
                elevation: elevation,
                screenOffsetY: screenOffsetY,
                cardName: cardName,
                cost: cost
            )
        )
    }

    private func deployFloatElevation(for cardId: CardId, groundY: Double) -> Double {
        switch cardId {
        case .clubDrone: return 2.85
        case .discoZombie: return groundY + 2.30
        case .campusTesla: return groundY + 2.40
        case .buyiKennel: return groundY + 2.20
        case .peJuggernaut: return groundY + 1.95
        case .wildDog: return groundY + 1.35
        default: return groundY + 1.80
        }
    }

    /// Triggers the 0.9s Clash Royale match-start elevated overview swoop into portrait play camera
    func triggerMatchStartSwoop() {
        matchSwoopTimer = matchSwoopDuration
        updateCamera(dt: 0.0)
    }

    /// Instant (<16ms) client-side optimistic deploy confirmation ring on card cast
    func addOptimisticDeployRing(wx: Double, wy: Double, radius: Double, isMine: Bool) {
        SCNTransaction.begin()
        SCNTransaction.animationDuration = 0
        let hex: UInt32 = isMine ? 0x5AC8FA : 0xFF6961
        particleSystem.spawnShockwave(
            wx: wx,
            wy: wy,
            startRadius: 0.18,
            endRadius: max(0.85, radius),
            hex: hex,
            duration: 0.25
        )
        let groundY = GameConstants.getTerrainHeight(wx: wx, wy: wy)
        let pos = GameConstants.worldToScene(wx: wx, wy: wy, elevation: groundY + 0.22)
        particleSystem.spawnBurst(
            origin: pos,
            count: 5,
            hex: hex,
            size: 0.14,
            speed: 2.2,
            life: 0.24,
            gravity: 2.0
        )
        SCNTransaction.commit()
    }

    /// Projects a tower's crown point into top-left-origin overlay coordinates
    func getTowerScreenPos(towerId: String) -> CGPoint? {
        guard let rig = towerRigs[towerId] else { return nil }
        let elev = CGFloat((rig.role == .king ? 3.2 : 3.0) * GameConstants.towerVisualScale)
        let worldPos = SCNVector3(
            rig.rootNode.position.x,
            rig.rootNode.position.y + elev,
            rig.rootNode.position.z
        )
        let projected = projectPoint(worldPos)
        guard projected.z >= 0.0 && projected.z <= 1.0 else { return nil }
        return CGPoint(x: projected.x, y: bounds.height - projected.y)
    }

    func triggerShake(intensity: Double, duration: Double = 0.25) {
        if intensity >= shakeIntensity {
            shakeIntensity = intensity
            shakeDuration = max(0.05, duration)
        } else {
            shakeDuration = max(shakeDuration, duration)
        }
        shakeTimer = max(shakeTimer, duration)
    }

    /// Exact ray-ground plane intersection (`y = 0.042`) from SCNView coordinates (bottom-left origin)
    func screenToWorld(viewPoint: NSPoint) -> (wx: Double, wy: Double) {
        let nearPt = unprojectPoint(SCNVector3(viewPoint.x, viewPoint.y, CGFloat(0.0)))
        let farPt = unprojectPoint(SCNVector3(viewPoint.x, viewPoint.y, CGFloat(1.0)))

        let dx = Double(farPt.x - nearPt.x)
        let dy = Double(farPt.y - nearPt.y)
        let dz = Double(farPt.z - nearPt.z)
        let planeY = 0.042

        if abs(dy) > 1e-6 {
            let t = (planeY - Double(nearPt.y)) / dy
            if t > 0 {
                let hitX = Double(nearPt.x) + dx * t
                let hitZ = Double(nearPt.z) + dz * t
                let wx = max(0.7, min(GameConstants.arenaWidth - 0.7, hitX + 9.0))
                let wy = max(1.0, min(GameConstants.arenaHeight - 1.0, hitZ + 16.0))
                return (wx, wy)
            }
        }
        return (9.0, mySide == 0 ? 22.0 : 10.0)
    }

    /// Projects a 3D world point into top-left-origin ArenaHUDOverlayView coordinates
    func worldToOverlayPoint(wx: Double, wy: Double, elevation: Double) -> CGPoint? {
        let scenePt = GameConstants.worldToScene(wx: wx, wy: wy, elevation: elevation)
        let projected = projectPoint(scenePt)
        // Filter points behind camera or outside clip depth
        guard projected.z >= 0.0 && projected.z <= 1.0 else { return nil }
        return CGPoint(x: projected.x, y: bounds.height - projected.y)
    }

    // MARK: - Per-Frame Update (called on @MainActor at 60Hz)

    func stepFrame(
        snapshot: GameStateSnapshot?,
        selectedCard: CardId?,
        preview: DeployPreview?,
        dt: Double,
        timeSec: Double
    ) -> ArenaOverlayFrameData {
        var destroyedEvents: [(id: String, owner: Side, role: TowerRole, screenPt: CGPoint?)] = []
        var wokeEvents: [(id: String, owner: Side)] = []

        SCNTransaction.begin()
        SCNTransaction.animationDuration = 0

        campusEnv.update(timeSec: timeSec)

        if let snap = snapshot {
            mySide = snap.mySide
            let towerEvents = syncTowers(snap: snap, dt: dt, timeSec: timeSec)
            destroyedEvents = towerEvents.destroyed
            wokeEvents = towerEvents.woke
            let showcaseUnits = (lobbyShowcase && snap.units.isEmpty) ? makeShowcasePatrolUnits(timeSec: timeSec) : []
            syncUnits(snap: snap, extraUnits: showcaseUnits, dt: dt, timeSec: timeSec)
            syncTraps(snap: snap)
            syncProjectiles(snap: snap, dt: dt, timeSec: timeSec)
            processVfx(snap: snap)
            if lobbyShowcase {
                maskGroup.isHidden = true
                deployGridNode.isHidden = true
                previewGroup.isHidden = true
                for ring in empTargetRingPool { ring.isHidden = true }
            } else {
                updateDeployMask(snap: snap, selectedCard: selectedCard)
                deployGridNode.isHidden = (selectedCard == nil && preview == nil)
                updateDeployPreview(snap: snap, preview: preview, timeSec: timeSec)
            }
        } else {
            maskGroup.isHidden = true
            deployGridNode.isHidden = true
            previewGroup.isHidden = true
            for ring in empTargetRingPool { ring.isHidden = true }
        }

        if !localCallouts.isEmpty {
            for idx in localCallouts.indices {
                localCallouts[idx].age += dt
            }
            localCallouts.removeAll { $0.age >= $0.duration }
        }
        if !activeDeployFloats.isEmpty {
            for idx in activeDeployFloats.indices {
                activeDeployFloats[idx].age += dt
            }
            activeDeployFloats.removeAll { $0.age >= $0.duration }
        }
        if !recentCollapsedTowers.isEmpty {
            for idx in recentCollapsedTowers.indices {
                recentCollapsedTowers[idx].ttl -= dt
            }
            recentCollapsedTowers.removeAll { $0.ttl <= 0 }
        }

        updateDyingVisuals(dt: dt)
        updateTransientVfx(dt: dt, timeSec: timeSec)
        particleSystem.update(dt: dt)
        updateCamera(dt: dt, timeSec: timeSec)

        SCNTransaction.commit()

        for evt in wokeEvents {
            onKingTowerWokeUp?(evt.id, evt.owner)
        }
        for evt in destroyedEvents {
            onTowerDestroyed?(evt.id, evt.owner, evt.role, evt.screenPt)
        }

        return lobbyShowcase ? ArenaOverlayFrameData() : buildOverlayFrameData(snap: snapshot, preview: preview, timeSec: timeSec)
    }

    // MARK: - Camera & Entity Synchronization

    private func updateCamera(dt: Double, timeSec: Double = ProcessInfo.processInfo.systemUptime) {
        let w = max(1.0, Double(bounds.width))
        let h = max(1.0, Double(bounds.height))
        let aspect = (w < 10.0 || h < 10.0) ? (500.0 / 880.0) : (w / h)

        if previewOrbit {
            let horiz = cos(orbitPitch) * orbitDist
            let y = sin(orbitPitch) * orbitDist
            let x = Double(orbitTarget.x) + sin(orbitYaw) * horiz
            let z = Double(orbitTarget.z) + cos(orbitYaw) * horiz
            cameraNode.position = SCNVector3(CGFloat(x), CGFloat(y), CGFloat(z))
            cameraNode.look(at: orbitTarget)
        } else if lobbyShowcase {
            let tanHalf = tan((32.0 * 0.5) * Double.pi / 180.0)
            let distW = 22.0 / (0.90 * tanHalf * max(0.38, aspect))
            let distH = 14.2 / (0.39 * tanHalf)
            let dist = max(distW, distH)
            let yaw = 0.48 + sin(timeSec * 0.32) * 0.14
            let pitch = 0.56
            let targetY = -0.116 * dist
            let horiz = cos(pitch) * dist
            let camY = targetY + sin(pitch) * dist
            let camX = sin(yaw) * horiz
            let camZ = cos(yaw) * horiz
            cameraNode.position = SCNVector3(CGFloat(camX), CGFloat(camY), CGFloat(camZ))
            cameraNode.look(at: SCNVector3(CGFloat(0.0), CGFloat(targetY), CGFloat(0.0)))
        } else {
            let sign: Double = (mySide == 0) ? 1.0 : -1.0
            // 33-deg Clash Royale 3D perspective framing (verified at 500x880, 420x700 & desktop resizes):
            // Reveals full 3D tower elevation & campus panorama while keeping both King Towers + HP bars unclipped.
            let aspectFactor: Double = max(1.16, 0.70 / max(0.32, aspect))
            let baseY = 37.8 * aspectFactor
            let baseZ = 32.2 * sign * aspectFactor
            let baseLookZ = 1.55 * sign

            var camY = baseY
            var camZ = baseZ
            var lookZ = baseLookZ
            if matchSwoopTimer > 0 {
                matchSwoopTimer = max(0.0, matchSwoopTimer - dt)
                let p = 1.0 - (matchSwoopTimer / max(0.05, matchSwoopDuration))
                let inv = max(0.0, 1.0 - p)
                let easeRem = inv * inv * inv
                camY = baseY + 10.5 * easeRem
                camZ = baseZ * (1.0 - 0.14 * easeRem)
                lookZ = baseLookZ * (1.0 - 0.65 * easeRem)
            }

            cameraNode.position = SCNVector3(
                CGFloat(0.0),
                CGFloat(camY),
                CGFloat(camZ)
            )
            cameraNode.look(at: SCNVector3(CGFloat(0.0), CGFloat(0.0), CGFloat(lookZ)))
        }

        if shakeTimer > 0 {
            shakeTimer = max(0.0, shakeTimer - dt)
            let decay = shakeTimer / max(0.05, shakeDuration)
            let mag = shakeIntensity * 0.08 * decay
            cameraNode.position.x += CGFloat(Double.random(in: -0.5...0.5) * mag)
            cameraNode.position.y += CGFloat(Double.random(in: -0.5...0.5) * mag)
            if shakeTimer == 0 {
                shakeIntensity = 0
                shakeDuration = 0.25
            }
        }
    }

    private func syncTowers(
        snap: GameStateSnapshot,
        dt: Double,
        timeSec: Double
    ) -> (destroyed: [(id: String, owner: Side, role: TowerRole, screenPt: CGPoint?)], woke: [(id: String, owner: Side)]) {
        var activeIds = Set<String>()
        var destroyedEvents: [(id: String, owner: Side, role: TowerRole, screenPt: CGPoint?)] = []
        var wokeEvents: [(id: String, owner: Side)] = []
        for t in snap.towers {
            activeIds.insert(t.id)
            let rig: TowerRig
            if let existing = towerRigs[t.id] {
                rig = existing
            } else {
                rig = TowerRig(
                    tower: t,
                    isMine: t.owner == snap.mySide,
                    glbLibrary: glbLibrary,
                    materials: materials
                )
                towerRigs[t.id] = rig
                arenaScene.rootNode.addChildNode(rig.rootNode)
            }
            let res = rig.update(tower: t, dt: dt, timeSec: timeSec) { [weak self] smokePos in
                self?.particleSystem.spawnBurst(
                    origin: smokePos,
                    count: 1,
                    hex: CampusPalette.slate,
                    size: 0.34,
                    speed: 1.2,
                    life: 0.8,
                    gravity: -0.5
                )
            }
            if res.justWokeUp {
                let wakeOrigin = GameConstants.worldToScene(
                    wx: t.x,
                    wy: t.y,
                    elevation: 2.3 * GameConstants.towerVisualScale
                )
                triggerShake(intensity: 3.4, duration: 0.24)
                particleSystem.spawnBurst(origin: wakeOrigin, count: 14, hex: CampusPalette.gold, size: 0.22, speed: 4.0, life: 0.65, gravity: 2.2)
                particleSystem.spawnShockwave(wx: t.x, wy: t.y, startRadius: 0.4, endRadius: 3.1, hex: CampusPalette.gold, duration: 0.48)
                let hasServerWakeCallout = snap.vfx.contains { v in
                    v.kind == .callout && (v.text?.contains("苏醒") ?? false) && hypot(v.x - t.x, v.y - t.y) < 3.5
                }
                if !hasServerWakeCallout {
                    localCallouts.append(LocalCallout(wx: t.x, wy: t.y, text: "国王塔苏醒!", colorHex: 0xFACC15, duration: 1.55))
                }
                wokeEvents.append((id: t.id, owner: t.owner))
            }
            if res.justDestroyed {
                recentCollapsedTowers.append((wx: t.x, wy: t.y, ttl: 0.60))
                let isKing = (t.role == .king)
                let burstOrigin = GameConstants.worldToScene(
                    wx: t.x,
                    wy: t.y,
                    elevation: 1.5 * GameConstants.towerVisualScale
                )
                if isKing {
                    triggerShake(intensity: 11.2, duration: 0.54)
                    particleSystem.spawnBurst(origin: burstOrigin, count: 18, hex: 0xF97316, size: 0.34, speed: 5.8, life: 0.88, gravity: 3.2)
                    particleSystem.spawnBurst(origin: burstOrigin, count: 14, hex: CampusPalette.gold, size: 0.28, speed: 5.2, life: 0.82, gravity: 2.6)
                    particleSystem.spawnBurst(origin: burstOrigin, count: 12, hex: CampusPalette.stoneWall, size: 0.38, speed: 4.6, life: 0.92)
                    particleSystem.spawnShockwave(wx: t.x, wy: t.y, startRadius: 0.35, endRadius: 3.6, hex: 0xF97316, duration: 0.46)
                    particleSystem.spawnShockwave(wx: t.x, wy: t.y, startRadius: 0.25, endRadius: 4.2, hex: CampusPalette.gold, duration: 0.58)
                } else {
                    triggerShake(intensity: 7.2, duration: 0.38)
                    particleSystem.spawnBurst(origin: burstOrigin, count: 10, hex: 0xF97316, size: 0.28, speed: 4.8, life: 0.72, gravity: 3.5)
                    particleSystem.spawnBurst(origin: burstOrigin, count: 8, hex: CampusPalette.stoneWall, size: 0.34, speed: 4.2, life: 0.8)
                    particleSystem.spawnShockwave(wx: t.x, wy: t.y, startRadius: 0.3, endRadius: 2.6, hex: 0xF97316, duration: 0.38)
                }
                let screenPt = worldToOverlayPoint(
                    wx: t.x,
                    wy: t.y,
                    elevation: (isKing ? 3.2 : 3.0) * GameConstants.towerVisualScale
                )
                destroyedEvents.append((id: t.id, owner: t.owner, role: t.role, screenPt: screenPt))
            }

            // Lingering dark smoke rising from destroyed tower ruins
            if t.destroyed {
                let nextTick = (ruinSmokeTimers[t.id] ?? 0.12) - dt
                if nextTick <= 0 {
                    ruinSmokeTimers[t.id] = 0.42
                    let smokePos = GameConstants.worldToScene(
                        wx: t.x + Double.random(in: -0.25...0.25),
                        wy: t.y + Double.random(in: -0.25...0.25),
                        elevation: 0.72
                    )
                    particleSystem.spawnBurst(
                        origin: smokePos,
                        count: 1,
                        hex: 0x334155,
                        size: 0.34,
                        speed: 0.85,
                        life: 1.05,
                        gravity: -0.65
                    )
                } else {
                    ruinSmokeTimers[t.id] = nextTick
                }
            } else {
                ruinSmokeTimers.removeValue(forKey: t.id)
            }
        }
        for (id, rig) in towerRigs where !activeIds.contains(id) {
            rig.rootNode.removeFromParentNode()
            towerRigs.removeValue(forKey: id)
            ruinSmokeTimers.removeValue(forKey: id)
        }
        return (destroyedEvents, wokeEvents)
    }

    private func spawnElixirPuff(at origin: SCNVector3) {
        let mainMat = SCNMaterial()
        mainMat.lightingModel = .constant
        mainMat.diffuse.contents = NSColor(hex: 0xEC4899, alpha: 0.88)
        mainMat.emission.contents = NSColor(hex: 0xE879F9)
        mainMat.emission.intensity = 0.65
        mainMat.writesToDepthBuffer = false
        let mainGeom = SCNSphere(radius: 0.34)
        mainGeom.segmentCount = 14
        mainGeom.materials = [mainMat]
        let mainNode = SCNNode(geometry: mainGeom)
        mainNode.castsShadow = false

        let dropGeom = SCNSphere(radius: 0.16)
        dropGeom.segmentCount = 10
        dropGeom.materials = [mainMat]
        var droplets: [(node: SCNNode, dir: SIMD3<Float>)] = []
        for idx in 0..<3 {
            let ang = Double(idx) * (Double.pi * 2.0 / 3.0) + Double.random(in: -0.3...0.3)
            let dNode = SCNNode(geometry: dropGeom)
            dNode.castsShadow = false
            let dir = SIMD3<Float>(Float(cos(ang) * 0.85), Float(1.15), Float(sin(ang) * 0.85))
            droplets.append((node: dNode, dir: dir))
        }

        let tv = TransientVfxVisual(
            kind: .elixirPuff(mainSphere: mainNode, droplets: droplets),
            duration: 0.42
        )
        tv.node.position = origin
        tv.node.addChildNode(mainNode)
        for d in droplets { tv.node.addChildNode(d.node) }
        transientVfx.append(tv)
        arenaScene.rootNode.addChildNode(tv.node)
    }

    private func spawnEmpDomeBlast(wx: Double, wy: Double, radius: Double) {
        let groundY = GameConstants.getTerrainHeight(wx: wx, wy: wy)
        let origin = GameConstants.worldToScene(wx: wx, wy: wy, elevation: groundY + 0.08)

        let domeMat = SCNMaterial()
        domeMat.lightingModel = .constant
        domeMat.diffuse.contents = NSColor(hex: CampusPalette.cyanGlow, alpha: 0.36)
        domeMat.emission.contents = NSColor(hex: CampusPalette.purpleEmp)
        domeMat.emission.intensity = 0.85
        domeMat.isDoubleSided = true
        domeMat.writesToDepthBuffer = false

        let domeGeom = SCNSphere(radius: 1.0)
        domeGeom.segmentCount = 24
        domeGeom.materials = [domeMat]
        let domeNode = SCNNode(geometry: domeGeom)
        domeNode.castsShadow = false

        let boltMat = materials.unlit(hex: CampusPalette.cyanGlow, opacity: 0.92)
        var bolts: [SCNNode] = []
        for bi in 0..<6 {
            let ang = (Double(bi) / 6.0) * Double.pi * 2.0
            let cyl = SCNCylinder(radius: 0.045, height: 1.0)
            cyl.radialSegmentCount = 6
            cyl.materials = [boltMat]
            let seg = SCNNode(geometry: cyl)
            seg.castsShadow = false
            seg.eulerAngles = SCNVector3(CGFloat(Double.pi * 0.5), CGFloat(ang), CGFloat(0.0))
            bolts.append(seg)
        }

        let tv = TransientVfxVisual(
            kind: .empDome(domeNode: domeNode, boltSegments: bolts, maxRadius: radius),
            duration: 0.40
        )
        tv.node.position = origin
        tv.node.addChildNode(domeNode)
        for b in bolts { tv.node.addChildNode(b) }
        transientVfx.append(tv)
        arenaScene.rootNode.addChildNode(tv.node)
    }

    private func updateTransientVfx(dt: Double, timeSec: Double) {
        guard !transientVfx.isEmpty else { return }
        var idx = transientVfx.count - 1
        while idx >= 0 {
            let tv = transientVfx[idx]
            tv.age += dt
            if tv.age >= tv.duration {
                tv.node.removeFromParentNode()
                transientVfx.remove(at: idx)
            } else {
                let p = max(0.0, min(1.0, tv.age / tv.duration))
                let ease = 1.0 - (1.0 - p) * (1.0 - p)
                switch tv.kind {
                case .elixirPuff(let mainSphere, let droplets):
                    let sc = CGFloat(0.55 + ease * 1.45)
                    mainSphere.scale = SCNVector3(sc, sc, sc)
                    mainSphere.position.y = CGFloat(ease * 0.52)
                    tv.node.opacity = CGFloat(max(0.0, 0.90 * (1.0 - p)))
                    for d in droplets {
                        d.node.position = SCNVector3(
                            CGFloat(Double(d.dir.x) * ease),
                            CGFloat(Double(d.dir.y) * ease),
                            CGFloat(Double(d.dir.z) * ease)
                        )
                        let ds = CGFloat(max(0.3, 1.0 - p * 0.55))
                        d.node.scale = SCNVector3(ds, ds, ds)
                    }

                case .empDome(let domeNode, let boltSegments, let maxRadius):
                    let sc = CGFloat((0.35 + ease * 0.72) * maxRadius)
                    domeNode.scale = SCNVector3(sc, CGFloat(sc * 0.58), sc)
                    tv.node.opacity = CGFloat(max(0.0, 0.92 * (1.0 - p)))
                    let rLen = Float((0.45 + ease * 0.65) * maxRadius)
                    for (bi, b) in boltSegments.enumerated() {
                        let ang = (Double(bi) / 6.0) * Double.pi * 2.0 + sin(timeSec * 28.0 + Double(bi)) * 0.14
                        let dx = Float(sin(ang)) * rLen
                        let dz = Float(cos(ang)) * rLen
                        let mid = SIMD3<Float>(dx * 0.5, 0.18, dz * 0.5)
                        let dir = simd_normalize(SIMD3<Float>(dx, 0.08, dz))
                        b.simdOrientation = simd_quatf(from: SIMD3<Float>(0, 1, 0), to: dir)
                        b.position = SCNVector3(CGFloat(mid.x), CGFloat(mid.y), CGFloat(mid.z))
                        b.scale = SCNVector3(CGFloat(1.0), CGFloat(rLen), CGFloat(1.0))
                    }
                }
            }
            idx -= 1
        }
    }

    private func syncUnits(snap: GameStateSnapshot, extraUnits: [UnitSnapshot] = [], dt: Double, timeSec: Double) {
        var activeIds = Set<String>()
        var freshGroups: [CardId: (sumX: Double, sumY: Double, count: Int)] = [:]
        let allUnits = extraUnits.isEmpty ? snap.units : (snap.units + extraUnits)
        for u in allUnits {
            activeIds.insert(u.id)
            let rig: UnitRig
            if let existing = unitRigs[u.id] {
                rig = existing
            } else {
                rig = UnitRig(
                    unit: u,
                    isMine: u.owner == snap.mySide,
                    glbLibrary: glbLibrary,
                    materials: materials
                )
                // Offset ground AO shadow beneath flying club_drone units
                if u.kind == .clubDrone,
                   let shadowPlane = rig.rootNode.childNodes.first(where: { $0.geometry is SCNPlane }) {
                    shadowPlane.position = SCNVector3(CGFloat(0.55), CGFloat(0.014), CGFloat(0.45))
                    shadowPlane.geometry?.firstMaterial?.transparency = 0.52
                }
                unitRigs[u.id] = rig
                arenaScene.rootNode.addChildNode(rig.rootNode)

                // Aggregate newly deployed player units by cardId so swarm cards emit 1 single clean centroid float
                if !lobbyShowcase,
                   u.owner == snap.mySide,
                   u.deployTimer > 0.01,
                   let cardId = CardId(rawValue: u.kind.rawValue) {
                    var grp = freshGroups[cardId] ?? (0.0, 0.0, 0)
                    grp.sumX += u.x
                    grp.sumY += u.y
                    grp.count += 1
                    freshGroups[cardId] = grp
                }
            }
            rig.update(unit: u, dt: dt, timeSec: timeSec) { [weak self] landPos, isHeavy in
                guard let self else { return }
                let dustOrigin = SCNVector3(landPos.x, landPos.y + CGFloat(0.14), landPos.z)
                self.particleSystem.spawnBurst(
                    origin: dustOrigin,
                    count: isHeavy ? 10 : 6,
                    hex: isHeavy ? 0xD6CCB6 : 0xC8D4B8,
                    size: isHeavy ? 0.20 : 0.14,
                    speed: isHeavy ? 3.2 : 2.1,
                    life: isHeavy ? 0.40 : 0.30,
                    gravity: 3.0
                )
                if isHeavy {
                    self.triggerShake(intensity: 2.3, duration: 0.16)
                    self.particleSystem.spawnShockwave(
                        wx: u.x,
                        wy: u.y,
                        startRadius: 0.22,
                        endRadius: 1.35,
                        hex: 0xE2D9C5,
                        duration: 0.28
                    )
                }
            }
        }
        for (id, rig) in unitRigs where !activeIds.contains(id) {
            unitRigs.removeValue(forKey: id)
            rig.clearHitFlash()
            if !id.hasPrefix("showcase_patrol_") {
                let groundY = GameConstants.getTerrainHeight(wx: rig.visX, wy: rig.visY)
                let burstOrigin = GameConstants.worldToScene(wx: rig.visX, wy: rig.visY, elevation: groundY + 0.62)
                let teamHex: UInt32 = rig.isMine ? CampusPalette.blueLight : CampusPalette.redLight
                particleSystem.spawnBurst(origin: burstOrigin, count: 7, hex: teamHex, size: 0.18, speed: 3.1, life: 0.42, gravity: 5.5)
                particleSystem.spawnBurst(origin: burstOrigin, count: 4, hex: 0xE879F9, size: 0.15, speed: 2.4, life: 0.38, gravity: -0.6)
                spawnElixirPuff(at: burstOrigin)
            }
            dyingVisuals.append(DyingVisual(node: rig.rootNode))
        }
        for (cardId, grp) in freshGroups where grp.count > 0 {
            let cx = grp.sumX / Double(grp.count)
            let cy = grp.sumY / Double(grp.count)
            let card = CardCatalog.card(for: cardId)
            let gY = GameConstants.getTerrainHeight(wx: cx, wy: cy)
            let elev = deployFloatElevation(for: cardId, groundY: gY)
            triggerDeployFloat(wx: cx, wy: cy, cardName: card.name, cost: card.cost, elevation: elev, screenOffsetY: 52.0)
        }
    }

    private func updateDyingVisuals(dt: Double) {
        guard !dyingVisuals.isEmpty else { return }
        var idx = dyingVisuals.count - 1
        while idx >= 0 {
            let item = dyingVisuals[idx]
            item.timer -= dt
            if item.timer <= 0 {
                item.node.removeFromParentNode()
                dyingVisuals.remove(at: idx)
            } else {
                let ratio = max(0.05, item.timer / item.duration)
                let cRatio = CGFloat(ratio)
                item.node.scale = SCNVector3(
                    item.startScale.x * cRatio,
                    item.startScale.y * cRatio,
                    item.startScale.z * cRatio
                )
                item.node.eulerAngles.x = CGFloat((1.0 - ratio) * 0.72)
                item.node.position.y = item.startY - CGFloat((1.0 - ratio) * 0.22)
                item.node.opacity = cRatio
            }
            idx -= 1
        }
    }

    private func syncTraps(snap: GameStateSnapshot) {
        var activeIds = Set<String>()
        for tr in snap.traps {
            activeIds.insert(tr.id)
            let rig: TrapRig
            if let existing = trapRigs[tr.id] {
                rig = existing
            } else {
                rig = TrapRig(
                    trap: tr,
                    isMine: tr.owner == snap.mySide,
                    glbLibrary: glbLibrary,
                    materials: materials
                )
                trapRigs[tr.id] = rig
                arenaScene.rootNode.addChildNode(rig.rootNode)
                if tr.owner == snap.mySide && tr.armTimer > 0.01 {
                    let card = CardCatalog.card(for: .hiddenSpikes)
                    let gY = GameConstants.getTerrainHeight(wx: tr.x, wy: tr.y)
                    triggerDeployFloat(wx: tr.x, wy: tr.y, cardName: card.name, cost: card.cost, elevation: gY + 0.65, screenOffsetY: 26.0)
                }
            }
            rig.update(trap: tr, isMine: tr.owner == snap.mySide)
        }
        for (id, rig) in trapRigs where !activeIds.contains(id) {
            rig.rootNode.removeFromParentNode()
            trapRigs.removeValue(forKey: id)
        }
    }

    private func syncProjectiles(snap: GameStateSnapshot, dt: Double, timeSec: Double) {
        var activeIds = Set<String>()
        for p in snap.projectiles {
            activeIds.insert(p.id)
            let vis: BattleProjectileVisual
            if let existing = battleProjectiles[p.id] {
                vis = existing
            } else {
                vis = BattleProjectileVisual(
                    proj: p,
                    isMine: p.owner == snap.mySide,
                    glbLibrary: glbLibrary,
                    materials: materials
                )
                battleProjectiles[p.id] = vis
                arenaScene.rootNode.addChildNode(vis.rootNode)
                if p.owner == snap.mySide && p.style == .empPulse && p.progress < 0.35 {
                    let card = CardCatalog.card(for: .empPulse)
                    let gY = GameConstants.getTerrainHeight(wx: p.targetX, wy: p.targetY)
                    triggerDeployFloat(wx: p.targetX, wy: p.targetY, cardName: card.name, cost: card.cost, elevation: gY + 1.05, screenOffsetY: 26.0)
                }
            }
            vis.update(proj: p, dt: dt, timeSec: timeSec, particleSystem: particleSystem)
        }
        for (id, vis) in battleProjectiles where !activeIds.contains(id) {
            vis.rootNode.removeFromParentNode()
            battleProjectiles.removeValue(forKey: id)
        }
    }

    private func processVfx(snap: GameStateSnapshot) {
        for v in snap.vfx {
            guard !seenVfxIds.contains(v.id) else { continue }
            seenVfxIds.insert(v.id)
            seenVfxOrder.append(v.id)

            let groundY = GameConstants.getTerrainHeight(wx: v.x, wy: v.y)
            let pos = GameConstants.worldToScene(wx: v.x, wy: v.y, elevation: groundY + 0.55)

            switch v.kind {
            case .crownExplosion:
                // Deduplicate against syncTowers tiered collapse burst so particle pool never double-bursts
                let alreadyHandledByTower = recentCollapsedTowers.contains { hypot($0.wx - v.x, $0.wy - v.y) < 2.5 }
                if !alreadyHandledByTower {
                    triggerShake(intensity: 6.0, duration: 0.35)
                    particleSystem.spawnBurst(origin: pos, count: 14, hex: CampusPalette.gold, size: 0.32, speed: 5.5, life: 0.85)
                    particleSystem.spawnBurst(origin: pos, count: 10, hex: CampusPalette.stoneWall, size: 0.35, speed: 4.5, life: 0.78)
                    particleSystem.spawnShockwave(wx: v.x, wy: v.y, startRadius: 0.4, endRadius: 3.4, hex: CampusPalette.gold, duration: 0.55)
                }
            case .empBlast:
                let blastR = v.radius ?? 3.2
                triggerShake(intensity: 4.0, duration: 0.22)
                particleSystem.spawnBurst(origin: pos, count: 14, hex: CampusPalette.cyanGlow, size: 0.24, speed: 5.2, life: 0.55, gravity: 2.0)
                particleSystem.spawnShockwave(wx: v.x, wy: v.y, startRadius: 0.35, endRadius: blastR, hex: CampusPalette.cyanGlow, duration: 0.45)
                spawnEmpDomeBlast(wx: v.x, wy: v.y, radius: blastR)
            case .spikePop:
                triggerShake(intensity: 2.5, duration: 0.14)
                particleSystem.spawnBurst(origin: pos, count: 10, hex: CampusPalette.chrome, size: 0.18, speed: 3.8, life: 0.45)
            case .summonBurst:
                let hex = parseHex(v.color, fallback: 0x34D399)
                particleSystem.spawnBurst(origin: pos, count: 12, hex: hex, size: 0.22, speed: 3.4, life: 0.6, gravity: 1.5)
                particleSystem.spawnShockwave(wx: v.x, wy: v.y, startRadius: 0.25, endRadius: 1.5, hex: hex, duration: 0.42)
            case .biteSlash:
                particleSystem.spawnBurst(origin: pos, count: 5, hex: 0xFDE047, size: 0.14, speed: 2.6, life: 0.28, gravity: 4.0)
            case .revealPing:
                particleSystem.spawnShockwave(wx: v.x, wy: v.y, startRadius: 0.25, endRadius: v.radius ?? 4.5, hex: CampusPalette.cyanGlow, duration: 0.52)
            case .deployRing:
                let hex = parseHex(v.color, fallback: 0x5AC8FA)
                particleSystem.spawnShockwave(wx: v.x, wy: v.y, startRadius: 0.2, endRadius: v.radius ?? 1.15, hex: hex, duration: 0.36)
            case .callout:
                break
            }
        }

        // Sliding eviction keeps active VFX IDs so shakes/particles never replay
        while seenVfxOrder.count > 400 {
            let old = seenVfxOrder.removeFirst()
            seenVfxIds.remove(old)
        }
    }

    private func updateDeployMask(snap: GameStateSnapshot, selectedCard: CardId?) {
        guard let cardId = selectedCard else {
            maskGroup.isHidden = true
            return
        }
        let card = CardCatalog.card(for: cardId)
        if card.kind == .spell {
            maskGroup.isHidden = true
            return
        }

        maskGroup.isHidden = false
        let enemySide: Side = (snap.mySide == 0) ? 1 : 0
        let enemyTowers = snap.towers.filter { $0.owner == enemySide }
        let leftDown = enemyTowers.contains { $0.destroyed && $0.x < GameConstants.arenaWidth / 2.0 && $0.role != .king }
        let rightDown = enemyTowers.contains { $0.destroyed && $0.x > GameConstants.arenaWidth / 2.0 && $0.role != .king }

        let sign: Double = (snap.mySide == 0) ? 1.0 : -1.0
        let fillY = CGFloat(0.074)
        let borderY = CGFloat(0.086)

        // Translucent crimson sheets dynamically carving out unlocked enemy pockets
        maskBackNode.position = SCNVector3(CGFloat(0.0), fillY, CGFloat(-11.25 * sign))
        maskLeftPocketRedNode.isHidden = leftDown
        maskLeftPocketRedNode.position = SCNVector3(CGFloat(-4.3), fillY, CGFloat(-3.0 * sign))
        maskRightPocketRedNode.isHidden = rightDown
        maskRightPocketRedNode.position = SCNVector3(CGFloat(4.3), fillY, CGFloat(-3.0 * sign))

        // Crisp glowing #FF3B4E boundary contour wrapping the exact forbidden zone
        borderBackNode.position = SCNVector3(CGFloat(0.0), borderY, CGFloat(-15.5 * sign))
        borderBackLeftNode.position = SCNVector3(CGFloat(-8.6), borderY, CGFloat(-11.25 * sign))
        borderBackRightNode.position = SCNVector3(CGFloat(8.6), borderY, CGFloat(-11.25 * sign))

        borderPocketLeftOuterNode.isHidden = leftDown
        borderPocketLeftOuterNode.position = SCNVector3(CGFloat(-8.6), borderY, CGFloat(-3.0 * sign))
        borderPocketRightOuterNode.isHidden = rightDown
        borderPocketRightOuterNode.position = SCNVector3(CGFloat(8.6), borderY, CGFloat(-3.0 * sign))

        borderFrontLeftNode.position = SCNVector3(CGFloat(-4.3), borderY, CGFloat((leftDown ? -7.0 : 1.0) * sign))
        borderFrontRightNode.position = SCNVector3(CGFloat(4.3), borderY, CGFloat((rightDown ? -7.0 : 1.0) * sign))

        borderCenterStepNode.isHidden = (leftDown == rightDown)
        borderCenterStepNode.position = SCNVector3(CGFloat(0.0), borderY, CGFloat(-3.0 * sign))
    }

    private func updateDeployPreview(snap: GameStateSnapshot, preview: DeployPreview?, timeSec: Double) {
        for ring in empTargetRingPool {
            ring.isHidden = true
        }
        guard let preview else {
            previewGroup.isHidden = true
            return
        }
        let card = CardCatalog.card(for: preview.cardId)
        let check = GameConstants.isValidDeployPosition(
            side: snap.mySide,
            x: preview.worldX,
            y: preview.worldY,
            card: card,
            towers: snap.towers,
            units: snap.units,
            traps: snap.traps
        )
        let groundY = GameConstants.getTerrainHeight(wx: preview.worldX, wy: preview.worldY)
        let scenePos = GameConstants.worldToScene(wx: preview.worldX, wy: preview.worldY, elevation: groundY)

        previewGroup.isHidden = false

        let tileX = floor(preview.worldX) + 0.5 - 9.0
        let tileZ = floor(preview.worldY) + 0.5 - 16.0
        previewTileNode.position = SCNVector3(CGFloat(tileX), CGFloat(groundY + 0.05), CGFloat(tileZ))
        previewTileMat.diffuse.contents = NSColor(hex: check.ok ? 0x5AC8FA : 0xFF453A, alpha: 0.3)

        let unitR: Double? = card.unit.map { $0.range > 0 ? $0.range : ($0.radius + 0.35) }
        let r = card.spell?.radius ?? card.trap?.triggerRadius ?? unitR ?? 1.2
        previewRingNode.position = SCNVector3(scenePos.x, CGFloat(groundY + 0.06), scenePos.z)
        previewRingNode.scale = SCNVector3(CGFloat(r), CGFloat(1.0), CGFloat(r))
        previewRingMat.diffuse.contents = NSColor(hex: check.ok ? 0x5AC8FA : 0xFF453A, alpha: 0.85)

        previewDotNode.position = SCNVector3(scenePos.x, CGFloat(groundY + 0.075), scenePos.z)
        previewDotMat.diffuse.contents = NSColor(hex: check.ok ? 0xFFFFFF : 0xFF453A)

        previewPinNode.position = SCNVector3(
            scenePos.x,
            CGFloat(groundY + 0.45 + sin(timeSec * 8.0) * 0.1),
            scenePos.z
        )
        previewPinNode.eulerAngles.y = CGFloat(timeSec * 3.5)
        previewPinMat.diffuse.contents = NSColor(hex: check.ok ? 0xFFFFFF : 0xFF453A)
        previewPinMat.emission.contents = NSColor(hex: check.ok ? 0x5AC8FA : 0xFF453A)

        // Holographic 3D preview: cached cloned GLB silhouette or pulsed translucent energy dome for emp_pulse
        let tintHex: UInt32 = check.ok ? 0x5AC8FA : 0xFF453A
        let tintColor = NSColor(hex: tintHex)
        let pulseRim = 0.52 + 0.18 * sin(timeSec * 7.0)

        if preview.cardId == .empPulse {
            if previewEmpDomeNode == nil {
                let domeMat = SCNMaterial()
                domeMat.lightingModel = .physicallyBased
                domeMat.diffuse.contents = tintColor.withAlphaComponent(0.26)
                domeMat.emission.contents = tintColor
                domeMat.emission.intensity = CGFloat(pulseRim)
                domeMat.transparency = 0.28
                domeMat.isDoubleSided = true
                domeMat.writesToDepthBuffer = false
                let sphere = SCNSphere(radius: 1.0)
                sphere.segmentCount = 26
                sphere.materials = [domeMat]
                let dome = SCNNode(geometry: sphere)
                dome.castsShadow = false

                let eqMat = SCNMaterial()
                eqMat.lightingModel = .constant
                eqMat.diffuse.contents = tintColor.withAlphaComponent(0.88)
                eqMat.isDoubleSided = true
                eqMat.writesToDepthBuffer = false
                let eqGeom = ProceduralGeometry.makeFlatRing(innerRadius: 0.94, outerRadius: 1.02, segments: 36, material: eqMat)
                let eqNode = SCNNode(geometry: eqGeom)
                eqNode.position = SCNVector3(CGFloat(0.0), CGFloat(0.18), CGFloat(0.0))
                eqNode.castsShadow = false
                dome.addChildNode(eqNode)

                previewEmpDomeNode = dome
                previewEmpDomeMat = domeMat
                previewEmpEquatorMat = eqMat
            }

            if activeHoloKey != "__emp_dome__" {
                for child in previewHoloRoot.childNodes { child.removeFromParentNode() }
                if let dome = previewEmpDomeNode {
                    previewHoloRoot.addChildNode(dome)
                }
                activeHoloKey = "__emp_dome__"
            }
            if let dome = previewEmpDomeNode, let domeMat = previewEmpDomeMat, let eqMat = previewEmpEquatorMat {
                let domePulse = 1.0 + 0.04 * sin(timeSec * 6.0)
                domeMat.diffuse.contents = tintColor.withAlphaComponent(0.24)
                domeMat.emission.contents = tintColor
                domeMat.emission.intensity = CGFloat(pulseRim)
                domeMat.transparency = CGFloat(0.24 + 0.06 * sin(timeSec * 6.0))
                eqMat.diffuse.contents = tintColor.withAlphaComponent(0.88)
                dome.scale = SCNVector3(CGFloat(r * domePulse), CGFloat(r * 0.62 * domePulse), CGFloat(r * domePulse))
                dome.eulerAngles.y = CGFloat(timeSec * 0.8)
            }
            previewHoloRoot.isHidden = false
            previewHoloRoot.position = SCNVector3(scenePos.x, CGFloat(groundY + 0.08), scenePos.z)
            previewHoloRoot.eulerAngles.y = 0
            previewPinNode.isHidden = true
        } else {
            let cacheKey = "\(preview.cardId.rawValue)_\(snap.mySide)"
            let entry: HoloPreviewEntry?
            if let existing = holoPreviewCache[cacheKey] {
                entry = existing
            } else if let rig = glbLibrary.instantiate(modelId: preview.cardId.rawValue, isMine: true, cloneMaterialsPerInstance: true) {
                rig.root.enumerateChildNodes { n, _ in n.castsShadow = false }
                rig.root.castsShadow = false
                for mat in rig.instanceMaterials {
                    mat.lightingModel = .physicallyBased
                    mat.transparency = 0.56
                    mat.writesToDepthBuffer = true
                    mat.emission.contents = tintColor
                    mat.emission.intensity = 0.62
                    mat.multiply.contents = tintColor
                }
                let created = HoloPreviewEntry(node: rig.root, materials: rig.instanceMaterials)
                holoPreviewCache[cacheKey] = created
                entry = created
            } else {
                entry = nil
            }

            if let entry {
                if activeHoloKey != cacheKey {
                    for child in previewHoloRoot.childNodes { child.removeFromParentNode() }
                    previewHoloRoot.addChildNode(entry.node)
                    activeHoloKey = cacheKey
                    activeHoloOk = nil
                }
                if activeHoloOk != check.ok {
                    activeHoloOk = check.ok
                    for mat in entry.materials {
                        mat.emission.contents = tintColor
                        mat.multiply.contents = tintColor
                    }
                }
                for mat in entry.materials {
                    mat.emission.intensity = CGFloat(pulseRim)
                }
                let baseHover: Double = (preview.cardId == .clubDrone) ? 1.35 : 0.08
                let bob = sin(timeSec * 4.5) * 0.08
                let yawBase: Double = (snap.mySide == 0) ? Double.pi : 0.0
                previewHoloRoot.isHidden = false
                previewHoloRoot.position = SCNVector3(scenePos.x, CGFloat(groundY + baseHover + bob), scenePos.z)
                previewHoloRoot.eulerAngles.y = CGFloat(yawBase + sin(timeSec * 2.2) * 0.14)
                previewPinNode.isHidden = true
            } else {
                previewHoloRoot.isHidden = true
                previewPinNode.isHidden = false
            }
        }

        // EMP Pulse spell: highlight every enemy unit & intact enemy tower inside radius with pulsing red rings
        if preview.cardId == .empPulse {
            let empR = card.spell?.radius ?? 3.2
            let pulseWave = sin(timeSec * 12.0)
            let pulseAlpha = CGFloat(0.64 + 0.30 * pulseWave)
            let pulseScale = 1.0 + 0.08 * pulseWave
            empHighlightMat.diffuse.contents = NSColor(hex: 0xFF3B30, alpha: pulseAlpha)

            var poolIdx = 0
            for u in snap.units where u.owner != snap.mySide {
                guard poolIdx < empTargetRingPool.count else { break }
                if hypot(u.x - preview.worldX, u.y - preview.worldY) <= empR + u.radius {
                    let rig = unitRigs[u.id]
                    let ux = rig?.visX ?? u.x
                    let uy = rig?.visY ?? u.y
                    let uGround = GameConstants.getTerrainHeight(wx: ux, wy: uy)
                    let ring = empTargetRingPool[poolIdx]
                    ring.position = GameConstants.worldToScene(wx: ux, wy: uy, elevation: uGround + 0.095)
                    let sr = CGFloat((u.radius + 0.35) * pulseScale)
                    ring.scale = SCNVector3(sr, CGFloat(1.0), sr)
                    ring.isHidden = false
                    poolIdx += 1
                }
            }
            for t in snap.towers where !t.destroyed && t.owner != snap.mySide {
                guard poolIdx < empTargetRingPool.count else { break }
                if hypot(t.x - preview.worldX, t.y - preview.worldY) <= empR + t.radius {
                    let ring = empTargetRingPool[poolIdx]
                    ring.position = GameConstants.worldToScene(wx: t.x, wy: t.y, elevation: 0.12)
                    let sr = CGFloat((t.radius + 0.45) * pulseScale)
                    ring.scale = SCNVector3(sr, CGFloat(1.0), sr)
                    ring.isHidden = false
                    poolIdx += 1
                }
            }
        }
    }

    private func buildOverlayFrameData(
        snap: GameStateSnapshot?,
        preview: DeployPreview?,
        timeSec: Double
    ) -> ArenaOverlayFrameData {
        var data = ArenaOverlayFrameData()
        guard let snap else { return data }

        // Towers HP + Zzz
        for tower in snap.towers where !tower.destroyed {
            let elev = (tower.role == .king ? 3.62 : 3.55) * GameConstants.towerVisualScale + 0.12
            guard let pt = worldToOverlayPoint(wx: tower.x, wy: tower.y, elevation: elev) else { continue }
            let rig = towerRigs[tower.id]
            let isMine = tower.owner == snap.mySide
            data.hpBars.append(
                ProjectedHpBar(
                    centerX: pt.x,
                    topY: pt.y - 2.0,
                    width: tower.role == .king ? 62.0 : 54.0,
                    height: 7.0,
                    hp: tower.hp,
                    trailHp: rig?.trailHp ?? tower.hp,
                    maxHp: tower.maxHp,
                    isMine: isMine,
                    showNumber: true
                )
            )

            if tower.role == .king && !tower.awake {
                let zY = pt.y + 1.0 + CGFloat(sin(timeSec * 3.0) * 2.0)
                data.pills.append(
                    ProjectedPill(
                        centerX: pt.x + 38.0,
                        centerY: zY,
                        text: "Zzz",
                        textColor: NSColor(hex: 0xBFDBFE),
                        bgColor: NSColor(srgbRed: 0.05, green: 0.06, blue: 0.10, alpha: 0.76),
                        borderColor: NSColor(hex: 0x93C5FD, alpha: 0.34),
                        fontSize: 9.0,
                        height: 14.0,
                        dotColor: nil
                    )
                )
            }
        }

        // Units HP + Slow badge
        for u in snap.units {
            let rig = unitRigs[u.id]
            let wx = rig?.visX ?? u.x
            let wy = rig?.visY ?? u.y
            let groundY = GameConstants.getTerrainHeight(wx: wx, wy: wy)
            let localElev: Double
            switch u.kind {
            case .clubDrone: localElev = 2.85 - groundY
            case .discoZombie: localElev = 2.3
            case .campusTesla: localElev = 2.4
            case .buyiKennel: localElev = 2.2
            case .peJuggernaut: localElev = 1.95
            case .wildDog, .weakWildDog, .buyiWildDog: localElev = 1.35
            default: localElev = 1.8
            }
            guard let pt = worldToOverlayPoint(wx: wx, wy: wy, elevation: groundY + localElev) else { continue }
            // Hide unit HP bar when at full HP (unless building or currently deploying)
            let showUnitHpBar = (u.hp < u.maxHp - 0.5) || (u.layer == .building) || (u.deployTimer > 0.01)
            if showUnitHpBar {
                data.hpBars.append(
                    ProjectedHpBar(
                        centerX: pt.x,
                        topY: pt.y,
                        width: 30.0,
                        height: 4.2,
                        hp: u.hp,
                        trailHp: rig?.trailHp ?? u.hp,
                        maxHp: u.maxHp,
                        isMine: u.owner == snap.mySide,
                        showNumber: false
                    )
                )
            }
            if u.deployTimer > 0.01 && u.maxDeployTime > 0.05 {
                let remaining = CGFloat(max(0.0, min(1.0, u.deployTimer / u.maxDeployTime)))
                data.deployClocks.append(
                    ProjectedDeployClock(
                        center: CGPoint(x: pt.x, y: pt.y - 15.0),
                        progress: remaining,
                        isMine: u.owner == snap.mySide
                    )
                )
            }
            if u.slowTimer > 0 {
                data.pills.append(
                    ProjectedPill(
                        centerX: pt.x,
                        centerY: pt.y + 13.0,
                        text: "减速",
                        textColor: NSColor(hex: 0xA5F3FC),
                        bgColor: NSColor(srgbRed: 0.05, green: 0.09, blue: 0.13, alpha: 0.75),
                        borderColor: NSColor(hex: 0x5AC8FA, alpha: 0.4),
                        fontSize: 9.0,
                        height: 14.0,
                        dotColor: nil
                    )
                )
            }
        }

        // Traps status pills
        for tr in snap.traps {
            let groundY = GameConstants.getTerrainHeight(wx: tr.x, wy: tr.y)
            guard let pt = worldToOverlayPoint(wx: tr.x, wy: tr.y, elevation: groundY + 0.2) else { continue }
            let label = tr.revealed ? "已显形地刺" : "隐形地刺 · \(tr.charges)"
            data.pills.append(
                ProjectedPill(
                    centerX: pt.x,
                    centerY: pt.y + 14.0,
                    text: label,
                    textColor: tr.revealed ? NSColor(hex: 0xFDA4AF) : NSColor(hex: 0xBAE6FD),
                    bgColor: NSColor(srgbRed: 0.05, green: 0.06, blue: 0.09, alpha: 0.72),
                    borderColor: tr.revealed ? NSColor(hex: 0xFF6961, alpha: 0.44) : NSColor(hex: 0x5AC8FA, alpha: 0.38),
                    fontSize: 9.5,
                    height: 15.0,
                    dotColor: nil
                )
            )
        }

        // Deploy Preview Pin
        if let preview {
            let card = CardCatalog.card(for: preview.cardId)
            let check = GameConstants.isValidDeployPosition(
                side: snap.mySide,
                x: preview.worldX,
                y: preview.worldY,
                card: card,
                towers: snap.towers,
                units: snap.units,
                traps: snap.traps
            )
            let groundY = GameConstants.getTerrainHeight(wx: preview.worldX, wy: preview.worldY)
            if let pt = worldToOverlayPoint(wx: preview.worldX, wy: preview.worldY, elevation: groundY + 0.12) {
                data.deployPin = ProjectedDeployPin(
                    point: pt,
                    ok: check.ok,
                    label: check.ok ? "落点 · \(card.name)" : (check.reason ?? "不可部署")
                )
            }
        }

        // Floating Callouts
        for v in snap.vfx where v.kind == .callout {
            guard let text = v.text, !text.isEmpty else { continue }
            guard let pt = worldToOverlayPoint(wx: v.x, wy: v.y, elevation: 1.9) else { continue }
            let progress = 1.0 - max(0.0, v.ttl / max(0.05, v.maxTtl))
            let popScale: Double
            if progress < 0.16 {
                popScale = 0.6 + (progress / 0.16) * 0.65
            } else if progress < 0.3 {
                popScale = 1.25 - ((progress - 0.16) / 0.14) * 0.25
            } else {
                popScale = 1.0
            }
            let alpha = max(0.0, 1.0 - max(0.0, progress - 0.55) / 0.45)
            data.callouts.append(
                ProjectedCallout(
                    point: CGPoint(x: pt.x, y: pt.y - CGFloat(progress * 26.0)),
                    text: text,
                    color: NSColor.fromCSSHex(v.color, fallback: NSColor(hex: 0xF5F5F7)),
                    alpha: CGFloat(alpha),
                    scale: CGFloat(popScale)
                )
            )
        }

        // Client-local drama callouts (e.g. "国王塔苏醒!")
        for lc in localCallouts {
            guard let pt = worldToOverlayPoint(wx: lc.wx, wy: lc.wy, elevation: 2.8 * GameConstants.towerVisualScale) else { continue }
            let progress = max(0.0, min(1.0, lc.age / max(0.05, lc.duration)))
            let popScale: Double
            if progress < 0.16 {
                popScale = 0.65 + (progress / 0.16) * 0.65
            } else if progress < 0.32 {
                popScale = 1.30 - ((progress - 0.16) / 0.16) * 0.25
            } else {
                popScale = 1.05
            }
            let alpha = max(0.0, 1.0 - max(0.0, progress - 0.60) / 0.40)
            data.callouts.append(
                ProjectedCallout(
                    point: CGPoint(x: pt.x, y: pt.y - CGFloat(progress * 30.0)),
                    text: lc.text,
                    color: NSColor(hex: lc.colorHex),
                    alpha: CGFloat(alpha),
                    scale: CGFloat(popScale)
                )
            )
        }

        // Deploy Cost Floats ("Card Name" + glowing magenta "-N" droplet)
        for df in activeDeployFloats {
            guard let pt = worldToOverlayPoint(wx: df.wx, wy: df.wy, elevation: df.elevation) else { continue }
            let progress = max(0.0, min(1.0, df.age / max(0.05, df.duration)))
            let popScale: Double
            if progress < 0.14 {
                popScale = 0.62 + (progress / 0.14) * 0.56
            } else if progress < 0.28 {
                popScale = 1.18 - ((progress - 0.14) / 0.14) * 0.18
            } else {
                popScale = 1.0
            }
            let alpha = max(0.0, 1.0 - max(0.0, progress - 0.58) / 0.42)
            data.deployFloats.append(
                ProjectedDeployFloat(
                    point: CGPoint(x: pt.x, y: pt.y - df.screenOffsetY - CGFloat(progress * 28.0)),
                    cardName: df.cardName,
                    cost: df.cost,
                    alpha: CGFloat(alpha),
                    scale: CGFloat(popScale)
                )
            )
        }

        return data
    }

    // MARK: - Mouse Input (Deploy Click/Hover + Sandbox Orbit)

    override func mouseMoved(with event: NSEvent) {
        let localPt = convert(event.locationInWindow, from: nil)
        guard bounds.contains(localPt) else { return }
        let (wx, wy) = screenToWorld(viewPoint: localPt)
        interactionDelegate?.arenaSceneView(self, didHoverWorld: wx, wy: wy)
    }

    override func mouseExited(with event: NSEvent) {
        interactionDelegate?.arenaSceneViewDidExitHover(self)
    }

    override func mouseDown(with event: NSEvent) {
        let localPt = convert(event.locationInWindow, from: nil)
        if previewOrbit {
            isOrbitDragging = true
            lastOrbitDragPoint = localPt
            return
        }
        let (wx, wy) = screenToWorld(viewPoint: localPt)
        interactionDelegate?.arenaSceneView(self, didClickWorld: wx, wy: wy)
    }

    override func mouseDragged(with event: NSEvent) {
        let localPt = convert(event.locationInWindow, from: nil)
        if previewOrbit && isOrbitDragging {
            let dx = Double(localPt.x - lastOrbitDragPoint.x)
            let dy = Double(localPt.y - lastOrbitDragPoint.y)
            lastOrbitDragPoint = localPt
            orbitYaw -= dx * 0.008
            orbitPitch = max(0.24, min(1.32, orbitPitch - dy * 0.006))
            updateCamera(dt: 0.0)
            return
        }
        let (wx, wy) = screenToWorld(viewPoint: localPt)
        interactionDelegate?.arenaSceneView(self, didHoverWorld: wx, wy: wy)
    }

    override func mouseUp(with event: NSEvent) {
        isOrbitDragging = false
    }

    override func rightMouseDown(with event: NSEvent) {
        interactionDelegate?.arenaSceneViewDidRightClick(self)
    }

    override func scrollWheel(with event: NSEvent) {
        guard previewOrbit else { return }
        orbitDist = max(14.0, min(58.0, orbitDist - Double(event.scrollingDeltaY) * 0.35))
        updateCamera(dt: 0.0)
    }

    private func parseHex(_ raw: String?, fallback: UInt32) -> UInt32 {
        guard let str = raw?.trimmingCharacters(in: .whitespacesAndNewlines), !str.isEmpty else {
            return fallback
        }
        let cleaned = str.hasPrefix("#") ? String(str.dropFirst()) : str
        return UInt32(cleaned, radix: 16) ?? fallback
    }
}
