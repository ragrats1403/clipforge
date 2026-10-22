output "instance_ocid" {
  value = oci_core_instance.staging.id
}

output "instance_name" {
  value = oci_core_instance.staging.display_name
}

output "public_ip" {
  value = oci_core_instance.staging.public_ip
}

output "private_ip" {
  value = oci_core_instance.staging.private_ip
}

output "availability_domain" {
  value = oci_core_instance.staging.availability_domain
}

output "region" {
  value = var.region
}

output "ssh_username" {
  value = "ubuntu"
}

output "ssh_command" {
  value = "ssh ubuntu@${oci_core_instance.staging.public_ip}"
}

output "vcn_id" {
  value = oci_core_vcn.staging.id
}

output "subnet_id" {
  value = oci_core_subnet.public.id
}

output "ubuntu_image_id" {
  value = local.ubuntu_image_id
}
