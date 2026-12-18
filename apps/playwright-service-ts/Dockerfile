# syntax=docker/dockerfile:1
FROM node:22.23.5-slim@sha256:e9f565d32859f0cbfb52125eafe8be39390f24dac302dc3cdf566e8ba3ab21ee

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
ENV CI=true

RUN corepack enable && corepack prepare pnpm@11.4.0 --activate

WORKDIR /usr/src/app
COPY --chown=node:node package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile \
  && chown -R node:node /usr/src/app

ENV PLAYWRIGHT_BROWSERS_PATH=/usr/local/share/playwright

# Install Playwright dependencies before copying source so source-only edits
# reuse the cached Chromium layer instead of re-downloading it on every build.
RUN pnpm exec playwright install chromium --with-deps \
  && chmod -R a+rX /usr/local/share/playwright \
  && rm -rf /var/lib/apt/lists/*

COPY --chown=node:node . .

RUN pnpm run build \
  && chown -R node:node /usr/src/app/dist

ARG PORT
ENV PORT=${PORT}

EXPOSE ${PORT}

USER node

CMD [ "pnpm", "start" ]
