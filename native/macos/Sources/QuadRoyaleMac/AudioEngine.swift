import AVFoundation
import Foundation

// MARK: - Audio Manifest Parsing (optional public/audio/manifest.json)

private struct AudioManifestJSON: Decodable {
    struct BgmEntry: Decodable {
        let src: StringOrStringArray?
        let volume: Float?
        let loop: Bool?
    }

    struct SfxEntry: Decodable {
        let src: StringOrStringArray?
        let volume: Float?
        let pitchSemitones: Float?
        let pitchJitter: Float?
        let cooldownMs: Double?
    }

    let bgm: [String: BgmEntry]?
    let sfx: [String: SfxEntry]?
}

private enum StringOrStringArray: Decodable {
    case single(String)
    case list([String])

    init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if let str = try? container.decode(String.self) {
            self = .single(str)
            return
        }
        if let arr = try? container.decode([String].self) {
            self = .list(arr)
            return
        }
        self = .list([])
    }

    var paths: [String] {
        switch self {
        case .single(let s):
            let t = s.trimmingCharacters(in: .whitespacesAndNewlines)
            return t.isEmpty ? [] : [t]
        case .list(let arr):
            return arr
                .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
                .filter { !$0.isEmpty }
        }
    }
}

enum BgmTrack: String {
    case lobby
    case battle
    case overtime
    case win
    case lose
}

@MainActor
final class AudioEngine {
    private let assets: AssetRepository
    private let engine = AVAudioEngine()
    private let sampleRate: Double = 44100.0
    private var synthFormat: AVAudioFormat?
    private var playerNodes: [AVAudioPlayerNode] = []
    private var nextNodeIndex: Int = 0
    private var engineReady: Bool = false

    private var bgmPlayer: AVAudioPlayer?
    private var activeBgmTrack: BgmTrack?
    private var lastPickedBgmPath: [BgmTrack: String] = [:]
    private var activeSfxPlayers: [AVAudioPlayer] = []
    private var lastSfxTimestamp: [String: TimeInterval] = [:]
    private var manifest: AudioManifestJSON?

    // Pre-synthesized PCM buffers for zero-latency procedural SFX
    private var bufDeploy: AVAudioPCMBuffer?
    private var bufTrapPop: AVAudioPCMBuffer?
    private var bufEmpBlast: AVAudioPCMBuffer?
    private var bufSummon: AVAudioPCMBuffer?
    private var bufBite: AVAudioPCMBuffer?
    private var bufCrown: AVAudioPCMBuffer?
    private var bufWin: AVAudioPCMBuffer?
    private var bufLose: AVAudioPCMBuffer?
    private var bufTowerFire: AVAudioPCMBuffer?
    private var bufTowerHit: AVAudioPCMBuffer?
    private var bufCountdownTick: AVAudioPCMBuffer?

    private(set) var isMuted: Bool = false

    init(assets: AssetRepository, muted: Bool = false) {
        self.assets = assets
        self.isMuted = muted
        loadManifest()
        setupAudioEngine()
        buildSynthBuffers()
    }

    func setMuted(_ muted: Bool) {
        isMuted = muted
        ClientStorage.saveMuted(muted)
        if muted {
            bgmPlayer?.pause()
            for node in playerNodes {
                node.stop()
            }
            for sfx in activeSfxPlayers {
                sfx.stop()
            }
            activeSfxPlayers.removeAll()
        } else {
            ensureEngineRunning()
            if let player = bgmPlayer {
                player.play()
            } else if let track = activeBgmTrack {
                playBgm(track, restart: false)
            }
        }
    }

    func toggleMute() -> Bool {
        setMuted(!isMuted)
        return isMuted
    }

    func shutdown() {
        bgmPlayer?.stop()
        bgmPlayer = nil
        for sfx in activeSfxPlayers {
            sfx.stop()
        }
        activeSfxPlayers.removeAll()
        for node in playerNodes {
            node.stop()
        }
        if engine.isRunning {
            engine.stop()
        }
    }

    // MARK: - BGM Playback (MP3 with graceful fallback)

