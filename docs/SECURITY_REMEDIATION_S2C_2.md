# Security S2C-2: targeted non-Web dependency remediation

Date: 2026-10-30 (Asia/Shanghai). Approved base:
`73f5fd8c34e3dc1518eb1129b3f97ef85e76806b`.
**Local fixes only; public beta NOT READY.** No hosted CI or deployment claimed.

## Scope and preservation

Read S2B, S2C-1, the audit baseline and private-staging deployment/mail reports.
All 21 pre-existing dirty paths (previous 19 plus two local CI report updates)
were inventoried and SHA-256 checked. No concurrent package mutation was observed.
Ignored audit files were inventoried with a bounded walk excluding dependency and
runtime trees. An initial broad read-only enumeration was stopped after Windows
long-path warnings; no files were deleted. Evidence stays ignored under
`.deploy-test-security-s2c2/`. No reset/clean, cloud action, image operation,
push, inference or protected-data modification was performed.

## Critical XML finding

**GHSA-m7jm-9gc2-mpf2 / CVE-2026-25896**, critical: installed fast-xml-parser
**5.2.5**; affected v5 fixed from 5.3.5 (separate v4 fix 4.5.4). A DOCTYPE entity
name containing a dot becomes a regex wildcard and can shadow builtin entities.
Injection also requires an unsafe downstream sink. This is not itself an XXE
file-read advisory or proof of application code execution.
[Primary advisory](https://github.com/advisories/GHSA-m7jm-9gc2-mpf2).

`packages/storage/package.json` pins AWS S3 SDK 3.901.0, introducing
`@aws-sdk/xml-builder@3.901.0`. Its `dist-cjs/xml-parser.js:5-18` creates XMLParser,
retains entity processing, registers numeric newline/carriage-return overrides,
and validates before parsing. `packages/storage/src/index.ts:29-100` invokes S3
control operations such as CopyObject/ListObjects. The parser is present in API
and Worker production closures, not Web or the database-only migration image.

The relevant prerequisite is control of an object-store XML response, for example
through a compromised configured endpoint. Media object content is not directly
parsed as XML. Object keys influence normally escaped response text; no public
XML-upload route or unsafe HTML sink for parsed output was demonstrated.
Transitive status is not a mitigation, so the library was patched anyway.

A tiny synthetic fixture through the preserved old AWS parser returned
`ENTITY_SHADOWb>` where builtin entities should return `<b>`; the patched SDK
returned `<b>`. This confirms the parsing primitive without script execution,
network traffic, customer data or an end-to-end application exploit claim.

### Compatible fix and rejected candidate

An exact parent-scoped override selects **fast-xml-parser 5.5.7** only for
`@aws-sdk/xml-builder@3.901.0`. It fixes the critical and all matched high parser
issues without changing S3 clients, signing, endpoints or command contracts.
Candidate 5.7.0 was rejected: its entity replacer refuses AWS's existing
`addEntity("#xD", ...)` and breaks valid parsing. No vendor mutation or feature
suppression was used. Version 5.5.7 passes numeric/entity handling and actual SDK
ListObjects response decoding. The remaining XMLBuilder comment/CDATA advisory
requires the fast-xml-parser builder API; AWS uses its own XmlNode serializer.
The package advisory remains visible, not automatically waived or claimed fixed.

Attack-class checks cover malformed XML, rejection of external SYSTEM entities,
and prototype-name safety. A 10,001-character entity is rejected at the library's
10,000-character bound in a child with a 64 MiB V8 old-space cap and 3-second timeout (not a total RSS cap). This is a bounded
fixture, not a global production memory/depth cap or parser OS sandbox. Buffered
control responses, aggregate resource limits and larger parser isolation remain
separate risks. Historical prototype-pollution bugs are not mislabeled as this
critical issue.

## Other targeted corrections

| Dependency | Before | After | Scope |
|---|---|---|---|
| fast-xml-parser | 5.2.5 | 5.5.7 | Exact AWS-parent-only override |
| body-parser | 2.3.0 | 2.4.0 | Express-parent-only override; supported v2 API |
| zod | 4.1.11 | 4.6.6 | Existing shared/config/AI/video direct importers; same v4 API |
| nodemailer | 7.0.10 | 7.0.11 | Worker compatible patch for recursive address groups |

Nest enables `bodyParser:true, rawBody:true` in `apps/api/src/main.ts:11`, before
authentication. Compressed request decoding is actually exposed. New regressions
accept normal gzip JSON, reject trailing compressed garbage (400), confirm the
server accepts a later request, and retain decompressed size limits. Stripe
raw-body/signature checks remain in the maintained integration suite.

Zod rejects oversized constrained containers before element validation. Tests
record zero element visits and preserve normal valid results. Unconstrained
schemas still need application-specific limits. No schema, model/prompt, MFA,
queue durability, credit rule or application source behavior was rewritten.

Nodemailer handles a 10,000-group address within a 64 MiB/3-second child. Major
mailer upgrades were not adopted blindly. `workers/jobs/src/email-services.ts:12-13`
uses fixed SMTP configuration, scalar validated addresses and subject/text/html;
not untrusted raw/path attachments, OAuth, DKIM, custom headers, JSON transport,
nested recipient arrays or tenant-selected transports. Existing ASCII .invalid
sink restrictions and TLS policy remain. Malicious SMTP-server/other address
parser advisories remain unresolved and require a scoped major-upgrade review.

Registry metadata, licenses and engines were checked: XML/Zod MIT, Nodemailer
MIT-0, body-parser MIT; new XML builder/path matcher/xml-naming dependencies MIT
and compatible with Node 24; nested qs BSD-3-Clause. Lock delta is eight added
versions and four removed versions. body-parser's nested qs is now 6.17.0;
Express's separate qs 6.16.0 remains, so its stringify issue is not claimed fixed.

## Complete baseline advisory ledger

The baseline has **61 unique GHSA records**, not 61 demonstrated exploits or
61 dependency paths. Nine are fixed locally; **52 remain: 0 critical, 18 high,
30 moderate, 4 low**. No new GHSA ID was introduced. Each record can match multiple
paths. The baseline ledger totals 413 advisory/path matches, not 413 unique vulnerabilities. Official GitHub advisory metadata and all original paths are retained in
ignored audit/triage JSON. Optional tooling can remain in production package
closures without running its vulnerable feature per request. Feature absence
is not deletion, a blanket exemption or approved risk acceptance.

### Expanded path/image/call-site references

- **XML**: `packages__storage>@aws-sdk/client-s3>@aws-sdk/xml-builder>fast-xml-parser`. **API/Worker runtime**. Upstream XML response control is required. AWS uses its own XmlNode builder, not fast-xml-parser XMLBuilder.
- **ZOD**: `packages__config>zod`. **API/Worker runtime and startup**. Shared/config/AI/video JSON validation includes constrained arrays; unconstrained schemas need separate limits.
- **BODY**: `apps__api>@nestjs/platform-express>express>body-parser`. **API runtime before auth**. Nest main.ts:11 enables bodyParser/rawBody; default JSON decompression is enabled before routing.
- **MAIL**: `workers__jobs>nodemailer`. **Worker runtime**. email-services.ts:12-13 uses one configured SMTP transport; validated scalar addresses, subject/text/html only.
- **NEST**: `apps__api>@nestjs/core`. **API runtime**. No @Sse endpoint found; UI uses ordinary HTTP polling, not SSE id/type fields.
- **FILE**: `apps__api>@nestjs/common>file-type`. **API dependency; dormant validator**. No ParseFilePipe/FileTypeValidator found. Untrusted media uses FFprobe, not file-type.
- **MULTIPART**: `apps__api>@nestjs/platform-express>multer`. **API dependency; dormant middleware**. No FileInterceptor/FilesInterceptor/Multer route found; media uploads use signed S3 URLs.
- **ROUTE**: `apps__api>@nestjs/core>path-to-regexp`. **API runtime**. Repository-owned route decorators; no user route registration or inspected problematic wildcard/optional pattern.
- **YAML**: `apps__api>@nestjs/swagger>js-yaml`. **API Swagger dependency**. No YAML-ingestion endpoint or request-data yaml.load found; schema metadata and offline lockfiles are trusted.
- **LODASH**: `apps__api>@nestjs/swagger>lodash`. **API Swagger dependency**. Schema/property paths are server-owned; no exposed template imports or user-selected unset/omit paths.
- **UUID**: `workers__jobs>bullmq>uuid`. **Worker BullMQ runtime**. BullMQ/application use v4; no affected v3/v5/v6 caller-buffer invocation found.
- **MERGE**: `packages__database>@prisma/client>prisma>@prisma/config>deepmerge-ts`. **Optional Prisma tooling in API/Worker/Migrate closure**. Trusted config merge; no public object-merge endpoint. Plain JSON cannot create cyclic JS graphs.
- **MYSQL**: `packages__database>@prisma/client>prisma>mysql2`. **Optional Prisma tooling in API/Worker/Migrate closure**. Application uses PostgreSQL/adapter-pg; no MySQL connection or user-selected datasource.
- **URI**: `packages__database>@prisma/client>prisma>@prisma/dev>@prisma/streams-local>ajv>fast-uri`. **Optional Prisma dev/AJV tooling in API/Worker/Migrate closure**. Prisma dev server is not run. URL-import policy uses WHATWG URL/DNS/peer checks, not fast-uri.
- **QS**: `apps__api>@nestjs/platform-express>express>qs`. **API Express runtime**. Query parsing is active; inspected routes do not call vulnerable qs.stringify on user-owned objects.

Each row below references the expanded dependency path and runtime evidence above. All alternate paths remain in the local JSON ledger. No affected package is in the unchanged Web closure.

| GHSA / CVE; affected feature | Package before -> after; severity | Minimum patched | Path/exposure reference | Exploit prerequisite | Disposition |
|---|---|---|---|---|---|
| [GHSA-mh29-5h37-fv8m](https://github.com/advisories/GHSA-mh29-5h37-fv8m) / CVE-2025-64718; js-yaml has prototype pollution in merge (<<) | js-yaml 4.1.0 -> 4.1.0; **moderate** | `>=4.1.1` | YAML | Untrusted YAML merges, aliases, !!omap or prototype constructs | Current feature/pattern absent; package match remains |
| [GHSA-37qj-frw5-hhjh](https://github.com/advisories/GHSA-37qj-frw5-hhjh) / CVE-2026-25128; fast-xml-parser has RangeError DoS Numeric Entities Bug | fast-xml-parser 5.2.5 -> 5.5.7; **high** | `>=5.3.4` | XML | Malicious numeric entities in upstream XML | FIXED LOCALLY |
| [GHSA-m7jm-9gc2-mpf2](https://github.com/advisories/GHSA-m7jm-9gc2-mpf2) / CVE-2026-25896; fast-xml-parser has an entity encoding bypass via regex injection in DOCTYPE entity | fast-xml-parser 5.2.5 -> 5.5.7; **critical** | `>=5.3.5` | XML | DOCTYPE name metacharacters plus an unsafe downstream output sink | FIXED LOCALLY |
| [GHSA-jmr7-xgp7-cmfj](https://github.com/advisories/GHSA-jmr7-xgp7-cmfj) / CVE-2026-26278; fast-xml-parser affected by DoS through entity expansion in DOCTYPE (no expansion limit) | fast-xml-parser 5.2.5 -> 5.5.7; **high** | `>=5.3.6` | XML | Malicious DOCTYPE entity expansion in upstream XML | FIXED LOCALLY |
| [GHSA-xf7r-hgr6-v32p](https://github.com/advisories/GHSA-xf7r-hgr6-v32p) / CVE-2026-3304; Multer vulnerable to Denial of Service via incomplete cleanup | multer 2.0.2 -> 2.0.2; **high** | `>=2.1.0` | MULTIPART | Crafted multipart fields/aborts or asynchronous fileFilter through a registered Multer handler | Current feature/pattern absent; package match remains |
| [GHSA-v52c-386h-88mc](https://github.com/advisories/GHSA-v52c-386h-88mc) / CVE-2026-2359; Multer vulnerable to Denial of Service via resource exhaustion | multer 2.0.2 -> 2.0.2; **high** | `>=2.1.0` | MULTIPART | Crafted multipart fields/aborts or asynchronous fileFilter through a registered Multer handler | Current feature/pattern absent; package match remains |
| [GHSA-5528-5vmv-3xc2](https://github.com/advisories/GHSA-5528-5vmv-3xc2) / CVE-2026-3520; Multer Vulnerable to Denial of Service via Uncontrolled Recursion | multer 2.0.2 -> 2.0.2; **high** | `>=2.1.1` | MULTIPART | Crafted multipart fields/aborts or asynchronous fileFilter through a registered Multer handler | Current feature/pattern absent; package match remains |
| [GHSA-fj3w-jwp8-x2g3](https://github.com/advisories/GHSA-fj3w-jwp8-x2g3) / CVE-2026-27942; fast-xml-parser has stack overflow in XMLBuilder with preserveOrder | fast-xml-parser 5.2.5 -> 5.5.7; **low** | `>=5.3.8` | XML | Untrusted objects passed to fast-xml-parser XMLBuilder (not AWS XmlNode) | FIXED LOCALLY |
| [GHSA-5v7r-6r5c-r473](https://github.com/advisories/GHSA-5v7r-6r5c-r473) / CVE-2026-31808; file-type affected by infinite loop in ASF parser on malformed input with | file-type 21.0.0 -> 21.0.0; **moderate** | `>=21.3.1` | FILE | Untrusted ASF or compressed ZIP bytes reach type detection | Current feature/pattern absent; package match remains |
| [GHSA-j47w-4g3g-c36v](https://github.com/advisories/GHSA-j47w-4g3g-c36v) / CVE-2026-32630; file-type: ZIP Decompression Bomb DoS via [Content_Types].xml entry | file-type 21.0.0 -> 21.0.0; **moderate** | `>=21.3.2` | FILE | Untrusted ASF or compressed ZIP bytes reach type detection | Current feature/pattern absent; package match remains |
| [GHSA-8gc5-j5rx-235r](https://github.com/advisories/GHSA-8gc5-j5rx-235r) / CVE-2026-33036; fast-xml-parser affected by numeric entity expansion bypassing all entity expansion limits (incomplete | fast-xml-parser 5.2.5 -> 5.5.7; **high** | `>=5.5.6` | XML | Malicious numeric entities in upstream XML | FIXED LOCALLY |
| [GHSA-c7w3-x93f-qmm8](https://github.com/advisories/GHSA-c7w3-x93f-qmm8) / No CVE listed; Nodemailer has SMTP command injection due to unsanitized `envelope.size` parameter | nodemailer 7.0.10 -> 7.0.11; **low** | `>=8.0.4` | MAIL | Untrusted SMTP envelope.size | Required feature/input absent; major upgrade deferred |
| [GHSA-j3q9-mxjg-w52f](https://github.com/advisories/GHSA-j3q9-mxjg-w52f) / CVE-2026-4926; path-to-regexp vulnerable to Denial of Service via sequential optional groups | path-to-regexp 8.2.0 -> 8.2.0; **high** | `>=8.4.0` | ROUTE | Attacker controls route compilation or URL matching an affected wildcard pattern | Current feature/pattern absent; package match remains |
| [GHSA-27v5-c462-wpq7](https://github.com/advisories/GHSA-27v5-c462-wpq7) / CVE-2026-4923; path-to-regexp vulnerable to Regular Expression Denial of Service via multiple wildcards | path-to-regexp 8.2.0 -> 8.2.0; **moderate** | `>=8.4.0` | ROUTE | Attacker controls route compilation or URL matching an affected wildcard pattern | Current feature/pattern absent; package match remains |
| [GHSA-r5fr-rjxr-66jc](https://github.com/advisories/GHSA-r5fr-rjxr-66jc) / CVE-2026-4800; lodash vulnerable to Code Injection via `_.template` imports key names | lodash 4.17.21 -> 4.17.21; **high** | `>=4.17.24` | LODASH | Untrusted template imports or property paths reach the affected operation | Current feature/pattern absent; package match remains |
| [GHSA-f23m-r3pf-42rh](https://github.com/advisories/GHSA-f23m-r3pf-42rh) / CVE-2026-2950; lodash vulnerable to Prototype Pollution via array path bypass in `_.unset` and | lodash 4.17.21 -> 4.17.21; **moderate** | `>=4.17.24` | LODASH | Untrusted template imports or property paths reach the affected operation | Current feature/pattern absent; package match remains |
| [GHSA-vvjj-xcjg-gr5g](https://github.com/advisories/GHSA-vvjj-xcjg-gr5g) / No CVE listed; Nodemailer Vulnerable to SMTP Command Injection via CRLF in Transport name Option | nodemailer 7.0.10 -> 7.0.11; **moderate** | `>=8.0.5` | MAIL | Untrusted EHLO/HELO name | Required feature/input absent; major upgrade deferred |
| [GHSA-jp2q-39xq-3w4g](https://github.com/advisories/GHSA-jp2q-39xq-3w4g) / CVE-2026-33349; Entity Expansion Limits Bypassed When Set to Zero Due to JavaScript Falsy | fast-xml-parser 5.2.5 -> 5.5.7; **moderate** | `>=5.5.7` | XML | Caller sets entity limits to zero and parses hostile XML | FIXED LOCALLY |
| [GHSA-36xv-jgw5-4q75](https://github.com/advisories/GHSA-36xv-jgw5-4q75) / CVE-2026-35515; @nestjs/core Improperly Neutralizes Special Elements in Output Used by a Downstream Component | @nestjs/core 11.1.6 -> 11.1.6; **moderate** | `>=11.1.18` | NEST | CR/LF in attacker-influenced Nest SSE id/type | Current feature/pattern absent; package match remains |
| [GHSA-gh4j-gqv2-49f6](https://github.com/advisories/GHSA-gh4j-gqv2-49f6) / CVE-2026-41650; fast-xml-parser XMLBuilder: XML Comment and CDATA Injection via Unescaped Delimiters | fast-xml-parser 5.2.5 -> 5.5.7; **moderate** | `>=5.7.0` | XML | Untrusted objects passed to fast-xml-parser XMLBuilder (not AWS XmlNode) | Current feature/pattern absent; package match remains |
| [GHSA-w5hq-g745-h8pq](https://github.com/advisories/GHSA-w5hq-g745-h8pq) / CVE-2026-41907; uuid: Missing buffer bounds check in v3/v5/v6 when buf is provided | uuid 9.0.1 -> 9.0.1; **moderate** | `>=11.1.1` | UUID | Undersized caller buffer for uuid v3/v5/v6 | Current feature/pattern absent; package match remains |
| [GHSA-xxjr-mmjv-4gpg](https://github.com/advisories/GHSA-xxjr-mmjv-4gpg) / CVE-2025-13465; Lodash has Prototype Pollution Vulnerability in `_.unset` and `_.omit` functions | lodash 4.17.21 -> 4.17.21; **moderate** | `>=4.17.23` | LODASH | Untrusted template imports or property paths reach the affected operation | Current feature/pattern absent; package match remains |
| [GHSA-268h-hp4c-crq3](https://github.com/advisories/GHSA-268h-hp4c-crq3) / No CVE listed; Nodemailer: CRLF injection in Nodemailer List-* header comments allows arbitrary message header | nodemailer 7.0.10 -> 7.0.11; **moderate** | `>=8.0.9` | MAIL | Untrusted List-* header comments | Required feature/input absent; major upgrade deferred |
| [GHSA-wqvq-jvpq-h66f](https://github.com/advisories/GHSA-wqvq-jvpq-h66f) / No CVE listed; Nodemailer jsonTransport bypasses disableFileAccess and disableUrlAccess during message normalization | nodemailer 7.0.10 -> 7.0.11; **moderate** | `>=8.0.9` | MAIL | JSON transport with untrusted content/path options | Required feature/input absent; major upgrade deferred |
| [GHSA-72gw-mp4g-v24j](https://github.com/advisories/GHSA-72gw-mp4g-v24j) / CVE-2026-5079; Multer vulnerable to Denial of Service via deeply nested field names | multer 2.0.2 -> 2.0.2; **high** | `>=2.2.0` | MULTIPART | Crafted multipart fields/aborts or asynchronous fileFilter through a registered Multer handler | Current feature/pattern absent; package match remains |
| [GHSA-3p4h-7m6x-2hcm](https://github.com/advisories/GHSA-3p4h-7m6x-2hcm) / CVE-2026-5038; Multer vulnerable to Denial of Service via incomplete cleanup of aborted uploads | multer 2.0.2 -> 2.0.2; **moderate** | `>=2.2.0` | MULTIPART | Crafted multipart fields/aborts or asynchronous fileFilter through a registered Multer handler | Current feature/pattern absent; package match remains |
| [GHSA-h67p-54hq-rp68](https://github.com/advisories/GHSA-h67p-54hq-rp68) / CVE-2026-53550; JS-YAML: Quadratic-complexity DoS in merge key handling via repeated aliases | js-yaml 4.1.0 -> 4.1.0; **moderate** | `>=4.1.2` | YAML | Untrusted YAML merges, aliases, !!omap or prototype constructs | Current feature/pattern absent; package match remains |
| [GHSA-rcmh-qjqh-p98v](https://github.com/advisories/GHSA-rcmh-qjqh-p98v) / CVE-2025-14874; Nodemailer’s addressparser is vulnerable to DoS caused by recursive calls | nodemailer 7.0.10 -> 7.0.11; **high** | `>=7.0.11` | MAIL | Long or deeply nested untrusted RFC address text | FIXED LOCALLY |
| [GHSA-52cp-r559-cp3m](https://github.com/advisories/GHSA-52cp-r559-cp3m) / CVE-2026-59869; js-yaml: YAML merge-key chains can force quadratic CPU consumption | js-yaml 4.1.0 -> 4.1.0; **high** | `>=4.3.0` | YAML | Untrusted YAML merges, aliases, !!omap or prototype constructs | Current feature/pattern absent; package match remains |
| [GHSA-5p4m-2wfm-xmqj](https://github.com/advisories/GHSA-5p4m-2wfm-xmqj) / No CVE listed; JS-YAML: Quadratic CPU consumption in !!omap resolution (3.x and 4.x) — CVE-2026-59870 | js-yaml 4.1.0 -> 4.1.0; **high** | `>=4.3.1` | YAML | Untrusted YAML merges, aliases, !!omap or prototype constructs | Current feature/pattern absent; package match remains |
| [GHSA-ggr8-5vv4-36mx](https://github.com/advisories/GHSA-ggr8-5vv4-36mx) / CVE-2026-40345; DeepmergeTS has stack exhaustion when merging recursive object graphs | deepmerge-ts 7.1.5 -> 7.1.5; **high** | `>=8.0.0` | MERGE | Two cyclic JS graphs merged at the same property path | Tooling feature not used; deferred, not risk-accepted |
| [GHSA-3f6p-5ww8-9rcr](https://github.com/advisories/GHSA-3f6p-5ww8-9rcr) / No CVE listed; MySQL2: Auth Plugin Downgrade to mysql_clear_password Leaks Plaintext Credentials | mysql2 3.15.3 -> 3.15.3; **high** | `>=3.22.0` | MYSQL | Malicious MySQL authentication/compression peer | Tooling feature not used; deferred, not risk-accepted |
| [GHSA-p6gq-j5cr-w38f](https://github.com/advisories/GHSA-p6gq-j5cr-w38f) / CVE-2026-82659; Nodemailer: Message-level raw option bypasses disableFileAccess/disableUrlAccess, enabling arbitrary file read and full-response | nodemailer 7.0.10 -> 7.0.11; **high** | `>=9.0.1` | MAIL | Untrusted raw file/URL message options | Required feature/input absent; major upgrade deferred |
| [GHSA-rgwj-5xj2-c3m3](https://github.com/advisories/GHSA-rgwj-5xj2-c3m3) / No CVE listed; MySQL2: Unbounded zlib inflate in compressed MySQL protocol handler allows decompression-bomb DoS | mysql2 3.15.3 -> 3.15.3; **moderate** | `>=3.23.1` | MYSQL | Malicious MySQL authentication/compression peer | Tooling feature not used; deferred, not risk-accepted |
| [GHSA-2883-xcg3-v3hh](https://github.com/advisories/GHSA-2883-xcg3-v3hh) / CVE-2026-84375; js-yaml: maxTotalMergeKeys does not limit CPU use for empty merge sources | js-yaml 4.1.0 -> 4.1.0; **high** | `>=4.3.2` | YAML | Untrusted YAML merges, aliases, !!omap or prototype constructs | Current feature/pattern absent; package match remains |
| [GHSA-8m3c-c648-2xjj](https://github.com/advisories/GHSA-8m3c-c648-2xjj) / No CVE listed; Nodemailer: resolveContent() on a MailMessage bypasses disableFileAccess/disableUrlAccess when called with the legacy | nodemailer 7.0.10 -> 7.0.11; **moderate** | `>=9.1.1` | MAIL | Legacy resolveContent on untrusted file/URL content | Required feature/input absent; major upgrade deferred |
| [GHSA-wmmp-3585-3rmp](https://github.com/advisories/GHSA-wmmp-3585-3rmp) / No CVE listed; Nodemailer: IDN/Punycode domain allow-list bypass leads to email delivery to an attacker-controlled | nodemailer 7.0.10 -> 7.0.11; **moderate** | `>=9.1.0` | MAIL | Domain allow-list comparing noncanonical IDN/Punycode | Required feature/input absent; major upgrade deferred |
| [GHSA-2x7j-588g-ccc2](https://github.com/advisories/GHSA-2x7j-588g-ccc2) / No CVE listed; Nodemailer: Quadratic (O(n²)) time complexity in addressparser allows remote denial of service | nodemailer 7.0.10 -> 7.0.11; **high** | `>=9.1.0` | MAIL | Long or deeply nested untrusted RFC address text | POTENTIAL; major upgrade deferred |
| [GHSA-cc9r-2j5m-2m83](https://github.com/advisories/GHSA-cc9r-2j5m-2m83) / No CVE listed; Nodemailer: Recipient-domain validation bypass via RFC 5322 comment mis-parsing leads to email | nodemailer 7.0.10 -> 7.0.11; **moderate** | `>=9.1.0` | MAIL | RFC comments/quoted delimiters accepted by address/domain policy but interpreted differently by mailer | POTENTIAL; major upgrade deferred |
| [GHSA-wc9g-mqfw-jrwm](https://github.com/advisories/GHSA-wc9g-mqfw-jrwm) / CVE-2026-77078; multer vulnerable to Denial of Service via crafted multipart field names | multer 2.0.2 -> 2.0.2; **high** | `>=2.3.0` | MULTIPART | Crafted multipart fields/aborts or asynchronous fileFilter through a registered Multer handler | Current feature/pattern absent; package match remains |
| [GHSA-qvfw-j98x-7q72](https://github.com/advisories/GHSA-qvfw-j98x-7q72) / CVE-2026-77063; multer vulnerable to file size limit bypass via async fileFilter race condition | multer 2.0.2 -> 2.0.2; **low** | `>=2.3.0` | MULTIPART | Crafted multipart fields/aborts or asynchronous fileFilter through a registered Multer handler | Current feature/pattern absent; package match remains |
| [GHSA-535w-7cp7-47q4](https://github.com/advisories/GHSA-535w-7cp7-47q4) / CVE-2026-82333; multer vulnerable to Denial of Service via oversized array index in field | multer 2.0.2 -> 2.0.2; **high** | `>=2.3.0` | MULTIPART | Crafted multipart fields/aborts or asynchronous fileFilter through a registered Multer handler | Current feature/pattern absent; package match remains |
| [GHSA-6vj9-mwq6-2f5v](https://github.com/advisories/GHSA-6vj9-mwq6-2f5v) / No CVE listed; Nodemailer: Process-global DNS cache reuses TLS `servername` across transports, enabling cross-tenant SMTP | nodemailer 7.0.10 -> 7.0.11; **moderate** | `>=10.0.2` | MAIL | Multiple tenant SMTP transports sharing TLS/DNS state | Required feature/input absent; major upgrade deferred |
| [GHSA-8vvx-rff5-p5rq](https://github.com/advisories/GHSA-8vvx-rff5-p5rq) / No CVE listed; Nodemailer: Nested structured recipient arrays bypass the parser depth limit and cause | nodemailer 7.0.10 -> 7.0.11; **moderate** | `>=10.0.2` | MAIL | Nested recipient arrays | Required feature/input absent; major upgrade deferred |
| [GHSA-v53p-9fqp-m79j](https://github.com/advisories/GHSA-v53p-9fqp-m79j) / No CVE listed; Nodemailer: Quadratic backtracking in the addressparser free-text fallback allows remote denial of | nodemailer 7.0.10 -> 7.0.11; **high** | `>=10.0.6` | MAIL | Long or deeply nested untrusted RFC address text | POTENTIAL; major upgrade deferred |
| [GHSA-r7g4-qg5f-qqm2](https://github.com/advisories/GHSA-r7g4-qg5f-qqm2) / CVE-2026-82662; Nodemailer: Improper TLS Certificate Validation in OAuth2 Token Fetch Enables Credential Interception | nodemailer 7.0.10 -> 7.0.11; **high** | `>=8.0.8` | MAIL | OAuth2 token fetch with certificate-validation flaw | Required feature/input absent; major upgrade deferred |
| [GHSA-39m8-27wv-hr27](https://github.com/advisories/GHSA-39m8-27wv-hr27) / CVE-2026-110871; Nodemailer: Quadratic (O(n^2)) DKIM header unfolding lets a large folded header cause | nodemailer 7.0.10 -> 7.0.11; **moderate** | `>=10.0.10` | MAIL | DKIM signing of large untrusted folded headers | Required feature/input absent; major upgrade deferred |
| [GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5) / CVE-2023-54404; Zod can exhaust memory while validating oversized constrained collections | zod 4.1.11 -> 4.6.6; **high** | `>=4.6.6` | ZOD | Oversized invalid collection reaches element validation | FIXED LOCALLY |
| [GHSA-27r3-jxmh-p828](https://github.com/advisories/GHSA-27r3-jxmh-p828) / CVE-2026-111181; body-parser vulnerable to Denial of Service via trailing bytes after a compressed | body-parser 2.3.0 -> 2.4.0; **high** | `>=2.4.0` | BODY | Unauthenticated compressed request followed by invalid trailing bytes | FIXED LOCALLY |
| [GHSA-q7qp-rjg7-q26m](https://github.com/advisories/GHSA-q7qp-rjg7-q26m) / CVE-2026-113872; multer vulnerable to Denial of Service via a pending asynchronous fileFilter after | multer 2.0.2 -> 2.0.2; **high** | `>=2.5.0` | MULTIPART | Crafted multipart fields/aborts or asynchronous fileFilter through a registered Multer handler | Current feature/pattern absent; package match remains |
| [GHSA-8c8m-p3m8-cjg8](https://github.com/advisories/GHSA-8c8m-p3m8-cjg8) / No CVE listed; Nodemailer: A nested comment ends early in addressparser, releasing the rest of | nodemailer 7.0.10 -> 7.0.11; **moderate** | `>=10.1.4` | MAIL | RFC comments/quoted delimiters accepted by address/domain policy but interpreted differently by mailer | POTENTIAL; major upgrade deferred |
| [GHSA-m943-m63m-w62w](https://github.com/advisories/GHSA-m943-m63m-w62w) / No CVE listed; Nodemailer: A ";" inside a quoted string or comment ends an address | nodemailer 7.0.10 -> 7.0.11; **moderate** | `>=10.1.4` | MAIL | RFC comments/quoted delimiters accepted by address/domain policy but interpreted differently by mailer | POTENTIAL; major upgrade deferred |
| [GHSA-85x2-q946-cp5h](https://github.com/advisories/GHSA-85x2-q946-cp5h) / No CVE listed; Nodemailer: A ">" inside a quoted local part ends an angle-addr early | nodemailer 7.0.10 -> 7.0.11; **moderate** | `>=10.1.4` | MAIL | Long or deeply nested untrusted RFC address text | POTENTIAL; major upgrade deferred |
| [GHSA-w74x-v6f9-j3xg](https://github.com/advisories/GHSA-w74x-v6f9-j3xg) / CVE-2026-110306; fast-uri vulnerable to URI scheme spoofing via percent-encoded scheme decoding | fast-uri 3.1.8 -> 3.1.8; **moderate** | `>=3.1.9` | URI | Security decision uses affected URI canonicalization through Prisma dev/AJV | Tooling feature not used; deferred, not risk-accepted |
| [GHSA-xhq7-xmqj-769h](https://github.com/advisories/GHSA-xhq7-xmqj-769h) / CVE-2026-110095; fast-uri vulnerable to improper path equivalence in relative reference normalization | fast-uri 3.1.8 -> 3.1.8; **low** | `>=3.1.9` | URI | Security decision uses affected URI canonicalization through Prisma dev/AJV | Tooling feature not used; deferred, not risk-accepted |
| [GHSA-wjr9-j795-jxcr](https://github.com/advisories/GHSA-wjr9-j795-jxcr) / CVE-2026-110180; fast-uri vulnerable to host confusion via unchecked WHATWG host canonicalization | fast-uri 3.1.8 -> 3.1.8; **moderate** | `>=3.1.9` | URI | Security decision uses affected URI canonicalization through Prisma dev/AJV | Tooling feature not used; deferred, not risk-accepted |
| [GHSA-333x-w4r6-6crp](https://github.com/advisories/GHSA-333x-w4r6-6crp) / CVE-2026-110725; fast-uri vulnerable to scheme injection via an unescaped first-segment colon in suffix | fast-uri 3.1.8 -> 3.1.8; **low** | `>=3.1.9` | URI | Security decision uses affected URI canonicalization through Prisma dev/AJV | Tooling feature not used; deferred, not risk-accepted |
| [GHSA-4ffr-jq9g-5ffx](https://github.com/advisories/GHSA-4ffr-jq9g-5ffx) / No CVE listed; Nodemailer: Quadratic backtracking in SMTP AUTH mechanism detection regexes allows pre-auth remote | nodemailer 7.0.10 -> 7.0.11; **moderate** | `>=10.0.13` | MAIL | Malicious configured SMTP AUTH capability text | POTENTIAL; major upgrade deferred |
| [GHSA-g73g-hqqh-jr95](https://github.com/advisories/GHSA-g73g-hqqh-jr95) / No CVE listed; Nodemailer: RFC 5322 comment inside an angle-bracket address is never stripped | nodemailer 7.0.10 -> 7.0.11; **moderate** | `>=10.0.13` | MAIL | RFC comments/quoted delimiters accepted by address/domain policy but interpreted differently by mailer | POTENTIAL; major upgrade deferred |
| [GHSA-4g23-2xm8-66gc](https://github.com/advisories/GHSA-4g23-2xm8-66gc) / No CVE listed; Nodemailer: Quadratic (O(n^2)) SMTP client reply parsing lets a malicious server or | nodemailer 7.0.10 -> 7.0.11; **moderate** | `>=10.0.10` | MAIL | Malicious long configured-server SMTP replies | POTENTIAL; major upgrade deferred |
| [GHSA-6pq8-jhm2-2vcw](https://github.com/advisories/GHSA-6pq8-jhm2-2vcw) / CVE-2026-110816; qs : qs.stringify with arrayFormat 'comma' throws an uncaught TypeError on array | qs 6.16.0 -> 6.16.0; **moderate** | `>=6.16.1` | QS | qs.stringify array with a non-callable own toString | Current feature/pattern absent; package match remains |

### Address-parser reachability qualification

`apps/api/src/auth.service.ts:14` bounds account email strings to 254 characters
but its regex does not exclude all RFC comment/quoted-delimiter forms. Therefore
remaining address-interpretation advisories are **potentially reachable**, not
classified as absent merely because recipients are strings. No account-takeover
or cross-account disclosure was demonstrated; normal signup does not create
domain-based privileges. Private-staging sink addresses independently use a strict
ASCII .invalid regex. Major-mailer patching and tighter canonical mailbox grammar
need separate compatibility review; no authentication input contract was changed.

## Local verification results

| Check | Executed result |
|---|---|
| New targeted security regressions | **12 passed**, two files, final targeted run 3.08s |
| Final maintained unit suite | **703 passed, 0 failed, 0 skipped**, 54 files, 70.94s |
| Full isolated integration suite | **198 passed, 0 failed, 10 intentional provider skips**, 32 passed + 4 wholly skipped files, 468.06s |
| Workspace TypeScript and targeted new-test TypeScript | PASS / PASS |
| ESLint | PASS, zero warnings |
| Prisma validation | PASS; unchanged schema |
| Production application/shared-package builds | PASS: Next Web, API, Worker and shared packages |
| Frozen offline install / lockfile consistency | PASS |
| Final production audit | 52 records: **0 critical / 18 high / 30 moderate / 4 low**; expected nonzero audit exit retained |
| Unexpected skips / unhandled promise rejections | 0 / 0 in successful final suites |

Intentional provider skips remain semantic 2, transcription 2, real reframe 4,
final selection 1 and optional reframe case 1. No external inference or billing.
Unit count increases from approved baseline 691 to 703; integration counts remain
198 passed / 10 intentional skips. Concurrency, login/MFA, key rotation, billing
reconciliation/credits, URL import, upload integrity, actual media processing and
private-mail policies remain in the full maintained suites. The account-email
integration performed a genuine notification delivery through SmtpEmailProvider
to local Mailpit and verified the persisted SENT outcome. Fake-provider retry and
duplicate-delivery tests remain distinct from that actual SMTP evidence.

Intermediate results are preserved, not hidden: initial 11 new tests passed and
an initial full 702-test unit run passed. An added prototype test then produced
702 passes / 1 failure because it incorrectly expected returned XML rather than
the library's explicit reserved-name security rejection. It now asserts the exact
security rejection and unchanged global prototype; final targeted 12 and full
703 passed. This was a test expectation correction, not a weakened production
policy or dependency defect. The failed log remains `unit-final.log`; final
success is `unit-final-passed.log`. An initial standalone test TypeScript check
also exposed a root CJS SDK declaration-resolution issue; the fixture now loads
the real SDK through its runtime introducer with a narrow test-call type. Both
workspace and targeted type checks pass; no application typing was suppressed.

Representative commands, using existing pnpm 11.19.0 / Node 24.10.0:

```powershell
pnpm install --lockfile-only --ignore-scripts
pnpm install --frozen-lockfile --ignore-scripts
pnpm exec vitest run tests/unit/xml-dependency-security.test.ts tests/unit/nonweb-dependency-security.test.ts
pnpm test
pnpm typecheck
pnpm lint
pnpm exec tsc --noEmit --module nodenext --target es2022 --skipLibCheck --types node tests/unit/xml-dependency-security.test.ts tests/unit/nonweb-dependency-security.test.ts
docker compose -p clip-security-s2c2 -f infrastructure/compose.ci.yml up -d --wait
pnpm test:integration
pnpm db:validate
pnpm build
pnpm install --frozen-lockfile --ignore-scripts --offline
pnpm audit --prod --json
docker compose -p clip-security-s2c2 -f infrastructure/compose.ci.yml down --volumes --remove-orphans
```

Production builds were sequential after integration, not competing with it.
Prisma validation used a disposable fixture URL. The existing integration harness
created fresh allowlisted clip_integration_* databases, initialized only these
with existing migrations, then dropped only its owned fixtures. No application
migration file, schema or canonical/staging database was changed. Four owned
Compose services/network were removed; existing development/staging services and
volumes remained untouched. No broad Docker prune or process cleanup occurred.

## Dependency closure, release impact and readiness

The before/after graph comparison proves **all 64 entries of the Web build/dev
closure** and **161 database/migration closure entries** unchanged. Web source,
Next 16.4.1, React pair, PostCSS/Sharp and browser configuration are unchanged.
The previous 33/33 local browser result remains historical evidence, not a new
S2C-2 browser run. No Web-input change required another complete media gate;
updated backend behavior was exercised by full auth/media/notification integration.
Future deployment/browser acceptance remains separate.

| Image | S2C-2 impact | Consolidated security release |
|---|---|---|
| clip-api | Rebuild: AWS parser, body-parser, shared Zod | Include S1/S2A/S2B/S2C-1/S2C-2 source corrections |
| clip-worker | Rebuild: AWS parser, shared Zod, Nodemailer | Include storage/process/URL/email corrections |
| clip-web | No new S2C-2 dependency change | Still rebuild for previously undeployed S2C-1 Next/reset fixes |
| clip-migrate | Retain compatible existing verified digest | Database/schema/migrations/dependency closure unchanged |

Whole-context Docker COPY may invalidate caches, but does not require replacing
an unchanged migration runtime. This is a graph/build-input assessment, not a new
Docker image publication or cloud runtime claim. Existing mixed GHCR/GAR locks,
digests, transfer receipts and rollback evidence are preserved. No cloud status
refresh was performed: the previously verified stopped VM/disk remain untouched
by this task. No Stripe transactions or protected subscription modifications.

**Locally fixed:** nine advisory IDs, including the critical parser issue.
**CI verified for these changes:** NO; no push or remote workflow executed.
**Deployed/runtime verified for these changes:** NO; existing images are unchanged.
**Public beta:** NOT READY. Eighteen high matches and the documented parser resource/
isolation and SMTP trust boundaries remain. No unresolved item is risk-accepted
merely by being listed as dormant or tooling-only.

Recommended next authorization: a bounded Nodemailer major-version compatibility
assessment and canonical mailbox-input review, prioritizing remaining reachable
address/SMTP response paths. Separately review optional Prisma and dormant API
parsers before exposing their features. Plan a consolidated Web/API/Worker image
release only after reviewed source/CI gates; preserve migration digest and rollback
records. No follow-up code, publication, transfer or deployment begins here.

## Exact changed-file manifest

- `pnpm-workspace.yaml`
- `pnpm-lock.yaml`
- `packages/ai-engine/package.json`
- `packages/config/package.json`
- `packages/shared/package.json`
- `packages/video-engine/package.json`
- `workers/jobs/package.json`
- `tests/unit/xml-dependency-security.test.ts`
- `tests/unit/nonweb-dependency-security.test.ts`
- `docs/SECURITY_REMEDIATION_S2C_2.md`

All 21 prior uncommitted paths retain their original hashes. Code/dependency
changes share one atomic lock/override input set and are prepared as one bounded
remediation commit; the complete ledger/report is a separate local commit. This
avoids untested intermediate lock states. No existing commit is amended or rebased.
Complete local commit SHAs will be recorded in the final response and ignored
commit receipt after creation; no push is authorized.

Local remediation commit: **`e6bdf156f8bb1237a7d9bff12f016a783d9e74f3`** (nine dependency/test files).
The companion report commit contains only this ledger. Final content/staged
Gitleaks scans and diff/file-scope checks passed. Source, manifests and all test
assertions were reviewed; no credential, media, model, database or diagnostic dump
is staged. The complete report commit hash is recorded in the final response and
ignored commit receipt, avoiding a self-referential hash in its own content.


## Approved push and hosted CI verification — 2026-10-30

This receipt supersedes the earlier local-only status for source CI verification;
no deployed/runtime image security clearance is implied.

Pushed exactly the approved sequential commits
`e6bdf156f8bb1237a7d9bff12f016a783d9e74f3` (nine files) and
`b81abe652c5a9ab1922bb93d4d6e41b13f987a88` (report only), using a normal non-force
push from approved remote base `73f5fd8c34e3dc1518eb1129b3f97ef85e76806b`.
The repository was verified **PRIVATE**. Local and remote main match
**`b81abe652c5a9ab1922bb93d4d6e41b13f987a88`**. No unexpected/intervening commit,
manifest path, staged artifact or history rewrite. Exact ten-file manifest above
was checked against both commits. All 21 previously inventoried dirty files,
original browser traces and GHCR/GAR release/rollback receipts retain their hashes.
Final two-commit Gitleaks and diff checks passed.

[Standard GitHub CI run 41039980629](https://github.com/ragrats1403/clipforge/actions/runs/41039980629): **SUCCESS**, push event,
attempt 1, Ubuntu 24.04 / Node 24.10.0. Created 10:20:10 UTC, completed/updated
10:27:21 UTC: **7m11s elapsed**. Validate job 10:20:13–10:27:20 UTC:
**7m07s**. All workflow steps and owned-service cleanup succeeded; no rerun.

| Hosted check | Actual result |
|---|---|
| Frozen lock install / Prisma generation / schema validation | PASS |
| Workspace TypeScript / ESLint | PASS / PASS |
| Full maintained unit suite | **703 passed, 0 failed, 0 skipped**, 54 files, 20.95s |
| Full isolated integration suite | **198 passed, 0 failed, 10 intentional skips**, 32 passed + 4 wholly skipped files, 231.43s |
| New XML dependency security unit file | **7 passed**, includes entity bypass, AWS numeric entities, malformed/external XML, prototype rejection, bounded entity and actual SDK decode |
| New non-Web dependency security unit file | **5 passed**, compressed JSON/size/availability, constrained Zod, bounded mail-group parsing |
| Real S3-compatible server/application-client integration | **5 passed** |
| Finalized upload integrity / distributed authentication abuse integration | **15 / 9 passed** |
| Security concurrency integration | **22 passed** |
| Account-email integration | **3 passed**, includes actual Mailpit receipt and persisted SENT |
| Private-staging mail / GHCR release-policy / registry-transfer units | **28 / 44 / 18 passed** |
| Existing browser catalogue / codec unit tests | **3 / 7 passed** |
| Production applications/shared-package builds | **PASS: Web, API, Worker and every shared package** |
| Unexpected skips / unhandled promise rejections | **0 / 0** |

Counts above are taken from hosted job logs, not copied from local expectations.
Named subsets are included in totals, not extra tests. Intentional skips remain
real semantic provider 2, real transcription 2, real reframe 4, real final
selection 1 and optional reframe case 1. Auth/MFA, billing/credit, SSRF/URL import,
media pipeline and private email-policy regressions remain part of maintained
suites. No real Stripe transaction or external inference was required.

Standard CI does not execute Playwright E2E, a real browser codec probe, the
standalone local test-typecheck command or a new advisory audit step. The earlier
33/33 local browser result remains separate historical evidence, not hosted
browser acceptance for these dependency changes. The config/codec units did run
on Linux. No full media-browser pipeline was rerun in this push task.

### Resolution, security findings and release impact

Pre-push offline frozen installation passed. Runtime-introducer resolution checked
**fast-xml-parser 5.5.7, body-parser 2.4.0, Zod 4.6.6, Nodemailer 7.0.11**. The real
AWS numeric entity contract passed; the approved lock has neither vulnerable
parser 5.2.5 nor incompatible candidate 5.7.0. Hosted frozen installation and
real SDK/S3 regressions used that committed lock; no unexpected upgrade or vendor
patch was introduced. No separate hosted version-dump/audit command is claimed.

Pre-push production audit remains **0 critical, 18 high, 30 moderate, 4 low**
(52 records), with the original complete 61-record ledger retained. Nine fixes
are now **source-CI verified**, including GHSA-m7jm-9gc2-mpf2. Remaining address/
SMTP response parsing and media isolation/aggregate XML buffering risks remain
unresolved; dormant/tooling classifications are not risk acceptance. Public beta
remains **NOT READY**. Existing images were not rebuilt, so no deployed-fix claim.

Docker build/deploy inputs were reread: Web builds its standalone Next application;
API and Worker build workspace packages then pnpm deploy their production closures;
Migrate deploys only the database package plus its Prisma CLI. Consolidated scope:

- **clip-web: rebuild** for previously undeployed S2C-1 Next/reset changes; no new
  S2C-2 Web closure changes (64 build/dev entries unchanged).
- **clip-api: rebuild** for S1/S2A/S2B protections plus S2C-2 AWS/body-parser/Zod.
- **clip-worker: rebuild** for storage/URL/process protections plus S2C-2 AWS/Zod/mail.
- **clip-migrate: retain verified digest**: database/schema/migration files and
  Dockerfile unchanged; all **161 dependency-closure entries match its original
  verified source `7d39f98d19874dc97a133ab2e5c0190950d74e04`**. Workspace override/
  whole-context COPY changes can invalidate caches without requiring a new
  database-only runtime. No down-migration or deployment was attempted.

The existing verified mixed GHCR/GAR release locks, immutable digests and rollback
records are unchanged. No publishing/transfer workflow or image build was run.
Read-only Console detail view confirmed `clipforge-staging` in `us-central1-a`
**Stopped (required Compute TERMINATED state)**, with its preserved 100 GB boot
disk and Keep disk policy. No Cloud Shell reconnection, VM control, disk/resource,
IAM/firewall/billing or protected-database operation occurred.

Only this report was updated locally for CI evidence. It remains uncommitted and
unpushed; no third commit was created. Sanitized receipts and downloaded job logs
are ignored under `.deploy-test-s2c2-remote/`.

**Push/standard CI: PASS. Deployed remediation: NOT VERIFIED. Public beta: NOT READY.**
Further code, media isolation, image publication/transfer and deployment require
separate approval. No next milestone was started.
