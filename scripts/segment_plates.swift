import Foundation
import Vision
import CoreImage
import AppKit

/// Generic macOS Vision foreground instance segmentation for ShotFlow.
/// Usage:
///   swift segment_plates.swift <input_file_or_dir> <output_dir> [--split-instances] [--json]
let args = Array(CommandLine.arguments.dropFirst())
let flags = Set(args.filter { $0.hasPrefix("--") })
let positional = args.filter { !$0.hasPrefix("--") }

guard positional.count >= 2 else {
    fputs("Usage: swift segment_plates.swift <input_file_or_dir> <output_dir> [--split-instances] [--json]\n", stderr)
    exit(1)
}

let inputURL = URL(fileURLWithPath: positional[0])
let outputDir = URL(fileURLWithPath: positional[1])
let splitInstances = flags.contains("--split-instances")
let jsonMode = flags.contains("--json")

let fm = FileManager.default
try fm.createDirectory(at: outputDir, withIntermediateDirectories: true)

let allowedExts = Set(["png", "jpg", "jpeg", "webp"])
var inputFiles: [URL] = []
var isDir: ObjCBool = false
if fm.fileExists(atPath: inputURL.path, isDirectory: &isDir) {
    if isDir.boolValue {
        let items = try fm.contentsOfDirectory(at: inputURL, includingPropertiesForKeys: nil)
        inputFiles = items
            .filter { allowedExts.contains($0.pathExtension.lowercased()) }
            .sorted { $0.lastPathComponent.localizedStandardCompare($1.lastPathComponent) == .orderedAscending }
    } else if allowedExts.contains(inputURL.pathExtension.lowercased()) {
        inputFiles = [inputURL]
    }
}

guard !inputFiles.isEmpty else {
    fputs("No supported images (.png/.jpg/.jpeg/.webp) found at \(inputURL.path)\n", stderr)
    exit(1)
}

let ciContext = CIContext(options: [.useSoftwareRenderer: false])

func writeMask(_ maskCI: CIImage, extent: CGRect, to url: URL) throws {
    let sx = extent.width / max(1, maskCI.extent.width)
    let sy = extent.height / max(1, maskCI.extent.height)
    let scaled = maskCI.transformed(by: CGAffineTransform(scaleX: sx, y: sy)).cropped(to: extent)
    guard let cg = ciContext.createCGImage(scaled, from: extent) else {
        throw NSError(domain: "ShotFlowSegment", code: 1, userInfo: [NSLocalizedDescriptionKey: "Failed to create CGImage"])
    }
    let rep = NSBitmapImageRep(cgImage: cg)
    guard let png = rep.representation(using: .png, properties: [:]) else {
        throw NSError(domain: "ShotFlowSegment", code: 2, userInfo: [NSLocalizedDescriptionKey: "Failed to encode PNG"])
    }
    try png.write(to: url)
}

struct SegResult: Codable {
    let source: String
    let stem: String
    let instances: Int
    let mask: String
    let instanceMasks: [String]
}

var results: [SegResult] = []

for fileURL in inputFiles {
    let stem = fileURL.deletingPathExtension().lastPathComponent
    let combinedURL = outputDir.appendingPathComponent("\(stem)_mask.png")

    guard let ciImage = CIImage(contentsOf: fileURL) else {
        fputs("Failed to load \(fileURL.path)\n", stderr)
        exit(1)
    }

    let request = VNGenerateForegroundInstanceMaskRequest()
    let handler = VNImageRequestHandler(ciImage: ciImage, options: [:])
    try handler.perform([request])

    guard let obs = request.results?.first else {
        let black = CIImage(color: .black).cropped(to: ciImage.extent)
        try writeMask(black, extent: ciImage.extent, to: combinedURL)
        results.append(SegResult(source: fileURL.path, stem: stem, instances: 0, mask: combinedURL.path, instanceMasks: []))
        if !jsonMode {
            print("Segmented \(fileURL.lastPathComponent): 0 instance(s) -> \(combinedURL.lastPathComponent)")
        }
        continue
    }

    let allBuf = try obs.generateScaledMaskForImage(forInstances: obs.allInstances, from: handler)
    try writeMask(CIImage(cvPixelBuffer: allBuf), extent: ciImage.extent, to: combinedURL)

    var instPaths: [String] = []
    if splitInstances && obs.allInstances.count > 1 {
        for (idx, instIdx) in obs.allInstances.enumerated() {
            let singleSet = IndexSet(integer: instIdx)
            let buf = try obs.generateScaledMaskForImage(forInstances: singleSet, from: handler)
            let instURL = outputDir.appendingPathComponent(String(format: "%@_mask_%02d.png", stem, idx + 1))
            try writeMask(CIImage(cvPixelBuffer: buf), extent: ciImage.extent, to: instURL)
            instPaths.append(instURL.path)
        }
    }

    results.append(SegResult(
        source: fileURL.path,
        stem: stem,
        instances: obs.allInstances.count,
        mask: combinedURL.path,
        instanceMasks: instPaths
    ))
    if !jsonMode {
        print("Segmented \(fileURL.lastPathComponent): \(obs.allInstances.count) instance(s) -> \(combinedURL.lastPathComponent)")
    }
}

if jsonMode {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.prettyPrinted]
    let data = try encoder.encode(results)
    if let jsonStr = String(data: data, encoding: .utf8) {
        print(jsonStr)
    }
}
