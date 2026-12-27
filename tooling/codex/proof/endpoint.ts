import { Buffer } from "node:buffer";
import { once } from "node:events";
import { createServer, type IncomingMessage } from "node:http";
import { gunzipSync, zstdDecompressSync } from "node:zlib";

export const writeTarget = "review-control.txt";
export const writeText = "fixture write control";
const callId = "call_fixture_write";
const patch = `*** Begin Patch\n*** Add File: ${writeTarget}\n+${writeText}\n*** End Patch\n`;

export async function openEndpoint() {
  const requests: unknown[] = [];
  const problems: string[] = [];
  const server = createServer(async (request, response) => {
    try {
      if (request.method !== "POST" || request.url !== "/v1/responses") {
        throw new Error("Unexpected request method or path.");
      }
      const payload = await readRequest(request);
      requests.push(payload);
      if (requests.length > 2) {
        throw new Error("Unexpected additional request.");
      }
      const reply = requests.length === 1 ? writeCall() : terminalReply();
      response.writeHead(200, {
        "Content-Type": "text/event-stream",
      });
      response.end(toStream(requests.length, reply));
    } catch (error) {
      problems.push(String(error));
      response.writeHead(400).end();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (typeof address !== "object" || address === null) {
    server.close();
    throw new Error("Loopback endpoint did not bind.");
  }

  return {
    url: `http://127.0.0.1:${address.port}/v1`,
    requests,
    problems,
    close: () => server.close(),
  };
}

async function readRequest(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    if (!Buffer.isBuffer(chunk)) {
      throw new Error("Expected request bytes.");
    }
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  const encoding = request.headers["content-encoding"];
  switch (encoding) {
    case "gzip":
      return JSON.parse(gunzipSync(bytes).toString("utf8"));
    case "zstd":
      return JSON.parse(zstdDecompressSync(bytes).toString("utf8"));
    case undefined:
      return JSON.parse(bytes.toString("utf8"));
    default:
      throw new Error("Unexpected request encoding.");
  }
}

function writeCall() {
  return {
    type: "custom_tool_call",
    name: "apply_patch",
    call_id: callId,
    id: "fixture_patch",
    input: patch,
  };
}

export const terminalText = "Scripted delivery completed.";

function terminalReply() {
  return {
    type: "message",
    id: "fixture_terminal",
    role: "assistant",
    content: [{ type: "output_text", text: terminalText, annotations: [] }],
  };
}

function toStream(
  turn: number,
  reply: ReturnType<typeof writeCall> | ReturnType<typeof terminalReply>,
) {
  const id = `fixture_${turn}`;
  return [
    { type: "response.created", response: { id } },
    { type: "response.output_item.added", output_index: 0, item: reply },
    { type: "response.output_item.done", output_index: 0, item: reply },
    {
      type: "response.completed",
      response: {
        id,
        status: "completed",
        output: [reply],
        usage: { input_tokens: 40, output_tokens: 5, total_tokens: 45 },
      },
    },
  ]
    .map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
    .join("");
}

export { callId, patch };
