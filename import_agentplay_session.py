
import json
import urllib.request
import urllib.error
from pathlib import Path

SESSION_FILE = Path.home() / "cortex_viz_session.json"
API_URL = "http://127.0.0.1:8000/api/agentplay/import"

with open(SESSION_FILE, "r", encoding="utf-8") as f:
    session_data = json.load(f)

payload = json.dumps({
    "project_id": 1,
    "session_map": session_data
}).encode("utf-8")

request = urllib.request.Request(
    API_URL,
    data=payload,
    headers={"Content-Type": "application/json"},
    method="POST"
)

try:
    with urllib.request.urlopen(request) as response:
        result = json.loads(response.read().decode("utf-8"))
        print("AgentPlay session saved to SQLite!")
        print(json.dumps(result, indent=2))

except urllib.error.URLError as error:
    print("Import failed:", error)
