import os
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from app.database import Base, engine, ensure_sqlite_columns
from app import models
from app.routers import projects, sessions, diagnosis, history, memory, monitor, repositories, graph

Base.metadata.create_all(bind=engine)
ensure_sqlite_columns(engine)
app = FastAPI(title="PulsePilot Backend API", version="0.1.0",
              description="Backend for project memory and root-cause diagnosis MVP.")
app.add_middleware(
    CORSMiddleware,
    allow_origins=[os.getenv("FRONTEND_ORIGIN", "http://localhost:5173"),
                   "http://127.0.0.1:5173"],
    allow_credentials=True, allow_methods=["*"], allow_headers=["*"]
)

@app.get("/")
def root():
    return {"message": "PulsePilot backend is running"}

@app.get("/health")
def health():
    return {"status": "ok"}

app.include_router(projects.router)
app.include_router(sessions.router)
app.include_router(diagnosis.router)
app.include_router(history.router)
app.include_router(memory.router)

app.include_router(monitor.router)

app.include_router(repositories.router)
app.include_router(graph.router)
