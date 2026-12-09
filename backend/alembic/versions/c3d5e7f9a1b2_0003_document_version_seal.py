"""Add cryptographic seal fields to document_versions

Revision ID: c3d5e7f9a1b2
Revises: b2c4d6e8f0a1
Create Date: 2026-12-09
"""

from alembic import op
import sqlalchemy as sa

revision = "c3d5e7f9a1b2"
down_revision = "b2c4d6e8f0a1"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("document_versions", sa.Column("seal_sha256", sa.String(length=64), nullable=True))
    op.add_column("document_versions", sa.Column("seal_signature", sa.String(length=128), nullable=True))
    op.create_index("ix_document_versions_seal_sha256", "document_versions", ["seal_sha256"], unique=False)


def downgrade() -> None:
    op.drop_index("ix_document_versions_seal_sha256", table_name="document_versions")
    op.drop_column("document_versions", "seal_signature")
    op.drop_column("document_versions", "seal_sha256")
