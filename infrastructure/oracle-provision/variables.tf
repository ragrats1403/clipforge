variable "tenancy_ocid" {
  description = "OCI tenancy OCID, discovered by provision.sh in Cloud Shell."
  type        = string

  validation {
    condition     = can(regex("^ocid1\\.tenancy\\.", var.tenancy_ocid))
    error_message = "tenancy_ocid must be an OCI tenancy OCID."
  }
}

variable "compartment_ocid" {
  description = "Existing compartment for staging resources. Defaults to the tenancy when provision.sh is used without COMPARTMENT_OCID."
  type        = string

  validation {
    condition     = can(regex("^ocid1\\.(compartment|tenancy)\\.", var.compartment_ocid))
    error_message = "compartment_ocid must be an OCI compartment or tenancy OCID."
  }
}

variable "region" {
  description = "Tenancy home-region identifier. provision.sh discovers and verifies it."
  type        = string

  validation {
    condition     = can(regex("^[a-z]+-[a-z]+-[0-9]+$", var.region))
    error_message = "region must be an OCI region identifier such as ap-singapore-1."
  }
}

variable "oci_profile" {
  description = "OCI CLI security-token profile available in Cloud Shell."
  type        = string
  default     = "DEFAULT"
}

variable "availability_domain_index" {
  description = "Zero-based availability-domain index. Changing this is an explicit same-shape retry, never a paid fallback."
  type        = number
  default     = 0

  validation {
    condition     = var.availability_domain_index >= 0 && floor(var.availability_domain_index) == var.availability_domain_index
    error_message = "availability_domain_index must be a non-negative integer."
  }
}

variable "instance_name" {
  type    = string
  default = "ai-project-staging"
}

variable "shape" {
  type    = string
  default = "VM.Standard.A1.Flex"

  validation {
    condition     = var.shape == "VM.Standard.A1.Flex"
    error_message = "This package permits only the Always Free VM.Standard.A1.Flex shape. No paid fallback is allowed."
  }
}

variable "ocpus" {
  type    = number
  default = 2

  validation {
    condition     = var.ocpus > 0 && var.ocpus <= 2
    error_message = "Always Free staging is capped at 2 OCPUs."
  }
}

variable "memory_in_gbs" {
  type    = number
  default = 12

  validation {
    condition     = var.memory_in_gbs > 0 && var.memory_in_gbs <= 12
    error_message = "Always Free staging is capped at 12 GB RAM."
  }
}

variable "boot_volume_size_in_gbs" {
  type    = number
  default = 50

  validation {
    condition     = var.boot_volume_size_in_gbs >= 47 && var.boot_volume_size_in_gbs <= 50
    error_message = "The staging boot volume must remain between OCI's practical image minimum and the 50 GB safety cap."
  }
}

variable "ssh_public_key" {
  description = "Dedicated SSH public key only. Never provide a private key."
  type        = string
  sensitive   = true

  validation {
    condition     = can(regex("^(ssh-ed25519|ssh-rsa) [A-Za-z0-9+/=]+(?: .*)?$", trimspace(var.ssh_public_key)))
    error_message = "ssh_public_key must contain an OpenSSH public key."
  }
}

variable "vcn_cidr" {
  type    = string
  default = "10.20.0.0/16"

  validation {
    condition     = var.vcn_cidr == "10.20.0.0/16"
    error_message = "This staging profile fixes the VCN at 10.20.0.0/16."
  }
}

variable "public_subnet_cidr" {
  type    = string
  default = "10.20.1.0/24"

  validation {
    condition     = var.public_subnet_cidr == "10.20.1.0/24"
    error_message = "This staging profile fixes the public subnet at 10.20.1.0/24."
  }
}

variable "ssh_ingress_cidr" {
  description = "CIDR permitted to reach SSH. Default is convenient but broad; set this to your trusted public IP/32 when possible."
  type        = string
  default     = "0.0.0.0/0"

  validation {
    condition     = can(cidrnetmask(var.ssh_ingress_cidr))
    error_message = "ssh_ingress_cidr must be valid IPv4 CIDR notation."
  }
}

variable "tags" {
  type = map(string)
  default = {
    project     = "ai-clipping"
    environment = "staging"
    managed-by  = "terraform"
  }
}
