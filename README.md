# React + TypeScript + Vite

This template provides a minimal setup to get React working in Vite with HMR and some Oxlint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the Oxlint configuration

If you are developing a production application, we recommend enabling type-aware lint rules by installing `tsrs` and editing `.oxlintrc.json`:

```json
{
  "$schema": "./node_modules/oxlint/configuration_schema.json",
  "plugins": ["react", "typescript", "oxc"],
  "options": {
    "typeAware": true
  },
  "rules": {
    "react/rules-of-hooks": "error",
    "react/only-export-components": ["warn", { "allowConstantExport": true }]
  }
}
```

See the [Oxlint rules documentation](https://oxc.rs/docs/guide/usage/linter/rules) for the full list of rules and categories.

## AWS Amplify Hosting

Blanket Run ships a root-level [amplify.yml](./amplify.yml) targeting **Node.js 22**:
- **Install:** `npm ci`
- **Build:** `npm run build` (`tsc -b && vite build`)
- **Output directory:** `dist`

### Required Environment Variables

Configure all seven variables in **Amplify Console → App settings → Environment variables** (do not commit a real `.env` file; see `.env.example` for placeholders):

| Variable | Purpose |
|---|---|
| `VITE_AWS_REGION` | AWS region (e.g. `ap-south-1`) |
| `VITE_COGNITO_USER_POOL_ID` | Cognito User Pool ID from backend stack outputs |
| `VITE_COGNITO_USER_POOL_CLIENT_ID` | Public SPA Cognito App Client ID (no secret) |
| `VITE_COGNITO_DOMAIN` | Cognito Hosted UI domain (without trailing slash) |
| `VITE_COGNITO_REDIRECT_SIGN_IN` | Hosted Amplify HTTPS URL (must match `CognitoCallbackUrls` exactly) |
| `VITE_COGNITO_REDIRECT_SIGN_OUT` | Hosted Amplify HTTPS URL (must match `CognitoLogoutUrls` exactly) |
| `VITE_API_BASE_URL` | API Gateway HTTP API base URL from backend stack outputs |

### SPA Rewrite Rule (Configure in Amplify Console)

Amplify Hosting applies rewrites via **App settings → Rewrites and redirects** (not inside `amplify.yml`). Add this rule so client-side routes resolve to `/index.html` without intercepting static assets:

- **Source address:** `</^[^.]+$|\.(?!(css|gif|ico|jpg|jpeg|js|mjs|png|svg|txt|webp|woff|woff2|ttf|json|xml|map|webmanifest)$)([^.]+$)/>`
- **Target address:** `/index.html`
- **Type:** `200 (Rewrite)`

After Amplify assigns the HTTPS domain, update `CorsAllowedOrigin`, `CognitoCallbackUrls`, and `CognitoLogoutUrls` in the `backend/` SAM stack to match it.

### HTTP Security Headers (`customHttp.yml`)

Root-level [customHttp.yml](./customHttp.yml) defines HSTS, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, and a strict `Content-Security-Policy` (no `unsafe-inline`, no `unsafe-eval`, no wildcards):

- `style-src 'self' https://fonts.googleapis.com` and `font-src 'self' https://fonts.gstatic.com` — required for `Inter` and `IBM Plex Mono` stylesheets/fonts loaded in `index.html`.
- `img-src 'self' data:` — allows local assets and inline data-URI SVGs only.
- `connect-src` — scoped to `'self'`, the API Gateway endpoint (`viu72ku878.execute-api.ap-south-1.amazonaws.com`), the Cognito Hosted UI domain (`blanket-run-dev-a7k9m2.auth.ap-south-1.amazoncognito.com`), and Cognito IDP (`cognito-idp.ap-south-1.amazonaws.com`).
- `form-action` — scoped to `'self'` and the Cognito Hosted UI domain for OAuth 2.0 Authorization Code + PKCE flows.
