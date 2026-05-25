from psycopg2 import pool
from pgvector.psycopg2 import register_vector
from contextlib import contextmanager
from dotenv import load_dotenv

import os
load_dotenv()
# Global connection pool for managing PostgreSQL database connections
_pool: pool.SimpleConnectionPool | None = None

def init_pool(minconn: int = 1, maxconn: int = 10) -> None:
    """Initialize a connection pool with min and max connections."""
    global _pool
    _pool = pool.SimpleConnectionPool(
        minconn, maxconn,
        dbname=os.getenv("DB_NAME"),
        user=os.getenv("DB_USER"),
        password=os.getenv("DB_PASSWORD"),
        host=os.getenv("DB_HOST"),
        port=os.getenv("DB_PORT"),
    )

@contextmanager
def get_conn():
    """Context manager that retrieves a connection from the pool and handles transactions."""
    # Initialize pool if not already initialized
    if _pool is None:
        init_pool()
    # Get a connection from the pool
    conn = _pool.getconn()
    # Register pgvector extension for this connection
    register_vector(conn)
    try:
        yield conn
        # Commit transaction on successful completion
        conn.commit()
    except Exception:
        # Rollback on any exception
        conn.rollback()
        raise
    finally:
        # Always return connection back to the pool
        _pool.putconn(conn)

@contextmanager
def get_cursor():
    """Context manager that provides a database cursor from a managed connection."""
    with get_conn() as conn:
        with conn.cursor() as cur:
            yield cur

def init_db() -> None:
    """Create the documents table with pgvector embedding column if it doesn't exist."""
    with get_cursor() as cur:
        cur.execute("""
            CREATE TABLE IF NOT EXISTS pdf_documents (
                content       TEXT,
                document_id   VARCHAR(255) PRIMARY KEY,
                document_name VARCHAR(255)
            );
        """)

        cur.execute("""
            CREATE TABLE IF NOT EXISTS documents (
                id            SERIAL PRIMARY KEY,
                content       TEXT,
                embedding     vector(1536),
                document_id   VARCHAR(255),
                document_name VARCHAR(255),
                page_number   INTEGER,
                content_tsv   tsvector GENERATED ALWAYS AS (to_tsvector('english', content)) STORED
            );
        """)
        cur.execute("""
            CREATE TABLE IF NOT EXISTS chats (
                id                       SERIAL PRIMARY KEY,
                title                    VARCHAR(255),
                created_at               TIMESTAMPTZ DEFAULT NOW(),
                summary                  TEXT,
                summary_until_message_id INTEGER
            );
        """)
        cur.execute("""
            CREATE TABLE IF NOT EXISTS chat_messages (
                id          SERIAL PRIMARY KEY,
                chat_id     INTEGER REFERENCES chats(id) ON DELETE CASCADE,
                role        VARCHAR(50),
                content     TEXT,
                token_count INTEGER,
                extra_info  JSONB
            );
        """)
        # Idempotent migrations for tables that predate later columns.
        cur.execute("""
            ALTER TABLE documents
                ADD COLUMN IF NOT EXISTS document_id   VARCHAR(255),
                ADD COLUMN IF NOT EXISTS document_name VARCHAR(255),
                ADD COLUMN IF NOT EXISTS page_number   INTEGER,
                ADD COLUMN IF NOT EXISTS content_tsv   tsvector
                    GENERATED ALWAYS AS (to_tsvector('english', content)) STORED;
        """)
        cur.execute("""
            ALTER TABLE chats
                ADD COLUMN IF NOT EXISTS summary TEXT,
                ADD COLUMN IF NOT EXISTS summary_until_message_id INTEGER;
        """)
        cur.execute("""
            ALTER TABLE chat_messages
                ADD COLUMN IF NOT EXISTS token_count INTEGER,
                ADD COLUMN IF NOT EXISTS extra_info  JSONB;
        """)
        cur.execute("""
            CREATE INDEX IF NOT EXISTS idx_documents_fts
                ON documents USING GIN (content_tsv);
        """)
        cur.execute("""
            CREATE INDEX IF NOT EXISTS idx_documents_doc_id
                ON documents (document_id);
        """)

def close_pool() -> None:
    """Close all connections in the pool."""
    if _pool:
        _pool.closeall()

def check_db_connection() -> bool:
    """Check if a connection to the database can be established."""
    try:
        with get_conn():
            return True
    except Exception as e:
        print(f"Database connection error: {e}")
        return False
