provider "oci" {
  tenancy_ocid = var.tenancy_ocid
  region       = var.region
}

data "oci_identity_region_subscriptions" "current" {
  tenancy_id = var.tenancy_ocid
}

data "oci_identity_availability_domains" "current" {
  compartment_id = var.tenancy_ocid
}

locals {
  home_regions = [
    for subscription in data.oci_identity_region_subscriptions.current.region_subscriptions :
    subscription.region_name if subscription.is_home_region
  ]
  home_region = one(local.home_regions)
}
