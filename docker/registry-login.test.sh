#!/bin/sh
set -eu

# Exercise the job script in a subshell with only a stub Docker client.
CI_REGISTRY=registry.example.com:5050
CI_REGISTRY_USER=fixture
CI_REGISTRY_PASSWORD=fixture-password
SITE_NODE_IMAGE=node:24-slim
SITE_NGINX_IMAGE=nginx:alpine
docker() {
  [ "$#" -eq 5 ] && [ "$*" = "login --username fixture --password-stdin registry.example.com:5050" ] || return 1
  IFS= read -r password
  [ "$password" = fixture-password ] || return 1
  printf 'login'
}

check_login() (
  expected=$1
  shift
  PATH=/nonexistent
  actual=$(. ./docker/registry-login.sh)
  [ "$actual" = "$expected" ]
)

check_login login push
check_login '' pull
SITE_NODE_IMAGE="$CI_REGISTRY/group/node:24" check_login login pull
SITE_NGINX_IMAGE="$CI_REGISTRY/group/nginx:alpine" check_login login pull
SITE_NODE_IMAGE="$CI_REGISTRY/node" SITE_NGINX_IMAGE="$CI_REGISTRY/nginx" check_login login pull
SITE_NODE_IMAGE=registry.example.com:50501/node check_login '' pull
SITE_NGINX_IMAGE=registry.example.com/nginx check_login '' pull
unset CI_REGISTRY CI_REGISTRY_USER CI_REGISTRY_PASSWORD
check_login '' pull
