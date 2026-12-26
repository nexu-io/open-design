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
    let unsafe = #"https?|www\.|://|\.ai[/.:]|github|\.com|\.net|\.org|/studio|/draft|/editor|/next/|\.dmg|\.pem|\.key|private *key|certificate|token|secret|[a-z0-9+/=_-]{24,}"#
    if text.isEmpty || text.range(of: unsafe, options: .regularExpression) != nil { exit(1) }
} catch { exit(1) }
