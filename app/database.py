import os
from dotenv import load_dotenv
from sqlalchemy import create_engine, event, text
from sqlalchemy.orm import DeclarativeBase, sessionmaker

load_dotenv()
_default_db = "sqlite:////tmp/pulsepilot.db" if os.getenv("VERCEL") else "sqlite:///./pulsepilot.db"
_raw_db_url = (
    os.getenv("DATABASE_URL")
    or os.getenv("POSTGRES_URL")
    or os.getenv("POSTGRES_PRISMA_URL")
    or _default_db
).strip()
if _raw_db_url.startswith("postgres://"):
    DATABASE_URL = "postgresql+psycopg2://" + _raw_db_url[len("postgres://"):]
elif _raw_db_url.startswith("postgresql://"):
    DATABASE_URL = "postgresql+psycopg2://" + _raw_db_url[len("postgresql://"):]
else:
    DATABASE_URL = _raw_db_url
connect_args = {"check_same_thread": False} if DATABASE_URL.startswith("sqlite") else {}
engine = create_engine(DATABASE_URL, connect_args=connect_args, pool_pre_ping=True)

if DATABASE_URL.startswith("sqlite"):
    @event.listens_for(engine, "connect")
    def _set_sqlite_pragmas(dbapi_connection, _connection_record):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.execute("PRAGMA journal_mode=WAL")
        cursor.execute("PRAGMA busy_timeout=5000")
        cursor.close()

SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)

class Base(DeclarativeBase):
    pass

def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def ensure_sqlite_columns(target_engine=engine):
    """Add new nullable columns to existing SQLite tables without dropping data."""
    if not str(target_engine.url).startswith("sqlite"):
        return
    migrations = [
        ("diagnostic_reports", "feature_id", "INTEGER"),
        ("diagnostic_reports", "what_happened", "TEXT"),
        ("diagnostic_reports", "why", "TEXT"),
        ("diagnostic_reports", "next_steps_json", "TEXT DEFAULT '[]'"),
        ("diagnostic_reports", "evidence_source_statuses_json", "TEXT DEFAULT '{}'"),
        ("diagnostic_reports", "structured_evidence_json", "TEXT DEFAULT '[]'"),
        ("file_changes", "feature_id", "INTEGER"),
        ("fixes", "decision_id", "INTEGER"),
        ("decisions", "feature_id", "INTEGER"),
    ]
    with target_engine.begin() as conn:
        for table, column, col_type in migrations:
            cols = {row[1] for row in conn.execute(text(f"PRAGMA table_info({table})")).fetchall()}
            if cols and column not in cols:
                conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {column} {col_type}"))
