import Foundation
import ImageIO
import Vision

struct Player: Encodable {
    let key: String
    let title: String
    let author: String
    let captionY: Double
    let toolbar: [UInt8]
}

struct SearchText: Encodable {
    let text: String
    let left: Double
    let top: Double
    let width: Double
    let height: Double
}

struct SearchScreen: Encodable {
    let width: Int
    let height: Int
    let rows: [SearchText]
    let videoTabActive: Bool
}

func normalized(_ text: String) -> String {
    String(text.precomposedStringWithCanonicalMapping.lowercased().filter { $0.isLetter || $0.isNumber })
}

func searchTabIsActive(_ image: CGImage, _ tab: SearchText) -> Bool {
    let width = Double(image.width)
    let height = Double(image.height)
    func luma(x: Double, y: Double) -> Int? {
        let area = CGRect(x: width * (x - 0.015), y: height * y, width: width * 0.03, height: 2).integral
        guard let strip = image.cropping(to: area) else { return nil }
        var value: UInt8 = 0
        let drawn = withUnsafeMutableBytes(of: &value) { buffer -> Bool in
            guard let context = CGContext(data: buffer.baseAddress, width: 1, height: 1, bitsPerComponent: 8,
                bytesPerRow: 1, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue) else { return false }
            context.draw(strip, in: CGRect(x: 0, y: 0, width: 1, height: 1))
            return true
        }
        return drawn ? Int(value) : nil
    }
    let center = tab.left + tab.width / 2
    for y in stride(from: tab.top + tab.height + 0.009, through: min(0.2, tab.top + tab.height + 0.025), by: 0.001) {
        guard let middle = luma(x: center, y: y), let left = luma(x: center - 0.13, y: y),
            let right = luma(x: center + 0.13, y: y), let above = luma(x: center, y: y - 0.006) else { continue }
        if abs(left - right) < 28 && abs(left - above) < 28 && abs(left - middle) > 80 { return true }
    }
    return false
}

func toolbarPixels(_ image: CGImage) -> [UInt8]? {
    let width = Double(image.width)
    let height = Double(image.height)
    let area = CGRect(x: width * 0.48, y: height * 0.924, width: width * 0.49, height: height * 0.043).integral
    guard let strip = image.cropping(to: area) else { return nil }
    let columns = 24
    let rows = 8
    var pixels = [UInt8](repeating: 0, count: columns * rows)
    let drawn = pixels.withUnsafeMutableBytes { buffer -> Bool in
        guard let context = CGContext(data: buffer.baseAddress, width: columns, height: rows,
            bitsPerComponent: 8, bytesPerRow: columns, space: CGColorSpaceCreateDeviceGray(),
            bitmapInfo: CGImageAlphaInfo.none.rawValue) else { return false }
        context.interpolationQuality = .medium
        context.draw(strip, in: CGRect(x: 0, y: 0, width: columns, height: rows))
        return true
    }
    return drawn ? pixels : nil
}

let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.recognitionLanguages = ["zh-Hans", "en-US"]
request.usesLanguageCorrection = false
let search = CommandLine.arguments.count == 3 && CommandLine.arguments[2] == "search"
let region = search ? CGRect(x: 0, y: 0.035, width: 1, height: 0.93)
    : CGRect(x: 0, y: 0.005, width: 0.93, height: 0.211)
request.regionOfInterest = region
guard CommandLine.arguments.count == 2 || search else { exit(2) }
let path = URL(fileURLWithPath: CommandLine.arguments[1])
guard let source = CGImageSourceCreateWithURL(path as CFURL, nil),
    let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else { exit(2) }
try VNImageRequestHandler(cgImage: image).perform([request])

let rows = (request.results ?? []).compactMap { observation -> (String, CGRect)? in
    guard let text = observation.topCandidates(1).first?.string else { return nil }
    let box = observation.boundingBox
    return (text, CGRect(x: region.minX + box.minX * region.width, y: region.minY + box.minY * region.height,
        width: box.width * region.width, height: box.height * region.height))
}
if search {
    let visible = rows.prefix(120).map { text, box in
        SearchText(text: String(text.prefix(160)), left: box.minX, top: 1 - box.maxY, width: box.width, height: box.height)
    }
    let tab = visible.first { normalized($0.text) == "视频" && $0.left > 0.20 && $0.left < 0.45
        && $0.top > 0.125 && $0.top < 0.175 }
    let selected = tab.map { searchTabIsActive(image, $0) } ?? false
    let screen = SearchScreen(width: image.width, height: image.height, rows: visible, videoTabActive: selected)
    FileHandle.standardOutput.write(try JSONEncoder().encode(screen))
    exit(0)
}
let captions = rows.filter { text, box in
    let label = normalized(text)
    return box.midY >= 0.077 && box.midY < 0.205 && box.minX < 0.28 && label.count >= 6
        && !["作者的第一条", "合集", "作者提示", "作者声明", "个人观点", "仅供参考"].contains { label.hasPrefix($0) }
}
let top = captions.map { $0.1.midY }.max() ?? 0
let caption = captions.filter { top - $0.1.midY < 0.009 }
    .sorted { $0.1.minX < $1.1.minX }.map(\.0).joined(separator: " ")
let author = rows.first { text, box in
    let name = normalized(text.components(separatedBy: "关注").first ?? "")
    return box.midY >= 0.022 && box.midY < 0.077 && box.minX >= 0.09 && box.minX < 0.4
        && name.count >= 2 && name.contains(where: { $0.isLetter })
}?.0.components(separatedBy: "关注").first ?? ""
let identity = normalized(caption)
if identity.count >= 8, let toolbar = toolbarPixels(image) {
    let title = author.isEmpty ? caption : "\(author) · \(caption)"
    let player = Player(key: String(identity.prefix(45)), title: String(title.prefix(160)), author: normalized(author),
        captionY: top, toolbar: toolbar)
    FileHandle.standardOutput.write(try JSONEncoder().encode(player))
} else {
    FileHandle.standardOutput.write(Data("null".utf8))
}
