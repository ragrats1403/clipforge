check "home_region_only" {
  assert {
    condition     = var.region == local.home_region
    error_message = "Always Free compute must be deployed in the tenancy home region (${local.home_region}), not ${var.region}."
  }
}

check "availability_domain_exists" {
  assert {
    condition     = var.availability_domain_index < length(data.oci_identity_availability_domains.current.availability_domains)
    error_message = "availability_domain_index is outside the availability domains returned for this tenancy."
  }
}
