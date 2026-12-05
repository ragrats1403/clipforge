# Phase 3H.3C — offline Prisma migrator closure, 2026-11-14

## Result

Local Linux migration acceptance PASS. No cloud API, startup, deployment, IAM,
firewall, public ingress or infrastructure changes occurred. Full cloud E2E
remains NOT_ACCEPTED. S2D, native volume ownership and container-creation evidence
are unchanged; this is the existing milestone's migrator correction.

## Root cause and correction

The actual retained migrator contains only
`schema-engine-debian-openssl-1.1.x` (28,372,696 bytes), but its runtime is Debian
12 Bookworm, x86_64, OpenSSL 3.0.22. The compatible OpenSSL 3 engine is absent.
Prisma consequently attempts a runtime download, which the isolated network
cannot provide; the earlier official 403 is a recovery dependency failure, not
the underlying packaging defect. This is not a Prisma version mismatch or a
disabled-install-script policy: CLI/client/engines are all 7.10.0 and the pnpm
workspace explicitly permits Prisma install scripts. The retained build log
does not prove why the cached/deployed package selected 1.1; no stronger claim
about the original installer is made.

Recovered the exact compatible engine from the existing acceptance bundle:

- Source: `D:/CodexData/clipforge-native-acceptance-artifact-20261101/acceptance.tar.gz`.
- Full bundle SHA256 recomputed and matched its preserved manifest:
  `4c9fda246960c81dc63d64091eec2fa9bc84225d9a3653375294bf00154718f3`.
- Member: `app/node_modules/.pnpm/@prisma+engines@7.10.0/node_modules/@prisma/engines/schema-engine-debian-openssl-3.0.x`.
- Package: `@prisma/engines@7.10.0`; engines-version package
  `7.10.0-4.0edf323efd1d98336f3f0a68684b56f689b900d3` agrees with pnpm lock.
- Executed engine identity: `schema-engine-cli 0edf323efd1d98336f3f0a68684b56f689b900d3`.
- ELF64 AMD64, glibc interpreter, OpenSSL 3; 23,510,888 bytes; SHA256
  `29557c21d47da6f1695ec1a747cb6c607dade5e44e8b3e4fa687bd4dc226956d`.
- Provenance is the digest-bound retained dependency bundle and its package
  metadata, not a newly obtained official checksum or signature. No download,
  unverified replacement or Prisma version change was used.

Built `Dockerfile.migrate-repair` offline with `--pull=false --network=none`,
using the verified original release image. It preserves the original layer
prefix and adds the hash/version-checked engine at `/opt/clipforge/schema-engine`,
mode 0555, executed as UID1000. `PRISMA_SCHEMA_ENGINE_BINARY` points there.
The normal full-build recipe now requests the exact OpenSSL 3 target explicitly
and checks the same engine hash/commit. That full monorepo recipe was not rebuilt;
the immutable repair image below is the image actually built and tested.

Native continuation supports an explicit immutable-image engine contract bound
to the exact migrator config digest. It rejects foreign mounts, mixed artifact
bindings, unknown modes, target/version/hash/length mismatches and mutable image
references. Existing readonly-artifact support and ownership protections remain.

## Executed validation

- `python scripts/verify-prisma-migrator.py D:\CodexData\clipforge-prisma-migrator-20261114`:
  PASS. Actual repaired image ran `prisma migrate deploy` twice against one fresh
  disposable PostgreSQL17 instance. First run applied all24 migrations; second
  exited0 with no pending migrations. All24 DB checksums and finished/non-rolled
  back states matched the actual image SQL. Source parity passed after explicit
  CRLF/LF normalization; database checksums used actual image bytes.
- No host ports or existing volumes: PostgreSQL used a unique internal network
  and tmpfs PGDATA. Owned DB container/network removed; no running task resources
  remain. Existing databases/volumes were never attached or modified.
- `python tests/native/prisma_migrator_test.py`: 6 PASS.
- `python tests/native/private_gce_preflight_test.py`: 33 tests,32 PASS,
  one expected Windows capability skip. No S2D probe repeated.
- `pnpm exec vitest run tests/unit/private-gce-application-release.test.ts`:
  3 PASS.
- `python scripts/package-prisma-migrator.py D:\CodexData\clipforge-prisma-migrator-20261114`:
  exported all4 release images, verified39 content-addressed blobs, preserved
  the original3 application config IDs, and bound74 repair/native/migration
  source files. Existing `verifyApplicationRelease` independently reread and
  accepted the new lock/archive digest and byte count.

## Immutable release and preservation

- Migrator config digest (classic guest Docker identity):
  `sha256:45c6cf95ae1576cabbf00336779f288cd516e8a0bc1ff8fd6c1df7e14b804424`.
- Containerd index digest:
  `sha256:8b1aa5c131ea5047796eabfc1a0a6bc8b67404d554804d9df1c0a07984916f83`.
- Application archive: `D:/CodexData/clipforge-prisma-migrator-20261114/application-images.tar`,
  839,303,680 bytes; SHA256
  `fda7240c832a6db5a7fe0f7238b1dca920eb9db8bb58baae4843cb7ea79f085f`.
- Release-lock SHA256:
  `ec2eb19b3a2d79211b4bb7700fb5a52b31579d5f02562ed7b6c91ad7356379d2`.
- External evidence folder also contains engine-provenance.json,
  migration-test.json, bounded build/migration/test logs, repair-source.tar.gz,
  release.before.json and release.lock.json. Original archives/backups untouched.
- HEAD unchanged: `b81abe652c5a9ab1922bb93d4d6e41b13f987a88`; index SHA256 unchanged:
  `332b21107840fe46a1c7b1f48e288bf9722c4b78e65cf3e96c0725727c757f9b`.
  No commit, staging, reformat, merge or push. All pre-existing changes preserved.

## Next native action

The migrator dependency blocker is closed locally. No fresh GCE start is
authorized. After fresh bounded one-start authorization, verify billing and
independent STOP controls, bind a fresh native packet to this release and its
`migrationEngine` contract, re-admit retained ownership/cache evidence, import
the corrected migrator and recreate that container rather than reuse the old
image. Then complete12-service health and one upload-to-download playable-MP4
workflow. Native migration/startup and full video E2E remain unaccepted.

## Files created or modified by this task

- `infrastructure/Dockerfile.migrate`
- `infrastructure/Dockerfile.migrate-repair` (new)
- `infrastructure/releases/private-gce-e2e.lock.json`
- `scripts/verify-prisma-migrator.py` (new)
- `scripts/package-prisma-migrator.py` (new)
- `tests/native/private_gce_guest.py`
- `tests/native/prisma_migrator_test.py` (new)
- This report (new), `docs/PROJECT_STATE.md`, `docs/CODEX_HANDOFF.md`,
  `docs/CLOUD_E2E_ACCEPTANCE.md`.

External outputs are confined to the new evidence folder listed above. Local
Docker Desktop was initially stopped, started for these authorized local tests,
and is restored to stopped after task-resource cleanup.
