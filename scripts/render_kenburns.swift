import Foundation
import AppKit
import CoreGraphics

guard CommandLine.arguments.count >= 8 else {
    fputs("Usage: render_kenburns.swift <image_path> <width> <height> <fps> <duration_sec> <zoom_start> <zoom_end> [pan_x_start pan_x_end [pan_y_start pan_y_end]]\n", stderr)
    exit(1)
}

let imagePath = CommandLine.arguments[1]
let width = Int(CommandLine.arguments[2]) ?? 1080
let height = Int(CommandLine.arguments[3]) ?? 1920
let fps = Double(CommandLine.arguments[4]) ?? 30.0
let duration = Double(CommandLine.arguments[5]) ?? 5.0
let zoomStart = Double(CommandLine.arguments[6]) ?? 1.0
let zoomEnd = Double(CommandLine.arguments[7]) ?? 1.12
// Optional pan, as a fraction of the available slack on each axis: -1 = left/top edge, 0 = centered, +1 = right/bottom edge.
func optionalArg(_ index: Int) -> Double {
    guard CommandLine.arguments.count > index, let v = Double(CommandLine.arguments[index]) else { return 0.0 }
    return max(-1.0, min(1.0, v))
}
let panX0 = optionalArg(8)
let panX1 = optionalArg(9)
let panY0 = optionalArg(10)
let panY1 = optionalArg(11)

guard let nsImage = NSImage(contentsOfFile: imagePath),
      let cgImage = nsImage.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
    fputs("Failed to load image: \(imagePath)\n", stderr)
    exit(2)
}

// Tell the user when a still loses a lot of picture to the aspect-fill crop (stderr; stdout carries raw frames).
if let label = ProcessInfo.processInfo.environment["SHOTFLOW_CROP_NOTE"], !label.isEmpty {
    let srcAspect = Double(cgImage.width) / Double(cgImage.height)
    let outAspect = Double(width) / Double(height)
    let kept = srcAspect > outAspect ? outAspect / srcAspect : srcAspect / outAspect
    let cropPct = Int(((1.0 - kept) * 100.0).rounded())
    if cropPct >= 20 {
        let name = (imagePath as NSString).lastPathComponent
        fputs("  Note: \(name) is \(cgImage.width)x\(cgImage.height); about \(cropPct)% of it falls outside the \(label) frame (pan segments sweep across it, zoom segments crop to the center).\n", stderr)
    }
}

let totalFrames = max(1, Int(round(duration * fps)))
let bytesPerRow = width * 4
let colorSpace = CGColorSpaceCreateDeviceRGB()
let bitmapInfo = CGBitmapInfo.byteOrder32Little.rawValue | CGImageAlphaInfo.premultipliedFirst.rawValue

guard let ctx = CGContext(
    data: nil,
    width: width,
    height: height,
    bitsPerComponent: 8,
    bytesPerRow: bytesPerRow,
    space: colorSpace,
    bitmapInfo: bitmapInfo
), let dataPtr = ctx.data else {
    fputs("Failed to create CGContext\n", stderr)
    exit(3)
}

ctx.interpolationQuality = .high

let imgW = Double(cgImage.width)
let imgH = Double(cgImage.height)
let outW = Double(width)
let outH = Double(height)

// Aspect-fill base dimensions
let baseScale = max(outW / imgW, outH / imgH)
let baseW = imgW * baseScale
let baseH = imgH * baseScale

let byteCount = bytesPerRow * height
let stdoutHandle = FileHandle.standardOutput

for f in 0..<totalFrames {
    let t = totalFrames > 1 ? Double(f) / Double(totalFrames - 1) : 0.0
    // Smooth cosine ease-in-out
    let eased = 0.5 - 0.5 * cos(.pi * t)
    let zoom = zoomStart + (zoomEnd - zoomStart) * eased

    let drawW = baseW * zoom
    let drawH = baseH * zoom
    // Slack is how far the scaled image extends past the frame on each side; panning moves within it,
    // so the frame is always fully covered.
    let panX = panX0 + (panX1 - panX0) * eased
    let panY = panY0 + (panY1 - panY0) * eased
    let slackX = max(0.0, (drawW - outW) * 0.5)
    let slackY = max(0.0, (drawH - outH) * 0.5)
    let drawX = (outW - drawW) * 0.5 - panX * slackX
    let drawY = (outH - drawH) * 0.5 + panY * slackY

    ctx.clear(CGRect(x: 0, y: 0, width: outW, height: outH))
    ctx.draw(cgImage, in: CGRect(x: drawX, y: drawY, width: drawW, height: drawH))

    let frameData = Data(bytesNoCopy: dataPtr, count: byteCount, deallocator: .none)
    stdoutHandle.write(frameData)
}
