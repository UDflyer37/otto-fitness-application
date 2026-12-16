import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

const library = [
  {
    id: "bench-press",
    name: "Bench Press",
    sets: "3",
    reps: "5",
    percent: 70,
    lift: "bench",
  },
  {
    id: "back-squat",
    name: "Back Squat",
    sets: "5",
    reps: "5",
    percent: null,
    lift: "squat",
  },
] as const;

function requestWith(body: unknown) {
  return new Request("https://otto-fitness.test/api/describe-workout", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function json(response: Response) {
  return response.json() as Promise<Record<string, any>>;
}

describe("POST /api/describe-workout", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("rejects malformed JSON before parsing workout data", async () => {
    const response = await POST(
      new Request("https://otto-fitness.test/api/describe-workout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{not json",
      }),
    );

    expect(response.status).toBe(400);
    await expect(json(response)).resolves.toEqual({ error: "Send JSON." });
  });

  it("requires a non-empty workout description", async () => {
    const response = await POST(requestWith({ text: "   ", library }));

    expect(response.status).toBe(400);
    await expect(json(response)).resolves.toEqual({ error: "Describe the workout first." });
  });

  it("uses the deterministic parser when no AI key is configured", async () => {
    vi.stubEnv("OPENAI_API_KEY", "");
    vi.stubEnv("OPENLLM_API_KEY", "");

    const response = await POST(
      requestWith({
        text: "five by five squats at eighty percent",
        library,
      }),
    );

    expect(response.status).toBe(200);
    const body = await json(response);
    expect(body.source).toBe("local");
    expect(body.program.exercises).toEqual([
      expect.objectContaining({
        name: "Back Squat",
        sets: "5",
        reps: "5",
        percent: 80,
        lift: "squat",
      }),
    ]);
  });

  it("falls back to the deterministic parser when the AI request fails", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    vi.stubEnv("OPENLLM_API_KEY", "");
    vi.stubEnv("OPENLLM_ENDPOINT", "");
    const fetch = vi.fn().mockResolvedValue(new Response("nope", { status: 503 }));
    vi.stubGlobal("fetch", fetch);

    const response = await POST(
      requestWith({
        text: "3x8 bench press",
        library,
      }),
    );

    expect(fetch).toHaveBeenCalledWith(
      "https://api.openai.com/v1/chat/completions",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ Authorization: "Bearer test-key" }),
      }),
    );
    expect(response.status).toBe(200);
    const body = await json(response);
    expect(body.source).toBe("local");
    expect(body.program.exercises[0]).toEqual(
      expect.objectContaining({
        name: "Bench Press",
        sets: "3",
        reps: "8",
        lift: "bench",
      }),
    );
  });

  it("normalizes AI output before returning it to the builder", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    vi.stubEnv("OPENLLM_API_KEY", "");
    vi.stubEnv("OPENLLM_ENDPOINT", "");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        Response.json({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  name: "AI Hypertrophy Block With A Title That Should Be Trimmed To The Route Limit",
                  exercises: [
                    {
                      name: "bench press",
                      sets: 5,
                      reps: "5, 5, 5+ and too much extra text",
                      percent: 140,
                      lift: "not-a-lift",
                    },
                    {
                      name: "Mystery Carry",
                      sets: "",
                      reps: "",
                      percent: 65.6,
                      lift: "deadlift",
                    },
                    { name: "", sets: "1", reps: "1", percent: 50, lift: "bench" },
                  ],
                }),
              },
            },
          ],
        }),
      ),
    );

    const response = await POST(requestWith({ text: "bench day", library }));

    expect(response.status).toBe(200);
    const body = await json(response);
    expect(body.source).toBe("ai");
    expect(body.program.name).toBe("AI Hypertrophy Block With A Title That Should Be");
    expect(body.program.exercises).toEqual([
      expect.objectContaining({
        name: "Bench Press",
        sets: "5",
        reps: "5, 5, 5+ and",
        percent: 70,
        lift: "bench",
      }),
      expect.objectContaining({
        name: "Mystery Carry",
        sets: "3",
        reps: "8",
        percent: 66,
        lift: "deadlift",
      }),
    ]);
  });
});
