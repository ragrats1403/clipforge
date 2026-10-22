#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

for command_name in terraform oci jq; do
  command -v "$command_name" >/dev/null 2>&1 || { echo "Required command not found: $command_name" >&2; exit 1; }
done

OCI_PROFILE="${OCI_PROFILE:-DEFAULT}"
OCI_CONFIG_FILE="${OCI_CONFIG_FILE:-$HOME/.oci/config}"
profile_value() {
  local key="$1"
  awk -v profile="[$OCI_PROFILE]" -v key="$key" '
    $0 == profile { active=1; next }
    /^\[/ { active=0 }
    active && $0 ~ "^[[:space:]]*" key "[[:space:]]*=" {
      sub("^[[:space:]]*" key "[[:space:]]*=[[:space:]]*", ""); print; exit
    }
  ' "$OCI_CONFIG_FILE" 2>/dev/null || true
}
TENANCY_OCID="${TENANCY_OCID:-${OCI_TENANCY:-${OCI_CLI_TENANCY:-$(profile_value tenancy)}}}"
[[ -n "$TENANCY_OCID" ]] || { echo "Cannot discover tenancy OCID." >&2; exit 1; }
HOME_REGION="$(oci iam region-subscription list --tenancy-id "$TENANCY_OCID" --profile "$OCI_PROFILE" --all --output json | jq -r '.data[] | select(."is-home-region" == true) | ."region-name"' | head -n 1)"
KEY_PATH="${SSH_KEY_PATH:-$HOME/.ssh/oracle-ai-staging}"
[[ -f "$KEY_PATH.pub" ]] || { echo "SSH public key not found at $KEY_PATH.pub" >&2; exit 1; }
export TF_VAR_tenancy_ocid="$TENANCY_OCID"
export TF_VAR_compartment_ocid="${COMPARTMENT_OCID:-$TENANCY_OCID}"
export TF_VAR_region="$HOME_REGION"
export TF_VAR_oci_profile="$OCI_PROFILE"
TF_VAR_ssh_public_key="$(<"$KEY_PATH.pub")"
export TF_VAR_ssh_public_key

echo "WARNING: Terraform destroy removes the staging VM and its Terraform-managed network infrastructure."
echo "Data on the VM boot volume will be destroyed. This command is never run by deployment tooling."
read -r -p "Type DESTROY ORACLE STAGING to continue: " confirmation
if [[ "$confirmation" != "DESTROY ORACLE STAGING" ]]; then
  echo "Destroy cancelled."
  exit 1
fi

read -r -p "Type DESTROY ORACLE STAGING again to invoke terraform destroy: " second_confirmation
if [[ "$second_confirmation" != "DESTROY ORACLE STAGING" ]]; then
  echo "Destroy cancelled."
  exit 1
fi

terraform destroy
