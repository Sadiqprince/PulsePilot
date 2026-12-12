import os
import tempfile
import unittest
from pathlib import Path

from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker

from app.database import Base, get_db
from app.main import app


class PulsePilotAPITests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._tmp_dir = tempfile.TemporaryDirectory()
        db_path = Path(cls._tmp_dir.name) / "test_pulsepilot.db"
        cls.engine = create_engine(
            f"sqlite:///{db_path.as_posix()}",
            connect_args={"check_same_thread": False},
        )

        @event.listens_for(cls.engine, "connect")
        def _set_sqlite_pragmas(dbapi_connection, _connection_record):
            cursor = dbapi_connection.cursor()
            cursor.execute("PRAGMA foreign_keys=ON")
            cursor.close()

        Base.metadata.create_all(bind=cls.engine)
        cls.TestingSessionLocal = sessionmaker(bind=cls.engine, autoflush=False, autocommit=False)

        def override_get_db():
            db = cls.TestingSessionLocal()
            try:
                yield db
            finally:
                db.close()

        app.dependency_overrides[get_db] = override_get_db
        cls.client = TestClient(app)

    @classmethod
    def tearDownClass(cls):
        app.dependency_overrides.clear()
        cls.engine.dispose()
        cls._tmp_dir.cleanup()

    def test_health_and_project_lifecycle(self):
        health = self.client.get("/health")
        self.assertEqual(health.status_code, 200)
        self.assertEqual(health.json(), {"status": "ok"})

        created = self.client.post(
            "/api/projects",
            json={"name": "Test App", "description": "Unit test project"},
        )
        self.assertEqual(created.status_code, 201)
        project_id = created.json()["id"]

        listed = self.client.get("/api/projects")
        self.assertEqual(listed.status_code, 200)
        self.assertTrue(any(p["id"] == project_id for p in listed.json()))

        patched = self.client.patch(
            f"/api/projects/{project_id}",
            json={"name": "Renamed App", "root_path": "/tmp/demo"},
        )
        self.assertEqual(patched.status_code, 200)
        self.assertEqual(patched.json()["name"], "Renamed App")
        self.assertEqual(patched.json()["root_path"], "/tmp/demo")

        deleted = self.client.delete(f"/api/projects/{project_id}")
        self.assertEqual(deleted.status_code, 200)
        self.assertTrue(deleted.json()["deleted"])
        self.assertEqual(self.client.get(f"/api/projects/{project_id}").status_code, 404)

    def test_sessions_fixes_and_diagnosis_isolation(self):
        project_id = self.client.post(
            "/api/projects",
            json={"name": "Diag Test"},
        ).json()["id"]

        # Log a coding session
        sess = self.client.post(
            "/api/sessions",
            json={
                "project_id": project_id,
                "title": "Auth refactor",
                "summary": "Updated CORS and auth middleware",
            },
        )
        self.assertEqual(sess.status_code, 201)

        # Record a prior "no such table" diagnosis
        d1 = self.client.post(
            "/api/diagnose",
            json={
                "project_id": project_id,
                "error_message": "sqlite3.OperationalError: no such table: users",
            },
        )
        self.assertEqual(d1.status_code, 201)
        self.assertIn("users", d1.json()["likely_cause"])

        # Subsequent CORS diagnosis must NOT be contaminated by prior "no such table" diagnosis
        d2 = self.client.post(
            "/api/diagnose",
            json={
                "project_id": project_id,
                "error_message": "Access to fetch blocked by CORS policy",
                "stack_trace": 'File "app/main.py", line 14, in setup_cors',
            },
        )
        self.assertEqual(d2.status_code, 201)
        body2 = d2.json()
        self.assertIn("CORS", body2["likely_cause"])
        self.assertGreaterEqual(body2["confidence"], 0.8)
        self.assertIn("app/main.py", body2["affected_files"])
        self.assertTrue(any("Jev Triage" in ev for ev in body2["evidence"]))
        self.assertTrue(body2["what_happened"])
        self.assertTrue(body2["why"])
        self.assertGreaterEqual(len(body2["next_steps"]), 1)
        self.assertIn("log", body2["evidence_source_statuses"])

        # Verify persisted fields survive GET /api/report/{id}
        fetched = self.client.get(f"/api/report/{body2['id']}").json()
        self.assertEqual(fetched["what_happened"], body2["what_happened"])
        self.assertEqual(fetched["why"], body2["why"])
        self.assertEqual(fetched["next_steps"], body2["next_steps"])
        self.assertEqual(fetched["evidence_source_statuses"], body2["evidence_source_statuses"])

        engines = self.client.get("/api/diagnose/engines")
        self.assertEqual(engines.status_code, 200)
        self.assertTrue(engines.json()["langgraph"])

        # Verify suggested fixes were auto-created and can be marked applied
        fixes = self.client.get(f"/api/fixes?project_id={project_id}")
        self.assertEqual(fixes.status_code, 200)
        fix_list = fixes.json()
        self.assertGreaterEqual(len(fix_list), 2)

        fix_id = fix_list[0]["id"]
        patched = self.client.patch(f"/api/fixes/{fix_id}", json={"status": "applied"})
        self.assertEqual(patched.status_code, 200)

        # Verify FixCreate rejects invalid status
        bad_fix = self.client.post(
            "/api/fixes",
            json={"project_id": project_id, "description": "Invalid status test", "status": "bogus"},
        )
        self.assertEqual(bad_fix.status_code, 422)

        # Verify POST /api/diagnose auto-infers feature_id from matching FileChange
        feat = self.client.post(
            "/api/features",
            json={"project_id": project_id, "name": "Auth Feature", "status": "in_progress"},
        )
        self.assertEqual(feat.status_code, 201)
        feat_id = feat.json()["id"]
        fc = self.client.post(
            "/api/files",
            json={"project_id": project_id, "file_path": "app/auth_guard.py", "change_type": "modified", "feature_id": feat_id},
        )
        self.assertEqual(fc.status_code, 201)
        d3 = self.client.post(
            "/api/diagnose",
            json={
                "project_id": project_id,
                "error_message": "401 Unauthorized in auth_guard",
                "source_files": ["app/auth_guard.py"],
            },
        )
        self.assertEqual(d3.status_code, 201)
        graph_res = self.client.get(f"/api/graph/{project_id}")
        self.assertEqual(graph_res.status_code, 200)
        edges = graph_res.json().get("edges", [])
        self.assertTrue(
            any(
                e.get("source") == f"feature:{feat_id}"
                and e.get("target") == f"diagnostic_report:{d3.json()['id']}"
                for e in edges
            )
        )
        self.assertEqual(patched.json()["status"], "applied")
        self.assertIsNotNone(patched.json()["applied_at"])

    def test_graph_endpoints_and_iso_time_filters(self):
        project_id = self.client.post(
            "/api/projects",
            json={"name": "Graph Test"},
        ).json()["id"]

        self.client.post(
            "/api/files",
            json={"project_id": project_id, "file_path": "src/App.tsx", "change_type": "modified"},
        )

        graph = self.client.get(f"/api/graph/{project_id}")
        self.assertEqual(graph.status_code, 200)
        data = graph.json()
        self.assertGreaterEqual(data["counts"]["nodes"], 2)

        # Future since filter should exclude activity nodes while keeping project context
        filtered = self.client.get(f"/api/graph/{project_id}?since=2099-01-01T00:00:00Z")
        self.assertEqual(filtered.status_code, 200)
        self.assertEqual(filtered.json()["counts"]["nodes"], 1)

        # Search and timeline endpoints
        search = self.client.get(f"/api/graph/{project_id}/search?q=App.tsx")
        self.assertEqual(search.status_code, 200)
        self.assertEqual(search.json()["count"], 1)

        timeline = self.client.get(f"/api/graph/{project_id}/timeline")
        self.assertEqual(timeline.status_code, 200)
        self.assertGreaterEqual(timeline.json()["count"], 1)

        cortexviz = self.client.get(f"/api/graph/{project_id}/cortexviz")
        self.assertEqual(cortexviz.status_code, 200)
        cv_data = cortexviz.json()
        self.assertEqual(cv_data["schema"], "cortexviz/v1")
        self.assertTrue(cv_data["read_only"])
        self.assertIn("galaxy", cv_data)
        self.assertIn("execution_trace", cv_data)
        self.assertIn("wiki_board", cv_data)
        self.assertIn("consolidation", cv_data)

    def test_features_decisions_and_handoff(self):
        project_id = self.client.post(
            "/api/projects",
            json={"name": "VibeSpace Parity", "description": "Test 5-layer memory"},
        ).json()["id"]

        feat = self.client.post(
            "/api/features",
            json={"project_id": project_id, "name": "User Authentication", "description": "JWT + OAuth"},
        )
        self.assertEqual(feat.status_code, 201)
        feat_id = feat.json()["id"]

        feat_patch = self.client.patch(f"/api/features/{feat_id}", json={"status": "in_progress"})
        self.assertEqual(feat_patch.status_code, 200)
        self.assertEqual(feat_patch.json()["status"], "in_progress")

        dec = self.client.post(
            "/api/decisions",
            json={
                "project_id": project_id,
                "feature_id": feat_id,
                "title": "Use Supabase for auth",
                "rationale": "Faster setup",
                "alternatives": "Firebase",
            },
        )
        self.assertEqual(dec.status_code, 201)
        dec_id = dec.json()["id"]

        fix = self.client.post(
            "/api/fixes",
            json={
                "project_id": project_id,
                "decision_id": dec_id,
                "description": "Configure Supabase JWT secret",
                "status": "applied",
            },
        )
        self.assertEqual(fix.status_code, 201)

        graph = self.client.get(f"/api/graph/{project_id}").json()
        node_types = {n["type"] for n in graph["nodes"]}
        edge_relations = {e["relation"] for e in graph["edges"]}
        self.assertIn("feature", node_types)
        self.assertIn("decision", node_types)
        self.assertIn("drives_decision", edge_relations)
        self.assertIn("guides_fix", edge_relations)

        handoff = self.client.get(f"/api/projects/{project_id}/handoff")
        self.assertEqual(handoff.status_code, 200)
        md = handoff.json()["markdown"]
        self.assertIn("User Authentication", md)
        self.assertIn("Use Supabase for auth", md)

        # Ensure populated projects with cross-linked features/decisions/fixes delete cleanly under FK=ON
        deleted = self.client.delete(f"/api/projects/{project_id}")
        self.assertEqual(deleted.status_code, 200)
        self.assertTrue(deleted.json()["deleted"])

    def test_upload_archive_and_files(self):
        import io
        import zipfile

        project_id = self.client.post(
            "/api/projects",
            json={"name": "Upload Archive Test"},
        ).json()["id"]

        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as zf:
            zf.writestr("src/app.py", "print('hello')\n")
            zf.writestr(
                "logs/app.log",
                "ERROR 2026-12-10 Access to fetch blocked by CORS policy\n"
                "ERROR 2026-12-12 sqlite3.OperationalError: database is locked\n",
            )
        buf.seek(0)

        up = self.client.post(
            f"/api/projects/{project_id}/upload-archive",
            files={"file": ("project.zip", buf.getvalue(), "application/zip")},
        )
        self.assertEqual(up.status_code, 200)
        body = up.json()
        self.assertGreaterEqual(body["indexed_files"], 1)
        self.assertEqual(body["log_files_found"], 1)
        self.assertIsNotNone(body["diagnosis_report_id"])
        self.assertEqual(len(body["diagnosis_report_ids"]), 2)

        up_files = self.client.post(
            f"/api/projects/{project_id}/upload-files",
            json={"files": [{"path": "src/routes.ts", "content": "export const ok = true;\n"}]},
        )
        self.assertEqual(up_files.status_code, 200)
        self.assertEqual(up_files.json()["indexed_files"], 1)


if __name__ == "__main__":
    unittest.main()
