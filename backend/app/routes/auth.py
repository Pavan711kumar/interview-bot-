"""Single-user authentication routes (status, login, logout)."""

from fastapi import APIRouter, HTTPException, Request, status
from pydantic import BaseModel, Field

from app.config import get_settings
from app.services.auth import (
    create_access_token,
    extract_bearer_token,
    get_login_client_key,
    login_rate_limiter,
    revoke_access_token,
    verify_access_password,
    verify_access_token,
)

router = APIRouter(prefix="/api/auth", tags=["auth"])


class LoginRequest(BaseModel):
    password: str = Field(..., min_length=1, max_length=256)


class LoginResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in: int


class AuthStatusResponse(BaseModel):
    auth_required: bool
    auth_configured: bool
    authenticated: bool


@router.get("/status", response_model=AuthStatusResponse)
def auth_status(request: Request):
    cfg = get_settings()
    if not cfg.auth_required:
        return AuthStatusResponse(
            auth_required=False,
            auth_configured=cfg.auth_configured,
            authenticated=True,
        )
    if not cfg.auth_configured:
        return AuthStatusResponse(
            auth_required=True,
            auth_configured=False,
            authenticated=False,
        )
    token = extract_bearer_token(request.headers.get("Authorization"))
    valid = verify_access_token(token, settings=cfg) is not None
    return AuthStatusResponse(
        auth_required=True,
        auth_configured=True,
        authenticated=valid,
    )


@router.post("/login", response_model=LoginResponse)
def login(payload: LoginRequest, request: Request):
    cfg = get_settings()
    client_ip = get_login_client_key(request)
    login_rate_limiter.check(client_ip)

    if not cfg.auth_required:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Authentication is not enabled in this local environment (APP_ACCESS_PASSWORD is not set).",
        )
    if not cfg.auth_configured:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=(
                "Server authentication is not configured. Set APP_ACCESS_PASSWORD (min 8 chars) "
                "and, if provided, APP_AUTH_SECRET (min 16 chars) on the backend."
            ),
        )
    if not verify_access_password(payload.password, settings=cfg):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid access password.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    login_rate_limiter.reset_client(client_ip)
    token, ttl = create_access_token(settings=cfg)
    return LoginResponse(access_token=token, expires_in=ttl)


@router.post("/logout")
def logout(request: Request):
    token = extract_bearer_token(request.headers.get("Authorization"))
    revoke_access_token(token)
    return {"status": "signed_out"}
