# DocSeal AI User Guide & Admin Guide

## User Guide
1. **Upload Documents**: Drag and drop PDF, DOCX, DOC, JPG, PNG, WEBP, or TIFF files. Original files remain untouched while non-PDFs convert for editing.
2. **Create Verified Signatures & Stamps**:
   - Draw with mouse, touch, or stylus; type using handwriting styles; upload images; or capture on paper via camera.
   - DocSeal AI automatically removes backgrounds, preserves ink colors, trims borders, and verifies true RGBA alpha pixels.
   - If confidence is low, use the **Inspect BG / Refinement Workbench** (background color picker, sensitivity slider, rotate, erase/restore brushes).
3. **Edit Anywhere**: Place multiple signatures, stamps, text, dates, initials, checkboxes, highlights, and freehand marks anywhere on any page. Resize, rotate 0–360°, adjust opacity, lock, undo/redo, and export crisp PDFs.
4. **AI Tools**: Run local or consent-gated cloud analysis for summaries, key dates, sensitive data scans, and English/Hindi/Marathi smart placement guides.
5. **Signing Types**: Visual electronic marks are clearly distinguished from optional cryptographic PAdES / DSC signatures.

## Super Admin Guide
- Sign in as a `super_admin` user and open `/admin`.
- Manage user roles, account suspension, storage metrics, failed AI/export jobs, global upload limits, audit logs, and support tickets.
- **Privacy Boundary**: Administrators cannot open private user documents or raw signature images unless the document owner grants temporary audited access under **Help & Support → Explicit Support Access Authorization**.
