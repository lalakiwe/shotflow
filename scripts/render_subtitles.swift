import Foundation
import AppKit
import CoreGraphics

struct Cue {
    let index: Int
    let start: Double
    let end: Double
    let text: String
}

func parseTime(_ s: String) -> Double {
    let cleaned = s.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: ",", with: ".")
    let parts = cleaned.split(separator: ":")
    guard parts.count == 3,
          let h = Double(parts[0]),
          let m = Double(parts[1]),
          let sec = Double(parts[2]) else { return 0 }
    return h * 3600 + m * 60 + sec
}

func parseSRT(_ path: String) -> [Cue] {
    guard let raw = try? String(contentsOfFile: path, encoding: .utf8) else { return [] }
    let blocks = raw.replacingOccurrences(of: "\r\n", with: "\n")
        .components(separatedBy: "\n\n")
    var cues: [Cue] = []
    for block in blocks {
        let lines = block.split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
        guard lines.count >= 2 else { continue }
        var timeLineIdx = 0
        if Int(lines[0].trimmingCharacters(in: .whitespaces)) != nil && lines.count >= 3 {
            timeLineIdx = 1
        }
        let timeLine = lines[timeLineIdx]
        guard timeLine.contains("-->") else { continue }
        let times = timeLine.components(separatedBy: "-->")
        guard times.count == 2 else { continue }
        let start = parseTime(times[0])
        let end = parseTime(times[1])
        let text = lines[(timeLineIdx + 1)...]
            .joined(separator: "\n") // the author's line break is kept (joining with a space put a gap inside Chinese sentences)
            .replacingOccurrences(of: "<[^>]+>", with: "", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        if !text.isEmpty {
            cues.append(Cue(index: cues.count + 1, start: start, end: end, text: text))
        }
    }
    return cues
}

func renderCuePNG(_ cue: Cue, width: Int, height: Int, fontSize: CGFloat, outPath: String) -> Bool {
    let colorSpace = CGColorSpaceCreateDeviceRGB()
    guard let ctx = CGContext(
        data: nil,
        width: width,
        height: height,
        bitsPerComponent: 8,
        bytesPerRow: width * 4,
        space: colorSpace,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ) else { return false }

    ctx.clear(CGRect(x: 0, y: 0, width: width, height: height))

    let nsCtx = NSGraphicsContext(cgContext: ctx, flipped: false)
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = nsCtx

    // Font: SHOTFLOW_SUB_FONT (a font name such as "PingFangTC-Semibold") if set; otherwise PingFang TC for
    // Chinese, Japanese and Korean text and Helvetica Neue for the rest; the system font if neither is found.
    let wanted = ProcessInfo.processInfo.environment["SHOTFLOW_SUB_FONT"].flatMap { $0.isEmpty ? nil : $0 }
    let hasCJK = cue.text.unicodeScalars.contains { (0x3040...0x30FF).contains($0.value) || (0x3400...0x9FFF).contains($0.value) || (0xAC00...0xD7AF).contains($0.value) }
    let font = wanted.flatMap { NSFont(name: $0, size: fontSize) }
        ?? NSFont(name: hasCJK ? "PingFangTC-Medium" : "Helvetica Neue", size: fontSize)
        ?? NSFont.systemFont(ofSize: fontSize, weight: .medium)
    let boldFont = wanted.flatMap { NSFont(name: $0, size: fontSize) }
        ?? NSFont(name: hasCJK ? "PingFangTC-Semibold" : "Helvetica Neue Bold", size: fontSize)
        ?? NSFont.systemFont(ofSize: fontSize, weight: .bold)

    let para = NSMutableParagraphStyle()
    para.alignment = .center
    para.lineBreakMode = .byWordWrapping
    para.lineSpacing = fontSize * 0.22

    let shadow = NSShadow()
    shadow.shadowColor = NSColor(calibratedWhite: 0, alpha: 0.45)
    shadow.shadowOffset = NSSize(width: 0, height: -1.5)
    shadow.shadowBlurRadius = 3.0

    let baseAttrs: [NSAttributedString.Key: Any] = [
        .font: font,
        .foregroundColor: NSColor(calibratedRed: 0.985, green: 0.975, blue: 0.955, alpha: 1.0),
        .paragraphStyle: para,
        .shadow: shadow
    ]

    let attrStr = NSMutableAttributedString(string: cue.text, attributes: baseAttrs)
    let brandTerms = (ProcessInfo.processInfo.environment["SHOTFLOW_BRAND_TERMS"] ?? "")
        .split(separator: ",")
        .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
        .filter { !$0.isEmpty }
    let brandColor = NSColor(calibratedRed: 1.0, green: 0.83, blue: 0.45, alpha: 1.0)
    let nsText = cue.text as NSString
    for term in brandTerms {
        var searchRange = NSRange(location: 0, length: nsText.length)
        while searchRange.location < nsText.length {
            let found = nsText.range(of: term, options: .caseInsensitive, range: searchRange)
            if found.location == NSNotFound { break }
            attrStr.addAttributes([
                .font: boldFont,
                .foregroundColor: brandColor
            ], range: found)
            let nextLoc = found.location + found.length
            searchRange = NSRange(location: nextLoc, length: nsText.length - nextLoc)
        }
    }
    let maxTextWidth = CGFloat(width) * 0.78
    let bounding = attrStr.boundingRect(
        with: NSSize(width: maxTextWidth, height: CGFloat(height) * 0.35),
        options: [.usesLineFragmentOrigin, .usesFontLeading]
    )

    let padX: CGFloat = fontSize * 0.75
    let padY: CGFloat = fontSize * 0.45
    let boxW = ceil(bounding.width) + padX * 2
    let boxH = ceil(bounding.height) + padY * 2
    // Portrait video: platform UI covers roughly the bottom 20%, so the pill sits above it (see engine/layout.mjs safe zones).
    let bottomMargin = CGFloat(height) * (height > width ? 0.21 : 0.15)

    let boxRect = NSRect(
        x: (CGFloat(width) - boxW) / 2.0,
        y: bottomMargin,
        width: boxW,
        height: boxH
    )

    let pillPath = NSBezierPath(roundedRect: boxRect, xRadius: fontSize * 0.42, yRadius: fontSize * 0.42)
    NSColor(calibratedRed: 0.10, green: 0.09, blue: 0.08, alpha: 0.68).setFill()
    pillPath.fill()

    let textRect = NSRect(
        x: boxRect.origin.x + padX,
        y: boxRect.origin.y + padY - 1,
        width: ceil(bounding.width),
        height: ceil(bounding.height)
    )
    attrStr.draw(with: textRect, options: [.usesLineFragmentOrigin, .usesFontLeading])

    NSGraphicsContext.restoreGraphicsState()

    guard let cgImage = ctx.makeImage() else { return false }
    let rep = NSBitmapImageRep(cgImage: cgImage)
    guard let pngData = rep.representation(using: .png, properties: [:]) else { return false }
    do {
        try pngData.write(to: URL(fileURLWithPath: outPath))
        return true
    } catch {
        return false
    }
}

guard CommandLine.arguments.count >= 5 else {
    fputs("Usage: render_subtitles.swift <srt_path> <out_dir> <width> <height> [font_size]\n", stderr)
    exit(1)
}

let srtPath = CommandLine.arguments[1]
let outDir = CommandLine.arguments[2]
let width = Int(CommandLine.arguments[3]) ?? 1080
let height = Int(CommandLine.arguments[4]) ?? 1920
// Text size: 5% of the frame's short side (54 px on 1080), the same as Mode 1B's bold captions, so it reads on a phone.
// Override with the fifth argument or SHOTFLOW_SUB_FONT_SIZE (pixels).
let defaultFont = max(12.0, round(CGFloat(min(width, height)) * 0.05))
let sizeText = CommandLine.arguments.count >= 6 ? CommandLine.arguments[5] : (ProcessInfo.processInfo.environment["SHOTFLOW_SUB_FONT_SIZE"] ?? "")
let fontSize = Double(sizeText).flatMap { $0 >= 8 ? CGFloat($0) : nil } ?? defaultFont

let cues = parseSRT(srtPath)
try? FileManager.default.createDirectory(atPath: outDir, withIntermediateDirectories: true)

var manifest: [[String: Any]] = []
for cue in cues {
    let filename = String(format: "sub_%03d.png", cue.index)
    let outPath = (outDir as NSString).appendingPathComponent(filename)
    if renderCuePNG(cue, width: width, height: height, fontSize: fontSize, outPath: outPath) {
        manifest.append([
            "file": outPath,
            "start": cue.start,
            "end": cue.end
        ])
    }
}

if let json = try? JSONSerialization.data(withJSONObject: manifest, options: []),
   let str = String(data: json, encoding: .utf8) {
    print(str)
}
