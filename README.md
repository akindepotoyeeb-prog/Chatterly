Chatterly

Chatterly is a full-stack, real-time messaging and social communication platform built with Django 6 / Django REST Framework / Django Channels (ASGI) and React 19 / Vite.
• Live Web App: https://chatterly-c.vercel.app
• Backend API: https://chatterly-v1os.onrender.com

Key Features

• Authentication & Account Security: Email registration with 6-digit OTP verification, JWT authentication (SimpleJWT with token rotation & blacklisting), password reset/change flows, TOTP two-factor authentication (2FA) with recovery codes, and active session/device tracking.
• Friends & Privacy Controls: Global user search, privacy-preserving contact discovery, friend requests, blocking, granular visibility settings (last seen, profile photo, about, online status), and read-receipt toggles.
• Real-Time Direct & Group Messaging: Instant messaging over WebSockets (Daphne + Django Channels + Redis), typing indicators, delivery/read receipts, replies, message editing, delete-for-me / delete-for-everyone, emoji reactions, forwarding, pinned messages, archived chats, disappearing messages, and full-text search.
• Rich Media & View-Once Attachments: Encrypted and standard uploads for photos, videos, documents, and voice notes with waveform visualization, authorized streaming downloads, view-once media consumption, and S3-compatible object storage.
• Statuses & Stories: 24-hour text, image, and video stories with custom audience privacy, muting, viewer lists, and status replies.
• Voice, Video & Group Calling: 1-on-1 WebRTC audio/video calling with STUN/TURN NAT traversal, device switching, screen sharing, and LiveKit Cloud integration for group calls.
• End-to-End Encryption (E2EE) & Moderation: Client-side Web Crypto API (P-256 ECDH + AES-256-GCM) device key management in IndexedDB, safety-number fingerprint verification, and user/message abuse reporting.
• Responsive UI & Themes: Light, dark, and system themes across desktop, tablet, and mobile viewports.

Architecture & Tech Stack


Layer	Technology
Frontend
	React 19, Vite, React Router, Context API, Web Crypto API, IndexedDB, Custom CSS Variables
Backend API & ASGI
	Python 3.13+, Django, Django REST Framework, Daphne, Django Channels
Database & Cache
	PostgreSQL (Neon), Redis (Upstash)
Object Storage
	S3-compatible Storage (django-storages + boto3 on Supabase Storage / Cloudflare R2)
Calling & Media
	WebRTC + Metered TURN Relay (1-on-1), LiveKit Cloud (Group Calls)
Transactional Email
	Brevo v3 Transactional HTTPS API (with SMTP fallback)
Background & Scheduled Jobs
	Celery + Celery Beat (optional worker) & GitHub Actions daily maintenance cron
Hosting
	Vercel (Frontend), Render (Backend ASGI Web Service)

Architecture & Tech StackExport to Sheets

Repository Layout

Show Code
Download diagram SVG

Local Development Setup


1. Backend (Chatterly backend/)

bash
cd "Chatterly backend"
python -m venv .venv
# Windows PowerShell:
.\.venv\Scripts\Activate.ps1
# macOS / Linux:
# source .venv/bin/activate

pip install -r requirements.txt
Use code with caution.
Create Chatterly backend/.env (ignored by Git):
env
DJANGO_SECRET_KEY=replace-with-a-long-random-secret
DJANGO_DEBUG=True
DJANGO_ALLOWED_HOSTS=localhost,127.0.0.1
FRONTEND_URL=http://localhost:5173

# PostgreSQL (or leave unset to use local PostgreSQL defaults)
DATABASE_URL=postgresql://chatterly_user:your_password@127.0.0.1:5432/chatterly_db

# Redis (Channels & Throttling)
REDIS_URL=redis://127.0.0.1:6379/0

# Optional: Auto-verify emails during local testing
AUTO_VERIFY_EMAIL=True

# Optional: Brevo Transactional Email API
BREVO_API_KEY=
BREVO_SENDER_EMAIL=
BREVO_SENDER_NAME=Chatterly

# Optional: S3-Compatible Media Storage (uses local media/ when unset)
S3_BUCKET_NAME=
S3_ENDPOINT_URL=
S3_REGION_NAME=
S3_ACCESS_KEY_ID=
S3_SECRET_ACCESS_KEY=

# Optional: WebRTC TURN & LiveKit
TURN_URLS=
TURN_USERNAME=
TURN_CREDENTIAL=
LIVEKIT_URL=
LIVEKIT_API_KEY=
LIVEKIT_API_SECRET=

# Security & Maintenance
CONTACT_DISCOVERY_PEPPER=replace-with-random-pepper
MAINTENANCE_CRON_TOKEN=replace-with-random-token
Use code with caution.
Run migrations and start the ASGI server:
bash
python manage.py migrate
daphne -b 127.0.0.1 -p 8000 config.asgi:application
Use code with caution.

2. Frontend (Chatterly frontend/)

bash
cd "Chatterly frontend"
npm install
Use code with caution.
Create Chatterly frontend/.env.local (optional — defaults to http://127.0.0.1:8000):
env
VITE_USE_MOCK=false
VITE_API_BASE_URL=http://127.0.0.1:8000
VITE_WS_URL=ws://127.0.0.1:8000
Use code with caution.
Start the Vite development server:
bash
npm run dev
Use code with caution.

Verification & Quality Checks

bash
# Backend system check & test suite
cd "Chatterly backend"
python manage.py check
python manage.py test

# Frontend lint & production build
cd "Chatterly frontend"
npm run lint
npm run build
Use code with caution.
See Chatterly backend/README.md for the complete REST API, WebSocket protocol, environment variable, and deployment documentation.