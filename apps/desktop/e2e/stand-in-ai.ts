import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { Page } from "@playwright/test";
import { expect, goToSection, test as base } from "./fixtures";

export const GOOD_KEY = "sk-accepted-key";
export const ANSWER = "Hello from the stand-in.";

/** With an OpenAI on this computer, which accepts `GOOD_KEY` and always gives the same answer. */
export const test = base.extend<{ aiUrl: string }>({
  aiUrl: async ({}, use) => {
    const server = createServer((request, response) => {
      if (request.headers.authorization !== `Bearer ${GOOD_KEY}`) {
        response.writeHead(401, { "content-type": "application/json" });
        response.end(JSON.stringify({ error: { message: "Incorrect API key provided", code: "invalid_api_key" } }));
      } else if (request.url === "/v1/responses") {
        response.writeHead(200, { "content-type": "text/event-stream" });
        for (const event of answerEvents()) {
          response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
        }
        response.end();
      } else {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ object: "list", data: [] }));
      }
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    await use(`http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`);
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  },

  openclawConfig: async ({ aiUrl }, use) => {
    await use({ models: { providers: { openai: { baseUrl: aiUrl, api: "openai-responses", models: [] } } } });
  },
});

/** Chooses the stand-in on the page "AI provider", before the assistant is started. */
export async function saveOwnKey(page: Page, model = "GPT-6.2 Sol"): Promise<void> {
  await goToSection(page, "AI provider");
  await page.getByRole("button", { name: "Your own API key" }).click();
  await page.getByLabel("Key", { exact: true }).fill(GOOD_KEY);
  await page.getByLabel("Model", { exact: true }).selectOption(model);
  await page.getByRole("button", { name: "Save and test" }).click();
  // Without a running assistant, the app has to start OpenClaw to store the key.
  await expect(
    page.getByText("Saved. Your assistant was not running, so this has not been tested."),
  ).toBeVisible({ timeout: 60_000 });
}

function answerEvents() {
  const item = {
    id: "message",
    type: "message",
    role: "assistant",
    status: "completed",
    content: [{ type: "output_text", text: ANSWER, annotations: [] }],
  };
  const response = { id: "response", object: "response", created_at: 1, status: "in_progress", output: [] };
  const at = { item_id: item.id, output_index: 0, content_index: 0 };
  return [
    { type: "response.created", response },
    { type: "response.output_item.added", output_index: 0, item: { ...item, status: "in_progress", content: [] } },
    { type: "response.content_part.added", ...at, part: { type: "output_text", text: "", annotations: [] } },
    { type: "response.output_text.delta", ...at, delta: ANSWER },
    { type: "response.output_text.done", ...at, text: ANSWER },
    { type: "response.output_item.done", output_index: 0, item },
    {
      type: "response.completed",
      response: {
        ...response,
        status: "completed",
        output: [item],
        usage: { input_tokens: 5, output_tokens: 5, total_tokens: 10 },
      },
    },
  ];
}
