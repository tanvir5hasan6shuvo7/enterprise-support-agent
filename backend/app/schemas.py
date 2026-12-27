from typing import Any

from pydantic import BaseModel, Field, field_validator


class ChatRequest(BaseModel):
    thread_id: str = Field(..., min_length=1, max_length=128, examples=["thread-101"])
    message: str = Field(..., min_length=1, max_length=2000, examples=["What is your refund policy?"])
    order_id: str | None = Field(default=None, max_length=64)
    customer_id: str | None = Field(default=None, max_length=64)
    customer_name: str | None = Field(default=None, max_length=120)
    refund_amount: float | None = Field(default=None, ge=0, le=100000)
    payment_method: str = Field(default="CARD", max_length=32)
    delivery_status: str = Field(default="DELIVERED", max_length=32)
    evidence_urls: list[dict[str, Any]] = Field(default_factory=list)


class HITLResumeRequest(BaseModel):
    thread_id: str = Field(..., min_length=1, max_length=128, examples=["thread-101"])
    approved: bool
    reviewer_note: str = Field(default="", max_length=500)


class KBDocumentInput(BaseModel):
    id: str = Field(..., min_length=1, examples=["policy-warranty-01"])
    source: str = Field(..., min_length=1, examples=["Hardware Warranty Policy (Sec 3.1)"])
    category: str = Field(default="general", examples=["warranty"])
    text: str = Field(
        ...,
        min_length=5,
        examples=["All enterprise hardware includes a 24-month replacement warranty."],
    )


class KBIngestRequest(BaseModel):
    documents: list[KBDocumentInput]


class AgentResponse(BaseModel):
    thread_id: str
    status: str
    response: str = ""
    citations: list[str] = []
    retrieved_sources: list[dict[str, Any]] = []
    interrupt_payload: dict[str, Any] | None = None
    automation: dict[str, Any] | None = None
    api_calls_used: int = 0
    cached: bool = False
    request_id: str = ""

    @field_validator("response", mode="before")
    @classmethod
    def _coerce_response(cls, v: Any) -> str:
        return "" if v is None else str(v)
