import Foundation
import Vision
import CoreImage
import AppKit

let args = CommandLine.arguments
guard args.count >= 3 else {
    fputs("Usage: swift segment_plates.swift <input_dir> <output_dir>\n", stderr)
    exit(1)
}

let inputDir = URL(fileURLWithPath: args[1])
let outputDir = URL(fileURLWithPath: args[2])
try FileManager.default.createDirectory(at: outputDir, withIntermediateDirectories: true)

let ids = ["01a", "01b", "02a", "02b", "03a", "03b", "04a", "04b", "05a", "05b"]
let ciContext = CIContext(options: [.useSoftwareRenderer: false])

for id in ids {
    let inUrl = inputDir.appendingPathComponent("plate_\(id)_hd.jpg")
    let outUrl = outputDir.appendingPathComponent("mask_\(id).png")
    guard let ciImage = CIImage(contentsOf: inUrl) else {
        fputs("Failed to load \(inUrl.path)\n", stderr)
        exit(1)
    }

    let request = VNGenerateForegroundInstanceMaskRequest()
    let handler = VNImageRequestHandler(ciImage: ciImage, options: [:])
    try handler.perform([request])

    guard let obs = request.results?.first else {
        fputs("No foreground mask for \(id)\n", stderr)
        // Write empty black mask
        let extent = ciImage.extent
        let black = CIImage(color: .black).cropped(to: extent)
        if let cg = ciContext.createCGImage(black, from: extent) {
            let rep = NSBitmapImageRep(cgImage: cg)
            try rep.representation(using: .png, properties: [:])?.write(to: outUrl)
        }
        continue
    }

    // Generate scaled mask for all foreground instances; build_layers.mjs will intersect with ROI blobs
    let maskPixelBuffer = try obs.generateScaledMaskForImage(forInstances: obs.allInstances, from: handler)
    let maskCI = CIImage(cvPixelBuffer: maskPixelBuffer)
    // Ensure grayscale output matching ciImage.extent
    let extent = ciImage.extent
    let sx = extent.width / maskCI.extent.width
    let sy = extent.height / maskCI.extent.height
    let scaledMask = maskCI.transformed(by: CGAffineTransform(scaleX: sx, y: sy)).cropped(to: extent)

    guard let cg = ciContext.createCGImage(scaledMask, from: extent) else {
        fputs("Failed to render mask CGImage for \(id)\n", stderr)
        exit(1)
    }
    let rep = NSBitmapImageRep(cgImage: cg)
    guard let pngData = rep.representation(using: .png, properties: [:]) else {
        fputs("Failed to encode PNG for \(id)\n", stderr)
        exit(1)
    }
    try pngData.write(to: outUrl)
    print("Segmented \(id): \(obs.allInstances.count) instance(s) -> \(outUrl.lastPathComponent)")
}
