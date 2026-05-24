import openai
from typing import Optional
import os


class LLMProvider:
    def __init__(self):
        self.client = openai.OpenAI()
        self.generation_model = os.getenv("GENERATION_MODEL", "gpt-4o")
        self.backup_generation_model = os.getenv("BACKUP_GENERATION_MODEL", "gpt-4o-mini")

    def generate(self, messages: list[dict], system_prompt: Optional[str] = None) -> str:
        all_messages = []
        if system_prompt:
            all_messages.append({"role": "system", "content": system_prompt})
        all_messages.extend(messages)

        try:
            response = self.client.chat.completions.create(
                model=self.generation_model,
                messages=all_messages
            )
        except Exception as e:
            print(f"Error with {self.generation_model}: {e}. Falling back to {self.backup_generation_model}")
            response = self.client.chat.completions.create(
                model=self.backup_generation_model,
                messages=all_messages
            )
        return response.choices[0].message.content.strip()
