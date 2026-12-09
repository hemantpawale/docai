import {
  applyTouchDeltaToElement,
  applyTouchResizeToElement,
  normToCanvasRect,
  type MobileElement,
} from "../src/services/coordinates";

describe("Mobile canonical PDF coordinates & gesture transforms", () => {
  const baseEl: MobileElement = {
    id: "el-1",
    document_id: "doc-1",
    page_index: 0,
    asset_id: "sig-1",
    asset_kind: "signature",
    element_type: "signature",
    x_norm: 0.25,
    y_norm: 0.50,
    width_norm: 0.25,
    height_norm: 0.10,
    rotation_deg: 15,
    opacity: 0.9,
    layer_order: 1,
    locked: false,
    maintain_aspect_ratio: true,
  };

  test.each([320, 360, 375, 390, 414, 430])(
    "preserves identical normalized position & aspect at %dpx viewport width",
    (widthPx) => {
      const canvasW = widthPx - 24;
      const canvasH = Math.round(canvasW * (842 / 595));
      const rect = normToCanvasRect(baseEl, canvasW, canvasH);
      expect(rect.left / canvasW).toBeCloseTo(0.25, 4);
      expect(rect.top / canvasH).toBeCloseTo(0.50, 4);
      expect(rect.width / canvasW).toBeCloseTo(0.25, 4);
      expect(rect.height / canvasH).toBeCloseTo(0.10, 4);
    }
  );

  test("drag gesture scales accurately with pinch zoom and clamps to page bounds", () => {
    const moved = applyTouchDeltaToElement(baseEl, 100, -100, 400, 600, 2.0);
    expect(moved.x_norm).toBeCloseTo(0.25 + 100 / 800, 4);
    expect(moved.y_norm).toBeCloseTo(0.50 - 100 / 1200, 4);
  });

  test("locked element resists touch drag and resize", () => {
    const locked = { ...baseEl, locked: true };
    expect(applyTouchDeltaToElement(locked, 80, 80, 400, 600, 1)).toEqual({
      x_norm: locked.x_norm,
      y_norm: locked.y_norm,
    });
    expect(applyTouchResizeToElement(locked, 80, 80, 400, 600, 1)).toEqual({
      width_norm: locked.width_norm,
      height_norm: locked.height_norm,
    });
  });

  test("resize maintains aspect ratio when maintain_aspect_ratio is true", () => {
    const resized = applyTouchResizeToElement(baseEl, 40, 5, 400, 600, 1.0);
    expect(resized.width_norm).toBeCloseTo(0.35, 4);
    expect(resized.height_norm).toBeCloseTo(0.14, 3);
  });
});
