import { expect, test } from "@playwright/test";

const VIEWPORTS = [320, 375, 390, 768, 1024, 1440];

function createSamplePdfBuffer(): Buffer {
  const obj1 = "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n";
  const obj2 = "2 0 obj\n<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>\nendobj\n";
  const obj3 = "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 5 0 R /Resources << /Font << /F1 6 0 R >> >> >>\nendobj\n";
  const obj4 = "4 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 842 595] /Contents 5 0 R /Resources << /Font << /F1 6 0 R >> >> >>\nendobj\n";
  const streamContent = "BT /F1 16 Tf 72 720 Td (DocSeal AI Service Agreement - Authorized Signatory) Tj ET";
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

test.describe("DocSeal AI Single-Screen App & Cross-Viewport Verification", () => {
  test("Core routes have zero horizontal overflow across 6 viewports and slim 56px top nav", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });

    for (const width of VIEWPORTS) {
      await page.setViewportSize({ width, height: 800 });
      for (const route of ["/documents", "/signatures", "/stamps", "/trash", "/login"]) {
        await page.goto(route);
        await page.waitForLoadState("networkidle");
        const hasOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
        expect(hasOverflow, `Horizontal overflow at ${width}px on ${route}`).toBe(false);
        if (route !== "/login") {
          const headerHeight = await page.locator("header").first().evaluate((el) => el.getBoundingClientRect().height);
          expect(headerHeight, `Top bar exceeded 56px on ${route}`).toBeLessThanOrEqual(56);
        }
      }
    }

    expect(errors).toEqual([]);
  });

  test("Single-screen workflow: upload -> inline sign & stamp -> save -> reload -> export -> trash -> restore -> empty trash", async ({
    page,
    request,
  }) => {
    const serverErrors: string[] = [];
    page.on("response", (res) => {
      if (res.status() >= 500) serverErrors.push(`${res.status()} ${res.url()}`);
    });

    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto("/documents");
    await expect(page.getByRole("heading", { name: "Documents", exact: true })).toBeVisible();

    // Verify theme toggle works
    const themeBtn = page.getByRole("button", { name: "Toggle color theme" });
    await themeBtn.click();
    await expect(page.locator("html")).toHaveClass(/dark/);
    await themeBtn.click();
    await expect(page.locator("html")).not.toHaveClass(/dark/);

    // 1. Upload 2-page PDF directly without sign-in -> opens inline workspace under top nav
    const fileInput = page.locator('input[type="file"]').first();
    await fileInput.setInputFiles({
      name: "e2e-contract.pdf",
      mimeType: "application/pdf",
      buffer: createSamplePdfBuffer(),
    });

    await expect(page.getByRole("button", { name: "Close Workspace" })).toBeVisible({ timeout: 20000 });
    await expect(page.locator("header")).toBeVisible();

    // 2. Insert session-only Signature via inline modal (Type tab)
    await page.getByRole("button", { name: "Signature" }).first().click();
    await page.getByRole("button", { name: /^Type$/i }).click();
    await page.getByLabel(/type your signature/i).fill("E. Signer");
    await page.getByRole("button", { name: /use signature/i }).click();

    // 3. Insert session-only Stamp via inline modal (Presets tab -> APPROVED)
    await page.getByRole("button", { name: "Stamp" }).first().click();
    await page.getByRole("button", { name: /APPROVED/i }).click();

    // 4. Save layers and verify persistence
    const savePromise = page.waitForResponse(
      (r) => r.url().includes("/elements") && r.request().method() === "PUT"
    );
    await page.getByRole("button", { name: "Save (Ctrl+S)" }).first().click();
    const saveResp = await savePromise;
    expect(saveResp.status()).toBe(200);

    // 5. Export PDF via Export modal and verify valid %PDF- download
    await page.getByRole("button", { name: "Export PDF" }).first().click();
    await expect(page.getByRole("heading", { name: "Export Document" })).toBeVisible();
    const expPromise = page.waitForResponse(
      (r) => r.url().includes("/export") && r.request().method() === "POST"
    );
    await page.getByRole("button", { name: "Export PDF" }).last().click();
    const expResp = await expPromise;
    expect(expResp.status()).toBe(200);
    const expBody = await expResp.json();
    expect(expBody.download_url).toBeTruthy();

    const pdfCheck = await request.get(expBody.download_url);
    expect(pdfCheck.status()).toBe(200);
    const pdfBuf = await pdfCheck.body();
    expect(pdfBuf.subarray(0, 5).toString("utf-8")).toBe("%PDF-");

    // 6. Close workspace -> verify table shows document -> reload -> reopen with Edit icon -> confirm layers persisted
    await page.getByRole("button", { name: "Close Workspace" }).first().click();
    await expect(page.getByText("e2e-contract", { exact: true }).first()).toBeVisible();

    await page.reload();
    await expect(page.getByText("e2e-contract", { exact: true }).first()).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: "Edit" }).first().click();
    await expect(page.getByRole("button", { name: "Close Workspace" })).toBeVisible();
    await expect(page.getByText(/Placed Items \(2\)/)).toBeVisible();

    // 7. Close workspace -> Move to Trash -> Trash screen -> Restore -> Trash again -> Empty Trash confirmation
    await page.getByRole("button", { name: "Close Workspace" }).first().click();
    await page.getByRole("button", { name: /Move .* to Trash/i }).first().click();
    await expect(page.getByText("Moved to Trash")).toBeVisible();

    await page.getByRole("link", { name: "Trash" }).first().click();
    await page.waitForURL("**/trash");
    await expect(page.getByText("e2e-contract", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("30d left").first()).toBeVisible();

    // Restore
    await page.getByRole("button", { name: /Restore /i }).first().click();
    await expect(page.getByText("Document restored")).toBeVisible();
    await page.getByRole("link", { name: "Documents" }).first().click();
    await page.waitForURL("**/documents");
    await expect(page.getByText("e2e-contract", { exact: true }).first()).toBeVisible({ timeout: 15000 });

    // Move to Trash again & Empty Trash via confirmation modal
    await page.getByRole("button", { name: /Move .* to Trash/i }).first().click();
    await expect(page.getByText("Moved to Trash").first()).toBeVisible();
    await page.getByRole("link", { name: "Trash" }).first().click();
    await page.waitForURL("**/trash");
    await page.getByRole("button", { name: "Empty Trash" }).first().click();
    await expect(page.getByRole("heading", { name: /empty trash\?/i })).toBeVisible();
    await page.getByRole("button", { name: "Empty Trash" }).last().click();
    await expect(page.getByText("Trash is empty")).toBeVisible();

    expect(serverErrors).toEqual([]);
  });
});
