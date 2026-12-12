#!/bin/sh
set -eu
root=$(mktemp -d)
trap 'rm -rf "$root"' EXIT
mkdir "$root/html"
echo '<head></head>' > "$root/index.html.template"
script=pulls-review-gitlab.user.js
configure() { sh docker/configure.sh "$root"; }
unset PR_GITLAB_HOST PR_SITE_ORIGIN BUILD_GITLAB_HOST BUILD_SITE_ORIGIN
configure
grep -Fq "frame-ancestors 'self'\"" "$root/frame-policy.conf"
test ! -e "$root/html/$script"

export BUILD_GITLAB_HOST=gitlab.example.com:8443 BUILD_SITE_ORIGIN=https://review.example.com:9443
configure
test ! -e "$root/html/$script"
echo '{{PR_SITE_ORIGIN}} {{PR_GITLAB_HOST}} {{PR_GITLAB_HOSTNAME}}' > "$root/$script.template"
configure
grep -Fq "frame-ancestors 'self' https://gitlab.example.com:8443\"" "$root/frame-policy.conf"
grep -Fq 'https://review.example.com:9443 gitlab.example.com:8443 gitlab.example.com' "$root/html/$script"

BUILD_GITLAB_HOST=GitLab.example.com:443 PR_GITLAB_HOST=gitlab.example.com configure
grep -Fq 'content="gitlab.example.com" data-site-origin="https://review.example.com:9443"' "$root/html/index.html"
grep -Fq 'https://review.example.com:9443 gitlab.example.com gitlab.example.com' "$root/html/$script"
PR_GITLAB_HOST=GITLAB.example.com:8443 configure
grep -Fq 'content="gitlab.example.com:8443" data-site-origin="https://review.example.com:9443"' "$root/html/index.html"
PR_GITLAB_HOST=gitlab.example.com:7443 configure
grep -Fq 'content="gitlab.example.com:7443" data-site-origin=""' "$root/html/index.html"
test ! -e "$root/html/$script"

export PR_GITLAB_HOST=other.example.com:7443
configure
grep -Fq 'content="other.example.com:7443" data-site-origin=""' "$root/html/index.html"
test ! -e "$root/html/$script"
export PR_SITE_ORIGIN=https://review.example.com:5443/
configure
grep -Fq 'https://review.example.com:5443 other.example.com:7443 other.example.com' "$root/html/$script"
for value in 'http://example.com' 'https://:8443' 'https://example.com:65536' 'https://example.com/path' 'https://a@b' 'https://example.com?' 'https://pulls.review'; do
  if PR_SITE_ORIGIN="$value" configure 2>/dev/null; then exit 1; fi
done
for value in ':443' ':8443' 'a.example.com:0' 'https://example.com' 'foo..com' 'a"b' 'a;x' 'a&b' 'a|b' 'a b'; do
  if PR_GITLAB_HOST="$value" configure 2>/dev/null; then exit 1; fi
done
