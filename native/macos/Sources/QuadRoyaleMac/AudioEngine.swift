import AVFoundation
import Foundation

// MARK: - Audio Manifest Parsing (optional public/audio/manifest.json)

private struct AudioManifestJSON: Decodable {
    struct IntroTrackEntry: Decodable {
        let src: String?
        let delayMs: Double?
        let volume: Float?
        let pitchSemitones: Float?
    }

    struct IntroConfig: Decodable {
        let splashSrc: String?
        let jingle: IntroTrackEntry?
        let bark: IntroTrackEntry?
    }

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

    let intro: IntroConfig?
    let bgm: [String: BgmEntry]?
    let sfx: [String: SfxEntry]?
}

struct SplashIntroTiming {
    let stage1CutMs: Int
    let barkDelayMs: Int
    let totalDurationMs: Int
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
    private var activeIntroPlayers: [AVAudioPlayer] = []
    private var introSynthNode: AVAudioPlayerNode?
    private var introFileNode: AVAudioPlayerNode?
    private var introVarispeed: AVAudioUnitVarispeed?
    private var introSeq: Int = 0
    private var lastSfxTimestamp: [String: TimeInterval] = [:]
    private var manifest: AudioManifestJSON?

    // Pre-synthesized PCM buffers for zero-latency procedural SFX & Splash Intro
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
    private var bufSplashFanfare: AVAudioPCMBuffer?
    private var bufSplashBarkFallback: AVAudioPCMBuffer?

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
            stopSplashIntro()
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
        stopSplashIntro()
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

    func ensureReady() {
        if !isMuted {
            ensureEngineRunning()
        }
    }

    // MARK: - Splash Intro Ceremony Audio (1:1 Campus Fanfare + bark.mp3)

