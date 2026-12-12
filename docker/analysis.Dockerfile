# Build separately from the site, on trusted infrastructure without runtime secrets.
ARG NODE_IMAGE
FROM ${NODE_IMAGE} AS build
ARG NPM_REGISTRY
ENV CI=true \
    npm_config_registry=${NPM_REGISTRY} \
    pnpm_config_registry=${NPM_REGISTRY}
WORKDIR /opt/review
COPY . .
RUN test -n "$NPM_REGISTRY" && \
    npm install --global "$(node -p "require('./package.json').packageManager")" && \
    pnpm install --frozen-lockfile --ignore-scripts && \
    pnpm --filter @pulls.review/actions... run build && \
    ln -s packages/actions/dist/gitlab-ci.*js analyze && \
    test -f analyze && \
    cd packages/actions && \
    node --input-type=module -e "await import('@pulls.review/core/gitlab'); await import('@pulls.review/core/llm')"

FROM ${NODE_IMAGE}
WORKDIR /opt/review
COPY --from=build /opt/review/ ./
USER node
