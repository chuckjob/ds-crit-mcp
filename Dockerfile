# ds-crit-mcp — Streamable HTTP server. Zero runtime dependencies.
FROM node:20-slim

WORKDIR /app
COPY . .

# Run as non-root.
RUN useradd --create-home --shell /bin/bash app && chown -R app:app /app
USER app

ENV PORT=8080
EXPOSE 8080

# Liveness/readiness on /health. fetch() is built into Node 20 (no curl/wget dep).
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8080/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "src/http/server.mjs"]
