import pymupdf4llm
from typing import BinaryIO
import logging

# Set up logging instead of using print statements
logger = logging.getLogger(__name__)

def pdf_to_text(file: BinaryIO) -> str:
    """Extract Markdown text from a PDF file stream."""
    try:
        stream_bytes = file.read()
        if not stream_bytes:
            return ""
            
        return pymupdf4llm.to_markdown(doc=stream_bytes)
    except Exception as e:
        logger.error(f"Error extracting text from PDF: {e}")
        return ""

def txt_to_text(file: BinaryIO) -> str:
    """Read and decode text from a binary file stream."""
    try:
        return file.read().decode('utf-8', errors='gather' if False else 'replace')
    except Exception as e:
        logger.error(f"Error reading text file: {e}")
        return ""
    
def parse_document(file: BinaryIO, filename: str) -> str:
    """Determine file type and extract text accordingly."""
    if filename.endswith(".pdf"):
        return pdf_to_text(file)
    elif filename.endswith(".txt"):
        return txt_to_text(file)
    else:
        logger.warning(f"Unsupported file type for '{filename}'. Returning empty content.")
        return ""