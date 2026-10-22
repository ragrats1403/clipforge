#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

MODE="${1:-}"
YES=false
if [[ "${2:-}" == "--yes" ]]; then YES=true; fi

if [[ "$MODE" != "plan" && "$MODE" != "apply" ]]; then
  echo "Usage: ./provision.sh plan | ./provision.sh apply [--yes]" >&2
  exit 2
fi

for command_name in terraform oci jq ssh-keygen; do
  command -v "$command_name" >/dev/null 2>&1 || {
    echo "Required command not found: $command_name" >&2
    exit 1
  }
done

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
  echo "Cannot discover tenancy OCID. Run ./discover.sh and ensure the Cloud Shell DEFAULT profile is active." >&2
  exit 1
fi

HOME_REGION="$(oci iam region-subscription list --tenancy-id "$TENANCY_OCID" --profile "$OCI_PROFILE" --all --output json | jq -r '.data[] | select(."is-home-region" == true) | ."region-name"' | head -n 1)"
if [[ -z "$HOME_REGION" || "$HOME_REGION" == "null" ]]; then
  echo "Cannot discover tenancy home region." >&2
  exit 1
fi

TARGET_REGION="${TARGET_REGION:-$HOME_REGION}"
if [[ "$TARGET_REGION" != "$HOME_REGION" ]]; then
  echo "Refusing deployment: TARGET_REGION=$TARGET_REGION is not tenancy home region $HOME_REGION." >&2
  exit 1
fi

KEY_PATH="${SSH_KEY_PATH:-$HOME/.ssh/oracle-ai-staging}"
if [[ ! -f "$KEY_PATH.pub" ]]; then
  if [[ -e "$KEY_PATH" ]]; then
    echo "Private key exists but public key is missing: $KEY_PATH.pub" >&2
    exit 1
  fi
  install -d -m 0700 "$(dirname "$KEY_PATH")"
  if [[ -r /proc/sys/crypto/fips_enabled ]] && [[ "$(</proc/sys/crypto/fips_enabled)" == "1" ]]; then
    echo "FIPS mode detected; generating a dedicated RSA-4096 staging key (Ed25519 is unavailable)."
    ssh-keygen -t rsa -b 4096 -o -a 64 -f "$KEY_PATH" -C "oracle-ai-staging" -N "" >/dev/null
  else
    ssh-keygen -t ed25519 -a 64 -f "$KEY_PATH" -C "oracle-ai-staging" -N "" >/dev/null
  fi
  chmod 0600 "$KEY_PATH"
  chmod 0644 "$KEY_PATH.pub"
  echo "Generated dedicated SSH key at $KEY_PATH (private key was not printed)."
fi

export TF_VAR_tenancy_ocid="$TENANCY_OCID"
export TF_VAR_compartment_ocid="${COMPARTMENT_OCID:-$TENANCY_OCID}"
export TF_VAR_region="$HOME_REGION"
export TF_VAR_oci_profile="$OCI_PROFILE"
TF_VAR_ssh_public_key="$(<"$KEY_PATH.pub")"
export TF_VAR_ssh_public_key

echo ""
echo "ALWAYS FREE STAGING PLAN"
echo "COMPUTE      VM.Standard.A1.Flex / 2 OCPU / 12 GB"
echo "BOOT         50 GB"
echo "NETWORK      VCN 10.20.0.0/16 / public subnet 10.20.1.0/24 / internet gateway"
echo "PUBLIC PORTS 22, 80, 443"
echo "REGION       $HOME_REGION (tenancy home region)"
echo "NO PAID FALLBACK ENABLED"
echo ""

terraform init
terraform fmt -check -recursive
terraform validate

if [[ "$MODE" == "plan" ]]; then
  terraform plan -out=tfplan

  allowed='["oci_core_instance","oci_core_internet_gateway","oci_core_route_table","oci_core_security_list","oci_core_subnet","oci_core_vcn"]'
  plan_json="$(terraform show -json tfplan)"
  unexpected="$(jq -r --argjson allowed "$allowed" '[.resource_changes[] | select(.mode == "managed") | .type | select(. as $t | ($allowed | index($t) | not))] | unique | join(",")' <<<"$plan_json")"
  instance_count="$(jq '[.resource_changes[] | select(.mode == "managed" and .type == "oci_core_instance" and (.change.actions | index("create")))] | length' <<<"$plan_json")"
  planned_shape="$(jq -r '.resource_changes[] | select(.type == "oci_core_instance") | .change.after.shape' <<<"$plan_json")"
  planned_ocpus="$(jq -r '.resource_changes[] | select(.type == "oci_core_instance") | .change.after.shape_config[0].ocpus' <<<"$plan_json")"
  planned_memory="$(jq -r '.resource_changes[] | select(.type == "oci_core_instance") | .change.after.shape_config[0].memory_in_gbs' <<<"$plan_json")"
  planned_boot="$(jq -r '.resource_changes[] | select(.type == "oci_core_instance") | .change.after.source_details[0].boot_volume_size_in_gbs' <<<"$plan_json")"

  if [[ -n "$unexpected" || "$instance_count" != "1" || "$planned_shape" != "VM.Standard.A1.Flex" ]] ||
     (( $(printf '%.0f' "$planned_ocpus") > 2 )) || (( $(printf '%.0f' "$planned_memory") > 12 )) || (( $(printf '%.0f' "$planned_boot") > 50 )); then
    rm -f tfplan
    echo "FREE-TIER VALIDATION FAILED. Unexpected resources or unsafe compute/storage configuration." >&2
    [[ -n "$unexpected" ]] && echo "Unexpected resource types: $unexpected" >&2
    exit 1
  fi
  echo "Free-tier plan validation passed. Review tfplan, then run ./provision.sh apply."
  exit 0
fi

if [[ ! -f tfplan ]]; then
  echo "No saved tfplan exists. Run ./provision.sh plan first." >&2
  exit 1
fi

if [[ "$YES" != true ]]; then
  read -r -p "Type APPLY ORACLE STAGING to apply the reviewed plan: " confirmation
  if [[ "$confirmation" != "APPLY ORACLE STAGING" ]]; then
    echo "Apply cancelled."
    exit 1
  fi
fi

apply_log="$(mktemp)"
set +e
terraform apply -auto-approve tfplan 2>&1 | tee "$apply_log"
apply_status=${PIPESTATUS[0]}
set -e
if [[ $apply_status -ne 0 ]]; then
  if grep -Eqi 'Out.?of.?host.?capacity|OutOfHostCapacity' "$apply_log"; then
    echo "OUT_OF_HOST_CAPACITY" >&2
    echo "No fallback was attempted. Retry later or explicitly select another availability-domain index with the same Always Free shape." >&2
  fi
  rm -f "$apply_log"
  exit "$apply_status"
fi
rm -f "$apply_log" tfplan
terraform output
echo "Provisioning complete. Application deployment has intentionally not started."
