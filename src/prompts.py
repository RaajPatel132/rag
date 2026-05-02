import yaml
from pathlib import Path
from langchain_core.messages import HumanMessage, SystemMessage

_PROMPTS_DIR = Path(__file__).parent.parent / "configs" / "prompts"


def _load_yaml(filename: str) -> dict:
    path = _PROMPTS_DIR / filename
    with open(path, "r") as f:
        return yaml.safe_load(f)


def build_messages(
    filename: str,
    prompt_key: str,
    *,
    context: str,
    query: str,
) -> list[SystemMessage | HumanMessage]:
    """Load a named prompt from a YAML file and return formatted LangChain messages."""
    data = _load_yaml(filename)
    prompt = data[prompt_key]

    system_text = prompt["system"].strip()
    human_text = prompt["human"].format(context=context, query=query).strip()

    return [SystemMessage(content=system_text), HumanMessage(content=human_text)]


def prompt_version(filename: str) -> str:
    """Return the version field from a prompt YAML file."""
    data = _load_yaml(filename)
    return data.get("version", "unknown")
