#!/bin/sh
set -eu
cd "${1:-/usr/share/nginx}"

invalid() {
  echo 'Invalid GitLab host or HTTPS site origin.' >&2
  exit 1
}

# Only DNS labels / IPv4 and an optional port can reach sed, HTML, JS or nginx.
normalize_host() {
  case "$1" in ''|*[!a-zA-Z0-9.:-]*) invalid ;; esac
  awk -v host="$1" 'BEGIN {
    if (split(host, parts, ":") > 2 || parts[1] == "" || length(parts[1]) > 253) exit 1
    if (index(host, ":") && (parts[2] !~ /^[1-9][0-9]*$/ || parts[2] > 65535)) exit 1
    n = split(parts[1], labels, "[.]")
    for (i = 1; i <= n; i++) {
      if (length(labels[i]) > 63 || labels[i] !~ /^[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?$/) exit 1
    }
    if (labels[n] ~ /^([0-9]+|0[xX][0-9a-fA-F]*)$/) {
      if (n != 4) exit 1
      for (i = 1; i <= n; i++)
        if (labels[i] !~ /^(0|[1-9][0-9]*)$/ || labels[i] > 255) exit 1
    }
  }' || invalid
  printf '%s' "${1%:443}" | tr 'A-Z' 'a-z'
}

build_host=${BUILD_GITLAB_HOST:-}
if [ -n "$build_host" ]; then
  build_host=$(normalize_host "$build_host")
fi
host=$build_host
if [ -n "${PR_GITLAB_HOST:-}" ]; then
  host=$(normalize_host "$PR_GITLAB_HOST")
fi
origin=${PR_SITE_ORIGIN:-}
if [ "${host:-gitlab.com}" = "${build_host:-gitlab.com}" ]; then
  origin=${origin:-${BUILD_SITE_ORIGIN:-}}
fi
ancestors="'self'"
if [ -n "$host" ]; then
  ancestors="$ancestors https://$host"
fi
if [ -n "$origin" ]; then
  case "$origin" in https://*) ;; *) invalid ;; esac
  origin=${origin%/}
  origin=https://$(normalize_host "${origin#https://}")
  if [ "${host:-gitlab.com}" != gitlab.com ] && [ "$origin" = https://pulls.review ]; then invalid; fi
fi

printf 'add_header Content-Security-Policy "frame-ancestors %s" always;\n' "$ancestors" > frame-policy.conf
sed "s|<head>|<head><meta name=\"pr-gitlab-host\" content=\"${host:-gitlab.com}\" data-site-origin=\"$origin\">|" \
  index.html.template > html/index.html

script=pulls-review-gitlab.user.js
rm -f "html/$script"
if [ -n "$host" ] && [ -n "$origin" ] && [ -f "$script.template" ]; then
  sed -e "s|{{PR_SITE_ORIGIN}}|$origin|g" -e "s|{{PR_GITLAB_HOST}}|$host|g" \
    -e "s|{{PR_GITLAB_HOSTNAME}}|${host%:*}|g" "$script.template" > "html/$script"
fi
