# Chatterly frontend

The Chatterly browser client is built with React, Vite, and React Router. See the [project README](../README.md) for setup instructions, backend configuration, and the authentication API.

Run the frontend from this directory:

```bash
npm install
npm run dev
```

The Vite development server proxies `/api` requests to `http://127.0.0.1:8000`. Authentication uses the Django API. Chat and profile services may use demo data unless configured otherwise.
