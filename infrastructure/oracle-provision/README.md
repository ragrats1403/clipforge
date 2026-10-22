# Oracle Always Free VM provisioning

This directory provisions only the Ubuntu ARM64 host and its simple public network. It does **not** deploy the clipping application, databases, MinIO, Ollama, or Caddy. Application deployment remains the separate workflow in `docs/ORACLE_ARM64_STAGING.md`.

## Fixed staging profile

- Compute: exactly one `VM.Standard.A1.Flex`, default 2 OCPUs and 12 GB RAM; validation rejects values above those limits.
- Boot: 50 GB, with no additional block volumes.
- Image: newest compatible Canonical Ubuntu 24.04 ARM64 image discovered by OCI; Ubuntu Minimal and x86 images are excluded.
- Network: VCN `10.20.0.0/16`, public subnet `10.20.1.0/24`, internet gateway, public IPv4.
- Public TCP ingress: 22, 80, and 443 only. PostgreSQL, Redis, MinIO, Ollama, application ports, and metrics have no OCI ingress rule.
- Cost policy: tenancy home region only, no alternative shape, no paid fallback, no managed database/load balancer/NAT/object storage/observability service.

Oracle documents that Always Free A1 capacity is equivalent to 2 OCPUs and 12 GB and must be created in the tenancy home region. Capacity is not guaranteed. If OCI returns `OUT_OF_HOST_CAPACITY`, this tooling stops. Retry later or deliberately try another availability domain with the same A1 configuration; never substitute a paid shape.

## Authentication and tenancy discovery

Run this in OCI Cloud Shell. Cloud Shell is already an authenticated OCI environment, so no long-lived API private key belongs in this repository. The provider deliberately leaves `auth` unset so OCI's supported Cloud Shell delegation environment (currently exposed as `instance_obo_user`) remains authoritative; forcing a local API-key or security-token profile would break shells that intentionally have no `~/.oci/config`. Refresh/restart the Cloud Shell session if its delegated session expires.

Inspect the active identity and regions first:

```bash
./discover.sh
```

The helper safely reports the current region, home region, tenancy OCID, session/user identity when available, and availability domains. It does not print credentials or token contents. `provision.sh` independently discovers the home region and refuses any different `TARGET_REGION`.

Use a dedicated existing compartment when permissions allow:

```bash
export COMPARTMENT_OCID='ocid1.compartment.oc1..replace-me'
```

If omitted, resources use the tenancy root compartment. This package deliberately does not manage IAM compartments: destroying a network stack must not own or remove a broader organizational boundary.

## Exact Cloud Shell workflow

From this repository, create an upload archive locally (Git Bash, WSL, or Cloud Shell):

```bash
cd infrastructure/oracle-provision
chmod +x *.sh
./bundle.sh
```

Upload `oracle-provision.tar.gz` to Cloud Shell, then:

```bash
tar -xzf oracle-provision.tar.gz
cd oracle-provision
chmod +x *.sh
./discover.sh
export COMPARTMENT_OCID='<your existing staging compartment OCID>' # optional
./provision.sh plan
terraform show tfplan
./provision.sh apply
./verify-instance.sh
```

To restrict SSH, place this non-secret setting in an ignored `terraform.tfvars` before planning:

```hcl
ssh_ingress_cidr = "203.0.113.10/32"
```

`provision.sh plan` initializes Terraform, formats/checks/validates the configuration, saves a plan, then inspects its JSON. It requires exactly one A1 instance and rejects unexpected managed resource types or values above 2 OCPU, 12 GB, or 50 GB. `apply` only accepts the saved plan and requires the phrase `APPLY ORACLE STAGING`; `--yes` is available for an already-reviewed automated invocation.

### Retrying after A1 capacity exhaustion

When an initial apply has already created the five network resources but OCI returned `OUT_OF_HOST_CAPACITY` for the VM, use:

```bash
./retry-a1.sh
```

The helper performs one retry only. It refreshes the existing state, creates a new saved plan, and refuses to continue unless the delta is exactly one staging compute instance added with zero changes and zero destroys. It also revalidates the fixed `VM.Standard.A1.Flex`, 2 OCPU, 12 GB, Ubuntu 24.04 ARM64, and maximum 50 GB boot profile before invoking the existing apply command. A repeated capacity failure leaves the Terraform configuration, state, and existing network intact and prints `A1 CAPACITY STILL UNAVAILABLE — SAFE TO RETRY LATER`. On success it runs `verify-instance.sh` automatically.

This command never loops, changes availability region or shape, destroys resources, or enables a paid/trial-credit fallback.

The SSH key defaults to `~/.ssh/oracle-ai-staging`. If absent, the helper creates an Ed25519 pair. OCI Cloud Shell environments running in FIPS mode reject Ed25519 generation, so the helper detects that mode and uses a dedicated RSA-4096 key instead. Only the public key enters Terraform. The private key is neither printed nor returned as an output.

After apply, outputs include instance OCID/name, public/private IP, availability domain, region, Ubuntu SSH username, VCN/subnet IDs, selected image OCID, and an example SSH command. Canonical OCI Ubuntu images use the `ubuntu` user.

## Verification and firewalls

`verify-instance.sh` waits for cloud-init and verifies Ubuntu 24.04, `aarch64`, two CPUs, approximately 12 GB RAM, disk layout, Docker Engine, Compose, and Docker boot enablement.

There are two independent inbound-control layers:

1. OCI security list: TCP 22/80/443 only.
2. Ubuntu UFW: deny incoming by default after allowing OpenSSH, 80, and 443.

Changing one does not change the other. Cloud-init intentionally bootstraps only host packages, `/opt/clip-app` directories, Docker's supported Ubuntu repository, Docker Compose, and UFW. It does not deploy the application.

## Destroy

```bash
./destroy.sh
```

Destruction requires typing `DESTROY ORACLE STAGING` twice, followed by Terraform's own confirmation. It removes the VM and Terraform-managed network; boot-volume data is lost. Normal deploy tooling never calls destroy and must never use `docker compose down -v`.

## State and repository safety

Terraform state, plans, variable files, `.terraform/`, generated archives, and dedicated private keys are ignored. The provider lock file is intentionally **not** ignored and should be committed after Cloud Shell initializes the provider, following Terraform convention. State may contain infrastructure identifiers and must still be treated as sensitive operational data. No OCI credentials, private SSH key, or application secret is an input or output of this package.
