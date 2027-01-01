/**
 * Pure layout, scale, and margin-detection math shared between the PDF renderer UI
 * and automated unit tests.
 */

export const MIN_SCALE = 0.2;
export const MAX_SCALE = 6.0;
export const MAX_CANVAS_DIM = 8192;
export const MAX_CANVAS_PIXELS = 36_000_000;
export const MIN_OVERSAMPLED_SCALE = 2.5;
export const MAX_OVERSAMPLED_SCALE = 4.0;

/**
 * Clamp a numeric value to [min, max].
 * @param {number} value
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
export function clamp(value, min, max) {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

/**
 * Clamp a requested 1-based page number into valid document bounds.
 * @param {number} pageNumber
 * @param {number} totalPages
 * @returns {number}
 */
export function clampPageNumber(pageNumber, totalPages) {
  if (!Number.isFinite(totalPages) || totalPages < 1) return 1;
  const parsed = Math.trunc(Number(pageNumber) || 1);
  return clamp(parsed, 1, totalPages);
}

/**
 * Compute PDF.js scale factor for a page given current viewport and zoom mode.
 *
 * In Full Screen mode with 'edge-width' (default on entering fullscreen),
 * horizontal padding is strictly 0 so the rendered page extends from the left
 * edge of the screen to the right edge of the screen.
 *
 * @param {object} opts
 * @param {number} opts.pageWidth - Unscaled page width at scale=1 (with rotation applied).
 * @param {number} opts.pageHeight - Unscaled page height at scale=1 (with rotation applied).
 * @param {number} opts.viewportWidth - Inner container width in CSS pixels.
 * @param {number} opts.viewportHeight - Inner container height in CSS pixels.
 * @param {'edge-width'|'fit-width'|'fit-page'|'custom'} opts.zoomMode
 * @param {number} [opts.manualScale=1]
 * @param {boolean} [opts.isFullScreen=false]
 * @param {number} [opts.windowedHorizontalPadding=48]
 * @param {number} [opts.windowedVerticalPadding=32]
 * @param {{ leftRatio: number, rightRatio: number }|null} [opts.trimBounds=null]
 * @returns {number}
 */
export function computePageScale({
  pageWidth,
  pageHeight,
  viewportWidth,
  viewportHeight,
  zoomMode,
  manualScale = 1.0,
  isFullScreen = false,
  windowedHorizontalPadding = 48,
  windowedVerticalPadding = 32,
  trimBounds = null,
}) {
  const safePageW = Math.max(1, Number(pageWidth) || 1);
  const safePageH = Math.max(1, Number(pageHeight) || 1);
  const safeViewW = Math.max(100, Number(viewportWidth) || 100);
  const safeViewH = Math.max(100, Number(viewportHeight) || 100);

  let visibleWidthFraction = 1.0;
  if (trimBounds && Number.isFinite(trimBounds.leftRatio) && Number.isFinite(trimBounds.rightRatio)) {
    const span = trimBounds.rightRatio - trimBounds.leftRatio;
    if (span >= 0.25 && span <= 1.0) {
      visibleWidthFraction = span;
    }
  }

  if (zoomMode === 'edge-width' || (isFullScreen && zoomMode === 'fit-width')) {
    const scale = safeViewW / (safePageW * visibleWidthFraction);
    return clamp(scale, MIN_SCALE, MAX_SCALE);
  }

  if (zoomMode === 'fit-width') {
    const hPad = isFullScreen ? 0 : windowedHorizontalPadding;
    const availW = Math.max(100, safeViewW - hPad);
    return clamp(availW / (safePageW * visibleWidthFraction), MIN_SCALE, MAX_SCALE);
  }

  if (zoomMode === 'fit-page') {
    const hPad = isFullScreen ? 0 : windowedHorizontalPadding;
    const vPad = isFullScreen ? 0 : windowedVerticalPadding;
    const availW = Math.max(100, safeViewW - hPad);
    const availH = Math.max(100, safeViewH - vPad);
    return clamp(Math.min(availW / safePageW, availH / safePageH), MIN_SCALE, MAX_SCALE);
  }

  return clamp(Number(manualScale) || 1.0, MIN_SCALE, MAX_SCALE);
}

/**
 * Compute high-resolution backing canvas scale multiplier using 2x physical-pixel
 * supersampling (minimum 2.5x CSS px), safely bounded by canvas dimension and pixel limits.
 *
 * @param {number} fullRenderedWidth
 * @param {number} fullRenderedHeight
 * @param {number} [devicePixelRatio=1]
 * @param {number} [qualityFactor=2.0]
 * @returns {number}
 */
