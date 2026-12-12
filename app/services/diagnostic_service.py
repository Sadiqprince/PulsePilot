
from app.schemas import DiagnoseRequest, DiagnosisResult
from app.services.diagnostic_graph import run_graph


def run_diagnosis(payload):
    # Accept either a pydantic model or a plain dict.
    if hasattr(payload, "model_dump"):
        data = payload.model_dump()
    else:
        data = dict(payload)

    # Run the LangGraph workflow
    result = run_graph(data)

    # Convert the result into our existing response format
    return DiagnosisResult(**result)
