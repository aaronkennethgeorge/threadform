"""Application error types. Route handlers turn these into {code, message}."""

from __future__ import annotations


class AppError(Exception):
    """Base error with an HTTP status, a stable code and a safe message."""

    status_code: int = 400
    code: str = "bad_request"

    def __init__(self, message: str, *, code: str | None = None, status_code: int | None = None) -> None:
        super().__init__(message)
        self.message = message
        if code is not None:
            self.code = code
        if status_code is not None:
            self.status_code = status_code


class NotFoundError(AppError):
    status_code = 404
    code = "not_found"


class ValidationError(AppError):
    status_code = 422
    code = "validation_error"


class RateLimitError(AppError):
    status_code = 429
    code = "rate_limited"


class ConflictError(AppError):
    status_code = 409
    code = "conflict"


class AuthError(AppError):
    status_code = 401
    code = "unauthorised"


class ProviderError(AppError):
    """An AI provider or 3D processing step failed. Never swallowed silently."""

    status_code = 502
    code = "provider_error"


class PipelineError(Exception):
    """Raised inside a generation stage. Carries a safe message for the job row."""

    def __init__(self, stage: str, message: str) -> None:
        super().__init__(message)
        self.stage = stage
        self.message = message
