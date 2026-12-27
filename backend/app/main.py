from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from app.config import settings
from app.graph.workflow import build_support_graph, get_checkpointer
from app.hitl.queue_store import get_hitl_queue_store
from app.logging_config import RequestIdMiddleware, configure_logging
from app.observability import init_metrics_db
from app.rag.hybrid_retriever import get_hybrid_retriever
from app.routers import chat, kb, observability, supervisor
from app.services.audit import init_audit_db
from app.services.eval_stats import init_live_eval_db
from app.services.quota import init_quota_db
from app.services.refunds import init_refund_db
from app.services.supervisors import init_supervisor_db


@asynccontextmanager
async def lifespan(app: FastAPI):
    configure_logging()
    init_quota_db()
    init_metrics_db()
    init_live_eval_db()
    init_refund_db()
    init_audit_db()
    init_supervisor_db()
    checkpointer = get_checkpointer()
    app.state.graph = build_support_graph(checkpointer)
    get_hybrid_retriever()
    get_hitl_queue_store()
    yield


def create_app(*, enable_lifespan: bool = True) -> FastAPI:
    application = FastAPI(
        title="Enterprise Autonomous Support Agent API",
        version="2.2.0",
        lifespan=lifespan if enable_lifespan else None,
    )

    origins = settings.cors_origin_list
    application.add_middleware(
        CORSMiddleware,
        allow_origins=origins or ["http://localhost:3000"],
        allow_credentials=False if origins == ["*"] else True,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=[
            "Content-Type",
            "Authorization",
            "X-Client-ID",
            "X-Admin-Token",
            "X-Request-ID",
        ],
        expose_headers=["X-Request-ID"],
    )
    application.add_middleware(RequestIdMiddleware)

    uploads_dir = settings.data_path("uploads")
    uploads_dir.mkdir(parents=True, exist_ok=True)
    application.mount("/static/uploads", StaticFiles(directory=str(uploads_dir)), name="uploads")

    application.include_router(observability.router)
    application.include_router(chat.router)
    application.include_router(kb.router)
    application.include_router(supervisor.router)
    return application


app = create_app()