    @discardableResult
    func playBgm(_ track: BgmTrack, restart: Bool = false, keepCurrentIfMissing: Bool = false) -> Bool {
        if activeBgmTrack == track && !restart {
            if !isMuted, let player = bgmPlayer, !player.isPlaying {
                player.play()
            }
            return bgmPlayer != nil
        }

        let candidates = resolveBgmCandidates(for: track)
        let existingURLs = candidates.compactMap { assets.audioURL(relativePath: $0) }
        guard !existingURLs.isEmpty else {
            if !keepCurrentIfMissing {
                bgmPlayer?.stop()
                bgmPlayer = nil
                activeBgmTrack = track
            }
            return false
        }

        var chosen = existingURLs[0]
        if existingURLs.count > 1, let last = lastPickedBgmPath[track] {
            let others = existingURLs.filter { $0.path != last }
            if let picked = others.randomElement() {
                chosen = picked
            }
        }
        lastPickedBgmPath[track] = chosen.path

        do {
            let player = try AVAudioPlayer(contentsOf: chosen)
            let cfg = manifest?.bgm?[track.rawValue]
            let defaultVol: Float
            let defaultLoop: Bool
            switch track {
            case .lobby: defaultVol = 0.42; defaultLoop = true
            case .battle: defaultVol = 0.40; defaultLoop = true
            case .overtime: defaultVol = 0.46; defaultLoop = true
            case .win: defaultVol = 0.55; defaultLoop = false
            case .lose: defaultVol = 0.50; defaultLoop = false
            }
            player.volume = cfg?.volume ?? defaultVol
            player.numberOfLoops = (cfg?.loop ?? defaultLoop) ? -1 : 0
            player.prepareToPlay()

            bgmPlayer?.stop()
            bgmPlayer = player
            activeBgmTrack = track

            if !isMuted {
                player.play()
            }
            return true
        } catch {
            if !keepCurrentIfMissing {
                bgmPlayer?.stop()
                bgmPlayer = nil
            }
            return false
        }
    }

    func stopBgm() {
        bgmPlayer?.stop()
        bgmPlayer = nil
        activeBgmTrack = nil
    }

    // MARK: - Game SFX

    func playDeploy() {
        playSynthBuffer(bufDeploy, volume: 0.45, pan: 0.0, cooldownKey: "deploy", cooldownMs: 40)
    }

    func playTrapPop() {
        playSynthBuffer(bufTrapPop, volume: 0.52, pan: 0.0, cooldownKey: "trap_pop", cooldownMs: 65)
    }

    func playEmpBlast() {
        playSynthBuffer(bufEmpBlast, volume: 0.62, pan: 0.0, cooldownKey: "emp_blast", cooldownMs: 80)
    }

    func playSummon() {
        playSynthBuffer(bufSummon, volume: 0.45, pan: 0.0, cooldownKey: "summon", cooldownMs: 80)
    }

    func playBite() {
        playSynthBuffer(bufBite, volume: 0.32, pan: 0.0, cooldownKey: "bite", cooldownMs: 75)
    }

    func playCrown() {
        playSynthBuffer(bufCrown, volume: 0.68, pan: 0.0, cooldownKey: "crown", cooldownMs: 120)
    }

    func playCountdownTick() {
        playSynthBuffer(bufCountdownTick, volume: 0.42, pan: 0.0, cooldownKey: "countdown_tick", cooldownMs: 250)
    }

    func playEnd(win: Bool) {
        let track: BgmTrack = win ? .win : .lose
        if !playBgm(track, restart: true, keepCurrentIfMissing: false) {
            playSynthBuffer(win ? bufWin : bufLose, volume: 0.58, pan: 0.0, cooldownKey: "end", cooldownMs: 250)
        }
    }

