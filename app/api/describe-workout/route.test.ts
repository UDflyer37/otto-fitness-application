import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

function jsonRequest(body: unknown) {
  return new Request("http://localhost/api/describe-workout", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function read(response: Response) {
  return (await response.json()) as {
    error?: string;
    source?: "ai" | "local";
    program?: {
      name: string;
      exercises: { name: string; sets: string; reps: string; percent: number | null; lift: string | null }[];
    };
  };
}

describe("describe workout route", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("rejects malformed JSON before attempting any parsing", async () => {
    const response = await POST(
      new Request("http://localhost/api/describe-workout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{not-json",
      }),
    );

    await expect(read(response)).resolves.toEqual({ error: "Send JSON." });
    expect(response.status).toBe(400);
  });

  it("falls back to the deterministic parser when no AI key is configured", async () => {
    vi.stubEnv("OPENAI_API_KEY", "");
    vi.stubEnv("OPENLLM_API_KEY", "");
    vi.stubEnv("OPENLLM_ENDPOINT", "");
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const response = await POST(
      jsonRequest({
        text: "Leg day: five by five squat at eighty percent",
        library: [{ id: "squat", name: "Back Squat", sets: "3", reps: "5", percent: 75, lift: "squat" }],
      }),
    );
    const payload = await read(response);

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(payload.source).toBe("local");
    expect(payload.program?.name).toBe("Leg Day");
    expect(payload.program?.exercises[0]).toMatchObject({
      name: "Back Squat",
      sets: "5",
      reps: "5",
      percent: 80,
      lift: "squat",
    });
  });

  it("normalizes AI output against trusted library fields before returning it", async () => {
    vi.stubEnv("OPENLLM_API_KEY", "test-key");
    vi.stubEnv("OPENLLM_ENDPOINT", "https://llm.example.test/");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  name: "AI Session",
                  exercises: [{ name: "bench press", sets: 4, reps: 6, percent: 400, lift: "not-a-lift" }],
                }),
              },
            },
          ],
        }),
      ),
    );

    const response = await POST(
      jsonRequest({
        text: "bench work",
        library: [{ id: "bench", name: "Bench Press", sets: "5", reps: "5", percent: 75, lift: "bench" }],
      }),
    );
    const payload = await read(response);

    expect(payload.source).toBe("ai");
    expect(payload.program?.name).toBe("AI Session");
    expect(payload.program?.exercises).toHaveLength(1);
    expect(payload.program?.exercises[0]).toMatchObject({
      name: "Bench Press",
      sets: "4",
      reps: "6",
      percent: 75,
      lift: "bench",
    });
  });

  it("returns local parsing when the AI provider fails", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("nope", { status: 503 })));

    const response = await POST(
      jsonRequest({
        text: "Push day: 3x8 bench",
        library: [{ id: "bench", name: "Bench Press", sets: "5", reps: "5", percent: 75, lift: "bench" }],
      }),
    );
    const payload = await read(response);

    expect(payload.source).toBe("local");
    expect(payload.program?.name).toBe("Push Day");
    expect(payload.program?.exercises[0]).toMatchObject({ name: "Bench Press", sets: "3", reps: "8" });
  });
});
