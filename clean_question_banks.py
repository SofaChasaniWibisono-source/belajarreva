import json
import re
from collections import Counter
from pathlib import Path
from typing import Any


ROOT = Path(__file__).resolve().parent
INPUT_DIR = ROOT / "database_web"
OUTPUT_DIR = ROOT / "data"
CATEGORIES = ("twk", "tiu", "tkp")
OPTION_KEYS = ("A", "B", "C", "D", "E")
CORRUPTION_MARKERS = re.compile(
    r"\[truncated\]|\[cut off\]|XCOM/SEBELAHKAMPUS|"
    r"Halaman\s+\d+\s+dari\s+\d+|Soal\s+Selesai",
    re.IGNORECASE,
)
EMBEDDED_ANSWER = re.compile(r"\b(?:JAWABAN|PEMBAHASAN)\s*:", re.IGNORECASE)
LABEL_ONLY = re.compile(r"(?m)^\s*[A-E]\s*[.)]?\s*$")
TRAILING_HYPHEN = re.compile(r"[\w\u0080-\uffff]-\s*$")
ANSWER_VALUE = re.compile(r"(?:JAWABAN\s*:\s*)?([A-E])", re.IGNORECASE)


def clean_text(value: Any) -> str:
    if not isinstance(value, str):
        return ""
    return " ".join(value.replace("\u00a0", " ").split())


def looks_truncated(value: str) -> bool:
    return bool(
        CORRUPTION_MARKERS.search(value)
        or TRAILING_HYPHEN.search(value)
    )


def has_meaningful_option_text(value: str) -> bool:
    without_labels = LABEL_ONLY.sub("", value)
    return any(character.isalnum() for character in without_labels)


def normalized_answer(value: Any) -> str:
    candidate = clean_text(value).upper()
    match = ANSWER_VALUE.fullmatch(candidate)
    return match.group(1) if match else ""


def valid_existing_weights(value: Any, answer: str) -> bool:
    if not isinstance(value, dict):
        return False
    if set(value) != set(OPTION_KEYS):
        return False
    if any(type(value[key]) is not int or value[key] not in range(1, 6) for key in OPTION_KEYS):
        return False
    return set(value.values()) == {1, 2, 3, 4, 5} and value[answer] == 5


def make_weights(answer: str) -> dict[str, int]:
    scores = {answer: 5}
    remaining = [key for key in OPTION_KEYS if key != answer]
    scores.update(zip(remaining, (4, 3, 2, 1)))
    return {key: scores[key] for key in OPTION_KEYS}


def clean_item(
    item: Any,
    category: str,
    index: int,
    drop_reasons: Counter[str],
) -> dict[str, Any] | None:
    def reject(reason: str) -> None:
        drop_reasons[reason] += 1

    if not isinstance(item, dict):
        reject("bukan objek")
        return None

    question = clean_text(item.get("pertanyaan"))
    if not question:
        reject("pertanyaan kosong")
        return None

    source_category = clean_text(item.get("kategori")).upper()
    if source_category and source_category != category.upper():
        reject("kategori tidak cocok")
        return None

    options = item.get("opsi")
    if not isinstance(options, dict) or set(options) != set(OPTION_KEYS):
        reject("opsi A-E tidak lengkap")
        return None

    cleaned_options = {key: clean_text(options.get(key)) for key in OPTION_KEYS}
    if any(not value for value in cleaned_options.values()):
        reject("opsi kosong")
        return None
    if any(not has_meaningful_option_text(value) for value in cleaned_options.values()):
        reject("opsi hanya label")
        return None

    text_fields = (question, *cleaned_options.values())
    if any(looks_truncated(value) for value in text_fields):
        reject("teks terpotong atau footer")
        return None
    if any(EMBEDDED_ANSWER.search(value) for value in cleaned_options.values()):
        reject("jawaban/pembahasan tercampur ke opsi")
        return None

    answer = normalized_answer(item.get("kunci"))
    if not answer:
        reject("kunci kosong atau tidak valid")
        return None

    explanation = clean_text(item.get("pembahasan"))
    if looks_truncated(explanation):
        reject("pembahasan terpotong atau footer")
        return None

    identifier = clean_text(item.get("id")) or f"{category}_{index:04d}"
    result: dict[str, Any] = {
        "id": identifier,
        "kategori": category.upper(),
        "pertanyaan": question,
        "opsi": cleaned_options,
        "kunci": answer,
        "pembahasan": explanation,
    }

    if category == "tkp":
        existing_weights = item.get("bobot")
        result["bobot"] = (
            existing_weights.copy()
            if valid_existing_weights(existing_weights, answer)
            else make_weights(answer)
        )

    return result


def load_source(category: str) -> list[Any]:
    source_path = INPUT_DIR / f"soal_{category}.json"
    with source_path.open("r", encoding="utf-8-sig") as source_file:
        content = json.load(source_file)
    if not isinstance(content, list):
        raise ValueError(f"Format sumber harus array JSON: {source_path}")
    return content


def save_results(category: str, items: list[dict[str, Any]]) -> None:
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    output_path = OUTPUT_DIR / f"soal_{category}.json"
    temporary_path = output_path.with_suffix(".json.tmp")
    temporary_path.write_text(
        json.dumps(items, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    temporary_path.replace(output_path)


def validate_result(category: str, items: list[dict[str, Any]]) -> None:
    required = {"id", "kategori", "pertanyaan", "opsi", "kunci", "pembahasan"}
    if category == "tkp":
        required.add("bobot")
    for item in items:
        if not required.issubset(item):
            raise ValueError(f"Kolom wajib hilang pada {item.get('id', category)}")
        if set(item["opsi"]) != set(OPTION_KEYS) or item["kunci"] not in OPTION_KEYS:
            raise ValueError(f"Opsi atau kunci tidak valid pada {item['id']}")
        if category == "tkp" and not valid_existing_weights(item["bobot"], item["kunci"]):
            raise ValueError(f"Bobot TKP tidak valid pada {item['id']}")


def main() -> None:
    for category in CATEGORIES:
        source_items = load_source(category)
        drop_reasons: Counter[str] = Counter()
        cleaned_items = [
            result
            for index, item in enumerate(source_items, start=1)
            if (result := clean_item(item, category, index, drop_reasons)) is not None
        ]
        validate_result(category, cleaned_items)
        save_results(category, cleaned_items)
        dropped = len(source_items) - len(cleaned_items)
        print(
            f"{category.upper()}: {len(cleaned_items)} soal bersih disimpan "
            f"(dari {len(source_items)}; {dropped} dibuang)."
        )
        if drop_reasons:
            details = ", ".join(
                f"{reason}: {count}" for reason, count in drop_reasons.most_common()
            )
            print(f"  Alasan: {details}")


if __name__ == "__main__":
    main()