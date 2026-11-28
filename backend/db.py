from contextlib import contextmanager
from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import JSON, Column, ForeignKey, Integer, MetaData, String, Table, UniqueConstraint, create_engine, event
from sqlalchemy.engine import URL


metadata = MetaData()
users = Table("students", metadata,
    Column("id", Integer, primary_key=True),
    Column("username", String(40), unique=True, nullable=False),
    Column("password", String(256), nullable=False))
sessions = Table("sessions", metadata,
    Column("token", String(64), primary_key=True),
    Column("student_id", ForeignKey("students.id", ondelete="CASCADE"), nullable=False),
    Column("expires_at", Integer, nullable=False))
versions = Table("lab_versions", metadata,
    Column("id", Integer, primary_key=True),
    Column("slug", String(60), nullable=False),
    Column("version", Integer, nullable=False),
    Column("definition", JSON, nullable=False),
    UniqueConstraint("slug", "version"))
documents = Table("source_documents", metadata,
    Column("id", Integer, primary_key=True),
    Column("version_id", ForeignKey("lab_versions.id"), index=True, nullable=False),
    Column("role", String(24), nullable=False),
    Column("name", String(240), nullable=False),
    Column("file_key", String(60), nullable=False),
    Column("sections", JSON, nullable=False))
runs = Table("lab_runs", metadata,
    Column("id", Integer, primary_key=True),
    Column("student_id", ForeignKey("students.id"), nullable=False),
    Column("version_id", ForeignKey("lab_versions.id"), nullable=False),
    Column("current_step", String(60), nullable=False),
    Column("steps", JSON, nullable=False),
    Column("invalidations", JSON, nullable=False),
    Column("reflection", JSON, nullable=False),
    UniqueConstraint("student_id", "version_id"))
reports = Table("verification_reports", metadata,
    Column("id", Integer, primary_key=True),
    Column("run_id", ForeignKey("lab_runs.id"), index=True, nullable=False),
    Column("fingerprint", String(64), nullable=False),
    Column("generated_at", Integer, nullable=False),
    Column("received_at", Integer, nullable=False),
    Column("result", JSON, nullable=False),
    UniqueConstraint("run_id", "fingerprint"))
issues = Table("debug_issues", metadata,
    Column("id", Integer, primary_key=True),
    Column("run_id", ForeignKey("lab_runs.id"), index=True, nullable=False),
    Column("step_id", String(60), nullable=False),
    Column("case_id", String(60)),
    Column("symptom", String(1800), nullable=False),
    Column("history", JSON, nullable=False),
    Column("status", String(24), nullable=False))
attachments = Table("issue_attachments", metadata,
    Column("id", Integer, primary_key=True),
    Column("issue_id", ForeignKey("debug_issues.id"), index=True),
    Column("run_id", ForeignKey("lab_runs.id"), index=True, nullable=False),
    Column("case_id", String(60)),
    Column("created_at", Integer, nullable=False),
    Column("sha256", String(64)),
    Column("name", String(240), nullable=False),
    Column("mime", String(40), nullable=False),
    Column("analysis", JSON),
    Column("file_key", String(60), nullable=False))


class Database:
    def __init__(self, directory: Path):
        self.directory = directory.resolve()
        self.directory.mkdir(parents=True, exist_ok=True)
        self.files = self.directory / "files"
        self.files.mkdir(exist_ok=True)
        self.engine = create_engine(URL.create("sqlite", database=str(self.directory / "lab.sqlite3")),
                                    connect_args={"timeout": 10})

        @event.listens_for(self.engine, "connect")
        def configure(connection, _):
            connection.execute("PRAGMA foreign_keys=ON")

    def upgrade(self):
        config = Config()
        config.set_main_option("script_location", str(Path(__file__).with_name("migrations")))
        with self.engine.begin() as connection:
            connection.exec_driver_sql("BEGIN IMMEDIATE")
            config.attributes["connection"] = connection
            command.upgrade(config, "head")

    @contextmanager
    def transaction(self):
        with self.engine.connect() as connection:
            connection.exec_driver_sql("BEGIN IMMEDIATE")
            try:
                yield connection
                connection.commit()
            except BaseException:
                connection.rollback()
                raise
