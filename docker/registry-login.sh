#!/bin/sh
set -eu

uses_registry() {
  case "$1" in
    "$CI_REGISTRY"/*) return 0 ;;
    *) return 1 ;;
  esac
}

# Publishing always needs the project registry. The archive only pulls bases.
case "$1" in
  push) ;;
  pull)
    [ -n "${CI_REGISTRY:-}" ] || exit 0
    uses_registry "$SITE_NODE_IMAGE" || uses_registry "$SITE_NGINX_IMAGE" || exit 0
    ;;
  *) exit 1 ;;
esac

: "${CI_REGISTRY_PASSWORD:?}" "${CI_REGISTRY_USER:?}" "${CI_REGISTRY:?}"
printf '%s\n' "$CI_REGISTRY_PASSWORD" | docker login --username "$CI_REGISTRY_USER" --password-stdin "$CI_REGISTRY"
