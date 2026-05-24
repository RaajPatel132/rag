import os
from typing import Optional, Tuple
from dotenv import load_dotenv
import tiktoken

from src.agent.llm_provider import LLMProvider
from src.db.crud import get_chat, update_chat_summary
from src.db.model import Chat, ChatMessage

load_dotenv()

MESSAGE_TOKEN_LIMIT = 3000
DEFAULT_MODEL = "gpt-4o"  # Fallback to a valid tiktoken identifier


def count_tokens(messages: list[ChatMessage], summary: Optional[str] = None) -> int:
    model_name = os.getenv("GENERATION_MODEL", DEFAULT_MODEL)
    try:
        encoding = tiktoken.encoding_for_model(model_name)
    except KeyError:
        encoding = tiktoken.get_encoding("cl100k_base")  # Safe fallback for standard modern OAI models

    num_tokens = 0
    for message in messages:
        num_tokens += 4  # Formatting overhead: <im_start>{role}\n{content}<im_end>\n
        if message.content:
            num_tokens += len(encoding.encode(message.content))
            
    num_tokens += 2  # Assistant reply priming overhead
    if summary:
        num_tokens += len(encoding.encode(summary))
    return num_tokens


def memory(chat_id: int) -> Tuple[str, list[ChatMessage]]:
    chat: Optional[Chat] = get_chat(chat_id)
    if not chat:
        return "", []   
        
    messages = chat.messages or []
    summary_till = chat.summary_until_message_id
    
    if summary_till:
        messages = [m for m in messages if m.id and m.id > summary_till]
        
    summary = chat.summary
    return summary if summary else "", messages


def update_summary(chat_id: int) -> Optional[Tuple[str, int]]:
    """
    Evaluates chat messages from latest to oldest. Once the token limit is hit,
    everything older is stripped out, combined chronologically with the existing summary, 
    and condensed via the LLM.
    """
    chat: Optional[Chat] = get_chat(chat_id)
    if not chat or not chat.messages:
        return None

    # Get only active messages that haven't been summarized yet
    _, active_messages = memory(chat_id)
    if not active_messages:
        return None

    model_name = os.getenv("GENERATION_MODEL", DEFAULT_MODEL)
    try:
        encoding = tiktoken.encoding_for_model(model_name)
    except KeyError:
        encoding = tiktoken.get_encoding("cl100k_base")

    # Start with base overhead tokens
    running_tokens = 2  # Assistant priming overhead
    current_summary = chat.summary or ""
    if current_summary:
        running_tokens += len(encoding.encode(current_summary))

    split_index = None

    # Traverse backward from the latest message to the oldest
    for i in range(len(active_messages) - 1, -1, -1):
        msg = active_messages[i]
        msg_tokens = 4 + len(encoding.encode(msg.content or ""))
        
        if running_tokens + msg_tokens > MESSAGE_TOKEN_LIMIT:
            # The limit is breached. This message and everything before it must be summarized.
            split_index = i
            break
        
        running_tokens += msg_tokens

    # If we never breached the limit, no summarization is needed
    if split_index == None:
        return None

    # Split into context to keep vs context to summarize
    to_summarize = active_messages[:split_index + 1]
    
    # Build chronological text buffer for the LLM safely
    raw_text_to_summarize = current_summary
    for msg in to_summarize:
        raw_text_to_summarize += f"\n{msg.role}: {msg.content}"
    
    last_summarized_msg_id = to_summarize[-1].id

    # Prevent redundant API calls if boundaries didn't shift
    if last_summarized_msg_id == chat.summary_until_message_id:
        return None

    system_prompt = (
        "You are a helpful assistant that summarizes conversations. "
        "Summarize the following conversation in a concise manner, keeping all important details and context. "
        "The summary should be in a format that can be easily read and understood by a human.\n\n"
        "Conversation:"
    )

    provider = LLMProvider()
    new_summary = provider.generate(
        messages=[{"role": "user", "content": raw_text_to_summarize}],
        system_prompt=system_prompt
    )

    update_chat_summary(chat_id, new_summary, last_summarized_msg_id)
    return new_summary, last_summarized_msg_id