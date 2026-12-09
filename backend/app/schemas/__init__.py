from app.schemas.auth import (
    ForgotPasswordRequest,
    GoogleAuthRequest,
    LoginRequest,
    ProfileSettingsUpdate,
    RefreshRequest,
    RegisterRequest,
    ResetPasswordRequest,
    TwoFactorVerifyRequest,
    VerifyEmailRequest,
)
from app.schemas.collaboration import (
    AIAnalyzeRequest,
    AdminConfigUpdate,
    AdminTicketPatch,
    AdminUserPatch,
    RecipientSignPayload,
    ShareCreateRequest,
    SigningRecipientInput,
    SigningRequestCreate,
    SupportAccessGrantCreate,
    SupportTicketCreate,
    TemplateCreateRequest,
)
from app.schemas.documents import (
    AssetRenameRequest,
    AssetReprocessRequest,
    DocumentElementInput,
    DocumentUpdate,
    DrawSignatureRequest,
    ElementsBatchSyncRequest,
    ExportRequest,
    TypeSignatureRequest,
)
