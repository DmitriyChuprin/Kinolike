"""Test-only local embedding worker. Reads {"texts": [...]} and prints vectors."""
import json
import sys

from fastembed import TextEmbedding


def main():
    payload = json.load(sys.stdin)
    texts = payload.get("texts", [])
    if not isinstance(texts, list) or not all(isinstance(text, str) for text in texts):
        raise ValueError("texts must be a string array")
    model = TextEmbedding("sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2")
    vectors = [vector.tolist() for vector in model.embed(texts, batch_size=16)]
    json.dump({"dimensions": len(vectors[0]) if vectors else 0, "vectors": vectors}, sys.stdout)


if __name__ == "__main__":
    main()
