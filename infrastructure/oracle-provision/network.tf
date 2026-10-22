resource "oci_core_vcn" "staging" {
  compartment_id = var.compartment_ocid
  cidr_blocks    = [var.vcn_cidr]
  display_name   = "${var.instance_name}-vcn"
  dns_label      = "clipstaging"
  freeform_tags  = var.tags
}

resource "oci_core_internet_gateway" "staging" {
  compartment_id = var.compartment_ocid
  vcn_id         = oci_core_vcn.staging.id
  display_name   = "${var.instance_name}-internet-gateway"
  enabled        = true
  freeform_tags  = var.tags
}

resource "oci_core_route_table" "public" {
  compartment_id = var.compartment_ocid
  vcn_id         = oci_core_vcn.staging.id
  display_name   = "${var.instance_name}-public-routes"
  freeform_tags  = var.tags

  route_rules {
    destination       = "0.0.0.0/0"
    destination_type  = "CIDR_BLOCK"
    network_entity_id = oci_core_internet_gateway.staging.id
  }
}

resource "oci_core_security_list" "public" {
  compartment_id = var.compartment_ocid
  vcn_id         = oci_core_vcn.staging.id
  display_name   = "${var.instance_name}-public-security"
  freeform_tags  = var.tags

  dynamic "ingress_security_rules" {
    for_each = {
      ssh   = { port = 22, source = var.ssh_ingress_cidr }
      http  = { port = 80, source = "0.0.0.0/0" }
      https = { port = 443, source = "0.0.0.0/0" }
    }
    content {
      protocol = "6"
      source   = ingress_security_rules.value.source
      tcp_options {
        min = ingress_security_rules.value.port
        max = ingress_security_rules.value.port
      }
      description = "Public ${ingress_security_rules.key} ingress"
    }
  }

  egress_security_rules {
    protocol    = "all"
    destination = "0.0.0.0/0"
    description = "Outbound package, registry, Git, and model access"
  }
}

resource "oci_core_subnet" "public" {
  compartment_id             = var.compartment_ocid
  vcn_id                     = oci_core_vcn.staging.id
  cidr_block                 = var.public_subnet_cidr
  display_name               = "${var.instance_name}-public-subnet"
  dns_label                  = "public"
  route_table_id             = oci_core_route_table.public.id
  security_list_ids          = [oci_core_security_list.public.id]
  prohibit_public_ip_on_vnic = false
  freeform_tags              = var.tags
}
