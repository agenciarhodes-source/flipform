"""Project only the eight exact, reviewed Cessao models out of current Prisma schema.

Produces a predecessor candidate for offline diff, not a claim about the live DB.
No DB or external service access.
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tests"))
from flip_voice_legacy_audit_fixture import OPERATION_MODELS, OPERATION_ADDITIONS, CURRENT_MODEL_COUNT


def predecessor(schema: str) -> str:
    names = re.findall(r"(?m)^model\s+(\w+)\s*\{", schema)
    if len(names) != CURRENT_MODEL_COUNT or len(set(names)) != len(names) or len(OPERATION_MODELS) != 8:
        raise ValueError("Unexpected schema or Cessao model count")
    projected = schema
    for name, approved in OPERATION_MODELS.items():
        pattern = rf"(?ms)^model\s+{re.escape(name)}\s*\{{(.*?)^\}}\n?"
        matches = list(re.finditer(pattern, projected))
        if len(matches) != 1 or " ".join(matches[0].group(0).split()) != " ".join(approved.split()):
            raise ValueError(f"Unexpected Cessao model: {name}")
        projected = re.sub(pattern, "", projected, count=1)
    for name, fields in OPERATION_ADDITIONS.items():
        pattern = rf"(?ms)(^model\s+{re.escape(name)}\s*\{{)(.*?)(^\}})"
        match = re.search(pattern, projected)
        if not match:
            raise ValueError(f"Missing relation owner: {name}")
        body = match.group(2)
        for field in sorted(fields):
            exact = rf"(?m)^[ \t]+{re.escape(field)}[ \t]*\n"
            if len(re.findall(exact, body)) != 1:
                raise ValueError(f"Unexpected Cessao field: {name}.{field}")
            body = re.sub(exact, "", body, count=1)
        projected = projected[:match.start(2)] + body + projected[match.end(2):]
    remaining = re.findall(r"(?m)^model\s+(\w+)\s*\{", projected)
    if set(remaining) != set(names) - set(OPERATION_MODELS):
        raise ValueError("Predecessor projection changed unrelated models")
    return projected


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Supply output path for local predecessor schema")
    Path(sys.argv[1]).write_text(predecessor((ROOT / "prisma/schema.prisma").read_text(encoding="utf-8")), encoding="utf-8")
