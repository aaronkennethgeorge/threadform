"""Runtime configuration for the THREADFORM backend.

Every secret comes from the environment (or a local ``.env`` file). Nothing in
this module is exposed to the browser.
"""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[1]
ASSETS_DIR = BACKEND_DIR / "assets"
BLENDER_SCRIPTS_DIR = BACKEND_DIR / "blender"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=BACKEND_DIR / ".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    # ------------------------------------------------------------------ app
    app_name: str = "THREADFORM API"
    environment: Literal["development", "test", "production"] = "development"
    api_prefix: str = "/api/v1"
    public_base_url: str = "http://localhost:8000"
    cors_origins: str = "http://localhost:3000"

    # ---------------------------------------------------------------- modes
    # auto: use live AI + Supabase when their credentials are set, else mock.
    # mock: never call paid APIs; deterministic local pipeline.
    # live: require GEMINI_API_KEY (startup fails without it).
    ai_mode: Literal["auto", "mock", "live"] = "auto"
    image_provider: Literal["gemini"] = "gemini"

    # --------------------------------------------------------------- Gemini
    gemini_api_key: str | None = None
    gemini_text_model: str = "gemini-3.5-flash-lite"
    # Used once if the primary text model fails after its retries (for example,
    # 503 high demand). Set empty to disable.
    gemini_fallback_text_model: str | None = "gemini-4-hydrogen"
    gemini_image_model: str = "gemini-3.1-flash-image"
    gemini_max_retries: int = 3
    gemini_timeout_seconds: int = 120
    # Image provider for the final collaborative 2D textile artwork only.
    # Gemini still does all text/vision analysis and writes the art direction.
    # Cloudflare Workers AI FLUX is the only final-image provider, so BLEND ALL
    # never calls Gemini's image-generation endpoint. Gemini's image model is
    # still used by the solo garment studio.
    collage_image_provider: Literal["cloudflare"] = "cloudflare"
    cloudflare_account_id: str | None = None
    cloudflare_api_token: str | None = None
    cloudflare_image_model: str = "@cf/black-forest-labs/flux-2-klein-4b"
    cloudflare_timeout_seconds: int = 120
    # Low thinking keeps structured design calls fast. Use "minimal" for speed
    # or "medium"/"high" for more reasoning time.
    gemini_thinking_level: Literal["minimal", "low", "medium", "high"] = "low"
    # procedural: if the image model fails (for example, quota is 0 on the free
    # tier), draw panel textures locally and label the garment as AI design with
    # procedural artwork. fail: stop the job with the provider error.
    artwork_fallback: Literal["procedural", "fail"] = "procedural"

    # ----------------------------------------------------------------- auth
    require_auth: bool = False
    # Server-side admin access. Set ADMIN_DASHBOARD_TOKEN to a long random
    # secret for the secure admin dashboard login, or set ADMIN_EMAILS to a
    # comma-separated allowlist of Supabase Auth emails whose app_metadata.role
    # is not required. A Supabase user with app_metadata.role == "admin" is
    # also accepted. Admin checks are always enforced by the backend; the
    # frontend route is never trusted for authorization.
    admin_dashboard_token: str | None = None
    admin_emails: str = ""
    max_admin_auth_failures: int = 10
    admin_auth_window_seconds: int = 300

    # ------------------------------------------------------------- Supabase
    supabase_url: str | None = None
    supabase_service_role_key: str | None = None
    supabase_storage_bucket_sketches: str = "sketches"
    supabase_storage_bucket_garments: str = "garments"

    # ---------------------------------------------------------------- Inngest
    inngest_event_key: str | None = None
    inngest_signing_key: str | None = None
    inngest_dev: bool = False

    # --------------------------------------------------------------- storage
    local_data_dir: Path = BACKEND_DIR / ".local"

    # ---------------------------------------------------------------- limits
    upload_max_bytes: int = 5 * 1024 * 1024
    min_sketches_per_fusion: int = 3
    max_sketches_per_fusion: int = 5
    max_artwork_panels: int = 5
    max_active_jobs_per_user: int = 1
    max_fusions_per_hour: int = 6
    max_uploads_per_hour: int = 30
    fusion_dedupe_minutes: int = 30
    max_text_chars: int = 600
    max_sessions_created_per_hour: int = 30
    max_session_joins_per_minute: int = 30
    max_blends_per_hour: int = 12
    max_collab_uploads_per_hour: int = 60
    # Global background work limits (one API process). Blender renders peak near
    # 1 GB, so one heavy job at a time keeps a 1.5 GB host from being killed for
    # low memory. Sketch analysis is network-bound and can run a few at once.
    max_concurrent_jobs: int = 1
    max_concurrent_sketch_analyses: int = 3

    # ----------------------------------------------------------------- costs
    # Optional unit prices used only to ESTIMATE spend from usage metadata.
    # Leave at 0 to disable estimates. Check the official pricing page and set
    # these in your own environment; rates change.
    gemini_text_input_usd_per_mtok: float = 0.0
    gemini_text_output_usd_per_mtok: float = 0.0
    gemini_image_usd_per_image: float = 0.0

    # ---------------------------------------------------------------- Blender
    blender_bin: str = "blender"
    blender_timeout_seconds: int = 240

    @field_validator("public_base_url", "supabase_url", mode="before")
    @classmethod
    def _strip_trailing_slash(cls, value: object) -> object:
        if isinstance(value, str):
            return value.rstrip("/")
        return value

    @field_validator("api_prefix")
    @classmethod
    def _normalise_prefix(cls, value: str) -> str:
        if not value.startswith("/"):
            value = "/" + value
        return value.rstrip("/")

    # ------------------------------------------------------------- derived
    @property
    def cors_origin_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    @property
    def supabase_configured(self) -> bool:
        return bool(self.supabase_url and self.supabase_service_role_key)

    @property
    def admin_emails_list(self) -> list[str]:
        return [item.strip().lower() for item in self.admin_emails.split(",") if item.strip()]

    @property
    def admin_configured(self) -> bool:
        return bool((self.admin_dashboard_token or "").strip() or self.admin_emails_list)

    @property
    def gemini_configured(self) -> bool:
        return bool(self.gemini_api_key)

    @property
    def cloudflare_configured(self) -> bool:
        return bool((self.cloudflare_account_id or "").strip() and (self.cloudflare_api_token or "").strip())

    @property
    def collage_image_backend(self) -> Literal["cloudflare"]:
        """Final collaborative textile artwork always uses Cloudflare FLUX."""
        return "cloudflare"

    @property
    def live_ai(self) -> bool:
        if self.ai_mode == "mock":
            return False
        if self.ai_mode == "live":
            return True
        return self.gemini_configured

    @property
    def mode(self) -> Literal["live", "mock"]:
        """'live' means the AI provider is configured; otherwise mock."""
        return "live" if self.live_ai else "mock"

    @property
    def inngest_enabled(self) -> bool:
        return bool(self.inngest_event_key or self.inngest_dev)

    @property
    def media_dir(self) -> Path:
        return self.local_data_dir / "media"

    @property
    def work_dir(self) -> Path:
        return self.local_data_dir / "work"

    @property
    def db_path(self) -> Path:
        return self.local_data_dir / "threadform.sqlite3"

    @property
    def seed_dir(self) -> Path:
        return ASSETS_DIR / "seed"

    @property
    def templates_dir(self) -> Path:
        return ASSETS_DIR / "templates"

    def validate_runtime(self) -> None:
        """Fail fast when an explicitly requested mode lacks its credentials."""
        if self.ai_mode == "live" and not self.gemini_configured:
            raise RuntimeError(
                "AI_MODE=live requires GEMINI_API_KEY. Set it or use AI_MODE=mock / auto."
            )
        if self.environment == "production" and not self.supabase_configured:
            raise RuntimeError(
                "ENVIRONMENT=production requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY."
            )


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
