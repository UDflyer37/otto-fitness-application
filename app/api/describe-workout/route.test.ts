import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

const ENV_KEYS = ["OPENLLM_API_KEY", "OPENLLM_ENDPOINT", "OPENLLM_MODEL", "OPENAI_API_KEY", "OPENAI_MODEL"] as const;

function request(body: unknown) {
  return new Request("https://otto.test/api/describe-workout", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function json(response: Response) {
  return (await response.json()) as {
    error?: string;
    source?: "local" | "ai";
    program?: {
      name: string;
      exercises: {
        name: string;
        sets: string;
        reps: string;
        percent: number | null;
        lift: string | null;
      }[];
    };
  };
}

describe("describe-workout API route", () => {
  beforeEach(() => {
    for (const key of ENV_KEYS) delete process.env[key];
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    for (const key of ENV_KEYS) delete process.env[key];
  });

  it("rejects malformed JSON before parsing workout content", async () => {
    const response = await POST(
      new Request("https://otto.test/api/describe-workout", {
        method: "POST",
        body: "{not-json",
      }),
    );

    expect(response.status).toBe(400);
    await expect(json(response)).resolves.toEqual({ error: "Send JSON." });
  });

  it("uses the deterministic parser when no AI key is configured", async () => {
    const response = await POST(
      request({
        text: "five by five bench at eighty percent",
        library: [{ id: "bench", name: "Bench Press", sets: "3", reps: "8", percent: null, lift: "bench" }],
      }),
    );
    const body = await json(response);

    expect(response.status).toBe(200);
    expect(body.source).toBe("local");
    expect(body.program?.exercises[0]).toMatchObject({
      name: "Bench Press",
      sets: "5",
      reps: "5",
      percent: 80,
      lift: "bench",
    });
  });

  it("falls back locally when the configured AI endpoint fails", async () => {
    process.env.OPENLLM_API_KEY = "test-key";
    process.env.OPENLLM_ENDPOINT = "https://llm.test/v1/";
    const fetchMock = vi.fn().mockResolvedValue(new Response("nope", { status: 503 }));
    vi.stubGlobal("fetch", fetchMock);

    const response = await POST(request({ text: "leg day: three by five squat" }));
    const body = await json(response);

    expect(fetchMock).toHaveBeenCalledWith(
      "https://llm.test/v1/chat/completions",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ Authorization: "Bearer test-key" }),
      }),
    );
    expect(response.status).toBe(200);
    expect(body.source).toBe("local");
    expect(body.program?.name).toBe("Leg Day");
  });

  it("normalizes a valid AI response into editable workout fields", async () => {
    process.env.OPENAI_API_KEY = "test-openai-key";
    const fetchMock = vi.fn().mockResolvedValue(
      Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify({
                name: "AI Strength Day",
                exercises: [
                  { name: "bench press", sets: 5, reps: 3, percent: 82.4, lift: "bench" },
                  { name: "Mystery Carry", sets: "long-duration", reps: "12 each side", percent: 10, lift: "not-real" },
                ],
              }),
            },
          },
        ],
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const response = await POST(
      request({
        text: "write an upper day",
        library: [{ id: "bench", name: "Bench Press", sets: "4", reps: "6", percent: 75, lift: "bench" }],
      }),
    );
    const body = await json(response);

    expect(response.status).toBe(200);
    expect(body.source).toBe("ai");
    expect(body.program?.name).toBe("AI Strength Day");
    expect(body.program?.exercises).toEqual([
      expect.objectContaining({ name: "Bench Press", sets: "5", reps: "3", percent: 82, lift: "bench" }),
      expect.objectContaining({ name: "Mystery Carry", sets: "long-duratio", reps: "12 each side", percent: null, lift: null }),
    ]);
  });
});
