FROM debian:bookworm-slim

WORKDIR /app

RUN apt-get update && \
    apt-get install -y --no-install-recommends python3 python3-confluent-kafka ca-certificates && \
    rm -rf /var/lib/apt/lists/*

COPY main.py .

ENV PYTHONUNBUFFERED=1

CMD ["python3", "main.py"]
