"""Initial student, published material, and lab record schema."""
from alembic import op
import sqlalchemy as sa

revision = "0001_lab"
down_revision = None
branch_labels = None
depends_on = None


def pk():
    return sa.Column("id", sa.Integer, primary_key=True)


def fk(name, target, **options):
    return sa.Column(name, sa.Integer, sa.ForeignKey(target, **options), nullable=False)


def upgrade():
    op.create_table("students", pk(),
        sa.Column("username", sa.String(40), nullable=False, unique=True),
        sa.Column("password", sa.String(256), nullable=False))
    op.create_table("sessions", sa.Column("token", sa.String(64), primary_key=True),
        fk("student_id", "students.id", ondelete="CASCADE"), sa.Column("expires_at", sa.Integer, nullable=False))
    op.create_table("lab_versions", pk(), sa.Column("slug", sa.String(60), nullable=False),
        sa.Column("version", sa.Integer, nullable=False), sa.Column("definition", sa.JSON, nullable=False),
        sa.UniqueConstraint("slug", "version"))
    op.create_table("source_documents", pk(), fk("version_id", "lab_versions.id"),
        sa.Column("role", sa.String(24), nullable=False), sa.Column("name", sa.String(240), nullable=False),
        sa.Column("file_key", sa.String(60), nullable=False), sa.Column("sections", sa.JSON, nullable=False))
    op.create_table("lab_runs", pk(), fk("student_id", "students.id"), fk("version_id", "lab_versions.id"),
        sa.Column("current_step", sa.String(60), nullable=False), sa.Column("steps", sa.JSON, nullable=False),
        sa.Column("invalidations", sa.JSON, nullable=False), sa.Column("reflection", sa.JSON, nullable=False),
        sa.UniqueConstraint("student_id", "version_id"))
    op.create_table("verification_reports", pk(), fk("run_id", "lab_runs.id"),
        sa.Column("fingerprint", sa.String(64), nullable=False), sa.Column("generated_at", sa.Integer, nullable=False),
        sa.Column("received_at", sa.Integer, nullable=False),
        sa.Column("result", sa.JSON, nullable=False), sa.UniqueConstraint("run_id", "fingerprint"))
    op.create_table("debug_issues", pk(), fk("run_id", "lab_runs.id"),
        sa.Column("step_id", sa.String(60), nullable=False), sa.Column("case_id", sa.String(60)),
        sa.Column("symptom", sa.String(1800), nullable=False), sa.Column("history", sa.JSON, nullable=False),
        sa.Column("status", sa.String(24), nullable=False))
    op.create_table("issue_attachments", pk(), fk("issue_id", "debug_issues.id"),
        sa.Column("name", sa.String(240), nullable=False), sa.Column("mime", sa.String(40), nullable=False),
        sa.Column("file_key", sa.String(60), nullable=False))
    op.create_index("ix_source_documents_version_id", "source_documents", ["version_id"])
    op.create_index("ix_verification_reports_run_id", "verification_reports", ["run_id"])
    op.create_index("ix_debug_issues_run_id", "debug_issues", ["run_id"])
    op.create_index("ix_issue_attachments_issue_id", "issue_attachments", ["issue_id"])


def downgrade():
    for table in ("issue_attachments", "debug_issues", "verification_reports", "lab_runs",
                  "source_documents", "lab_versions", "sessions", "students"):
        op.drop_table(table)

