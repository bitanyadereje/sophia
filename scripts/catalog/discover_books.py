#!/usr/bin/env python3
"""Build a pending human-review CSV from Open Library Search API results."""

from __future__ import annotations

import argparse
import csv
import json
import os
import re
import shutil
import subprocess
import sys
import time
import unicodedata
from collections import Counter, defaultdict
from pathlib import Path
from urllib.parse import urlencode


ROOT = Path(__file__).resolve().parents[2]
DEFAULT_CSV = ROOT / "data" / "catalog" / "candidates.csv"
DEFAULT_REPORT = ROOT / "data" / "catalog" / "discovery_report.md"
SOURCE = "Open Library"
FIELDS = (
    "key,title,author_name,first_publish_year,cover_i,language,"
    "number_of_pages_median,subject,description"
)
COLLECTION_QUERIES = {
    "Ethiopian Orthodox Heritage": [
        "Ethiopian Orthodox Tewahedo",
        "Ethiopian Orthodox Church",
        "Tewahedo Christianity",
        "Ethiopian Christian literature",
    ],
    "Church Fathers": [
        "Church Fathers patristics",
        "Patristics early Christianity",
        "Augustine Confessions",
        "Athanasius John Chrysostom",
    ],
    "Orthodox Theology": [
        "Eastern Orthodox theology",
        "Orthodox theology doctrine",
        "Coptic Orthodox theology",
        "Syriac Orthodox theology",
    ],
    "Spiritual Life and Asceticism": [
        "Philokalia Orthodox spirituality",
        "Christian asceticism",
        "Desert Fathers spirituality",
        "Orthodox spiritual life",
    ],
    "Liturgy and Worship": [
        "Orthodox liturgy worship",
        "Divine Liturgy Orthodox",
        "Ethiopian Orthodox liturgy",
        "Christian worship liturgy",
    ],
    "Saints and Hagiography": [
        "Orthodox saints lives",
        "Christian hagiography saints",
        "Ethiopian saints hagiography",
        "Coptic Orthodox saints",
    ],
    "Scripture and Biblical Studies": [
        "Orthodox biblical commentary",
        "Bible commentary Christian",
        "Septuagint biblical studies",
        "Ethiopian Bible studies",
    ],
    "Related Philosophy and Classics": [
        "Christian philosophy classics",
        "C. S. Lewis Christian books",
        "Fyodor Dostoevsky novels",
        "Leo Tolstoy novels",
    ],
}
CSV_COLUMNS = [
    "title", "author", "description", "cover_url", "language", "page_count",
    "publication_year", "source_url", "source_name", "external_work_id",
    "collection", "tradition", "topics", "approval_status", "review_notes",
    "source_language", "collections_seen",
]
LANGUAGE_CODES = {"eng": "en", "en": "en", "amh": "am", "am": "am", "gez": "gez"}


def clean(value: object) -> str:
    return re.sub(r"\s+", " ", str(value or "")).strip()


def normalize_key(value: str) -> str:
    value = unicodedata.normalize("NFKD", clean(value).casefold())
    value = "".join(char for char in value if not unicodedata.combining(char))
    return " ".join(re.findall(r"[^\W_]+", value, flags=re.UNICODE))


def normalize_language(values: object) -> tuple[str, str]:
    raw = values if isinstance(values, list) else [values] if values else []
    source = list(dict.fromkeys(clean(item).lower() for item in raw if clean(item)))
    language = LANGUAGE_CODES.get(source[0], "other") if len(source) == 1 else ""
    return language, "; ".join(source)


def classify_tradition(doc: dict) -> str:
    subjects = doc.get("subject") or []
    if isinstance(subjects, str):
        subjects = [subjects]
    evidence = " ".join(
        [clean(doc.get("title")), *(clean(item) for item in subjects)]
    ).casefold()
    evidence = re.sub(r"\s+", " ", evidence)
    if any(term in evidence for term in ("ethiopian orthodox", "ethiopian tewahedo", "tewahedo")):
        return "Ethiopian Orthodox Tewahedo"
    if "coptic orthodox" in evidence:
        return "Coptic Orthodox"
    if "syriac orthodox" in evidence:
        return "Syriac Orthodox"
    if "armenian apostolic" in evidence:
        return "Armenian Apostolic"
    if "eastern orthodox" in evidence:
        return "Eastern Orthodox"
    if "shared orthodox heritage" in evidence:
        return "Shared Orthodox Heritage"
    return ""


