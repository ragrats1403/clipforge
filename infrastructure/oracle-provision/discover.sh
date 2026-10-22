#!/usr/bin/env bash
set -euo pipefail

require_command() {
  command -v "$1" >/dev/null 2>&1 || {
    echo "Required command not found: $1" >&2
    exit 1
  }
}

require_command oci
require_command jq

OCI_PROFILE="${OCI_PROFILE:-DEFAULT}"
OCI_CONFIG_FILE="${OCI_CONFIG_FILE:-$HOME/.oci/config}"

profile_value() {
  local key="$1"
  awk -v profile="[$OCI_PROFILE]" -v key="$key" '
    $0 == profile { active=1; next }
    /^\[/ { active=0 }
    active && $0 ~ "^[[:space:]]*" key "[[:space:]]*=" {
      sub("^[[:space:]]*" key "[[:space:]]*=[[:space:]]*", "")
      print
      exit
    }
  ' "$OCI_CONFIG_FILE" 2>/dev/null || true
}

TENANCY_OCID="${TENANCY_OCID:-${OCI_TENANCY:-${OCI_CLI_TENANCY:-$(profile_value tenancy)}}}"
if [[ -z "$TENANCY_OCID" || "$TENANCY_OCID" == "null" ]]; then
  echo "Unable to discover tenancy OCID from Cloud Shell environment or OCI profile $OCI_PROFILE." >&2
  exit 1
fi

HOME_REGION="$(oci iam region-subscription list --tenancy-id "$TENANCY_OCID" --profile "$OCI_PROFILE" --all --output json | jq -r '.data[] | select(."is-home-region" == true) | ."region-name"' | head -n 1)"
CURRENT_REGION="${OCI_REGION:-${OCI_CLI_REGION:-$(profile_value region)}}"
USER_OCID="${OCI_USER_OCID:-${OCI_CLI_USER:-$(profile_value user)}}"

if [[ -z "$HOME_REGION" || "$HOME_REGION" == "null" ]]; then
  echo "Unable to discover tenancy home region." >&2
  exit 1
fi

echo "OCI Cloud Shell discovery"
echo "  Current region: ${CURRENT_REGION:-unknown}"
echo "  Home region:    $HOME_REGION"
echo "  Tenancy OCID:   $TENANCY_OCID"
echo "  User/session:   ${USER_OCID:-Cloud Shell delegated session}"
echo "  Availability domains:"
oci iam availability-domain list --compartment-id "$TENANCY_OCID" --profile "$OCI_PROFILE" --region "$HOME_REGION" --all --query 'data[].name' --output table

cat <<EOF

Use these non-secret values:
export TENANCY_OCID='$TENANCY_OCID'
export HOME_REGION='$HOME_REGION'
export COMPARTMENT_OCID='<existing compartment OCID, or omit to use tenancy root>'
EOF
