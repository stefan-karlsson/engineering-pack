import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createGunzip, createZstdDecompress } from "node:zlib";
import { z } from "zod";

const Block = z.looseObject({
  type: z.string(),
  id: z.string().optional(),
  name: z.string().optional(),
  input: z.unknown().optional(),
  text: z.string().optional(),
  is_error: z.boolean().optional(),
  tool_use_id: z.string().optional(),
  content: z.unknown().optional(),
});
const Content = z.union([z.string(), z.array(Block)]);
const Request = z.object({
  system: Content.optional(),
  metadata: z.unknown().optional(),
  messages: z.array(z.object({ role: z.string(), content: Content })),
  tools: z.array(z.object({ name: z.string() })).optional(),
});
export type Request = z.infer<typeof Request>;

export interface Tool {
  readonly name: string;
  readonly input: object;
}

export interface ToolCall extends Tool {
  readonly id: string;
}

type Answer = ToolCall | string;
type Respond = (request: Request) => Promise<Answer>;

export interface Endpoint extends AsyncDisposable {
  readonly url: string;
  readonly failures: readonly string[];
}

export async function startEndpoint(respond: Respond): Promise<Endpoint> {
  const failures: string[] = [];
  let count = 0;
  const server = createServer(async (request, response) => {
    try {
      if (
        request.method !== "POST" ||
        (!request.url?.startsWith("/v1/messages?") &&
          request.url !== "/v1/messages")
      ) {
        response.writeHead(404).end();
        return;
      }
      if (failures.length > 0) {
        response.writeHead(400).end();
        return;
      }

      const encoding = request.headers["content-encoding"];
      const source =
        encoding === "zstd"
          ? request.pipe(createZstdDecompress())
          : encoding === "gzip"
            ? request.pipe(createGunzip())
            : request;
      const chunks: Buffer[] = [];
      for await (const chunk of source) {
        chunks.push(Buffer.from(chunk));
      }
      const input = Request.parse(JSON.parse(Buffer.concat(chunks).toString()));
      const answer = await respond(input);
      count += 1;
      response
        .writeHead(200, { "content-type": "text/event-stream" })
        .end(toEvents(count, answer));
    } catch (error) {
      failures.push(String(error));
      const notice = JSON.stringify({
        type: "error",
        error: {
          type: "invalid_request_error",
          message: "The proof rejected this native request.",
        },
      });
      response
        .writeHead(400, { "content-type": "application/json" })
        .end(notice);
    }
  });

  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${port}`,
    failures,
    [Symbol.asyncDispose]: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

function toEvents(id: number, answer: Answer): string {
  const isText = typeof answer === "string";
  const block = isText
    ? { type: "text", text: "" }
    : { type: "tool_use", id: answer.id, name: answer.name, input: {} };
  const delta = isText
    ? { type: "text_delta", text: answer }
    : { type: "input_json_delta", partial_json: JSON.stringify(answer.input) };
  const usage = { input_tokens: 1, output_tokens: 1 };
  const message = {
    id: `msg_${id}`,
    type: "message",
    role: "assistant",
    content: [],
    model: "claude-sonnet-4-6",
    stop_reason: null,
    stop_sequence: null,
    usage,
  };
  return [
    { type: "message_start", message },
    { type: "content_block_start", index: 0, content_block: block },
    { type: "content_block_delta", index: 0, delta },
    { type: "content_block_stop", index: 0 },
    {
      type: "message_delta",
      delta: {
        stop_reason: isText ? "end_turn" : "tool_use",
        stop_sequence: null,
      },
      usage,
    },
    { type: "message_stop" },
  ]
    .map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
    .join("");
}

export function textBlocks(
  content: z.infer<typeof Content> | undefined,
): readonly string[] {
  return typeof content === "string"
    ? [content]
    : (content ?? []).flatMap((block) =>
        block.type === "text" && block.text !== undefined ? [block.text] : [],
      );
}

export function log(event: string, values: object): void {
  console.log(JSON.stringify({ event, ...values }));
}
