import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";
import type { LibraryExercise } from "@/lib/types";

const request = (body: unknown) =>
  new Request("http://test.local/api/describe-workout", {
    method: "POST",
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

const bench: LibraryExercise = {
  id: "bench-press",
  name: "Bench Press",
  sets: "3",
  reps: "8",
  percent: null,
  lift: "bench",
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("describe-workout API route", () => {
  it("rejects malformed JSON and empty descriptions", async () => {
    const badJson = await POST(request("{not json"));
    expect(badJson.status).toBe(400);
    await expect(badJson.json()).resolves.toEqual({ error: "Send JSON." });

    const empty = await POST(request({ text: "   ", library: [bench] }));
    expect(empty.status).toBe(400);
    await expect(empty.json()).resolves.toEqual({ error: "Describe the workout first." });
  });

  it("falls back to the deterministic parser when no AI key is configured", async () => {
    const response = await POST(
      request({ text: "five by five bench at eighty percent", library: [bench] }),
    );
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload).toMatchObject({
      source: "local",
      program: {
        exercises: [expect.objectContaining({ name: "Bench Press", sets: "5", reps: "5", percent: 80 })],
      },
    });
  });

  it("falls back locally when the AI endpoint fails", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false }));

    const response = await POST(request({ text: "three by five bench", library: [bench] }));
    const payload = await response.json();

    expect(fetch).toHaveBeenCalledWith(
      "https://api.openai.com/v1/chat/completions",
      expect.objectContaining({ method: "POST" }),
    );
    expect(payload.source).toBe("local");
    expect(payload.program.exercises[0]).toMatchObject({ name: "Bench Press", sets: "3", reps: "5" });
  });

  it("normalizes successful AI output into editable draft exercises", async () => {
    vi.stubEnv("OPENLLM_API_KEY", "test-key");
    vi.stubEnv("OPENLLM_ENDPOINT", "https://llm.example.test/");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  name: "AI bench plan",
                  exercises: [
                    { name: "bench press", sets: 5, reps: "3", percent: 87.6, lift: "bench" },
                    { name: "", sets: "10", reps: "10", percent: 500, lift: "squat" },
                  ],
                }),
              },
            },
          ],
        }),
      }),
    );

    const response = await POST(request({ text: "heavy bench day", library: [bench] }));
    const payload = await response.json();

    expect(fetch).toHaveBeenCalledWith(
      "https://llm.example.test/chat/completions",
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: "Bearer test-key" }),
      }),
    );
    expect(payload).toMatchObject({
      source: "ai",
      program: {
        name: "AI bench plan",
        exercises: [expect.objectContaining({ name: "Bench Press", sets: "5", reps: "3", percent: 88, lift: "bench" })],
      },
    });
    expect(payload.program.exercises).toHaveLength(1);
  });
});
