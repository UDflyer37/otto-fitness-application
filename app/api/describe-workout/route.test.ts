import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

const ENV_KEYS = ["OPENLLM_API_KEY", "OPENLLM_ENDPOINT", "OPENLLM_MODEL", "OPENAI_API_KEY", "OPENAI_MODEL"] as const;
const savedEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));

function request(body: unknown) {
  return new Request("https://otto.test/api/describe-workout", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function json(response: Response) {
  return (await response.json()) as Record<string, unknown>;
}

beforeEach(() => {
  for (const key of ENV_KEYS) delete process.env[key];
});

afterEach(() => {
  vi.unstubAllGlobals();
  for (const key of ENV_KEYS) {
    const saved = savedEnv[key];
    if (saved === undefined) delete process.env[key];
    else process.env[key] = saved;
  }
});

describe("describe-workout API route", () => {
  it("rejects malformed JSON before parsing workout text", async () => {
    const response = await POST(
      new Request("https://otto.test/api/describe-workout", {
        method: "POST",
        body: "{not json",
      }),
    );

    expect(response.status).toBe(400);
    expect(await json(response)).toEqual({ error: "Send JSON." });
  });

  it("falls back to the local parser when no AI key is configured", async () => {
    const response = await POST(
      request({
        text: "five by five bench press at eighty percent",
        library: [{ id: "bench", name: "Bench Press", sets: "3", reps: "5", percent: 80, lift: "bench" }],
      }),
    );
    const payload = await json(response);

    expect(payload.source).toBe("local");
    expect(payload.program).toMatchObject({
      name: "My workout",
      exercises: [{ name: "Bench Press", sets: "5", reps: "5", percent: 80, lift: "bench" }],
    });
  });

  it("falls back locally when the configured AI endpoint fails", async () => {
    process.env.OPENLLM_API_KEY = "test-key";
    process.env.OPENLLM_ENDPOINT = "https://llm.test/v1";
    const fetchMock = vi.fn(async () => new Response("rate limited", { status: 429 }));
    vi.stubGlobal("fetch", fetchMock);

    const response = await POST(request({ text: "three sets of ten back squat" }));
    const payload = await json(response);

    expect(fetchMock).toHaveBeenCalledWith(
      "https://llm.test/v1/chat/completions",
      expect.objectContaining({ method: "POST" }),
    );
    expect(payload.source).toBe("local");
    expect(payload.program).toMatchObject({
      exercises: [expect.objectContaining({ name: "Back Squat", sets: "3", reps: "10" })],
    });
  });

  it("normalizes valid AI JSON into the editable draft program shape", async () => {
    process.env.OPENLLM_API_KEY = "test-key";
    process.env.OPENLLM_ENDPOINT = "https://llm.test/";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  name: "AI Bench",
                  exercises: [
                    { name: "bench press", sets: 7, reps: "5-6", percent: 82.6, lift: "bench" },
                    { name: "", sets: "4", reps: "8", percent: 50, lift: "press" },
                  ],
                }),
              },
            },
          ],
        }),
      ),
    );

    const response = await POST(
      request({
        text: "bench me",
        library: [{ id: "bench", name: "Bench Press", sets: "3", reps: "5", percent: 80, lift: "bench" }],
      }),
    );
    const payload = await json(response);

    expect(payload.source).toBe("ai");
    expect(payload.program).toMatchObject({
      name: "AI Bench",
      exercises: [{ name: "Bench Press", sets: "7", reps: "5-6", percent: 83, lift: "bench" }],
    });
  });
});
