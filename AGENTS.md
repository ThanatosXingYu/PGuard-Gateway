# Local frontend

Use `5173` for local frontend launches. On Windows, run `npm.cmd --prefix frontend run dev` or `deploy/local-frontend.ps1`. Both release an occupied `5173` before starting Vite. Use a different frontend port only when the user explicitly requests it.

After each change set, start the updated frontend and backend, verify the console and its API through port `5173`, and leave both services running for the user.

Group related changes into Conventional Commits and push each verified batch to the configured remote.
