/**
 * Canonical normalized page-relative coordinate system [0..1].
 * Independent of browser viewport, zoom level, device DPR, or PDF point scaling.
 */

export interface EditorElement {
  id: string;
  document_id: string;
  page_index: number;
  asset_id?: string | null;
  asset_kind?: "signature" | "stamp" | null;
  element_type: "signature" | "stamp" | "text" | "date" | "initials" | "checkbox" | "highlight" | "freehand";
  x_norm: number;
  y_norm: number;
  width_norm: number;
  height_norm: number;
  rotation_deg: number;
  opacity: number;
  layer_order: number;
  locked: boolean;
  maintain_aspect_ratio: boolean;
  payload?: Record<string, unknown> | null;
}

export function clampNorm(v: number, min = 0, max = 1): number {
  return Math.max(min, Math.min(max, Number.isFinite(v) ? v : min));
}

export function normToPixelBox(
  el: Pick<EditorElement, "x_norm" | "y_norm" | "width_norm" | "height_norm">,
  pageWidthPx: number,
  pageHeightPx: number
) {
  return {
    left: el.x_norm * pageWidthPx,
    top: el.y_norm * pageHeightPx,
    width: el.width_norm * pageWidthPx,
    height: el.height_norm * pageHeightPx,
  };
}

export function snapNormalizedPosition(
  xNorm: number,
  yNorm: number,
  wNorm: number,
  hNorm: number,
  otherElements: EditorElement[],
  snapEnabled: boolean,
  threshold = 0.012
): {
  x_norm: number;
  y_norm: number;
  guideX: number | null;
  guideY: number | null;
} {
  let x = clampNorm(xNorm, 0, Math.max(0, 1 - wNorm));
  let y = clampNorm(yNorm, 0, Math.max(0, 1 - hNorm));
  let guideX: number | null = null;
  let guideY: number | null = null;

  if (!snapEnabled) {
    return { x_norm: x, y_norm: y, guideX, guideY };
  }

  const centerX = x + wNorm / 2;
  const centerY = y + hNorm / 2;

  // Snap to page center
  if (Math.abs(centerX - 0.5) < threshold) {
    x = clampNorm(0.5 - wNorm / 2, 0, 1 - wNorm);
    guideX = 0.5;
  }
  if (Math.abs(centerY - 0.5) < threshold) {
    y = clampNorm(0.5 - hNorm / 2, 0, 1 - hNorm);
    guideY = 0.5;
  }

  // Snap to margin & peer edges
  for (const peer of otherElements) {
    if (Math.abs(x - peer.x_norm) < threshold) {
      x = peer.x_norm;
      guideX = peer.x_norm;
    }
    if (Math.abs(y - peer.y_norm) < threshold) {
      y = peer.y_norm;
      guideY = peer.y_norm;
    }
  }

  return { x_norm: x, y_norm: y, guideX, guideY };
}
