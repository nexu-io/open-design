import Vision
import Foundation

// Fail closed on unreadable screenshots. Never print recognized text.
let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.usesLanguageCorrection = false
let handler = VNImageRequestHandler(url: URL(fileURLWithPath: CommandLine.arguments[1]))
do {
    try handler.perform([request])
    let text = (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }.joined(separator: " ").lowercased()
        .components(separatedBy: .whitespacesAndNewlines).joined(separator: " ")
    if CommandLine.arguments.count == 3 && CommandLine.arguments[2] == "create" {
        for line in request.results ?? [] {
            let label = line.topCandidates(1).first?.string.lowercased() ?? ""
            if label.contains("what can you build") || label.contains("tab to fill") || label.contains("starter idea") {
                print(line.boundingBox.midX, 1 - line.boundingBox.midY)
                exit(0)
            }
        }
        exit(2)
    }
    if CommandLine.arguments.count == 3 {
        let flat = text.filter { $0.isLetter }
        if flat.contains("studioisunavailable") && flat.contains("tryagain") { exit(0) }
        exit(2)
    }
    let unsafe = #"https?|www\.|://|\.ai[/.:]|github|\.com|\.net|\.org|/studio|/draft|/editor|/next/|\.dmg|\.pem|\.key|private *key|certificate|token|secret|[a-z0-9+/=_-]{24,}"#
    if text.isEmpty || text.range(of: unsafe, options: .regularExpression) != nil { exit(1) }
} catch { exit(1) }
