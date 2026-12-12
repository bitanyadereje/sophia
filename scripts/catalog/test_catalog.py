import sys
import json
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import discover_books as discovery
import import_books as importer


CREATOR = "00000000-0000-0000-0000-000000000001"


def row(**values):
    base = {
        "title": "Confessions",
        "author": "Augustine of Hippo",
        "description": "",
        "cover_url": "",
        "language": "en",
        "page_count": "",
        "publication_year": "",
        "source_url": "https://openlibrary.org/works/OL123W",
        "external_work_id": "OL123W",
        "collection": "Church Fathers",
        "tradition": "",
        "topics": "Early Christianity | Autobiography",
        "approval_status": "pending",
        "review_notes": "Review before import",
    }
    return {**base, **values}


class FakeClient:
    def __init__(self, books=None):
        self.books = books or []
        self.writes = []

    def select_all(self, table, select="*"):
        if table == "books":
            return self.books
        return []

    def select_one(self, table, select, field, value):
        return {"id": value, "role": "admin"} if table == "profiles" else None

    def insert_one(self, table, payload):
        self.writes.append((table, payload))
        raise AssertionError("dry-run must not write")


class RestClientProtocolTests(unittest.TestCase):
    def test_rest_client_sends_secret_only_as_header_and_parses_json(self):
        seen = {}

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                seen["apikey"] = self.headers.get("apikey")
                seen["authorization"] = self.headers.get("Authorization")
                seen["payload"] = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                body = json.dumps([{"id": "created-1"}]).encode()
                self.send_response(201)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *_args):
                pass

        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            client = importer.RestClient(f"http://127.0.0.1:{server.server_port}", "unit-test-only")
            result = client.insert_one("books", {"title": "Test", "verification_status": "unverified"})
            self.assertEqual(result["id"], "created-1")
            self.assertEqual(seen["apikey"], "unit-test-only")
            self.assertEqual(seen["authorization"], "Bearer unit-test-only")
            self.assertEqual(seen["payload"]["verification_status"], "unverified")
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=2)

    def insert_many(self, table, payload):
        self.writes.append((table, payload))
        raise AssertionError("dry-run must not write")


