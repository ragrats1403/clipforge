#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

for command_name in terraform oci jq; do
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
  echo "Cannot discover tenancy OCID. Use this helper from an authenticated OCI Cloud Shell." >&2
  exit 1
fi

HOME_REGION="$(oci iam region-subscription list --tenancy-id "$TENANCY_OCID" --profile "$OCI_PROFILE" --all --output json | jq -r '.data[] | select(."is-home-region" == true) | ."region-name"' | head -n 1)"
if [[ "$HOME_REGION" != "ap-singapore-1" ]]; then
  echo "Refusing retry: tenancy home region is '$HOME_REGION', not ap-singapore-1." >&2
  exit 1
fi

KEY_PATH="${SSH_KEY_PATH:-$HOME/.ssh/oracle-ai-staging}"
if [[ ! -f "$KEY_PATH.pub" ]]; then
  echo "Dedicated SSH public key not found at $KEY_PATH.pub. Run ./provision.sh plan first." >&2
  exit 1
fi

export TF_VAR_tenancy_ocid="$TENANCY_OCID"
export TF_VAR_compartment_ocid="${COMPARTMENT_OCID:-$TENANCY_OCID}"
export TF_VAR_region="$HOME_REGION"
export TF_VAR_oci_profile="$OCI_PROFILE"
TF_VAR_ssh_public_key="$(<"$KEY_PATH.pub")"
export TF_VAR_ssh_public_key

echo "Refreshing the existing Terraform state. No resources will be destroyed."
terraform init
terraform refresh

# provision.sh creates a saved plan and applies the package's existing free-tier
# validation before this helper enforces the stricter retry-only delta below.
./provision.sh plan

plan_json="$(terraform show -json tfplan)"
create_count="$(jq '[.resource_changes[]? | select(.mode == "managed" and .change.actions == ["create"])] | length' <<<"$plan_json")"
change_count="$(jq '[.resource_changes[]? | select(.mode == "managed" and ((.change.actions | index("update")) != null))] | length' <<<"$plan_json")"
destroy_count="$(jq '[.resource_changes[]? | select(.mode == "managed" and ((.change.actions | index("delete")) != null))] | length' <<<"$plan_json")"
created_address="$(jq -r '.resource_changes[]? | select(.mode == "managed" and .change.actions == ["create"]) | .address' <<<"$plan_json")"
planned_shape="$(jq -r '.resource_changes[]? | select(.address == "oci_core_instance.staging") | .change.after.shape' <<<"$plan_json")"
planned_ad="$(jq -r '.resource_changes[]? | select(.address == "oci_core_instance.staging") | .change.after.availability_domain' <<<"$plan_json")"
planned_ocpus="$(jq -r '.resource_changes[]? | select(.address == "oci_core_instance.staging") | .change.after.shape_config[0].ocpus' <<<"$plan_json")"
planned_memory="$(jq -r '.resource_changes[]? | select(.address == "oci_core_instance.staging") | .change.after.shape_config[0].memory_in_gbs' <<<"$plan_json")"
planned_boot="$(jq -r '.resource_changes[]? | select(.address == "oci_core_instance.staging") | .change.after.source_details[0].boot_volume_size_in_gbs' <<<"$plan_json")"
planned_image_id="$(jq -r '.resource_changes[]? | select(.address == "oci_core_instance.staging") | .change.after.source_details[0].source_id' <<<"$plan_json")"
planned_image_name="$(oci compute image get --image-id "$planned_image_id" --region "$HOME_REGION" --profile "$OCI_PROFILE" --output json | jq -r '.data["display-name"] // empty')"

if [[ "$create_count" != "1" || "$change_count" != "0" || "$destroy_count" != "0" ||
      "$created_address" != "oci_core_instance.staging" ]]; then
  echo "RETRY STOPPED: plan must be exactly 1 add, 0 change, 0 destroy, with only the staging instance added." >&2
  rm -f tfplan
  exit 1
fi

if [[ "$planned_shape" != "VM.Standard.A1.Flex" ||
      "$planned_ad" != "WVyB:AP-SINGAPORE-1-AD-1" ||
      "$planned_ocpus" != "2" || "$planned_memory" != "12" ]] ||
   (( $(printf '%.0f' "$planned_boot") > 50 )) ||
   [[ ! "$planned_image_name" =~ ^Canonical-Ubuntu-24\.04-aarch64- ]]; then
  echo "RETRY STOPPED: planned instance no longer matches the approved Always Free ARM64 profile." >&2
  rm -f tfplan
  exit 1
fi

echo "Retry plan verified: 1 add, 0 change, 0 destroy."
echo "VM.Standard.A1.Flex / 2 OCPU / 12 GB / ${planned_boot} GB / $planned_image_name"
echo "NO PAID FALLBACK ENABLED"

apply_log="$(mktemp)"
trap 'rm -f "$apply_log"' EXIT
set +e
./provision.sh apply --yes 2>&1 | tee "$apply_log"
apply_status=${PIPESTATUS[0]}
set -e

if [[ $apply_status -ne 0 ]]; then
  if grep -Eqi 'OUT_OF_HOST_CAPACITY|Out.?of.?host.?capacity|OutOfHostCapacity' "$apply_log"; then
    echo "A1 CAPACITY STILL UNAVAILABLE — SAFE TO RETRY LATER" >&2
  else
    echo "A1 retry failed for a reason other than capacity; inspect the output above." >&2
  fi
  exit "$apply_status"
fi

./verify-instance.sh
