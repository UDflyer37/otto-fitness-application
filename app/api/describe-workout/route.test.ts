import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";
import type { LibraryExercise } from "@/lib/types";

const savedEnv = {
  OPENAI_API_KEY: process.env.OPENAI_API_KEY,
  OPENAI_MODEL: process.env.OPENAI_MODEL,
  OPENLLM_API_KEY: process.env.OPENLLM_API_KEY,
  OPENLLM_ENDPOINT: process.env.OPENLLM_ENDPOINT,
  OPENLLM_MODEL: process.env.OPENLLM_MODEL,
};

const library: LibraryExercise[] = [
  { id: "bench", name: "Bench Press", sets: "5", reps: "5", percent: 80, lift: "bench" },
];

function jsonRequest(body: unknown) {
  return new Request("http://test.local/api/describe-workout", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
}

async function read(response: Response) {
  return (await response.json()) as Record<string, unknown>;
}

function clearAiEnv() {
  delete process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_MODEL;
  delete process.env.OPENLLM_API_KEY;
  delete process.env.OPENLLM_ENDPOINT;
  delete process.env.OPENLLM_MODEL;
}

function restoreEnv(key: keyof typeof savedEnv) {
  const value = savedEnv[key];
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

afterEach(() => {
  vi.unstubAllGlobals();
  restoreEnv("OPENAI_API_KEY");
  restoreEnv("OPENAI_MODEL");
  restoreEnv("OPENLLM_API_KEY");
  restoreEnv("OPENLLM_ENDPOINT");
  restoreEnv("OPENLLM_MODEL");
});

describe("POST /api/describe-workout", () => {
  it("rejects invalid JSON before touching parser or AI paths", async () => {
    const response = await POST(
      new Request("http://test.local/api/describe-workout", { method: "POST", body: "not json" }),
    );

    expect(response.status).toBe(400);
    expect(await read(response)).toEqual({ error: "Send JSON." });
  });

  it("uses the deterministic parser when no AI credentials are configured", async () => {
    clearAiEnv();

    const response = await POST(
      jsonRequest({ text: "five by five bench press at eighty percent", library }),
    );

    expect(response.status).toBe(200);
    expect(await read(response)).toMatchObject({
      source: "local",
      program: {
        exercises: [{ name: "Bench Press", sets: "5", reps: "5", percent: 80, lift: "bench" }],
      },
    });
  });

  it("normalizes successful AI responses against the request library", async () => {
    clearAiEnv();
    process.env.OPENLLM_API_KEY = "test-key";
    process.env.OPENLLM_ENDPOINT = "https://llm.example.test/";
    const fetchMock = vi.fn(async () =>
      Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify({
                name: "AI Bench Day",
                exercises: [
                  { name: "bench press", sets: 5, reps: "5", percent: 82.7, lift: "bench" },
                  { name: "", sets: "3", reps: "8", percent: 999, lift: "not-a-lift" },
                ],
              }),
            },
          },
        ],
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const response = await POST(jsonRequest({ text: "bench work", library }));

    expect(fetchMock).toHaveBeenCalledWith(
      "https://llm.example.test/chat/completions",
      expect.objectContaining({
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer test-key" },
      }),
    );
    expect(await read(response)).toMatchObject({
      source: "ai",
      program: {
        name: "AI Bench Day",
        exercises: [{ name: "Bench Press", sets: "5", reps: "5", percent: 83, lift: "bench" }],
      },
    });
  });

  it("falls back to local parsing when the AI response is not usable JSON", async () => {
    clearAiEnv();
    process.env.OPENAI_API_KEY = "test-key";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({ choices: [{ message: { content: "not-json" } }] }),
      ),
    );

    const response = await POST(jsonRequest({ text: "3x8 bench press", library }));

    expect(await read(response)).toMatchObject({
      source: "local",
      program: { exercises: [{ name: "Bench Press", sets: "3", reps: "8" }] },
    });
  });
});
