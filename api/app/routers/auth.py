from fastapi import APIRouter, Request, Response

from app.auth import email_codes, passwords
from app.auth.accounts import create_user, load_me, user_by_email, user_for_email, user_for_google
from app.auth.deps import AppSettings, CurrentUser, Db, Google, Limiter, Mail, Turnstile, client_ip
from app.auth.sessions import COOKIE, clear_cookie, end_session, set_cookie, start_session
from app.auth.turnstile import require_human
from app.errors import ApiError
from app.limits import (
    EMAIL_START_PER_EMAIL,
    EMAIL_START_PER_IP,
    SIGNIN_PER_EMAIL,
    SIGNIN_PER_IP,
)
from app.openapi import errors
from app.schemas.users import (
    EmailStart,
    EmailVerify,
    GoogleSignIn,
    Me,
    PasswordLogin,
    PasswordRegister,
)

router = APIRouter(prefix="/auth", tags=["auth"])


@router.post("/google", summary="Sign in with a Google ID token", responses=errors(401, 422))
async def auth_google(
    body: GoogleSignIn, response: Response, db: Db, google: Google, settings: AppSettings
) -> Me:
    identity = await google.verify(body.id_token)
    user = await user_for_google(db, identity.sub, identity.email)
    token = await start_session(db, user.id)
    await db.commit()
    set_cookie(response, token, settings)
    return await load_me(db, user)


@router.post(
    "/email/start",
    status_code=204,
    summary="Email a 6-digit sign-in code",
    responses=errors(400, 422, 429),
)
async def auth_email_start(
    body: EmailStart,
    request: Request,
    db: Db,
    limiter: Limiter,
    turnstile: Turnstile,
    mailer: Mail,
    settings: AppSettings,
) -> None:
    ip = client_ip(request)
    await limiter.hit(EMAIL_START_PER_IP, "email_start_ip", ip)
    await require_human(turnstile, body.turnstile_token, ip)
    await limiter.hit(EMAIL_START_PER_EMAIL, "email_start_email", body.email)
    code = email_codes.new_code()
    await email_codes.store_code(db, body.email, code, settings.session_secret)
    await db.commit()
    await mailer.send_code(body.email, code)


@router.post("/email/verify", summary="Sign in with the emailed code", responses=errors(400, 422))
async def auth_email_verify(
    body: EmailVerify, response: Response, db: Db, settings: AppSettings
) -> Me:
    await email_codes.check_code(db, body.email, body.code, settings.session_secret)
    user = await user_for_email(db, body.email)
    token = await start_session(db, user.id)
    await db.commit()
    set_cookie(response, token, settings)
    return await load_me(db, user)


@router.post(
    "/password/register",
    status_code=201,
    summary="Create an account with an email and a password",
    responses=errors(400, 409, 422, 429),
)
async def auth_password_register(
    body: PasswordRegister,
    request: Request,
    response: Response,
    db: Db,
    limiter: Limiter,
    turnstile: Turnstile,
    settings: AppSettings,
) -> Me:
    ip = client_ip(request)
    await limiter.hit(SIGNIN_PER_IP, "password_ip", ip)
    await require_human(turnstile, body.turnstile_token, ip)
    if await user_by_email(db, body.email) is not None:
        raise ApiError(409, "email_taken")
    user = await create_user(db, email=body.email)
    user.password_hash = await passwords.hash_async(body.password)
    token = await start_session(db, user.id)
    await db.commit()
    set_cookie(response, token, settings)
    return await load_me(db, user)


@router.post(
    "/password/login",
    summary="Sign in with an email and a password",
    responses=errors(401, 422, 429),
)
async def auth_password_login(
    body: PasswordLogin,
    request: Request,
    response: Response,
    db: Db,
    limiter: Limiter,
    settings: AppSettings,
) -> Me:
    await limiter.hit(SIGNIN_PER_IP, "password_ip", client_ip(request))
    await limiter.hit(SIGNIN_PER_EMAIL, "password_email", body.email)
    user = await user_by_email(db, body.email)
    stored = user.password_hash if user is not None else None
    if not await passwords.verify_async(body.password, stored) or user is None:
        raise ApiError(401, "bad_credentials")
    token = await start_session(db, user.id)
    await db.commit()
    set_cookie(response, token, settings)
    return await load_me(db, user)


@router.post("/logout", status_code=204, summary="Sign out", responses=errors(401))
async def auth_logout(
    request: Request, response: Response, user: CurrentUser, db: Db, settings: AppSettings
) -> None:
    token = request.cookies.get(COOKIE)
    if token:
        await end_session(db, token)
        await db.commit()
    clear_cookie(response, settings)
