from __future__ import annotations

import base64
import io

import numpy as np
from PIL import Image, ImageDraw

from tests.conftest import auth_headers, register_and_login


def _make_signature_on_bg(bg_rgb=(255, 255, 255), ink_rgb=(15, 65, 190), fmt="JPEG") -> bytes:
    img = Image.new("RGB", (480, 180), bg_rgb)
    draw = ImageDraw.Draw(img)
    draw.line([(40, 120), (120, 45), (180, 130), (260, 55), (340, 110), (430, 80)], fill=ink_rgb, width=7)
    buf = io.BytesIO()
    img.save(buf, format=fmt)
    return buf.getvalue()


def _make_round_stamp_on_bg(bg_rgb=(235, 240, 225), ink_rgb=(195, 25, 35)) -> bytes:
    img = Image.new("RGB", (320, 320), bg_rgb)
    draw = ImageDraw.Draw(img)
    draw.ellipse([(24, 24), (296, 296)], outline=ink_rgb, width=9)
    draw.ellipse([(52, 52), (268, 268)], outline=ink_rgb, width=4)
    draw.line([(70, 160), (250, 160)], fill=ink_rgb, width=6)
    buf = io.BytesIO()
    img.save(buf, format="PNG")  # Opaque PNG extension test!
    return buf.getvalue()


def test_transparency_white_bg_colored_bg_already_alpha_and_fallback(client):
    tokens = register_and_login(client)
    hdrs = auth_headers(tokens)

    # Authorization gate check
    unauth_sig = client.post(
        "/api/v1/signatures/upload",
        files={"file": ("sig.jpg", _make_signature_on_bg(), "image/jpeg")},
        data={"name": "Unauthorized", "authorized_confirmed": "false"},
        headers=hdrs,
    )
    assert unauth_sig.status_code == 422

    # 1. White-background blue ink signature
    sig_resp = client.post(
        "/api/v1/signatures/upload",
        files={"file": ("sig_white.jpg", _make_signature_on_bg(bg_rgb=(255, 255, 255), ink_rgb=(20, 70, 200)), "image/jpeg")},
        data={"name": "Blue Ink Sig", "creation_method": "upload", "authorized_confirmed": "true"},
        headers=hdrs,
    )
    assert sig_resp.status_code == 201
    sig_data = sig_resp.json()
    assert sig_data["alpha_verified"] is True
    assert sig_data["transparent_pixel_ratio"] > 0.35

    proc_bytes = client.get(f"/api/v1/signatures/{sig_data['id']}/image?kind=processed", headers=hdrs).content
    proc_img = Image.open(io.BytesIO(proc_bytes))
    assert proc_img.mode == "RGBA"
    arr = np.array(proc_img)
    # Corners must be transparent
    assert arr[0, 0, 3] < 20
    # Foreground strokes must preserve blue ink color (B > R)
    fg = arr[arr[:, :, 3] > 200]
    assert len(fg) > 100
    assert np.mean(fg[:, 2]) > np.mean(fg[:, 0]) + 50

    # 2. Opaque PNG stamp with colored background (never trust .png extension!)
    stp_resp = client.post(
        "/api/v1/stamps/upload",
        files={"file": ("stamp_opaque.png", _make_round_stamp_on_bg(), "image/png")},
        data={"name": "Red Seal", "stamp_shape": "round", "authorized_confirmed": "true"},
        headers=hdrs,
    )
    assert stp_resp.status_code == 201
    stp_data = stp_resp.json()
    assert stp_data["alpha_verified"] is True

    stp_bytes = client.get(f"/api/v1/stamps/{stp_data['id']}/image?kind=processed", headers=hdrs).content
    stp_img = Image.open(io.BytesIO(stp_bytes))
    assert stp_img.mode == "RGBA"
    sarr = np.array(stp_img)
    # Center interior of round stamp (above horizontal line) must ALSO be transparent, not trapped background!
    assert sarr[sarr.shape[0] // 3, sarr.shape[1] // 2, 3] < 25
    # Red ink strokes preserved (R > B)
    sfg = sarr[sarr[:, :, 3] > 200]
    assert np.mean(sfg[:, 0]) > np.mean(sfg[:, 2]) + 80

    # 3. Already-transparent PNG preserved cleanly
    alpha_src = Image.new("RGBA", (300, 120), (0, 0, 0, 0))
    d = ImageDraw.Draw(alpha_src)
    d.line([(20, 80), (150, 30), (270, 90)], fill=(0, 0, 0, 255), width=8)
    abuf = io.BytesIO()
    alpha_src.save(abuf, format="PNG")
    already_resp = client.post(
        "/api/v1/signatures/upload",
        files={"file": ("clean_alpha.png", abuf.getvalue(), "image/png")},
        data={"name": "Clean Alpha", "authorized_confirmed": "true"},
        headers=hdrs,
    )
    assert already_resp.status_code == 201
    assert already_resp.json()["confidence_score"] >= 0.95

    # 4. Typed and Drawn signatures produce verified RGBA PNGs
    t_resp = client.post(
        "/api/v1/signatures/type",
        json={"name": "Typed Sig", "typed_text": "A. Sharma", "font_style": "serif_italic", "ink_color": "#1E40AF", "authorized_confirmed": True},
        headers=hdrs,
    )
    assert t_resp.status_code == 201
    assert t_resp.json()["alpha_verified"] is True

    draw_img = Image.new("RGBA", (300, 120), (0, 0, 0, 0))
    ImageDraw.Draw(draw_img).line([(30, 90), (240, 40)], fill=(15, 23, 42, 255), width=6)
    dbuf = io.BytesIO()
    draw_img.save(dbuf, format="PNG")
    d_b64 = "data:image/png;base64," + base64.b64encode(dbuf.getvalue()).decode("ascii")
    d_resp = client.post(
        "/api/v1/signatures/draw",
        json={"name": "Drawn Sig", "ink_color": "#0F172A", "image_data_url": d_b64, "authorized_confirmed": True},
        headers=hdrs,
    )
    assert d_resp.status_code == 201
    assert d_resp.json()["alpha_verified"] is True

    # 5. Low-confidence noisy/checkerboard input triggers fallback & manual reprocess + approval
    chk = Image.new("RGB", (240, 120), (255, 255, 255))
    carr = np.array(chk)
    for y in range(0, 120, 8):
        for x in range(0, 240, 8):
            if ((x // 8) + (y // 8)) % 2 == 0:
                carr[y : y + 8, x : x + 8] = (205, 205, 205)
    chk_img = Image.fromarray(carr)
    ImageDraw.Draw(chk_img).line([(20, 80), (200, 35)], fill=(10, 10, 10), width=7)
    cbuf = io.BytesIO()
    chk_img.save(cbuf, format="PNG")

    low_resp = client.post(
        "/api/v1/signatures/upload",
        files={"file": ("checkerboard_shot.png", cbuf.getvalue(), "image/png")},
        data={"name": "Noisy Shot", "authorized_confirmed": "true"},
        headers=hdrs,
    )
    assert low_resp.status_code == 201
    low_data = low_resp.json()
    assert low_data["processing_status"] == "needs_review"

    reproc = client.post(
        f"/api/v1/signatures/{low_data['id']}/reprocess",
        json={"bg_color_hex": "#DCDCDC", "sensitivity": 0.75, "rotate_deg": 0.0},
        headers=hdrs,
    )
    assert reproc.status_code == 200
    app_resp = client.post(f"/api/v1/signatures/{low_data['id']}/approve?approved=true", headers=hdrs)
    assert app_resp.status_code == 200
    assert app_resp.json()["processing_status"] == "approved"