class CatalogWorkflowTests(unittest.TestCase):
    def test_discovery_keeps_missing_metadata_blank_and_pending(self):
        candidate = discovery.make_candidate(
            {"key": "/works/OL1W", "title": "A Work", "author_name": ["Reader"],
             "language": ["amh"], "subject": ["Ethiopian Orthodox Tewahedo"]},
            "Ethiopian Orthodox Heritage", "Tewahedo Christianity",
        )
        self.assertEqual(candidate["approval_status"], "pending")
        self.assertEqual(candidate["description"], "")
        self.assertEqual(candidate["page_count"], "")
        self.assertEqual(candidate["language"], "am")
        self.assertEqual(candidate["tradition"], "Ethiopian Orthodox Tewahedo")
        self.assertEqual(candidate["external_work_id"], "OL1W")

    def test_work_id_dedup_key_and_unicode_identity(self):
        self.assertEqual(importer.book_key("  L'Étranger ", "Albert Camus"),
                         importer.book_key("l'etranger", "ALBERT CAMUS"))
        self.assertEqual(discovery.normalize_key("  ሐሳብ   ልዩ "), "ሐሳብ ልዩ")

    def test_discovery_report_counts_only_unclassified_or_cross_collection(self):
        candidates = [
            row(tradition="Eastern Orthodox", collections_seen="Church Fathers"),
            row(tradition="", collections_seen="Church Fathers"),
            row(tradition="Eastern Orthodox", collections_seen="Church Fathers | Orthodox Theology"),
        ]
        report = Path(__file__).parent / "_test_report.md"
        try:
            discovery.write_report(report, candidates, 3, 0, 0, [])
            self.assertIn("Candidates requiring classification or collection review: **2**", report.read_text(encoding="utf-8"))
        finally:
            report.unlink(missing_ok=True)

    def test_only_approved_rows_are_eligible_and_payload_is_schema_bound(self):
        existing = set()
        seen = set()
        pending = importer.prepare_candidate(row(approval_status="pending"), 2, CREATOR, existing, seen)
        rejected = importer.prepare_candidate(row(approval_status="rejected"), 3, CREATOR, existing, seen)
        approved = importer.prepare_candidate(row(approval_status="approved"), 4, CREATOR, existing, seen)
        self.assertEqual(pending["status"], "skipped_pending")
        self.assertEqual(rejected["status"], "skipped_rejected")
        self.assertEqual(approved["status"], "would_insert")
        self.assertEqual(approved["payload"]["verification_status"], "unverified")
        self.assertEqual(approved["payload"]["created_by"], CREATOR)
        self.assertNotIn("publication_year", approved["payload"])
        self.assertNotIn("external_work_id", approved["payload"])
        self.assertNotIn("codexLabel", approved["payload"])

    def test_include_pending_imports_pending_but_still_skips_rejected(self):
        existing, seen = set(), set()
        pending = importer.prepare_candidate(row(approval_status="pending", language=""), 2, CREATOR,
                                             existing, seen, include_pending=True)
        rejected = importer.prepare_candidate(row(approval_status="rejected", title="Other"), 3, CREATOR,
                                              existing, seen, include_pending=True)
        self.assertEqual(pending["status"], "would_insert")
        self.assertEqual(pending["payload"]["verification_status"], "unverified")
        self.assertNotIn("language", pending["payload"])  # blank -> database default
        self.assertEqual(rejected["status"], "skipped_rejected")

    def test_approved_row_still_needs_a_reviewed_language(self):
        plan = importer.prepare_candidate(row(approval_status="approved", language=""), 2, CREATOR,
                                          set(), set(), include_pending=True)
        self.assertEqual(plan["status"], "failed_validation")

    def test_normalized_duplicate_is_skipped(self):
        existing = {importer.book_key("Confessions!", "Augustine of Hippo")}
        plan = importer.prepare_candidate(row(approval_status="approved"), 2, CREATOR, existing, set())
        self.assertEqual(plan["status"], "skipped_duplicate")

    def test_dry_run_checks_existing_state_without_writes(self):
        client = FakeClient()
        result = importer.run_import([row(approval_status="approved")], client, CREATOR, apply=False)
        self.assertEqual(result[0]["status"], "would_insert")
        self.assertEqual(result[0]["collection"], "Church Fathers")
        self.assertEqual(result[0]["topics"], ["Early Christianity", "Autobiography"])
        self.assertEqual(client.writes, [])

    def test_dry_run_separates_new_pending_rejected_duplicate_and_invalid_rows(self):
        client = FakeClient()
        results = importer.run_import([
            row(approval_status="approved"),
            row(title="Confessions!", approval_status="approved"),
            row(title="Awaiting review", approval_status="pending"),
            row(title="Rejected work", approval_status="rejected"),
            row(title="No language", language="", approval_status="approved"),
        ], client, CREATOR, apply=False)
        self.assertEqual([item["status"] for item in results], [
            "would_insert", "skipped_duplicate", "skipped_pending", "skipped_rejected", "failed_validation",
        ])
        self.assertEqual(client.writes, [])

    def test_topics_dedupe_by_slug_not_only_case(self):
        self.assertEqual(importer.parse_topics("Theosis! | theosis | asceticism"), ["Theosis!", "asceticism"])

    def test_repeat_dry_run_skips_existing_book(self):
        client = FakeClient([{"id": "book-1", "title": "Confessions", "author_name": "Augustine of Hippo"}])
        result = importer.run_import([row(approval_status="approved")], client, CREATOR, apply=False)
        self.assertEqual(result[0]["status"], "skipped_duplicate")
        self.assertEqual(client.writes, [])

    def test_taxonomy_categories_are_distinct_and_conflicts_fail(self):
        candidate = {"collection": "Church Fathers", "topics": ["Philosophy"], "tradition": ""}
        tags = [{"id": "tag-1", "name": "Philosophy", "slug": "topic-philosophy", "category": "topic"}]
        operations, errors = importer.make_taxonomy_plan(candidate, tags, [])
        self.assertFalse(errors)
        self.assertEqual(operations, [{"table": "tags", "name": "Church Fathers", "slug": "collection-church-fathers", "category": "collection"}])
        collision = [{"id": "tag-2", "name": "Church Fathers", "slug": "collection-church-fathers", "category": "discussion_topic"}]
        _, errors = importer.make_taxonomy_plan(candidate, collision, [])
        self.assertTrue(errors)


if __name__ == "__main__":
    unittest.main()
