FROM alpine:3.22@sha256:5291449c3df73caf6ed85e649dec1b9e818b39a5d8c871e97afc13e9cd5e8fa8
RUN apk add --no-cache python3 ffmpeg font-dejavu=2.37-r6 && mkdir -p /input /scratch /opt/executor/fonts && cp /usr/share/fonts/dejavu/*.ttf /opt/executor/fonts/
COPY prototypes/native-xfs/verify.py /opt/executor/p3.py
COPY workers/media-isolation/executor.py /opt/executor/executor.py
COPY workers/media-isolation/media_operations.py /opt/executor/media_operations.py
COPY workers/media-isolation/fonts.conf /opt/executor/fonts/fonts.conf
ENV PYTHONDONTWRITEBYTECODE=1
USER 65534:65534
ENTRYPOINT ["python3", "-B", "/opt/executor/executor.py"]
