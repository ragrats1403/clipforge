data "oci_core_images" "ubuntu_arm64" {
  compartment_id           = var.compartment_ocid
  operating_system         = "Canonical Ubuntu"
  operating_system_version = "24.04"
  shape                    = var.shape
  sort_by                  = "TIMECREATED"
  sort_order               = "DESC"

  filter {
    name   = "display_name"
    values = ["^Canonical-Ubuntu-24\\.04-aarch64-.*$"]
    regex  = true
  }
}

locals {
  availability_domain = data.oci_identity_availability_domains.current.availability_domains[var.availability_domain_index].name
  ubuntu_image_id     = try(data.oci_core_images.ubuntu_arm64.images[0].id, null)
}

resource "oci_core_instance" "staging" {
  availability_domain = local.availability_domain
  compartment_id      = var.compartment_ocid
  display_name        = var.instance_name
  shape               = var.shape
  freeform_tags       = var.tags

  shape_config {
    ocpus         = var.ocpus
    memory_in_gbs = var.memory_in_gbs
  }

  create_vnic_details {
    assign_public_ip = true
    display_name     = "${var.instance_name}-primary"
    hostname_label   = "clip-staging"
    subnet_id        = oci_core_subnet.public.id
  }

  source_details {
    source_type             = "image"
    source_id               = local.ubuntu_image_id
    boot_volume_size_in_gbs = var.boot_volume_size_in_gbs
  }

  metadata = {
    ssh_authorized_keys = trimspace(var.ssh_public_key)
    user_data = base64encode(templatefile("${path.module}/cloud-init.yaml.tftpl", {
      hostname = "clip-staging"
    }))
  }

  lifecycle {
    precondition {
      condition     = var.region == local.home_region
      error_message = "Refusing compute outside the tenancy home region."
    }
    precondition {
      condition     = var.shape == "VM.Standard.A1.Flex" && var.ocpus <= 2 && var.memory_in_gbs <= 12
      error_message = "Refusing a non-Always-Free staging compute configuration."
    }
    precondition {
      condition     = local.ubuntu_image_id != null
      error_message = "No Canonical Ubuntu 24.04 ARM64 image compatible with VM.Standard.A1.Flex was found."
    }
  }
}
