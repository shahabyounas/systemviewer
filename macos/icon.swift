import AppKit

func render(_ pixels: Int) -> Data {
    let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: pixels, pixelsHigh: pixels,
        bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
        bytesPerRow: 0, bitsPerPixel: 0)!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)!
    let ctx = NSGraphicsContext.current!.cgContext
    ctx.scaleBy(x: CGFloat(pixels)/1024, y: CGFloat(pixels)/1024)
    let shape = NSBezierPath(roundedRect: NSRect(x: 100, y: 100, width: 824, height: 824), xRadius: 185, yRadius: 185)
    ctx.saveGState()
    ctx.setShadow(offset: CGSize(width: 0, height: -13), blur: 28, color: NSColor.black.withAlphaComponent(0.30).cgColor)
    NSColor.white.setFill()
    shape.fill()
    ctx.restoreGState()
    NSGradient(starting: NSColor(srgbRed: 0.56, green: 0.47, blue: 1, alpha: 1),
               ending: NSColor(srgbRed: 0.28, green: 0.16, blue: 0.85, alpha: 1))!.draw(in: shape, angle: -80)
    for i in 0..<3 {
        let center = 370 + CGFloat(i) * 145
        let plate = NSBezierPath()
        plate.move(to: NSPoint(x: 512, y: center + 120))
        plate.line(to: NSPoint(x: 757, y: center))
        plate.line(to: NSPoint(x: 512, y: center - 120))
        plate.line(to: NSPoint(x: 267, y: center))
        plate.close()
        plate.lineJoinStyle = .round
        plate.lineWidth = 52
        NSColor(srgbRed: 0.56 + 0.22 * CGFloat(i), green: 0.58 + 0.21 * CGFloat(i), blue: 1, alpha: 1).set()
        plate.stroke()
        plate.fill()
    }
    NSGraphicsContext.restoreGraphicsState()
    return bitmap.representation(using: .png, properties: [:])!
}

for size in [16, 32, 128, 256, 512] {
    for scale in 1...2 {
        let suffix = scale == 2 ? "@2x" : ""
        let path = "target/Viewer.iconset/icon_\(size)x\(size)\(suffix).png"
        try render(size * scale).write(to: URL(fileURLWithPath: path))
    }
}
