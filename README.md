# Chatterly

Chatterly is a conversation-focused messaging app with a React/Vite frontend and a Django REST API. The backend currently provides account registration, email/phone verification, JWT login, profile lookup, password changes and resets, and contact changes. The frontend sign-in service talks to this API; some chat/profile services still use demo data. The complete verification, account-creation, and password-reset flows are not yet connected through frontend screens.

## Repository layout

- `Chatterly frontend/` — React application, Vite configuration, and browser-side API/auth services.
- `Chatterly backend/` — Django project, `accounts` API, SQLite development database, and email/SMS verification tasks.

## Requirements

- Node.js and npm
- Python 3.12 or later (use a version supported by the installed Django release)
- Redis for queued verification-code delivery through Celery
- SMTP credentials for email codes; Termii credentials for SMS codes

## Development setup

### Backend

In a terminal, change to `Chatterly backend/`, create and activate a virtual environment, then install dependencies:

```powershell
py -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
```

Create `Chatterly backend/.env` (do not commit it) with these settings:

```dotenv
DJANGO_SECRET_KEY=replace-with-a-long-random-secret
SMTP_SERVER=smtp.example.com
SMTP_PORT=587
EMAIL_HOST_USER=your-smtp-user
EMAIL_HOST_PASSWORD=your-smtp-password
CELERY_BROKER_URL=redis://127.0.0.1:6379/0
CELERY_RESULT_BACKEND=redis://127.0.0.1:6379/0
TERMII_API_KEY=your-termii-api-key
TERMII_SENDER_ID=your-approved-sender-id
```

Email and SMS credentials are only needed for sending verification/reset codes. The current backend expects `DJANGO_SECRET_KEY` at startup. The configured email sender is currently hard-coded in Django settings and should be updated there for a real deployment. The SMS integration uses Termii; SMS delivery is not simulated.

Start Redis, then run migrations and the API server:

```powershell
python manage.py migrate
python manage.py runserver
```

In another backend terminal, start a Celery worker so queued verification codes are delivered:

```powershell
celery -A config worker --loglevel=info
```

The development API is available at `http://127.0.0.1:8000`. Django currently has `DEBUG=True` and SQLite configured; use production settings, a production database, secure secret management, and the Django deployment checklist before deployment.

### Frontend

In a separate terminal, change to `Chatterly frontend/` and run:

```powershell
npm install
npm run dev
```

Open the address printed by Vite (normally `http://localhost:5173`). During development, Vite proxies `/api` requests to `http://127.0.0.1:8000`. Set `VITE_API_BASE_URL` only when the API is hosted at a different origin; `CORS_ALLOWED_ORIGINS` is not currently configured in Django settings, so cross-origin deployments need that backend configuration. Chat/profile demo services use mock data by default; `VITE_USE_MOCK=false` disables that mode where those services support a backend.

## Authentication API

All account routes are under `/api/auth/`. Requests and responses use JSON. Protected endpoints require `Authorization: Bearer <access-token>`.

| Method | Endpoint | Purpose |
|---|---|---|
| `POST` | `/api/auth/register/` | Create an account; returns a short-lived verification token. |
| `POST` | `/api/auth/verification/request/` | Queue an email or SMS verification code; requires the verification token. |
| `POST` | `/api/auth/verification/confirm/` | Confirm a six-digit email or SMS code; requires the verification token. |
| `POST` | `/api/auth/login/` | Log in with `{ "identifier": "email-or-phone", "password": "..." }`; both contacts must be verified. Returns access and refresh JWTs. |
| `POST` | `/api/auth/token/refresh/` | Exchange a refresh token for a new access token. |
| `POST` | `/api/auth/logout/` | Blacklist a refresh token; requires an access token and `{ "refresh": "..." }`. |
| `GET` | `/api/auth/me/` | Return the authenticated user's profile; requires an access token. |
| `POST` | `/api/auth/email/change/request/` | Request confirmation for a new email; requires an access token. |
| `POST` | `/api/auth/phone/change/request/` | Request confirmation for a new phone number; requires an access token. |
| `POST` | `/api/auth/contact/change/confirm/` | Confirm the email or phone change; requires an access token. |
| `POST` | `/api/auth/password/change/` | Change the authenticated user's password; requires an access token. |
| `POST` | `/api/auth/password/reset/request/` | Request a password-reset code using an email or phone identifier. |
| `POST` | `/api/auth/password/reset/confirm/` | Reset a password using the identifier and code. |

Verification codes expire after ten minutes and allow up to five attempts. A newly requested code invalidates earlier unused codes for the same purpose and channel.

## Checks

From `Chatterly backend/`:

```powershell
python manage.py check
python manage.py test
```

From `Chatterly frontend/`:

```powershell
npm run lint
npm run build
```
