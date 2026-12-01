# ============================================================================
# Multi-stage, MULTI-ARCH build. Build once for both the cluster's Pis (arm64)
# and the x86 node (amd64). IMPORTANT: run from the REPO ROOT (not api/),
# because the COPY lines below reference api/... and db/... — the repo root
# must be the build context, with this file selected via -f:
#   docker buildx build -f api/Dockerfile \
#     --platform linux/arm64,linux/amd64 \
#     -t git.lab.internal/practice/practiceops-api:0.1.0 --push .
# LEARNING NOTE — why multi-stage: stage 1 needs the whole Rust toolchain
# (~1.5 GB); stage 2 copies out ONLY the compiled binary onto a slim base.
# Small image = faster pulls, smaller attack surface.
# ============================================================================
FROM rust:1-bookworm AS builder
WORKDIR /build
# Copy manifests first so dependency compilation caches as its own layer —
# day-to-day code edits then rebuild in seconds, not minutes.
COPY api/Cargo.toml api/Cargo.lock* ./api/
# build.rs tells cargo to rebuild when db/migrations changes (sqlx embeds
# them at compile time). Copied with the manifests so the cached
# dependency layer is built exactly as the final one will be.
COPY api/build.rs ./api/
COPY db ./db
RUN mkdir -p api/src && echo "fn main() {}" > api/src/main.rs \
 && cargo build --release --manifest-path api/Cargo.toml || true
COPY api/src ./api/src
RUN touch api/src/main.rs && cargo build --release --manifest-path api/Cargo.toml

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --system --uid 10001 app          # run as non-root: basic K8s hygiene
USER app
COPY --from=builder /build/api/target/release/practiceops-api /usr/local/bin/
EXPOSE 8080
ENTRYPOINT ["practiceops-api"]
