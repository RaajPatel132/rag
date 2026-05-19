from psycopg2 import pool
from pgvector.psycopg2 import register_vector
from contextlib import contextmanager

# Global connection pool for managing PostgreSQL database connections
_pool: pool.SimpleConnectionPool | None = None

def init_pool(minconn: int = 1, maxconn: int = 10) -> None:
    """Initialize a connection pool with min and max connections."""
    global _pool
    _pool = pool.SimpleConnectionPool(
        minconn, maxconn,
        dbname="rag_db",
        user="rajpatel",
        password="dbpass",
        host="localhost",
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
            CREATE INDEX IF NOT EXISTS idx_documents_fts ON documents USING GIN (content_tsv);
        """)

def close_pool() -> None:
    """Close all connections in the pool."""
    if _pool:
        _pool.closeall()
