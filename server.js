const http = require("http");
const net = require("net");
const crypto = require("crypto");
const { WebSocketServer } = require("ws");

const PORT = Number(process.env.PORT || 8080);
const UUID = (process.env.VLESS_UUID || "").toLowerCase();
const HOSTS = (process.env.PUBLIC_HOSTS || "").split(",").map(x => x.trim()).filter(Boolean);

function uuidBytes(value) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    throw new Error("VLESS_UUID must be a valid UUID");
  }
  return Buffer.from(value.replace(/-/g, ""), "hex");
}

const expectedId = uuidBytes(UUID);

function makeSubscription() {
  return HOSTS.map((host, index) => {
    const label = index === 0 ? "VLESS-US-West" : index === 1 ? "VLESS-Singapore" : `VLESS-${index + 1}`;
    const query = new URLSearchParams({
      encryption: "none",
      security: "tls",
      sni: host,
      type: "ws",
      host,
      path: "/ws"
    });
    return `vless://${UUID}@${host}:443?${query.toString()}#${label}`;
  }).join("\n");
}

const server = http.createServer((req, res) => {
  if (req.url === "/") {
    res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
    return res.end("ok");
  }
  if (req.url === "/sub") {
    const body = Buffer.from(makeSubscription(), "utf8").toString("base64");
    res.writeHead(200, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
    return res.end(body);
  }
  res.writeHead(404);
  res.end("not found");
});

const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });
server.on("upgrade", (req, socket, head) => {
  if (req.url !== "/ws") {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, ws => wss.emit("connection", ws, req));
});

wss.on("connection", ws => {
  let remote = null;
  let initialized = false;
  ws.on("message", (data, isBinary) => {
    if (!isBinary && !Buffer.isBuffer(data)) return;
    const buf = Buffer.from(data);
    if (!initialized) {
      initialized = true;
      try {
        if (buf.length < 依) throw new Error("short request");
      } catch (_) {
        ws.close(1002, "invalid VLESS request");
        return;
      }
      try {
        if (buf[0] !== 0) throw new Error("unsupported version");
        if (!buf.subarray(1, 17).equals(expectedId)) throw new Error("unauthorized");
        const addonLength = buf[17];
        let offset = 18 + addonLength;
        if (buf.length < offset + 4) throw new Error("incomplete request");
        const command = buf[offset++];
        if (command !== 1) throw new Error("only TCP is supported");
        const port = buf.readUInt16BE(offset);
        offset += 2;
        const addressType = buf[offset++];
        let host;
        if (addressType === 1) {
          if (buf.length < offset + 4) throw new Error("incomplete IPv4");
          host = [...buf.subarray(offset, offset + 4)].join(".");
          offset += 4;
        } else if (addressType === 2) {
          if (buf.length < offset + 1) throw new Error("incomplete domain");
          const length = buf[offset++];
          if (buf.length < offset + length) throw new Error("incomplete domain");
          host = buf.subarray(offset, offset + length).toString("utf8");
          offset += length;
        } else if (addressType === 3) {
          if (buf.length < offset + 16) throw new Error("incomplete IPv6");
          const parts = [];
          for (let i = 0; i < 16; i += 2) parts.push(buf.readUInt16BE(offset + i).toString(16));
          host = parts.join(":");
          offset += 16;
        } else {
          throw new Error("unknown address type");
        }
        remote = net.connect({ host, port });
        remote.once("connect", () => {
          if (ws.readyState === ws.OPEN) ws.send(Buffer.from([buf[0], 0]));
          if (offset < buf.length) remote.write(buf.subarray(offset));
        });
        remote.on("data", chunk => {
          if (ws.readyState === ws.OPEN) ws.send(chunk);
        });
        remote.on("error", () => ws.close(1011, "upstream error"));
        remote.on("close", () => { if (ws.readyState === ws.OPEN) ws.close(); });
        ws.on("message", (chunk, binary) => {
          if (initialized && remote && remote.writable && binary) remote.write(Buffer.from(chunk));
        });
      } catch (_) {
        ws.close(1002, "invalid VLESS request");
      }
      return;
    }
  });
  ws.on("close", () => { if (remote) remote.destroy(); });
  ws.on("error", () => { if (remote) remote.destroy(); });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`VLESS-WS listening on 0.0.0.0:${PORT}`);
});
