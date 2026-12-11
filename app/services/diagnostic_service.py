
from app.schemas import DiagnoseRequest, DiagnosisResult
from app.services.diagnostic_graph import run_graph


def run_diagnosis(payload: DiagnoseRequest) -> DiagnosisResult:

    # Convert the request data into a dictionary
    data = payload.model_dump()

    # Run the LangGraph workflow
    result = run_graph(data)

    # Convert the result into our existing response format
    return DiagnosisResult(**result)
