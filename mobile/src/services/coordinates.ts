export interface MobileElement {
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

export function clampNorm(val: number, min = 0, max = 1): number {
  return Math.max(min, Math.min(max, Number.isFinite(val) ? val : min));
}

export function normToCanvasRect(
  el: Pick<MobileElement, "x_norm" | "y_norm" | "width_norm" | "height_norm">,
  canvasWidth: number,
  canvasHeight: number
) {
  return {
    left: el.x_norm * canvasWidth,
    top: el.y_norm * canvasHeight,
    width: el.width_norm * canvasWidth,
    height: el.height_norm * canvasHeight,
  };
}

export function applyTouchDeltaToElement(
  el: MobileElement,
  dxPx: number,
  dyPx: number,
  canvasWidth: number,
  canvasHeight: number,
  zoomScale: number
): Pick<MobileElement, "x_norm" | "y_norm"> {
  if (el.locked || canvasWidth <= 0 || canvasHeight <= 0) {
    return { x_norm: el.x_norm, y_norm: el.y_norm };
  }
  const effectiveScale = Math.max(0.5, zoomScale);
  const dxNorm = dxPx / (canvasWidth * effectiveScale);
  const dyNorm = dyPx / (canvasHeight * effectiveScale);
  return {
    x_norm: clampNorm(el.x_norm + dxNorm, 0, Math.max(0, 1 - el.width_norm)),
    y_norm: clampNorm(el.y_norm + dyNorm, 0, Math.max(0, 1 - el.height_norm)),
  };
}

export function applyTouchResizeToElement(
  el: MobileElement,
  dwPx: number,
  dhPx: number,
  canvasWidth: number,
  canvasHeight: number,
  zoomScale: number
): Pick<MobileElement, "width_norm" | "height_norm"> {
  if (el.locked || canvasWidth <= 0 || canvasHeight <= 0) {
    return { width_norm: el.width_norm, height_norm: el.height_norm };
  }
  const effectiveScale = Math.max(0.5, zoomScale);
  const dwNorm = dwPx / (canvasWidth * effectiveScale);
  const dhNorm = dhPx / (canvasHeight * effectiveScale);
  const nextW = clampNorm(el.width_norm + dwNorm, 0.05, 1 - el.x_norm);
  let nextH = clampNorm(el.height_norm + dhNorm, 0.03, 1 - el.y_norm);
  if (el.maintain_aspect_ratio && el.width_norm > 0) {
    const aspect = (el.height_norm * canvasHeight) / (el.width_norm * canvasWidth);
    nextH = clampNorm((nextW * canvasWidth * aspect) / canvasHeight, 0.03, 1 - el.y_norm);
  }
  return { width_norm: nextW, height_norm: nextH };
}