    func playTowerFire(role: TowerRole, pan: Float, isMine: Bool) {
        let key = (role == .king) ? "king_fire" : "princess_fire"
        let defaultVol: Float = (role == .king) ? 0.72 : 0.58
        let defaultSemi: Float = (role == .king) ? -3.5 : 1.0
        let defaultJitter: Float = (role == .king) ? 0.5 : 0.65
        let defaultCooldown: Double = (role == .king) ? 90 : 70
        let gainScale: Float = isMine ? 1.0 : 0.82

        if playMp3Sfx(
            key: key,
            defaultRelPath: "audio/sfx/towers/princess_fire.mp3",
            defaultVolume: defaultVol * gainScale,
            defaultSemitones: defaultSemi,
            defaultJitter: defaultJitter,
            defaultCooldownMs: defaultCooldown,
            pan: pan
        ) {
            return
        }
        playSynthBuffer(
            bufTowerFire,
            volume: (role == .king ? 0.52 : 0.38) * gainScale,
            pan: pan,
            cooldownKey: key,
            cooldownMs: defaultCooldown
        )
    }

    func playTowerHit(role: TowerRole, pan: Float, isMine: Bool) {
        let key = (role == .king) ? "king_hit" : "princess_hit"
        let defaultVol: Float = (role == .king) ? 0.54 : 0.42
        let defaultSemi: Float = (role == .king) ? -3.0 : 0.5
        let defaultJitter: Float = (role == .king) ? 0.6 : 0.8
        let defaultCooldown: Double = (role == .king) ? 70 : 60
        let gainScale: Float = isMine ? 1.0 : 0.85

        if playMp3Sfx(
            key: key,
            defaultRelPath: "audio/sfx/towers/princess_hit.mp3",
            defaultVolume: defaultVol * gainScale,
            defaultSemitones: defaultSemi,
            defaultJitter: defaultJitter,
            defaultCooldownMs: defaultCooldown,
            pan: pan
        ) {
            return
        }
        playSynthBuffer(
            bufTowerHit,
            volume: (role == .king ? 0.45 : 0.32) * gainScale,
            pan: pan,
            cooldownKey: key,
            cooldownMs: defaultCooldown
        )
    }

    // MARK: - Private Audio Setup & Helpers

    private func loadManifest() {
        guard let url = assets.audioURL(relativePath: "audio/manifest.json"),
              let data = try? Data(contentsOf: url) else {
            return
        }
        manifest = try? JSONDecoder().decode(AudioManifestJSON.self, from: data)
    }

    private func resolveBgmCandidates(for track: BgmTrack) -> [String] {
        if let entry = manifest?.bgm?[track.rawValue], let src = entry.src {
            let paths = src.paths
            if !paths.isEmpty {
                return paths
            }
        }
        switch track {
        case .lobby:
            return ["audio/bgm/lobby.mp3", "audio/bgm/lobby_2.mp3"]
        case .battle:
            return ["audio/bgm/battle.mp3"]
        case .overtime:
            return ["audio/bgm/overtime.mp3"]
        case .win:
            return ["audio/bgm/win.mp3"]
        case .lose:
            return ["audio/bgm/lose.mp3"]
        }
    }

    private func setupAudioEngine() {
        guard let format = AVAudioFormat(standardFormatWithSampleRate: sampleRate, channels: 2) else {
            return
        }
        synthFormat = format
        for _ in 0..<6 {
            let node = AVAudioPlayerNode()
            engine.attach(node)
            engine.connect(node, to: engine.mainMixerNode, format: format)
            playerNodes.append(node)
        }
        engine.mainMixerNode.outputVolume = 0.9
        ensureEngineRunning()
    }

    private func ensureEngineRunning() {
        guard !engine.isRunning else {
            engineReady = true
            return
        }
        do {
            try engine.start()
            engineReady = true
        } catch {
            engineReady = false
        }
    }

    private func checkCooldown(key: String, cooldownMs: Double) -> Bool {
        let now = ProcessInfo.processInfo.systemUptime
        if let prev = lastSfxTimestamp[key], (now - prev) * 1000.0 < cooldownMs {
            return false
        }
        lastSfxTimestamp[key] = now
        return true
    }

