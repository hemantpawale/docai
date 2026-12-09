from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Dict, Optional

from app.core.config import get_settings


@dataclass
class SigningCapabilityDescriptor:
    signing_type: str
    display_name: str
    cryptographic: bool
    legal_compliance_note: str
    configured: bool


def get_signing_capabilities() -> Dict[str, Any]:
    """
    Clearly distinguish visual electronic signatures from certificate-based / PAdES digital signatures.
    Never describe a pasted signature image as a certificate-based digital signature.
    """
    settings = get_settings()
    esign_configured = settings.ESIGN_PROVIDER.lower() != "disabled" and bool(settings.ESIGN_API_URL)
    return {
        "capabilities": [
            {
                "signing_type": "visual_electronic",
                "display_name": "Visual Electronic Signature & Seal",
                "cryptographic": False,
                "configured": True,
                "description": (
                    "Places your verified transparent signature or authorized stamp onto PDF pages. "
                    "This is a visual electronic mark, NOT a cryptographic Digital Signature Certificate (DSC)."
                ),
            },
            {
                "signing_type": "certificate_pades",
                "display_name": "Certificate-Based PAdES Digital Signature",
                "cryptographic": True,
                "configured": esign_configured,
                "provider": settings.ESIGN_PROVIDER,
                "description": (
                    "Optional integration architecture for PAdES / HSM / authorized Indian eSign (CCA/IT Act) providers. "
                    "Requires an authorized ASP/CA credential configuration before cryptographic issuance."
                ),
            },
        ],
        "indian_it_act_notice": (
            "For India IT Act / CCA compliant cryptographic eSign (e.g. Aadhaar eSign / DSC), "
            "connect an authorized eSign ASP and validate provider credentials prior to legal compliance claims."
        ),
    }


def initiate_external_esign_session(
    *,
    document_id: str,
    signer_name: str,
    signer_email: str,
    signing_type: str,
) -> Optional[Dict[str, Any]]:
    settings = get_settings()
    if signing_type == "visual_electronic":
        return {"signing_type": "visual_electronic", "status": "ready"}
    if settings.ESIGN_PROVIDER.lower() == "disabled" or not settings.ESIGN_API_URL:
        return {
            "signing_type": signing_type,
            "status": "not_configured",
            "message": (
                "Authorized cryptographic eSign provider is not configured. Configure ESIGN_PROVIDER, ESIGN_API_URL, "
                "and ESIGN_API_KEY in environment settings to enable PAdES/DSC signing."
            ),
        }
    return {
        "signing_type": signing_type,
        "status": "integration_ready",
        "provider": settings.ESIGN_PROVIDER,
        "document_id": document_id,
        "signer": signer_email,
    }
