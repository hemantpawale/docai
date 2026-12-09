"""0002_document_password_hash

Revision ID: b2c4d6e8f0a1
Revises: a8fb13554d16
Create Date: 2026-12-09 12:15:00.000000
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "b2c4d6e8f0a1"
down_revision: Union[str, None] = "a8fb13554d16"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("documents", sa.Column("password_hash", sa.String(length=255), nullable=True))


def downgrade() -> None:
    op.drop_column("documents", "password_hash")
