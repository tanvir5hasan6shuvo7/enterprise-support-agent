from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


def _default_data_dir() -> str:
    """Docker mounts the persistent volume at /app/data; locally use <repo>/data."""
    container_dir = Path("/app/data")
    if container_dir.exists():
        return str(container_dir)
    return str(Path(__file__).resolve().parents[2] / "data")


class Settings(BaseSettings):
    groq_api_key: str = ""
    groq_base_url: str = "https://api.groq.com/openai/v1"
    groq_model: str = "openai/gpt-oss-20b"
    groq_fallback_models: str = "openai/gpt-oss-120b,llama-3.3-70b-versatile"

    data_dir: str = _default_data_dir()
    sqlite_checkpoint_path: str = ""
    chroma_persist_dir: str = ""
    embedding_model: str = "sentence-transformers/all-MiniLM-L6-v2"
    reranker_model: str = "cross-encoder/ms-marco-MiniLM-L-6-v2"
    # Cross-encoder logit above which retrieved context counts as "sufficient".
    # Replaces an extra LLM call per request.
    rerank_sufficiency_threshold: float = 0.0

    n8n_webhook_url: str = ""
    n8n_webhook_secret: str = ""
    n8n_timeout_seconds: float = 5.0

    # Admin / supervisor endpoints (HITL resume, pending queue, KB ingest, audit log).
    # If ADMIN_API_TOKEN is set, callers must send `X-Admin-Token: <token>`.
    # If it is NOT set, admin endpoints are only reachable when DEMO_MODE=true
    # (public sandbox where the visitor plays the supervisor).
    admin_api_token: str = ""
    demo_mode: bool = False
    jwt_secret_key: str = "enterprise-support-jwt-secret-2026"
    jwt_expire_minutes: int = 480

    cors_origins: str = "http://localhost:3000,http://127.0.0.1:3000"

    max_project_calls: int = 5
    max_rewrite_attempts: int = 2
    response_cache_ttl_seconds: int = 86400
    response_cache_max_entries: int = 256

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    def data_path(self, filename: str) -> Path:
        path = Path(self.data_dir) / filename
        path.parent.mkdir(parents=True, exist_ok=True)
        return path

    @property
    def checkpoint_path(self) -> str:
        return self.sqlite_checkpoint_path or str(self.data_path("checkpoints.sqlite"))

    @property
    def chroma_dir(self) -> str:
        return self.chroma_persist_dir or str(self.data_path("chroma_db"))

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def fallback_model_list(self) -> list[str]:
        return [m.strip() for m in self.groq_fallback_models.split(",") if m.strip()]


settings = Settings()