def curl_json(url: str, user_agent: str, curl: str) -> dict:
    result = subprocess.run(
        [curl, "--fail", "--silent", "--show-error", "--location", "--max-time", "40",
         "--user-agent", user_agent, url],
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=50,
        check=False,
    )
    if result.returncode:
        raise RuntimeError(f"Open Library request failed (curl exit {result.returncode}).")
    try:
        response = json.loads(result.stdout)
    except json.JSONDecodeError as exc:
        raise RuntimeError("Open Library returned an incomplete or invalid JSON response.") from exc
    if not isinstance(response, dict) or not isinstance(response.get("docs"), list):
        raise RuntimeError("Open Library response did not contain a results list.")
    return response


def make_candidate(doc: dict, collection: str, query: str) -> dict[str, str] | None:
    title = clean(doc.get("title"))
    authors = doc.get("author_name") or []
    if isinstance(authors, str):
        authors = [authors]
    author = "; ".join(dict.fromkeys(clean(item) for item in authors if clean(item)))
    key = clean(doc.get("key"))
    if not title or not key.startswith("/works/"):
        return None
    work_id = key.removeprefix("/works/")
    if not work_id:
        return None
    cover_id = doc.get("cover_i")
    cover_url = f"https://covers.openlibrary.org/b/id/{cover_id}-L.jpg" if cover_id else ""
    subjects = doc.get("subject") or []
    if isinstance(subjects, str):
        subjects = [subjects]
    topics = list(dict.fromkeys(clean(item) for item in subjects if clean(item)))[:12]
    language, source_language = normalize_language(doc.get("language"))
    notes = [
        f"Review work/edition fit and collection; discovered with query: {query}.",
        "Open Library work-level metadata may describe multiple editions; confirm the intended catalog record.",
    ]
    tradition = classify_tradition(doc)
    if not tradition:
        notes.append("Tradition is unassigned; verify from the work and author context.")
    description_value = doc.get("description")
    if isinstance(description_value, dict):
        description_value = description_value.get("value")
    description = clean(description_value) if isinstance(description_value, str) else ""
    pages = doc.get("number_of_pages_median")
    year = doc.get("first_publish_year")
    if isinstance(pages, int) and pages > 0:
        notes.append("Page count is Open Library's editions median; verify the intended edition.")
    if isinstance(year, int) and year > 0:
        notes.append("Publication year is the work's first publication year; verify the intended edition.")
    return {
        "title": title,
        "author": author,
        "description": description,
        "cover_url": cover_url,
        "language": language,
        "page_count": str(pages) if isinstance(pages, int) and pages > 0 else "",
        "publication_year": str(year) if isinstance(year, int) and year > 0 else "",
        "source_url": f"https://openlibrary.org{key}",
        "source_name": SOURCE,
        "external_work_id": work_id,
        "collection": collection,
        "tradition": tradition,
        "topics": " | ".join(topics),
        "approval_status": "pending",
        "review_notes": " ".join(notes),
        "source_language": source_language,
        "collections_seen": collection,
    }


def write_report(path: Path, candidates: list[dict[str, str]], raw_count: int,
                 removed: int, unusable: int, failures: list[str]) -> None:
    counts = Counter(row["collection"] for row in candidates)
    missing_fields = ("author", "description", "cover_url", "language", "page_count", "publication_year", "topics")
    missing_rows = sum(any(not row[field] for field in missing_fields) for row in candidates)
    missing_by_field = {field: sum(not row[field] for row in candidates) for field in missing_fields}
    needs_review = sum(
        not row["tradition"] or " | " in row["collections_seen"]
        for row in candidates
    )
    lines = [
        "# Catalog discovery report", "", f"- Candidates discovered: **{len(candidates)}**",
        f"- Search result records received: **{raw_count}**",
        f"- Duplicate candidates removed across queries: **{removed}**",
        f"- Search records unusable because title/work ID was missing: **{unusable}**",
        f"- Candidates missing one or more requested metadata fields: **{missing_rows}**",
        f"- Candidates requiring classification or collection review: **{needs_review}**", "",
        "## Candidates per collection", "",
    ]
    for collection in COLLECTION_QUERIES:
        lines.append(f"- {collection}: {counts.get(collection, 0)}")
    lines += ["", "## Missing metadata by field", ""]
    for field, count in missing_by_field.items():
        lines.append(f"- {field}: {count}")
    lines += ["", "## Incomplete searches", ""]
    lines.extend(f"- {failure}" for failure in failures) if failures else lines.append("- None")
    lines += ["", "All approval statuses are `pending`. Discovery output is not approval to publish.",
              "Descriptions are blank unless Search API supplied one; no book contents were retrieved.", ""]
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("\n".join(lines), encoding="utf-8")


