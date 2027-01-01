import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

const ENV_KEYS = ["OPENLLM_API_KEY", "OPENLLM_ENDPOINT", "OPENLLM_MODEL", "OPENAI_API_KEY", "OPENAI_MODEL"] as const;
const originalEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));

function restoreEnv() {
  for (const key of ENV_KEYS) {
    const value = originalEnv[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

async function postJson(body: unknown) {
  return POST(
    new Request("http://localhost/api/describe-workout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

describe("describe-workout route", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    restoreEnv();
  });

  it("rejects malformed JSON before parsing workout text", async () => {
    const response = await POST(
      new Request("http://localhost/api/describe-workout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{",
      }),
    );

    await expect(response.json()).resolves.toEqual({ error: "Send JSON." });
    expect(response.status).toBe(400);
  });

  it("uses the deterministic local parser when no AI key is configured", async () => {
    restoreEnv();

    const response = await postJson({
      text: "five by five back squat at eighty percent",
      library: [{ id: "squat", name: "Back Squat", sets: "5", reps: "5", percent: 70, lift: "squat" }],
    });

    await expect(response.json()).resolves.toMatchObject({
      source: "local",
      program: {
        exercises: [{ name: "Back Squat", sets: "5", reps: "5", percent: 80, lift: "squat" }],
      },
    });
  });

  it("falls back locally when the configured AI endpoint fails", async () => {
    process.env.OPENLLM_API_KEY = "test-key";
    process.env.OPENLLM_ENDPOINT = "https://llm.example.test";
    const fetchMock = vi.fn().mockResolvedValue(new Response("nope", { status: 503 }));
    vi.stubGlobal("fetch", fetchMock);

    const response = await postJson({
      text: "three sets of ten bench press",
      library: [{ id: "bench", name: "Bench Press", sets: "4", reps: "6", percent: null, lift: "bench" }],
    });

    expect(fetchMock).toHaveBeenCalledOnce();
    await expect(response.json()).resolves.toMatchObject({
      source: "local",
      program: { exercises: [{ name: "Bench Press", sets: "3", reps: "10", lift: "bench" }] },
    });
  });

  it("normalizes usable AI output into bounded editable workout fields", async () => {
    process.env.OPENLLM_API_KEY = "test-key";
    process.env.OPENLLM_ENDPOINT = "https://llm.example.test/";
    const fetchMock = vi.fn().mockResolvedValue(
      Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify({
                name: "AI Plan",
                exercises: [
                  { name: "bench press", sets: 5, reps: 3, percent: 87.6, lift: "bench" },
                  { name: "", sets: "1", reps: "1", percent: 300, lift: "not-a-lift" },
                ],
              }),
            },
          },
        ],
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const response = await postJson({
      text: "make this a bench day",
      library: [{ id: "bench", name: "Bench Press", sets: "4", reps: "6", percent: 70, lift: "bench" }],
    });

    await expect(response.json()).resolves.toMatchObject({
      source: "ai",
      program: {
        name: "AI Plan",
        exercises: [{ name: "Bench Press", sets: "5", reps: "3", percent: 88, lift: "bench" }],
      },
    });
  });
});
