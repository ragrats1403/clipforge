# Test tooling only. Both bases are already cached; build with --pull=false.
FROM clip-worker:ci-repair-3h1b AS node-runtime
FROM ghcr.io/all-hands-ai/runtime@sha256:af8f7ec4e400523547cb532ac790463b8342a9479b4f2fe5863d2227251327e5
USER root
RUN apt-get update && apt-get install -y --no-install-recommends openssh-server \
    && rm -f /etc/ssh/ssh_host_* \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --create-home --shell /bin/sh --password NP fixture \
    && printf 'fixture ALL=(root) NOPASSWD: /usr/local/bin/python3 -\n' > /etc/sudoers.d/clipforge-ssh-fixture \
    && chmod 0440 /etc/sudoers.d/clipforge-ssh-fixture
COPY --from=node-runtime /usr/local/bin/node /usr/local/bin/node
ARG SSH_FIXTURE_REVISION
LABEL clipforge.s2d.ssh-fixture="1" clipforge.s2d.ssh-fixture-revision="${SSH_FIXTURE_REVISION}"
ENTRYPOINT ["node"]
