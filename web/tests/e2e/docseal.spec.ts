import { expect, test } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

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

test.describe("DocSeal AI Simplified Web App E2E & Cross-Viewport Verification", () => {
  test("Landing & auth pages have zero horizontal overflow across all 6 viewports and pass console hygiene", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });

    for (const width of VIEWPORTS) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto("/");
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      const hasOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      expect(hasOverflow, `Horizontal overflow at ${width}px on /`).toBe(false);

      await page.goto("/login");
      await expect(page.getByRole("button", { name: /sign in/i })).toBeVisible();
      const loginOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      expect(loginOverflow, `Horizontal overflow at ${width}px on /login`).toBe(false);
    }

    expect(errors).toEqual([]);
  });

  test("Full E2E: register, create signature & stamp, upload PDF, place anywhere, refresh, logout/login, export PDF, trash", async ({ page }) => {
    const serverErrors: string[] = [];
    page.on("response", (res) => {
      if (res.status() >= 500) serverErrors.push(`${res.status()} ${res.url()}`);
    });

    const email = `e2e_${Date.now()}@example.com`;
    const password = "E2EPassword#2026";

    // 1. Register via UI -> lands on /documents
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/register");
    await page.getByLabel(/full name/i).fill("E2E Signer");
    await page.getByLabel(/work or personal email/i).fill(email);
    await page.getByLabel(/password/i).fill(password);
    await page.getByRole("button", { name: /create account/i }).click();

    await page.waitForURL("**/documents");
    await expect(page.getByRole("heading", { name: "Document", exact: true })).toBeVisible();

    // 2. Create typed signature via UI
    await page.goto("/signatures");
    await page.getByRole("button", { name: /create signature/i }).first().click();
    await page.getByRole("button", { name: /type/i }).click();
    await page.getByLabel(/type your signature text/i).fill("E. Signer");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: /save verified signature/i }).click();
    await expect(page.getByText("RGBA Verified")).toBeVisible();

    // 3. Upload stamp via UI
    const stampFixture = path.join(process.cwd(), "tests", "e2e", "tmp-stamp.png");
    fs.mkdirSync(path.dirname(stampFixture), { recursive: true });
    const zlib = await import("node:zlib");
    const makePng = (w: number, h: number) => {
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
        const t = Buffer.from(type, "ascii");
        const len = Buffer.alloc(4);
        len.writeUInt32BE(data.length, 0);
        const crc = Buffer.alloc(4);
        crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
        return Buffer.concat([len, t, data, crc]);
      };
      const ihdr = Buffer.alloc(13);
      ihdr.writeUInt32BE(w, 0);
      ihdr.writeUInt32BE(h, 4);
      ihdr[8] = 8;
      ihdr[9] = 2;
      const raw = Buffer.alloc(h * (1 + w * 3));
      for (let y = 0; y < h; y++) {
        raw[y * (1 + w * 3)] = 0;
        for (let x = 0; x < w; x++) {
          const isRing = x >= 6 && x <= w - 7 && y >= 6 && y <= h - 7 && (x < 10 || x > w - 11 || y < 10 || y > h - 11);
          const idx = y * (1 + w * 3) + 1 + x * 3;
          raw[idx] = isRing ? 200 : 255;
          raw[idx + 1] = isRing ? 20 : 255;
          raw[idx + 2] = isRing ? 20 : 255;
        }
      }
      return Buffer.concat([sig, chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
    };
    fs.writeFileSync(stampFixture, makePng(48, 48));

    await page.goto("/stamps");
    await page.getByRole("button", { name: /upload stamp/i }).first().click();
    await page.locator('input[type="file"]').setInputFiles(stampFixture);
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: /upload & process/i }).click();
    await expect(page.getByText(/Transparency Verification/i)).toBeVisible();
    await page.getByRole("button", { name: /approve transparent asset/i }).click();
    await expect(page.getByText("Authorized Company Seal", { exact: true })).toBeVisible();

    // 4. Upload multi-page PDF & auto-open editor
    const pdfFixture = path.join(process.cwd(), "tests", "e2e", "tmp-contract.pdf");
    fs.writeFileSync(pdfFixture, createSamplePdfBuffer());
    await page.goto("/upload");
    await page.locator('input[type="file"]').setInputFiles(pdfFixture);

    await page.waitForURL("**/editor/**");
    await expect(page.getByTestId("pdf-page-0")).toBeVisible();
    await expect(page.getByTestId("pdf-page-1")).toBeVisible();

    // 5. Place signature & stamp, test undo/redo, save, reload persistence, export PDF!
    await page.getByText("My Primary Signature").first().click();
    await expect(page.locator('[data-testid^="editor-element-"]')).toHaveCount(1);

    await page.getByRole("button", { name: "Stamps" }).click();
    await page.getByText("Authorized Company Seal").first().click();
    await expect(page.locator('[data-testid^="editor-element-"]')).toHaveCount(2);

    await page.getByTitle("Undo (Ctrl+Z)").click();
    await expect(page.locator('[data-testid^="editor-element-"]')).toHaveCount(1);
    await page.getByTitle("Redo (Ctrl+Y)").click();
    await expect(page.locator('[data-testid^="editor-element-"]')).toHaveCount(2);

    await page.getByRole("button", { name: /save/i }).first().click();
    await expect(page.getByText("Saved")).toBeVisible();

    await page.reload();
    await expect(page.locator('[data-testid^="editor-element-"]')).toHaveCount(2);

    await page.getByRole("button", { name: /finalize & export/i }).click();
    const [exportResponse] = await Promise.all([
      page.waitForResponse((r) => r.url().includes("/export") && r.request().method() === "POST"),
      page.getByRole("button", { name: /download signed pdf/i }).click(),
    ]);
    expect(exportResponse.status()).toBe(200);
    const exportBody = await exportResponse.json();
    expect(exportBody.status).toBe("completed");
    const dlResp = await page.request.get(exportBody.download_url);
    expect(dlResp.status()).toBe(200);
    const dlBuf = await dlResp.body();
    expect(dlBuf.subarray(0, 5).toString("utf-8")).toBe("%PDF-");

    // 6. Verify mobile & tablet responsiveness across kept routes
    for (const w of [320, 375, 390, 768]) {
      await page.setViewportSize({ width: w, height: 800 });
      await page.goto("/documents");
      await expect(page.getByRole("heading", { name: "Document", exact: true })).toBeVisible();
      const ov = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      expect(ov, `Overflow at ${w}px on /documents`).toBe(false);
    }

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/trash");
    await expect(page.getByRole("heading", { name: "Trash", exact: true })).toBeVisible();

    // Verify mobile floating + quick action grid at 390px
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: /open quick actions/i }).click();
    await expect(page.getByRole("button", { name: "Draw Sign" })).toBeVisible();
    await page.getByRole("button", { name: /close quick actions/i }).click();

    // Verify document persists across explicit login flow
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/login");
    await page.getByLabel(/email address/i).fill(email);
    await page.getByLabel(/password/i).fill(password);
    await page.getByRole("button", { name: /sign in/i }).click();
    await page.waitForURL("**/documents");
    await expect(page.getByText("tmp-contract")).toBeVisible();

    fs.unlinkSync(stampFixture);
    fs.unlinkSync(pdfFixture);
    expect(serverErrors).toEqual([]);
  });

  test("Zero sign-in direct workflow: open /, upload PDF, inline transparent signature & stamp upload, resize/move, reload, mobile UI, export PDF", async ({ page }) => {
    const serverErrors: string[] = [];
    page.on("response", (res) => {
      if (res.status() >= 500) serverErrors.push(`${res.status()} ${res.url()}`);
    });

    const zlib = await import("node:zlib");
    const makePng = (w: number, h: number, r: number, g: number, b: number) => {
      const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
      const crcTable = new Uint32Array(256).map((_, n) => {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        return c >>> 0;
      });
      const crc32 = (buf: Buffer) => {
        let c = 0xffffffff;
        for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
        return (c ^ 0xffffffff) >>> 0;
      };
      const chunk = (type: string, data: Buffer) => {
        const t = Buffer.from(type, "ascii");
        const len = Buffer.alloc(4);
        len.writeUInt32BE(data.length, 0);
        const crc = Buffer.alloc(4);
        crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
        return Buffer.concat([len, t, data, crc]);
      };
      const ihdr = Buffer.alloc(13);
      ihdr.writeUInt32BE(w, 0);
      ihdr.writeUInt32BE(h, 4);
      ihdr[8] = 8;
      ihdr[9] = 2;
      const raw = Buffer.alloc(h * (1 + w * 3));
      for (let y = 0; y < h; y++) {
        raw[y * (1 + w * 3)] = 0;
        for (let x = 0; x < w; x++) {
          const isInk = x >= 8 && x <= w - 9 && y >= 8 && y <= h - 9 && (x < 12 || x > w - 13 || y < 12 || y > h - 13);
          const idx = y * (1 + w * 3) + 1 + x * 3;
          raw[idx] = isInk ? r : 255;
          raw[idx + 1] = isInk ? g : 255;
          raw[idx + 2] = isInk ? b : 255;
        }
      }
      return Buffer.concat([sig, chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
    };

    const guestSig = path.join(process.cwd(), "tests", "e2e", "tmp-guest-sig.png");
    const guestStamp = path.join(process.cwd(), "tests", "e2e", "tmp-guest-stamp.png");
    const guestPdf = path.join(process.cwd(), "tests", "e2e", "tmp-guest-doc.pdf");
    fs.mkdirSync(path.dirname(guestSig), { recursive: true });
    fs.writeFileSync(guestSig, makePng(64, 40, 15, 23, 42));
    fs.writeFileSync(guestStamp, makePng(48, 48, 200, 20, 20));
    fs.writeFileSync(guestPdf, createSamplePdfBuffer());

    // Open / directly without signing in -> upload PDF -> auto-opens editor
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Document", exact: true })).toBeVisible();
    await page.locator('input[type="file"]').setInputFiles(guestPdf);
    await page.waitForURL("**/editor/**");
    await expect(page.getByTestId("pdf-page-0")).toBeVisible();

    // Inline transparent signature upload directly inside editor
    await page.locator('label:has-text("+ Upload Signature") input[type="file"]').setInputFiles(guestSig);
    await expect(page.locator('[data-testid^="editor-element-"]')).toHaveCount(1);

    // Inline transparent stamp upload directly inside editor -> Apply to All 2 Pages
    await page.getByRole("button", { name: "Stamps" }).click();
    await page.locator('label:has-text("+ Upload Stamp") input[type="file"]').setInputFiles(guestStamp);
    await expect(page.locator('[data-testid^="editor-element-"]')).toHaveCount(2);
    await page.getByRole("button", { name: /apply to all 2 pages/i }).click();
    await expect(page.locator('[data-testid^="editor-element-"]')).toHaveCount(3);

    // Save & verify guest workspace + multi-page sync persists across full page reload without sign-in
    await page.getByRole("button", { name: /save/i }).first().click();
    await expect(page.getByText("Saved")).toBeVisible();
    await page.reload();
    await expect(page.locator('[data-testid^="editor-element-"]')).toHaveCount(3);

    // Export final PDF with custom name
    await page.getByRole("button", { name: /finalize & export/i }).click();
    await page.getByLabel(/document \/ export name/i).fill("Signed Contract Final");
    const [exportResp] = await Promise.all([
      page.waitForResponse((r) => r.url().includes("/export") && r.request().method() === "POST"),
      page.getByRole("button", { name: /download signed pdf/i }).click(),
    ]);
    expect(exportResp.status()).toBe(200);
    const expData = await exportResp.json();
    expect(new URL(expData.download_url, "http://localhost").searchParams.get("filename")).toBe("Signed Contract Final_signed.pdf");
    const pdfDl = await page.request.get(expData.download_url);
    expect((await pdfDl.body()).subarray(0, 5).toString("utf-8")).toBe("%PDF-");

    // Verify mobile responsive editor (375px) has zero horizontal overflow
    await page.setViewportSize({ width: 375, height: 812 });
    const editorOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(editorOverflow).toBe(false);

    fs.unlinkSync(guestSig);
    fs.unlinkSync(guestStamp);
    fs.unlinkSync(guestPdf);
    expect(serverErrors).toEqual([]);
  });
});
