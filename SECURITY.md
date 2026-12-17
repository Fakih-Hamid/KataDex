# Security

KataDex is a static site: no backend, no accounts, no analytics, no network calls at runtime.

- What you type is parsed and simulated, never executed.
- Progress, pins and preferences stay in your browser's local storage. **Reset all local progress** wipes them.
- The published build ships a strict Content Security Policy (`connect-src 'none'`, no inline scripts).
- All lab data is fictional: user `user`, host `lab`, domain `lab.example`, documentation IP ranges.
- `npm run check` includes a privacy scan for personal paths, real addresses and secrets.

## Reporting a problem

Please use GitHub's **Report a vulnerability** button (Security tab) rather than a public issue.
