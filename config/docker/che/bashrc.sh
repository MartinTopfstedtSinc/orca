# shellcheck shell=bash
# Prefer the bundle setup_runtime builds: the service CA plus Che's trusted certificates.
if [ -s /tmp/che-orca-ca-bundle.pem ]; then
  export NODE_EXTRA_CA_CERTS=/tmp/che-orca-ca-bundle.pem
elif [ -f /run/secrets/kubernetes.io/serviceaccount/service-ca.crt ]; then
  export NODE_EXTRA_CA_CERTS=/run/secrets/kubernetes.io/serviceaccount/service-ca.crt
fi

__git_ps1_minimal() {
  local branch
  branch=$(git symbolic-ref --short HEAD 2>/dev/null || git rev-parse --short HEAD 2>/dev/null)
  [ -n "$branch" ] || return
  local dirty=""
  git diff --quiet --ignore-submodules 2>/dev/null || dirty="*"
  git diff --cached --quiet --ignore-submodules 2>/dev/null || dirty="${dirty}+"
  printf " (%s%s)" "$branch" "$dirty"
}

PS1='\[\e[1;34m\]\w\[\e[0;33m\]$(__git_ps1_minimal)\[\e[0m\] \$ '

case ":$PATH:" in
  *:/orca/bin:*) ;;
  *) export PATH="/orca/bin:$PATH" ;;
esac
