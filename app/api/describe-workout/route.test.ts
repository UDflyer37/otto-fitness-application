import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

const AI_ENV = ["OPENLLM_API_KEY", "OPENLLM_ENDPOINT", "OPENLLM_MODEL", "OPENAI_API_KEY", "OPENAI_MODEL"] as const;
const originalEnv = Object.fromEntries(AI_ENV.map((key) => [key, process.env[key]]));

function jsonRequest(body: unknown) {
  return new Request("http://localhost/api/describe-workout", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  for (const key of AI_ENV) {
    const original = originalEnv[key];
    if (original === undefined) delete process.env[key];
    else process.env[key] = original;
  }
});

describe("describe workout route", () => {
  it("rejects malformed requests before parsing workouts", async () => {
    const response = await POST(
      new Request("http://localhost/api/describe-workout", {
        method: "POST",
        body: "not json",
      }),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "Send JSON." });
  });

  it("uses the deterministic local parser when no AI key is configured", async () => {
    for (const key of AI_ENV) delete process.env[key];
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);

    const response = await POST(
      jsonRequest({
        text: "five by five bench at eighty percent",
        library: [{ id: "bench", name: "Bench Press", sets: "3", reps: "5", percent: null, lift: "bench" }],
      }),
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(fetch).not.toHaveBeenCalled();
    expect(body.source).toBe("local");
    expect(body.program.exercises[0]).toMatchObject({
      name: "Bench Press",
      sets: "5",
      reps: "5",
      percent: 80,
      lift: "bench",
    });
  });

  it("normalizes successful AI responses without trusting their shape", async () => {
    process.env.OPENLLM_API_KEY = "test-key";
    process.env.OPENLLM_ENDPOINT = "https://llm.example.test/";
    const fetch = vi.fn(async () =>
      Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify({
                name: "AI day with a title that should be trimmed before it reaches the builder",
                exercises: [
                  { name: "bench press", sets: 5, reps: 3, percent: 87.7, lift: "not-a-lift" },
                  { name: "", sets: "ignored", reps: "ignored", percent: 500, lift: "bench" },
                ],
              }),
            },
          },
        ],
      }),
    );
    vi.stubGlobal("fetch", fetch);

    const response = await POST(
      jsonRequest({
        text: "make me a bench day",
        library: [{ id: "bench", name: "Bench Press", sets: "4", reps: "6", percent: 70, lift: "bench" }],
      }),
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(fetch).toHaveBeenCalledWith(
      "https://llm.example.test/chat/completions",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ Authorization: "Bearer test-key" }),
      }),
    );
    expect(body.source).toBe("ai");
    expect(body.program.name).toBe("AI day with a title that should be trimmed befor");
    expect(body.program.exercises).toHaveLength(1);
    expect(body.program.exercises[0]).toMatchObject({
      name: "Bench Press",
      sets: "5",
      reps: "3",
      percent: 88,
      lift: "bench",
    });
  });

  it("falls back to local parsing when the AI provider fails", async () => {
    process.env.OPENAI_API_KEY = "test-key";
    vi.stubGlobal("fetch", vi.fn(async () => new Response("upstream error", { status: 503 })));

    const response = await POST(jsonRequest({ text: "legs day with squats" }));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.source).toBe("local");
    expect(body.program.name).toBe("Leg Day");
  });
});
