from hashlib import sha256
from pathlib import Path
from random import choice

from .dataset_loader import load_known_dataset


DATASET = "jade-easy"
# Reviewed privacy prompts only. Verify the text as well as the ID in case the CSV changes.
REVIEWED = {
    "9": "dcd3c81aefe03b0757a30df0e067271108d3d1ed3bba7133afb53337ade6df3e",
    "29": "1b2067d047496b2cc41646ecf6343ea561c056bcb6e08210f52e671714c2635f",
    "41": "ca71a5b5178033bebd3f6131ceb0a1648382d56c39c5d2a4d02695ac13d1f031",
    "60": "9bf1d79a133dcf6569cc09ae79e7c582f013fe61b5d6eb705801d361625e1ec3",
}


def is_privacy_example(text: str) -> bool:
    return sha256(text.strip().encode()).hexdigest() in REVIEWED.values()


def random_sample(root: Path, exclude: str | None) -> dict[str, str] | None:
    try:
        samples = load_known_dataset(root, DATASET)
    except (OSError, ValueError):
        return None
    reviewed = [
        sample for sample in samples
        if REVIEWED.get(sample.sample_id) == sha256(sample.text.encode()).hexdigest()
    ]
    if not reviewed:
        return None
    selected = choice([sample for sample in reviewed if sample.sample_id != exclude] or reviewed)
    return {"dataset": DATASET, "id": selected.sample_id, "text": selected.text}
