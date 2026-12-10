import { expect, test } from "@playwright/test";
import zlib from "node:zlib";

const VIEWPORTS = [320, 360, 375, 390, 412, 768, 1024, 1440];

function createSamplePngBuffer(): Buffer {
  const w = 16;
  const h = 16;
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const crcTable = new Uint32Array(256).map((_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc32 = (b: Buffer) => {
    let c = 0xffffffff;
    for (const byte of b) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const t = Buffer.from(type, "ascii");
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crcBuf]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const raw = Buffer.alloc(h * (1 + w * 3), 255);
  for (let y = 0; y < h; y++) {
    raw[y * (1 + w * 3)] = 0; // PNG filter type 0 (None) for every row
  }
  for (let y = 3; y < 13; y++) {
    for (let x = 3; x < 13; x++) {
      const idx = y * (1 + w * 3) + 1 + x * 3;
      raw[idx] = 200;
      raw[idx + 1] = 30;
      raw[idx + 2] = 30;
    }
  }
  return Buffer.concat([
    sig,
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function createSamplePdfBuffer(): Buffer {
  const obj1 = "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n";
  const obj2 = "2 0 obj\n<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>\nendobj\n";
  const obj3 = "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 5 0 R /Resources << /Font << /F1 6 0 R >> >> >>\nendobj\n";
  const obj4 = "4 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 842 595] /Contents 5 0 R /Resources << /Font << /F1 6 0 R >> >> >>\nendobj\n";
  const streamContent = "BT /F1 16 Tf 72 720 Td (DocSign Service Agreement - Authorized Signatory) Tj ET";
  const obj5 = `5 0 obj\n<< /Length ${streamContent.length} >>\nstream\n${streamContent}\nendstream\nendobj\n`;
  const obj6 = "6 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n";

  let body = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const obj of [obj1, obj2, obj3, obj4, obj5, obj6]) {
    offsets.push(body.length);
    body += obj;
  }
  const xrefPos = body.length;
  body += `xref\n0 7\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    body += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  body += `trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(body, "utf-8");
}

test.describe("DocSign Single-Screen App & Cross-Viewport Verification", () => {
  test("Core routes have zero horizontal overflow across mobile & desktop viewports and slim 56px top nav", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });

    for (const width of VIEWPORTS) {
      await page.setViewportSize({ width, height: 800 });
      for (const route of ["/documents", "/verify", "/login"]) {
        await page.goto(route);
        await page.waitForLoadState("networkidle");
        const hasOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
        expect(hasOverflow, `Horizontal overflow at ${width}px on ${route}`).toBe(false);
        if (route !== "/login" && route !== "/verify") {
          const headerHeight = await page.locator("header").first().evaluate((el) => el.getBoundingClientRect().height);
          expect(headerHeight, `Top bar exceeded 56px on ${route}`).toBeLessThanOrEqual(56);
        }
        if (width < 768 && route === "/documents") {
          await expect(page.getByLabel("Workspace tools")).toBeVisible();
        }
      }
    }

    expect(errors).toEqual([]);
  });

  test("Desktop E2E: upload -> tap-to-place signature & stamp -> Used-in-document -> Change & Delete & Undo -> Save -> Export -> Trash -> Restore", async ({
    page,
    request,
  }) => {
    const serverErrors: string[] = [];
    page.on("response", (res) => {
      if (res.status() >= 500) serverErrors.push(`${res.status()} ${res.url()}`);
    });

    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto("/documents");
    await expect(page.getByRole("heading", { name: /Upload Document to Start/i })).toBeVisible();

    // 1. Upload 2-page PDF -> opens inline Workspace
    const fileInput = page.locator('input[type="file"]').first();
    await fileInput.setInputFiles({
      name: "e2e-contract.pdf",
      mimeType: "application/pdf",
      buffer: createSamplePdfBuffer(),
    });
    await expect(page.getByRole("button", { name: "Close Workspace" })).toBeVisible({ timeout: 20000 });
    await expect(page.getByTestId("pdf-page-0")).toBeVisible({ timeout: 15000 });

    // 2. Signature: Type -> Use Signature -> tap page 0 to place
    await page.getByRole("button", { name: "Signature", exact: true }).first().click();
    await page.getByRole("button", { name: /^Type$/i }).click();
    await page.getByLabel(/type your signature/i).fill("E. Signer");
    await page.getByRole("button", { name: /use signature/i }).click();
    await expect(page.getByText(/Tap anywhere on a page to place/i).first()).toBeVisible();
    await page.getByTestId("pdf-page-0").click({ position: { x: 180, y: 200 } });

    // 3. Stamp: Upload-only modal opens -> upload PNG -> tap page 0 to place
    await page.getByRole("button", { name: "Stamp" }).first().click();
    await expect(page.getByRole("heading", { name: /Upload Stamp/i })).toBeVisible();
    await page.locator('input[accept*="image/png"]').last().setInputFiles({
      name: "company-stamp.png",
      mimeType: "image/png",
      buffer: createSamplePngBuffer(),
    });
    await expect(page.getByText(/Tap anywhere on a page to place/i).first()).toBeVisible({ timeout: 15000 });
    await page.getByTestId("pdf-page-0").click({ position: { x: 260, y: 320 } });

    // 4. Tap Stamp again -> Upload modal opens and shows "Used in this document"
    await page.getByRole("button", { name: "Stamp" }).first().click();
    await expect(page.getByText("Used in this document")).toBeVisible();
    await page.getByRole("button", { name: "Close stamp modal" }).click();

    // 5. Select placed stamp -> Floating mini-toolbar -> Change -> reuse/upload -> Delete -> Undo
    const placedItems = page.locator('[data-testid^="editor-element-"]');
    await expect(placedItems).toHaveCount(2);
    await placedItems.nth(1).click();
    await page.getByRole("button", { name: "Change item" }).click();
    await expect(page.getByRole("heading", { name: /Change Stamp/i })).toBeVisible();
    await page.getByRole("button", { name: /company-stamp/i }).first().click();

    await placedItems.nth(1).click();
    await placedItems.nth(1).getByRole("button", { name: "Delete item" }).click();
    await expect(placedItems).toHaveCount(1);
    await page.getByRole("button", { name: "Undo" }).first().click();
    await expect(placedItems).toHaveCount(2);

    // Verify Upload Document button is available inside the single Workspace screen
    await expect(page.getByRole("button", { name: "Upload Document" })).toBeVisible();

    // Add Text with Bold + Italic + Apply to All Pages on 2-page PDF
    await page.getByRole("button", { name: "Text", exact: true }).first().click();
    await expect(placedItems).toHaveCount(3);
    await page.getByRole("button", { name: "Toggle bold" }).click();
    await page.getByRole("button", { name: "Toggle italic" }).click();
    await page.getByRole("button", { name: "Apply to all pages" }).click();
    await expect(placedItems).toHaveCount(4);

    // 6. Save & Export %PDF-
    const savePromise = page.waitForResponse(
      (r) => r.url().includes("/elements") && r.request().method() === "PUT"
    );
    await page.getByRole("button", { name: "Save (Ctrl+S)" }).first().click();
    expect((await savePromise).status()).toBe(200);

    await page.getByRole("button", { name: "Export PDF" }).first().click();
    await expect(page.getByRole("heading", { name: "Export Document" })).toBeVisible();
    const expPromise = page.waitForResponse(
      (r) => r.url().includes("/export") && r.request().method() === "POST"
    );
    await page.getByRole("button", { name: "Export PDF" }).last().click();
    const expBody = await (await expPromise).json();
    const pdfCheck = await request.get(expBody.download_url);
    expect(pdfCheck.status()).toBe(200);
    expect((await pdfCheck.body()).subarray(0, 5).toString("utf-8")).toBe("%PDF-");
    await expect(page.getByText("Cryptographic Seal Ready")).toBeVisible();
    await page.getByRole("button", { name: "Close", exact: true }).click();

    // 7. Close -> Reload -> Reopen via Recent Docs -> Verify 4 items persisted
    await page.getByRole("button", { name: "Close Workspace" }).first().click();
    await page.reload();
    await page.getByRole("button", { name: "e2e-contract" }).first().click();
    await expect(page.getByText(/Placed Items \(4\)/)).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: "Close Workspace" }).first().click();

    // 8. Move to Trash via Recent Documents drawer -> Trash (via User menu) -> Restore -> Move to Trash -> Empty Trash
    await page.getByRole("button", { name: "Recent Documents" }).click();
    await page.getByTitle("Move to Trash").first().click();
    await expect(page.getByText("Moved to Trash")).toBeVisible();
    await page.locator("div.fixed.inset-0.z-50").click({ position: { x: 600, y: 300 } });

    await page.getByRole("button", { name: "User menu" }).click();
    await page.getByRole("link", { name: "Trash" }).click();
    await page.waitForURL("**/trash");
    await expect(page.getByText("30d left").first()).toBeVisible();
    await page.getByRole("button", { name: /Restore /i }).first().click();
    await expect(page.getByText("Document restored")).toBeVisible();

    await page.getByRole("link", { name: "DocSign" }).first().click();
    await page.waitForURL("**/documents");
    await page.getByRole("button", { name: "Recent Documents" }).click();
    await page.getByTitle("Move to Trash").first().click();
    await expect(page.getByText("Moved to Trash")).toBeVisible();
    await page.locator("div.fixed.inset-0.z-50").click({ position: { x: 600, y: 300 } });

    await page.getByRole("button", { name: "User menu" }).click();
    await page.getByRole("link", { name: "Trash" }).click();
    await page.waitForURL("**/trash");
    await page.getByRole("button", { name: "Empty Trash" }).first().click();
    await page.getByRole("button", { name: "Empty Trash" }).last().click();
    await expect(page.getByText("Trash is empty")).toBeVisible();

    expect(serverErrors).toEqual([]);
  });

  test("Mobile 360px E2E: bottom app nav hides inside Workspace, Workspace toolbar has labels and no overlap", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await page.goto("/documents");
    await expect(page.getByRole("navigation", { name: "Mobile navigation" })).toBeHidden();
    await expect(page.getByLabel("Workspace tools")).toBeVisible();

    const fileInput = page.locator('input[type="file"]').first();
    await fileInput.setInputFiles({
      name: "mobile-doc.pdf",
      mimeType: "application/pdf",
      buffer: createSamplePdfBuffer(),
    });

    await expect(page.getByRole("button", { name: "Close Workspace" })).toBeVisible({ timeout: 20000 });
    await expect(page.getByTestId("pdf-page-0")).toBeVisible({ timeout: 15000 });
    // App bottom nav MUST be hidden while Workspace is open
    await expect(page.getByRole("navigation", { name: "Mobile navigation" })).toBeHidden();
    // Workspace bottom tools MUST be visible with icon + label
    const wsTools = page.getByLabel("Workspace tools");
    await expect(wsTools).toBeVisible();
    await expect(wsTools.getByRole("button", { name: "Stamp" })).toBeVisible();
    await expect(wsTools.getByRole("button", { name: "Signature" })).toBeVisible();

    // Tap Stamp -> opens upload-only sheet -> upload stamp PNG -> tap page -> open More tools (+) -> verify Items sheet
    await wsTools.getByRole("button", { name: "Stamp" }).click();
    await page.locator('input[accept*="image/png"]').last().setInputFiles({
      name: "mobile-stamp.png",
      mimeType: "image/png",
      buffer: createSamplePngBuffer(),
    });
    await expect(page.getByText(/Tap anywhere on a page to place/i).first()).toBeVisible({ timeout: 15000 });
    await page.getByTestId("pdf-page-0").click({ position: { x: 140, y: 200 } });

    // Verify top bar status indicator never overlaps Upload Document on 360px mobile
    const statusBox = await page.getByLabel("Unsaved changes").boundingBox();
    const uploadBox = await page.getByRole("button", { name: "Upload Document" }).boundingBox();
    expect(statusBox && uploadBox && statusBox.x + statusBox.width <= uploadBox.x).toBe(true);

    // Verify mobile "All pages" action is visible on selected stamp and applies to both pages
    const mobileApplyAll = page.getByRole("button", { name: "Apply to all pages" });
    await expect(mobileApplyAll).toBeVisible();
    await mobileApplyAll.click();
    await expect(page.locator('[data-testid^="editor-element-"]')).toHaveCount(2);

    await wsTools.getByRole("button", { name: "More tools" }).click();
    await expect(page.getByLabel("More workspace tools").getByRole("button", { name: "All Pages" })).toBeVisible();
    await page.getByLabel("More workspace tools").getByRole("button", { name: /Items \(/i }).click();
    await expect(page.getByRole("heading", { name: /Items on this page/i })).toBeVisible();
    await page.getByRole("button", { name: "Close items list" }).click();

    // Close Workspace -> returns to Upload Document dropzone inside Workspace
    await page.getByRole("button", { name: "Close Workspace" }).click();
    await expect(page.getByRole("heading", { name: /Upload Document to Start/i })).toBeVisible();

    // Clean up mobile-doc directly via the Delete button on the recent document card
    await page.getByRole("button", { name: "Delete mobile-doc" }).click();
    await expect(page.getByRole("button", { name: "Delete mobile-doc" })).toBeHidden();
  });

  test("SignuDoc integration: Send Signing Links -> accountless /sign/[token] -> /verify sealed PDF", async ({
    page,
    context,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/documents");

    const fileInput = page.locator('input[type="file"]').first();
    await fileInput.setInputFiles({
      name: "signudoc-flow.pdf",
      mimeType: "application/pdf",
      buffer: createSamplePdfBuffer(),
    });
    await expect(page.getByRole("button", { name: "Close Workspace" })).toBeVisible({ timeout: 20000 });
    await expect(page.getByTestId("pdf-page-0")).toBeVisible({ timeout: 15000 });

    // Open Send Signing Links modal
    await page.getByRole("button", { name: "Send for Signature" }).click();
    await expect(page.getByRole("heading", { name: /Send Signing Links/i })).toBeVisible();
    await page.getByPlaceholder("Signer 1 name").fill("Jordan Lee");
    await page.getByPlaceholder("signer@example.com").fill("jordan@example.com");
    await page.getByRole("button", { name: /Create Signing Links/i }).click();

    const linkInput = page.locator('input[readonly]').first();
    await expect(linkInput).toBeVisible({ timeout: 15000 });
    const signingUrl = await linkInput.inputValue();
    expect(signingUrl).toContain("/sign/");

    // Open signing link in a fresh incognito-like page (no login/cookies)
    const signerPage = await context.newPage();
    await signerPage.goto(signingUrl);
    await expect(signerPage.getByText("Jordan Lee")).toBeVisible({ timeout: 15000 });

    await signerPage.getByRole("button", { name: /Draw \/ Type Signature/i }).click();
    await signerPage.getByRole("button", { name: /^Type$/i }).click();
    await signerPage.getByLabel(/type your signature/i).fill("Jordan Lee");
    await signerPage.getByRole("button", { name: /use signature/i }).click();

    await signerPage.getByRole("checkbox").check();
    await signerPage.getByRole("button", { name: /Complete & Sign/i }).click();
    await expect(signerPage.getByText("Signature Recorded")).toBeVisible({ timeout: 15000 });

    // Click Verify Seal -> lands on /verify?hash=... and shows Authentic Sealed Document
    await signerPage.getByRole("link", { name: /Verify Seal/i }).click();
    await signerPage.waitForURL("**/verify?hash=*");
    await expect(signerPage.getByText("Authentic Sealed Document")).toBeVisible({ timeout: 15000 });
    await signerPage.close();
  });
});
