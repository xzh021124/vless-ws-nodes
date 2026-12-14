# VLESS WebSocket Nodes

This repository contains the source for the VLESS over WebSocket service deployed on Railway.

The service listens on port 8080 and exposes `/` for a health check, `/ws` for WebSocket connections, and `/sub` for a Base64-encoded subscription.

Runtime credentials must be supplied through Railway environment variables. Do not commit secrets to this public repository.
