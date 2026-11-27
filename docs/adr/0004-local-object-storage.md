# ADR-0004: SeaweedFS stands in for R2 locally

- Status: accepted
- Date: 2026-11-27

## Context
The plan named MinIO for local S3-compatible storage. MinIO no longer publishes public container
images (Docker Hub and quay.io pulls are refused).

## Decision
The local stack and CI use SeaweedFS's S3 gateway (`chrislusf/seaweedfs:3.97`). The app talks to it
through the same AWS S3 SDK code and `R2_*` variables it uses for Cloudflare R2. Volume size is
capped at 64 MB per volume to keep local disk use small.

## Consequences
No code differs between local and hosted storage. Only `R2_ENDPOINT` and credentials change.
