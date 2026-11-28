"""Preserve image extraction separately from the uploaded image."""
from alembic import op
import sqlalchemy as sa

revision = "0002_attachment_analysis"
down_revision = "0001_lab"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("issue_attachments", sa.Column("analysis", sa.JSON))


def downgrade():
    op.drop_column("issue_attachments", "analysis")
