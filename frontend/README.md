# PulsePilot Frontend

React + TypeScript dashboard for the PulsePilot backend.

## Run locally

1. Start the backend from the repo root:
   ```powershell
   py -m venv .venv
   .\.venv\Scripts\Activate.ps1
   pip install -r requirements.txt
   Copy-Item .env.example .env
   uvicorn app.main:app --reload
   ```
2. Start the frontend:
   ```powershell
   cd frontend
   npm install
   Copy-Item .env.example .env
   npm run dev
   ```

The app expects the backend at `http://127.0.0.1:8000` by default (`VITE_API_BASE_URL`).
