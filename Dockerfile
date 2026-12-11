# AdaVaults — production image for the app (Next.js routes + UI).
#
# The app reads campaigns from the chain and keeps only the comfort data in
# Postgres, so the image needs no state: the database is the volume.
#
#   docker build --build-arg NEXT_PUBLIC_CLAIM_MODE=chain -t adavaults .
#   docker run -p 127.0.0.1:6222:6222 --env-file ../adavaults.env adavaults

FROM node:22-bookworm-slim AS build
WORKDIR /repo

# `NEXT_PUBLIC_*` is inlined at build time, so the UI mode is a build argument:
# demo for a reviewer's tour, chain for the owned deployment.
ARG NEXT_PUBLIC_CLAIM_MODE=demo
ENV NEXT_PUBLIC_CLAIM_MODE=${NEXT_PUBLIC_CLAIM_MODE}

# The frontend depends on the off-chain package as a file: link, so both are
# installed and built here; the blueprint is read at build time only.
COPY off-chain ./off-chain
COPY frontend ./frontend
COPY blueprint ./blueprint

RUN cd off-chain && npm ci --no-audit --no-fund && npm run build
RUN cd frontend && npm ci --no-audit --no-fund && npm run build

FROM node:22-bookworm-slim AS runtime
WORKDIR /repo
ENV NODE_ENV=production

COPY --from=build /repo/off-chain ./off-chain
COPY --from=build /repo/frontend ./frontend

WORKDIR /repo/frontend
EXPOSE 6222
CMD ["npx", "next", "start", "-p", "6222"]
