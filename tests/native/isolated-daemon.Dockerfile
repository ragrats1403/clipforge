FROM alpine:3.22@sha256:5291449c3df73caf6ed85e649dec1b9e818b39a5d8c871e97afc13e9cd5e8fa8
RUN apk add --no-cache python3 docker-engine docker-cli containerd runc
COPY workers/media-isolation/isolated_daemon.py /test/isolated_daemon.py
COPY tests/native/prove_isolated_daemon.py /test/prove_isolated_daemon.py
ENTRYPOINT ["python3", "-B", "/test/prove_isolated_daemon.py"]
