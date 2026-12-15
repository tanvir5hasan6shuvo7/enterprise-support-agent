from typing import Any

from fastapi import APIRouter, Depends

from app.rag.hybrid_retriever import get_hybrid_retriever
from app.schemas import KBIngestRequest
from app.security import require_admin

router = APIRouter(prefix="/api/kb", tags=["Knowledge Base"])


@router.post("/ingest", dependencies=[Depends(require_admin)])
def ingest_kb_documents(req: KBIngestRequest) -> dict[str, Any]:
    retriever = get_hybrid_retriever()
    count = retriever.ingest_documents([d.model_dump() for d in req.documents])
    return {"status": "ingested", "count": count}