    private func playMp3Sfx(
        key: String,
        defaultRelPath: String,
        defaultVolume: Float,
        defaultSemitones: Float,
        defaultJitter: Float,
        defaultCooldownMs: Double,
        pan: Float
    ) -> Bool {
        guard !isMuted else { return true }
        let entry = manifest?.sfx?[key]
        let paths = entry?.src?.paths ?? [defaultRelPath]
        guard let firstExisting = paths.compactMap({ assets.audioURL(relativePath: $0) }).first else {
            return false
        }

        let cooldown = entry?.cooldownMs ?? defaultCooldownMs
        guard checkCooldown(key: key, cooldownMs: cooldown) else { return true }

        // Prune finished players
        activeSfxPlayers.removeAll { !$0.isPlaying }
        if activeSfxPlayers.count >= 8 {
            activeSfxPlayers.first?.stop()
            activeSfxPlayers.removeFirst()
        }

        do {
            let player = try AVAudioPlayer(contentsOf: firstExisting)
            player.enableRate = true
            let baseSemi = entry?.pitchSemitones ?? defaultSemitones
            let jitter = entry?.pitchJitter ?? defaultJitter
            let randomShift = jitter > 0 ? Float.random(in: -jitter...jitter) : 0.0
            let rate = Float(pow(2.0, Double(baseSemi + randomShift) / 12.0))
            player.rate = max(0.5, min(2.0, rate))
            player.volume = min(1.0, max(0.0, entry?.volume ?? defaultVolume))
            player.pan = max(-1.0, min(1.0, pan))
            player.prepareToPlay()
            player.play()
            activeSfxPlayers.append(player)
            return true
        } catch {
            return false
        }
    }

    private func playSynthBuffer(
        _ buffer: AVAudioPCMBuffer?,
        volume: Float,
        pan: Float,
        cooldownKey: String,
        cooldownMs: Double
    ) {
        guard !isMuted, let buffer else { return }
        guard checkCooldown(key: cooldownKey, cooldownMs: cooldownMs) else { return }
        if !engine.isRunning {
            ensureEngineRunning()
        }
        guard engineReady, engine.isRunning, !playerNodes.isEmpty else { return }

        let node = playerNodes[nextNodeIndex % playerNodes.count]
        nextNodeIndex += 1
        node.stop()
        node.volume = volume
        node.pan = max(-1.0, min(1.0, pan))
        node.scheduleBuffer(buffer, at: nil, options: [], completionHandler: nil)
        node.play()
    }

    // MARK: - Procedural PCM Synthesis