export function computeHighQualityOutputScale(
  fullRenderedWidth,
  fullRenderedHeight,
  devicePixelRatio = 1,
  qualityFactor = 2.0
) {
  const safeDpr = clamp(Number(devicePixelRatio) || 1, 1, 4);
  const safeFactor = clamp(Number(qualityFactor) || 1, 1, 3);
  const targetScale = clamp(
    Math.max(safeDpr * safeFactor, MIN_OVERSAMPLED_SCALE),
    safeDpr,
    MAX_OVERSAMPLED_SCALE
  );

  const safeW = Math.max(1, Number(fullRenderedWidth) || 1);
  const safeH = Math.max(1, Number(fullRenderedHeight) || 1);
  const maxDimLimit = Math.min(MAX_CANVAS_DIM / safeW, MAX_CANVAS_DIM / safeH);
  const maxAreaLimit = Math.sqrt(MAX_CANVAS_PIXELS / (safeW * safeH));
  return Math.max(0.5, Math.min(targetScale, maxDimLimit, maxAreaLimit));
}

/**
 * Compute CSS and high-DPI supersampled backing canvas dimensions for a page.
 * When `edgeToEdge` is true, snaps CSS display width directly to `viewportWidth`
 * so sub-pixel rounding never leaves a 1px gap at the right edge of the laptop screen.
 *
 * @param {object} opts
 * @param {number} opts.pageWidth - Unscaled page width at scale=1.
 * @param {number} opts.pageHeight - Unscaled page height at scale=1.
 * @param {number} opts.scale - Computed PDF scale.
 * @param {number} opts.viewportWidth - Container width in CSS px.
 * @param {boolean} [opts.edgeToEdge=false]
 * @param {number} [opts.devicePixelRatio=1]
 * @param {number} [opts.qualityFactor=2.0]
 * @param {{ leftRatio: number, rightRatio: number }|null} [opts.trimBounds=null]
 */
export function computePageLayoutBox({
  pageWidth,
  pageHeight,
  scale,
  viewportWidth,
  edgeToEdge = false,
  devicePixelRatio = 1,
  qualityFactor = 2.0,
  trimBounds = null,
}) {
  const fullRenderedWidth = pageWidth * scale;
  const fullRenderedHeight = pageHeight * scale;

  let cssWidth = fullRenderedWidth;
  let cssHeight = fullRenderedHeight;
  let offsetLeft = 0;

  if (trimBounds && Number.isFinite(trimBounds.leftRatio) && Number.isFinite(trimBounds.rightRatio)) {
    const span = trimBounds.rightRatio - trimBounds.leftRatio;
    if (span >= 0.25 && span <= 1.0) {
      cssWidth = fullRenderedWidth * span;
      offsetLeft = -fullRenderedWidth * trimBounds.leftRatio;
    }
  }

  if (edgeToEdge && viewportWidth > 0) {
    const ratio = fullRenderedHeight / Math.max(1, cssWidth);
    cssWidth = viewportWidth;
    cssHeight = viewportWidth * ratio;
  }

  const outputScale = computeHighQualityOutputScale(
    fullRenderedWidth,
    fullRenderedHeight,
    devicePixelRatio,
    qualityFactor
  );

  return {
    cssWidth,
    cssHeight,
    fullRenderedWidth,
    fullRenderedHeight,
    offsetLeft,
    canvasWidth: Math.max(1, Math.round(fullRenderedWidth * outputScale)),
    canvasHeight: Math.max(1, Math.round(fullRenderedHeight * outputScale)),
    outputScale,
  };
}

/**
 * Scan RGBA image data from an offscreen page render to locate horizontal ink bounds.
 * Returns normalized left/right ratios in [0, 1] with a slight safety padding so text
 * never touches the bezel awkwardly. Returns null if the page is blank or margins are tiny.
 *
 * @param {Uint8ClampedArray|Uint8Array} rgba
 * @param {number} width
 * @param {number} height
 * @param {object} [options]
 * @param {number} [options.whiteThreshold=244]
 * @param {number} [options.safetyPadRatio=0.015]
 * @returns {{ leftRatio: number, rightRatio: number }|null}
 */
export function detectHorizontalInkBounds(rgba, width, height, options = {}) {
  const whiteThreshold = options.whiteThreshold ?? 244;
  const safetyPadRatio = options.safetyPadRatio ?? 0.015;

  if (!rgba || width <= 0 || height <= 0 || rgba.length < width * height * 4) {
    return null;
  }

  let minX = width;
  let maxX = -1;

  // Sample every 2nd pixel vertically and horizontally on large canvases for speed
  const yStep = height > 300 ? 2 : 1;
  const xStep = 1;

  for (let y = 0; y < height; y += yStep) {
    const rowOffset = y * width * 4;
    for (let x = 0; x < width; x += xStep) {
      const idx = rowOffset + x * 4;
      const a = rgba[idx + 3];
      if (a < 10) continue;
      const r = rgba[idx];
      const g = rgba[idx + 1];
      const b = rgba[idx + 2];
      if (r < whiteThreshold || g < whiteThreshold || b < whiteThreshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
      }
    }
  }

  if (maxX <= minX) return null;

  const leftRatio = clamp(minX / width - safetyPadRatio, 0, 0.4);
  const rightRatio = clamp((maxX + 1) / width + safetyPadRatio, 0.6, 1.0);

  // Only trim if there is meaningful margin (> 4% total)
  if (rightRatio - leftRatio > 0.96) {
    return null;
  }

  return { leftRatio, rightRatio };
}
