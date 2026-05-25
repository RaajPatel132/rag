import os
from typing import Iterator, Optional

import openai


class LLMProvider:
    def __init__(self):
        # 30s per-call timeout so a slow/hung OpenAI request can't pin the
        # whole SSE stream. Tuneable via env.
        timeout = float(os.getenv("OPENAI_TIMEOUT", "30"))
        self.client = openai.OpenAI(timeout=timeout)
        self.generation_model = os.getenv("GENERATION_MODEL", "gpt-4o")
        self.backup_generation_model = os.getenv("BACKUP_GENERATION_MODEL", "gpt-4o-mini")

    # ── non-streaming ──
    def generate(
        self,
        messages: list[dict],
        system_prompt: Optional[str] = None,
        *,
        temperature: float = 0.2,
    ) -> str:
        all_messages: list[dict] = []
        if system_prompt:
            all_messages.append({"role": "system", "content": system_prompt})
        all_messages.extend(messages)

        try:
            response = self.client.chat.completions.create(
                model=self.generation_model,
                messages=all_messages,
                temperature=temperature,
            )
        except Exception as e:
            print(f"Error with {self.generation_model}: {e}. Falling back to {self.backup_generation_model}")
            response = self.client.chat.completions.create(
                model=self.backup_generation_model,
                messages=all_messages,
                temperature=temperature,
            )
        return response.choices[0].message.content.strip()

    # ── streaming ──
    def stream(
        self,
        messages: list[dict],
        system_prompt: Optional[str] = None,
        *,
        temperature: float = 0.2,
    ) -> Iterator[str]:
        """Yield text deltas from the chat completion stream.

        Falls back to the backup model if the primary call raises before
        emitting anything.
        """
        all_messages: list[dict] = []
        if system_prompt:
            all_messages.append({"role": "system", "content": system_prompt})
        all_messages.extend(messages)

        def _stream(model: str) -> Iterator[str]:
            response = self.client.chat.completions.create(
                model=model,
                messages=all_messages,
                temperature=temperature,
                stream=True,
            )
            for chunk in response:
                delta = chunk.choices[0].delta.content if chunk.choices else None
                if delta:
                    yield delta

        try:
            yield from _stream(self.generation_model)
        except Exception as e:
            print(f"Stream failed on {self.generation_model}: {e}. Retrying on {self.backup_generation_model}.")
            yield from _stream(self.backup_generation_model)

    # ── query-rewrite helpers ──
    def hyde(self, query: str) -> str:
        """Generate a short hypothetical answer to embed for retrieval (HyDE)."""
        return self.generate(
            messages=[{"role": "user", "content": query}],
            system_prompt=(
                "You are an academic writer. Compose ONE concise paragraph (3–5 "
                "sentences) that would plausibly answer the user's question, in "
                "the style of a published paper. Do not hedge. Do not say you "
                "don't know. The paragraph will be used as a retrieval query — "
                "lexical overlap with real documents matters more than novelty."
            ),
            temperature=0.3,
        )

    def standalone(self, query: str, history: list[dict], summary: str = "") -> str:
        """Resolve a follow-up message into a self-contained question.

        `history` is a list of {role, content} dicts of recent turns (the
        agent's working memory). `summary` is the compressed earlier
        conversation, if any. Returns the original query unchanged on any
        failure so the pipeline can always proceed.
        """
        if not history and not summary:
            # Cold-start — nothing to resolve against.
            return query.strip()

        # Build a compact conversation excerpt for the reformulator. Cap each
        # message so a long thread doesn't blow up the prompt.
        excerpt: list[str] = []
        if summary:
            excerpt.append(f"[earlier-summary] {summary[:1200]}")
        for m in history[-8:]:
            role = m.get("role", "user")
            text = (m.get("content") or "")[:600]
            excerpt.append(f"{role}: {text}")
        excerpt.append(f"user: {query}")
        convo = "\n".join(excerpt)

        try:
            rewritten = self.generate(
                messages=[{"role": "user", "content": convo}],
                system_prompt=(
                    "You are a query reformulator for a retrieval system. Given "
                    "the conversation excerpt below, rewrite the user's LAST "
                    "message as a single, self-contained question that can be "
                    "understood and retrieved against a knowledge base without "
                    "the conversation history. Resolve every pronoun and "
                    "implicit reference (e.g. 'yes please', 'tell me more', "
                    "'what about that?'). If the last message is already "
                    "self-contained, return it unchanged. Output ONLY the "
                    "rewritten question — no preamble, no quotes, no labels."
                ),
                temperature=0.0,
            ).strip()
            # Guard against empty / refusal outputs.
            return rewritten or query.strip()
        except Exception as e:
            print(f"standalone reformulation failed: {e}")
            return query.strip()

    def subqueries(self, query: str, n: int = 3) -> list[str]:
        """Decompose a question into `n` short sub-questions, one per line."""
        raw = self.generate(
            messages=[{"role": "user", "content": query}],
            system_prompt=(
                f"Decompose the user's question into exactly {n} short, "
                "self-contained sub-questions that together cover the original. "
                "Output ONE sub-question per line, no numbering, no prefix, no "
                "trailing punctuation."
            ),
            temperature=0.1,
        )
        lines = [ln.strip(" -•\t") for ln in raw.splitlines() if ln.strip()]
        return lines[:n]
