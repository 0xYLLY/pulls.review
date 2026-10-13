# syntax=docker/dockerfile:1

# Every image and the npm registry are arguments, so a network without internet access
# can name its own mirrors.
ARG NODE_IMAGE=node:24-slim
ARG NGINX_IMAGE=nginx:alpine

FROM ${NODE_IMAGE} AS build
ARG NPM_REGISTRY=https://registry.npmjs.org/
# The GitLab instance the site talks to (a host, with a port if it has one); empty is gitlab.com.
ARG PR_GITLAB_HOST=""
ENV CI=true \
    npm_config_registry=${NPM_REGISTRY} \
    pnpm_config_registry=${NPM_REGISTRY} \
    PR_GITLAB_HOST=${PR_GITLAB_HOST}
WORKDIR /repo

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN npm install --global "$(node -p "require('./package.json').packageManager")"
# The lockfile alone fills the store, so this layer is reused until a dependency changes.
RUN pnpm fetch

COPY . .
# Install scripts stay off: the root `prepare` sets up agent skills, which the site doesn't need.
RUN pnpm install --offline --frozen-lockfile --ignore-scripts
# The site only. `build:embed` makes the github.com userscript, which needs a git checkout.
RUN pnpm --filter @pulls.review/app exec vite build

FROM ${NGINX_IMAGE}
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /repo/packages/app/dist /usr/share/nginx/html
EXPOSE 80
