// Homebrew's minimal FFmpeg has neither libass nor drawtext. Use the system
// AppKit bridge to rasterize each caption once, without requiring Xcode or npm
// native modules. Only JSON data crosses into this fixed program.
export const renderCaptions = String.raw`
ObjC.import('AppKit')
function run() {
  const data = $.NSString.stringWithContentsOfFileEncodingError('captions.json', $.NSUTF8StringEncoding, $())
  const { width, height, size, frames, arm64 } = JSON.parse(ObjC.unwrap(data))
  const style = $.NSMutableParagraphStyle.alloc.init
  // The JXA bridge exposes the Intel enum value (2) even on arm64 (1).
  style.alignment = arm64 ? 1 : 2
  const attrs = $.NSMutableDictionary.alloc.init
  attrs.setObjectForKey($.NSFont.fontWithNameSize('PingFangSC-Semibold', size), $.NSFontAttributeName)
  attrs.setObjectForKey(style, $.NSParagraphStyleAttributeName)
  attrs.setObjectForKey($.NSColor.whiteColor, $.NSForegroundColorAttributeName)
  attrs.setObjectForKey($.NSColor.blackColor, $.NSStrokeColorAttributeName)
  const flags = $.NSStringDrawingUsesLineFragmentOrigin
  const bounds = $.NSMakeSize(width * 0.9, 100000)
  const pad = Math.ceil(size * 0.15)
  const layouts = frames.map(frame => frame.map(cue => {
    const b = $(cue.text).boundingRectWithSizeOptionsAttributesContext(bounds, flags, attrs, $()).size
    return { text: cue.text, style: cue.style, w: Math.ceil(b.width), h: Math.ceil(b.height) }
  }))
  const strip = Math.max(1, ...layouts.map(rows => rows.reduce((h, row) => h + row.h + 2 * pad, 0)))
  if (strip > height * 0.92) throw Error('Subtitle is too long for the frame. Split it into shorter cues.')
  layouts.forEach((rows, i) => {
    const bitmap = $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(
      $(), width, strip, 8, 4, true, false, $.NSDeviceRGBColorSpace, 0, 0)
    $.NSGraphicsContext.saveGraphicsState
    $.NSGraphicsContext.setCurrentContext($.NSGraphicsContext.graphicsContextWithBitmapImageRep(bitmap))
    let y = 0
    rows.slice().reverse().forEach(row => {
      const vivid = row.style === 'vivid'
      if (vivid || row.style === 'classic') {
        $.NSColor.colorWithCalibratedWhiteAlpha(0, vivid ? 0.64 : 0.84).setFill
        $.NSBezierPath.fillRect($.NSMakeRect((width - row.w) / 2 - 2 * pad, y, row.w + 4 * pad, row.h + 2 * pad))
      }
      const rect = $.NSMakeRect(width * 0.05, y + pad, bounds.width, row.h)
      if (!row.style || row.style === 'cinema') {
        attrs.setObjectForKey($(row.style ? 4 : 10), $.NSStrokeWidthAttributeName)
        $(row.text).drawWithRectOptionsAttributesContext(rect, flags, attrs, $())
      }
      const color = vivid ? $.NSColor.colorWithCalibratedRedGreenBlueAlpha(1, 220/255, 50/255, 1) : $.NSColor.whiteColor
      attrs.setObjectForKey(color, $.NSForegroundColorAttributeName)
      attrs.setObjectForKey($(0), $.NSStrokeWidthAttributeName)
      $(row.text).drawWithRectOptionsAttributesContext(rect, flags, attrs, $())
      y += row.h + 2 * pad
    })
    $.NSGraphicsContext.restoreGraphicsState
    const png = bitmap.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $.NSDictionary.alloc.init)
    if (!png.writeToFileAtomically('caption-' + i + '.png', true)) throw Error('Cannot save subtitle image')
  })
}
`;