    @discardableResult
    func playSplashIntro(onBarkTrigger: (@MainActor () -> Void)? = nil) -> SplashIntroTiming {
        stopSplashIntro()
        stopBgm()
        introSeq += 1
        let seq = introSeq

        let jingleCfg = manifest?.intro?.jingle
        let jinglePath = jingleCfg?.src ?? "audio/intro/jingle.mp3"
        let jingleVol = min(1.0, max(0.0, jingleCfg?.volume ?? 1.0))
        let jingleSemi = jingleCfg?.pitchSemitones ?? -4.0

        let barkCfg = manifest?.intro?.bark
        let barkPath = barkCfg?.src ?? "audio/intro/bark.mp3"
        let rawBarkDelay = max(200, Int((barkCfg?.delayMs ?? 2150.0).rounded()))

        let jingleRate = min(4.0, max(0.25, pow(2.0, Double(jingleSemi) / 12.0)))
        let jingleUrl = assets.audioURL(relativePath: jinglePath)
        let jingleFile = jingleUrl.flatMap { try? AVAudioFile(forReading: $0) }
        let barkUrl = assets.audioURL(relativePath: barkPath)
        let barkFile = barkUrl.flatMap { try? AVAudioFile(forReading: $0) }

        let usedCustomJingle = (jingleFile != nil)
        let stage1CutMs = usedCustomJingle
            ? max(1200, Int(((1.79 / jingleRate) * 1000.0).rounded()))
            : 2100

        let jingleEndMs: Int
        if let jf = jingleFile {
            let rawSec = Double(jf.length) / max(1.0, jf.processingFormat.sampleRate)
            jingleEndMs = max(1200, Int(((rawSec / jingleRate) * 1000.0).rounded()))
        } else {
            jingleEndMs = 2100
        }
        let barkDurMs: Int
        if let bf = barkFile {
            let rawSec = Double(bf.length) / max(1.0, bf.processingFormat.sampleRate)
            barkDurMs = max(400, Int((rawSec * 1000.0).rounded()))
        } else {
            barkDurMs = 950
        }
        let barkEndMs = rawBarkDelay + barkDurMs
        let totalDurationMs = max(
            stage1CutMs + 1800,
            Int((Double(max(jingleEndMs, barkEndMs)) - 180.0).rounded())
        )
        let barkDelayMs = max(200, min(totalDurationMs - 200, rawBarkDelay))

        if !isMuted {
            if let url = jingleUrl {
                if !playIntroFile(url: url, volume: jingleVol, pitchSemitones: jingleSemi) {
                    if let player = makeIntroPlayer(url: url, volume: jingleVol, pitchSemitones: jingleSemi) {
                        player.play()
                        activeIntroPlayers.append(player)
                    } else {
                        playIntroSynthBuffer(bufSplashFanfare, volume: min(1.0, 0.72 * jingleVol))
                    }
                }
            } else {
                playIntroSynthBuffer(bufSplashFanfare, volume: min(1.0, 0.72 * jingleVol))
            }
        }

        Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(barkDelayMs) * 1_000_000)
            guard let self, self.introSeq == seq else { return }
            onBarkTrigger?()
            self.playIntroBark()
        }

        return SplashIntroTiming(
            stage1CutMs: stage1CutMs,
            barkDelayMs: barkDelayMs,
            totalDurationMs: totalDurationMs
        )
    }

    func stopSplashIntro() {
        introSeq += 1
        introSynthNode?.stop()
        introFileNode?.stop()
        for p in activeIntroPlayers {
            p.stop()
        }
        activeIntroPlayers.removeAll()
    }

    private func playIntroBark() {
        guard !isMuted else { return }
        let barkCfg = manifest?.intro?.bark
        let barkPath = barkCfg?.src ?? "audio/intro/bark.mp3"
        let barkVol = min(1.0, max(0.0, barkCfg?.volume ?? 1.0))
        let barkSemi = barkCfg?.pitchSemitones ?? 0.0

        if let url = assets.audioURL(relativePath: barkPath),
           let player = makeIntroPlayer(url: url, volume: barkVol, pitchSemitones: barkSemi) {
            player.play()
            activeIntroPlayers.append(player)
        } else {
            playIntroSynthBuffer(bufSplashBarkFallback, volume: 0.75 * barkVol)
        }
    }

    private func makeIntroPlayer(url: URL, volume: Float, pitchSemitones: Float) -> AVAudioPlayer? {
        guard let player = try? AVAudioPlayer(contentsOf: url) else { return nil }
        player.enableRate = true
        let rate = Float(pow(2.0, Double(pitchSemitones) / 12.0))
        player.rate = max(0.5, min(2.0, rate))
        player.volume = volume
        player.prepareToPlay()
        return player
    }

    private func playIntroSynthBuffer(_ buffer: AVAudioPCMBuffer?, volume: Float) {
        guard !isMuted, let buffer, let node = introSynthNode else { return }
        if !engine.isRunning {
            ensureEngineRunning()
        }
        guard engineReady, engine.isRunning else { return }
        node.stop()
        node.volume = volume
        node.pan = 0.0
        node.scheduleBuffer(buffer, at: nil, options: [], completionHandler: nil)
        node.play()
    }

    @discardableResult
    func fadeInBgm(_ track: BgmTrack, duration: TimeInterval = 0.85) -> Bool {
        let ok = playBgm(track, restart: false)
        if ok, !isMuted, let player = bgmPlayer {
            let targetVol = player.volume
            player.volume = 0.01
            player.setVolume(targetVol, fadeDuration: max(0.05, duration))
        }
        return ok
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
        let introNode = AVAudioPlayerNode()
        engine.attach(introNode)
        engine.connect(introNode, to: engine.mainMixerNode, format: format)
        self.introSynthNode = introNode

        let fileNode = AVAudioPlayerNode()
        let varispeed = AVAudioUnitVarispeed()
        engine.attach(fileNode)
        engine.attach(varispeed)
        engine.connect(fileNode, to: varispeed, format: format)
        engine.connect(varispeed, to: engine.mainMixerNode, format: nil)
        self.introFileNode = fileNode
        self.introVarispeed = varispeed

        engine.mainMixerNode.outputVolume = 0.9
        ensureEngineRunning()
    }

    @discardableResult
    private func playIntroFile(url: URL, volume: Float, pitchSemitones: Float) -> Bool {
        guard !isMuted else { return false }
        if !engine.isRunning {
            ensureEngineRunning()
        }
        guard engineReady,
              engine.isRunning,
              let fileNode = introFileNode,
              let varispeed = introVarispeed,
              let file = try? AVAudioFile(forReading: url) else {
            return false
        }
        fileNode.stop()
        engine.disconnectNodeOutput(fileNode)
        engine.connect(fileNode, to: varispeed, format: file.processingFormat)
        varispeed.rate = Float(max(0.25, min(4.0, pow(2.0, Double(pitchSemitones) / 12.0))))
        fileNode.volume = min(1.0, max(0.0, volume))
        fileNode.scheduleFile(file, at: nil, completionHandler: nil)
        fileNode.play()
        return true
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

        // 1:1 Campus Chime + Marimba + D-major-9th Fanfare (matching client/audio.ts playSynthCampusFanfare)
        let jingleSemi = Double(manifest?.intro?.jingle?.pitchSemitones ?? -4.0)
        let fanfareRate = max(0.25, min(4.0, pow(2.0, jingleSemi / 12.0)))
        let tScale = jingleSemi < 0 ? min(1.25, 1.0 / sqrt(fanfareRate)) : 1.0
        bufSplashFanfare = synthesize(duration: 2.45) { t, _ in
            var mix = 0.0
            // Beat 1: Campus kick/snare thump
            if t < 0.22 {
                let fThump = 185.0 * fanfareRate * exp(-t * 5.2)
                let env = exp(-t * 22.0) * min(1.0, t / 0.01)
                mix += sin(2.0 * .pi * fThump * t) * env * 0.42
            }
            // Phase 1: 4-note ascending bell arpeggio (D5 -> F#5 -> A5 -> D6)
            let chimeNotes: [Double] = [587.33, 739.99, 880.0, 1174.66]
            let chimeTimes: [Double] = [0.02, 0.12, 0.22, 0.34]
            for i in 0..<chimeNotes.count {
                let dt = t - chimeTimes[i] * tScale
                if dt >= 0 && dt < 0.48 {
                    let f = chimeNotes[i] * fanfareRate
                    let env = exp(-dt * 9.5) * min(1.0, dt / 0.008)
                    let gain = (i == 3) ? 0.34 : 0.24
                    let wave = sin(2.0 * .pi * f * dt) + 0.28 * sin(4.0 * .pi * f * dt)
                    mix += wave * env * gain
                }
            }
            // Phase 2: Playful marimba turnaround (B5 -> A5 -> F#5)
            let bounceNotes: [Double] = [987.77, 880.0, 739.99]
            let bounceTimes: [Double] = [0.50, 0.64, 0.78]
            for i in 0..<bounceNotes.count {
                let dt = t - bounceTimes[i] * tScale
                if dt >= 0 && dt < 0.36 {
                    let f = bounceNotes[i] * fanfareRate
                    let env = exp(-dt * 12.0) * min(1.0, dt / 0.01)
                    let wave = sin(2.0 * .pi * (f * 0.5) * dt) + 0.6 * sin(2.0 * .pi * f * dt)
                    mix += wave * env * 0.22
                }
            }
            // Phase 3: Triumphant resolving D-major-9th warm brass/chime chord
            let chordStart = 0.98 * tScale
            let dtChord = t - chordStart
            if dtChord >= 0 && dtChord < 1.35 {
                let padEnv = exp(-dtChord * 3.1) * min(1.0, dtChord / 0.06)
                let bass = sin(2.0 * .pi * 146.83 * fanfareRate * dtChord)
                    + 0.75 * sin(2.0 * .pi * 293.66 * fanfareRate * dtChord)
                mix += bass * padEnv * 0.20

                let chordFreqs: [Double] = [587.33, 739.99, 880.0, 1174.66, 1318.51]
                let bellEnv = exp(-dtChord * 6.5) * min(1.0, dtChord / 0.012)
                for fBase in chordFreqs {
                    let f = fBase * fanfareRate
                    let detune = sin(2.0 * .pi * f * 1.003 * dtChord) + sin(2.0 * .pi * f * 0.997 * dtChord)
                    mix += detune * padEnv * 0.065 + sin(2.0 * .pi * f * dtChord) * bellEnv * 0.08
                }
            }
            return Float(tanh(mix * 1.15) * 0.85)
        }

        // Fallback 3-bark canine burst (used only if public/audio/intro/bark.mp3 is unavailable)
        bufSplashBarkFallback = synthesize(duration: 0.98) { t, _ in
            let barks: [(offset: Double, peak: Double, end: Double, dur: Double, amp: Double)] = [
                (0.00, 275.0, 112.0, 0.21, 0.95),
                (0.27, 310.0, 128.0, 0.20, 0.88),
                (0.57, 265.0, 98.0, 0.32, 1.00)
            ]
            var out = 0.0
            for b in barks {
                let dt = t - b.offset
                if dt >= 0 && dt < b.dur {
                    let p = dt / b.dur
                    let f = b.peak + (b.end - b.peak) * p
                    let env = sin(min(1.0, dt / 0.025) * .pi * 0.5) * exp(-p * 3.2)
                    let harmonic = sin(2.0 * .pi * f * dt)
                        + 0.55 * sin(4.0 * .pi * f * dt)
                        + 0.32 * sin(6.0 * .pi * f * dt)
                    let grit = Double.random(in: -0.22...0.22) * exp(-p * 5.0)
                    out += tanh((harmonic * 0.65 + grit) * 1.8) * env * b.amp * 0.62
                }
            }
            return Float(out)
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