    private func buildSynthBuffers() {
        bufDeploy = synthesize(duration: 0.19) { t, dur in
            let env = exp(-t * 16.0) * min(1.0, t / 0.008)
            let freq = 420.0 + 360.0 * (t / dur)
            let body = sin(2.0 * .pi * freq * t) * 0.65
            let sparkle = sin(2.0 * .pi * (freq * 1.5) * t) * 0.25
            return Float((body + sparkle) * env * 0.7)
        }

        bufTrapPop = synthesize(duration: 0.22) { t, _ in
            let env = exp(-t * 22.0)
            let snap = sin(2.0 * .pi * (980.0 - 520.0 * t) * t) * 0.6
            let noise = Double.random(in: -1.0...1.0) * 0.45 * exp(-t * 35.0)
            return Float((snap + noise) * env * 0.75)
        }

        bufEmpBlast = synthesize(duration: 0.48) { t, dur in
            let p = t / dur
            let env = exp(-t * 6.5) * min(1.0, t / 0.005)
            let subFreq = 190.0 * pow(0.28, p)
            let sub = sin(2.0 * .pi * subFreq * t) * 0.75
            let zapFreq = 1200.0 * pow(0.18, p)
            let zap = sin(2.0 * .pi * zapFreq * t + sin(2.0 * .pi * 42.0 * t) * 2.5) * 0.35
            return Float((sub + zap) * env * 0.8)
        }

        bufSummon = synthesize(duration: 0.36) { t, _ in
            let notes: [Double] = [523.25, 659.25, 783.99, 1046.5]
            let step = min(notes.count - 1, Int(t / 0.075))
            let localT = t - Double(step) * 0.075
            let env = exp(-localT * 14.0) * exp(-t * 2.4)
            let sig = sin(2.0 * .pi * notes[step] * t) + 0.3 * sin(4.0 * .pi * notes[step] * t)
            return Float(sig * env * 0.48)
        }

        bufBite = synthesize(duration: 0.11) { t, _ in
            let env = exp(-t * 36.0)
            let pitch = 440.0 - 260.0 * t
            let tone = sin(2.0 * .pi * pitch * t) * 0.5
            let crunch = Double.random(in: -1.0...1.0) * 0.55
            return Float((tone + crunch) * env * 0.65)
        }

        bufCrown = synthesize(duration: 0.72) { t, _ in
            let env = exp(-t * 3.2) * min(1.0, t / 0.01)
            let boom = sin(2.0 * .pi * (110.0 * exp(-t * 3.0)) * t) * exp(-t * 8.0) * 0.75
            let chord = (
                sin(2.0 * .pi * 523.25 * t)
                + sin(2.0 * .pi * 659.25 * t)
                + sin(2.0 * .pi * 783.99 * t)
            ) * 0.28
            return Float((boom + chord) * env * 0.75)
        }

        bufWin = synthesize(duration: 0.95) { t, _ in
            let freqs: [Double] = [523.25, 659.25, 783.99, 1046.5]
            let idx = min(freqs.count - 1, Int(t / 0.18))
            let lt = t - Double(idx) * 0.18
            let env = exp(-lt * 5.0) * (t < 0.85 ? 1.0 : max(0.0, (0.95 - t) / 0.1))
            let s = sin(2.0 * .pi * freqs[idx] * t) + 0.35 * sin(2.0 * .pi * freqs[idx] * 2.0 * t)
            return Float(s * env * 0.5)
        }

        bufLose = synthesize(duration: 0.85) { t, _ in
            let freqs: [Double] = [392.0, 349.23, 311.13, 261.63]
            let idx = min(freqs.count - 1, Int(t / 0.2))
            let lt = t - Double(idx) * 0.2
            let env = exp(-lt * 4.5) * exp(-t * 1.4)
            let s = sin(2.0 * .pi * freqs[idx] * t) * 0.65
            return Float(s * env * 0.55)
        }

        bufTowerFire = synthesize(duration: 0.18) { t, _ in
            let env = exp(-t * 22.0)
            let punch = sin(2.0 * .pi * (220.0 * exp(-t * 10.0)) * t) * 0.7
            let pop = Double.random(in: -1.0...1.0) * 0.35 * exp(-t * 42.0)
            return Float((punch + pop) * env * 0.8)
        }

        bufTowerHit = synthesize(duration: 0.16) { t, _ in
            let env = exp(-t * 24.0)
            let thud = sin(2.0 * .pi * (140.0 * exp(-t * 8.0)) * t) * 0.75
            let grit = Double.random(in: -1.0...1.0) * 0.28 * exp(-t * 35.0)
            return Float((thud + grit) * env * 0.75)
        }

        bufCountdownTick = synthesize(duration: 0.09) { t, _ in
            let env = exp(-t * 42.0) * min(1.0, t / 0.003)
            let ping = sin(2.0 * .pi * 1046.5 * t) * 0.7 + sin(2.0 * .pi * 1568.0 * t) * 0.3
            return Float(ping * env * 0.65)
        }
    }

    private func synthesize(duration: Double, generator: (Double, Double) -> Float) -> AVAudioPCMBuffer? {
        guard let format = synthFormat else { return nil }
        let frameCount = AVAudioFrameCount(max(1, Int(duration * sampleRate)))
        guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: frameCount) else {
            return nil
        }
        buffer.frameLength = frameCount
        guard let channels = buffer.floatChannelData else { return nil }
        let left = channels[0]
        let right = channels[1]
        for i in 0..<Int(frameCount) {
            let t = Double(i) / sampleRate
            let sample = max(-0.98, min(0.98, generator(t, duration)))
            left[i] = sample
            right[i] = sample
        }
        return buffer
    }
}