def discover(limit: int, output: Path, report: Path, force: bool, contact: str) -> int:
    if output.exists() and not force:
        print(f"Refusing to overwrite existing review CSV: {output}", file=sys.stderr)
        print("Use --force only after saving any human edits.", file=sys.stderr)
        return 2
    curl = shutil.which("curl.exe") or shutil.which("curl")
    if not curl:
        print("curl is required for HTTPS discovery.", file=sys.stderr)
        return 2
    contact = clean(contact)
    if not contact or "@" not in contact and not re.fullmatch(r"\+?[0-9][0-9 ()-]{6,}", contact):
        print("Set OPEN_LIBRARY_CONTACT to a contact email or phone before discovery.", file=sys.stderr)
        return 2
    user_agent = f"SophiaCatalogDiscovery/1.0 ({contact})"
    seen: dict[str, dict[str, str]] = {}
    raw_count = 0
    duplicate_count = 0
    unusable_count = 0
    failures: list[str] = []
    for collection, queries in COLLECTION_QUERIES.items():
        for query in queries:
            params = urlencode({"q": query, "fields": FIELDS, "limit": limit})
            url = f"https://openlibrary.org/search.json?{params}"
            try:
                response = curl_json(url, user_agent, curl)
            except (RuntimeError, subprocess.TimeoutExpired) as exc:
                failures.append(f"{collection} / {query}: {type(exc).__name__}")
                time.sleep(1.05)
                continue
            docs = response["docs"]
            raw_count += len(docs)
            for doc in docs:
                candidate = make_candidate(doc, collection, query)
                if not candidate:
                    unusable_count += 1
                    continue
                work_id = candidate["external_work_id"]
                if work_id in seen:
                    duplicate_count += 1
                    existing = seen[work_id]
                    collections = existing["collections_seen"].split(" | ")
                    if collection not in collections:
                        collections.append(collection)
                    existing["collections_seen"] = " | ".join(collections)
                    existing["review_notes"] += f" Also found in {collection}; review collection assignment."
                    continue
                seen[work_id] = candidate
            time.sleep(1.05)

    candidates = list(seen.values())
    output.parent.mkdir(parents=True, exist_ok=True)
    with output.open("w", newline="", encoding="utf-8-sig") as stream:
        writer = csv.DictWriter(stream, fieldnames=CSV_COLUMNS, extrasaction="ignore")
        writer.writeheader()
        writer.writerows(candidates)
    write_report(report, candidates, raw_count, duplicate_count, unusable_count, failures)
    print(f"Wrote {len(candidates)} pending candidates to {output}")
    print(f"Wrote discovery summary to {report}")
    return 0 if candidates else 1


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--limit-per-query", type=int, default=25, help="Search API results per query (1-100).")
    parser.add_argument("--output", type=Path, default=DEFAULT_CSV)
    parser.add_argument("--report", type=Path, default=DEFAULT_REPORT)
    parser.add_argument("--force", action="store_true", help="Replace an existing CSV after preserving any edits.")
    args = parser.parse_args()
    if not 1 <= args.limit_per_query <= 100:
        parser.error("--limit-per-query must be from 1 to 100")
    return discover(args.limit_per_query, args.output, args.report, args.force,
                    os.environ.get("OPEN_LIBRARY_CONTACT", ""))


if __name__ == "__main__":
    raise SystemExit(main())
