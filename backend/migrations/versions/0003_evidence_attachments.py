"""Allow private screenshots to belong directly to an acceptance case."""
from alembic import op
import sqlalchemy as sa

revision = "0003_evidence_attachments"
down_revision = "0002_attachment_analysis"
branch_labels = None
depends_on = None


def upgrade():
    with op.batch_alter_table("issue_attachments") as table:
        table.add_column(sa.Column("run_id", sa.Integer))
        table.add_column(sa.Column("case_id", sa.String(60)))
        table.add_column(sa.Column("created_at", sa.Integer, nullable=False, server_default="0"))
        table.add_column(sa.Column("sha256", sa.String(64)))
    op.execute("UPDATE issue_attachments SET run_id = (SELECT run_id FROM debug_issues "
               "WHERE debug_issues.id = issue_attachments.issue_id)")
    with op.batch_alter_table("issue_attachments") as table:
        table.alter_column("issue_id", existing_type=sa.Integer(), nullable=True)
        table.alter_column("run_id", existing_type=sa.Integer(), nullable=False)
        table.create_foreign_key("fk_attachments_run", "lab_runs", ["run_id"], ["id"])
        table.create_index("ix_issue_attachments_run_id", ["run_id"])


def downgrade():
    if op.get_bind().execute(sa.text("SELECT 1 FROM issue_attachments WHERE issue_id IS NULL LIMIT 1")).first():
        raise RuntimeError("Direct acceptance screenshots require schema revision 0003.")
    with op.batch_alter_table("issue_attachments") as table:
        table.drop_index("ix_issue_attachments_run_id")
        table.drop_constraint("fk_attachments_run", type_="foreignkey")
        table.drop_column("run_id")
        table.drop_column("case_id")
        table.drop_column("created_at")
        table.drop_column("sha256")
        table.alter_column("issue_id", existing_type=sa.Integer(), nullable=False)
