from src.db.model import ChatMessage
from src.agent.memory import memory, update_summary, count_tokens
from src.agent.llm_provider import LLMProvider
from src.db.crud import create_chat, insert_messages_batch
from src.rag.retrieve import hybrid_search

def chat(chat_id: int, user_message: str) -> tuple[int, str]:
    """
    Process a chat message and return the assistant's response.

    Args:
        chat_id: Chat session ID (None to create new)
        user_message: User's message text

    Returns:
        (chat_id, assistant_response)
    """
    # Get context from memory (recent messages + summary)
    summary, messages = memory(chat_id)

    # Retrieve RAG context for the user's latest message
    rag_results = hybrid_search(user_message)
    rag_context = "\n".join([f"- {doc.content[:500]}" for doc in rag_results])

    # Build the messages for the LLM
    system_prompt = """You are a helpful assistant with access to a knowledge base.
Answer questions based on retrieved context when relevant.

Early conversation context:
""" + (f"{summary}\n" if summary else "None\n")

    # Format context messages for Claude
    formatted_messages = []
    for msg in messages:
        if msg.extra_info is None or msg.extra_info.get("type") != "rag_context":
            formatted_messages.append({
                "role": msg.role,
                "content": msg.content
            })

    # Add RAG context as assistant message for context
    if rag_context:
        formatted_messages.append({
            "role": "user",
            "content": f"[Retrieved context from knowledge base]\n{rag_context}"
        })

    # Add the current user message
    formatted_messages.append({
        "role": "user",
        "content": user_message
    })

    llm_provider = LLMProvider()
    assistant_response = llm_provider.generate(
        messages=formatted_messages,
        system_prompt=system_prompt,
    )

    # count_tokens expects list[ChatMessage], not raw strings
    user_tokens = count_tokens([ChatMessage(role="user", content=user_message)])
    rag_tokens = count_tokens([ChatMessage(role="user", content=rag_context)])
    assistant_tokens = count_tokens([ChatMessage(role="assistant", content=assistant_response)])

    new_messages = [
        ChatMessage(role="user", content=user_message, token_count=user_tokens),
        ChatMessage(role="user", content=rag_context, token_count=rag_tokens, extra_info={"type": "rag_context"}),
        ChatMessage(role="assistant", content=assistant_response, token_count=assistant_tokens),
    ]

    if chat_id is None:
        chat_id = create_chat()
        insert_messages_batch(chat_id, new_messages)
    else:
        insert_messages_batch(chat_id, new_messages)

    update_summary(chat_id)
    return chat_id, assistant_response
