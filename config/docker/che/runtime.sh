# shellcheck shell=bash

setup_runtime() {
  local bashrc="$1" source_line service_ca
  umask 077

  # OpenShift containers run with an arbitrary UID in GID 0.
  if ! whoami &>/dev/null && [ -w /etc/passwd ]; then
    printf 'default:x:%s:0:default user:%s:/sbin/nologin\n' "$(id -u)" "$HOME" >> /etc/passwd || return 1
  fi

  printf -v source_line 'source %q' "$bashrc"
  if [ -f "$bashrc" ] && ! grep -Fqx "$source_line" "$HOME/.bashrc" 2>/dev/null; then
    printf '%s\n' "$source_line" >> "$HOME/.bashrc" || return 1
  fi

  # Node trusts only its own CA list plus one extra file, never the system store. Add the
  # cluster's service CA and the CAs Che trusts (an on-prem Azure DevOps Server signed by a
  # company CA, for example). Che merges those into the system bundle, or mounts them in
  # /public-certs.
  service_ca=/run/secrets/kubernetes.io/serviceaccount/service-ca.crt
  local bundle=/tmp/che-orca-ca-bundle.pem cert
  : > "$bundle" || return 1
  for cert in "$service_ca" /etc/pki/ca-trust/extracted/pem/tls-ca-bundle.pem /public-certs/*; do
    if [ -f "$cert" ] && [ -r "$cert" ]; then
      cat "$cert" >> "$bundle" && printf '\n' >> "$bundle"
    fi
  done
  if [ -s "$bundle" ]; then
    export NODE_EXTRA_CA_CERTS="$bundle"
  fi
  return 0
}
