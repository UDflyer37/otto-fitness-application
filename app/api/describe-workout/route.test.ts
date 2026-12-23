import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

const originalEnv = { ...process.env };

const request = (body: unknown) =>
  new Request("http://localhost/api/describe-workout", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });

async function json(response: Response) {
  return (await response.json()) as Record<string, unknown>;
}

describe("POST /api/describe-workout", () => {
  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  it("rejects malformed bodies and empty descriptions", async () => {
    const malformed = await POST(new Request("http://localhost", { method: "POST", body: "not json" }));
    expect(malformed.status).toBe(400);
    await expect(json(malformed)).resolves.toMatchObject({ error: "Send JSON." });

    const empty = await POST(request({ text: "   " }));
    expect(empty.status).toBe(400);
    await expect(json(empty)).resolves.toMatchObject({ error: "Describe the workout first." });
  });

  it("falls back to the local parser without an API key and sanitizes the submitted library", async () => {
    delete process.env.OPENAI_API_KEY;
    delete process.env.OPENLLM_API_KEY;
    delete process.env.OPENLLM_ENDPOINT;

    const response = await POST(
      request({
        text: "five by five bench at eighty percent",
        library: [
          { id: "bench", name: "Bench Press", sets: "4", reps: "6", percent: 72, lift: "bench" },
          { id: 123, name: "", lift: "admin" },
        ],
      }),
    );

    expect(response.status).toBe(200);
    const body = await json(response);
    expect(body).toMatchObject({
      source: "local",
      program: {
        name: "My workout",
        exercises: [expect.objectContaining({ name: "Bench Press", sets: "5", reps: "5", percent: 80, lift: "bench" })],
      },
    });
  });

  it("uses normalized AI output when the model returns a valid workout", async () => {
    process.env.OPENAI_API_KEY = "test-key";
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  name: "AI Push",
                  exercises: [
                    { name: "Bench Press", sets: 5, reps: "5", percent: 75.6, lift: "bench" },
                    { name: "Mystery Move", sets: "", reps: "", percent: 10, lift: "invalid" },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const response = await POST(
      request({
        text: "make a push workout",
        library: [{ id: "bench", name: "Bench Press", sets: "4", reps: "6", percent: 70, lift: "bench" }],
      }),
    );

    expect(response.status).toBe(200);
    await expect(json(response)).resolves.toMatchObject({
      source: "ai",
      program: {
        name: "AI Push",
        exercises: [
          expect.objectContaining({ name: "Bench Press", sets: "5", reps: "5", percent: 76, lift: "bench" }),
          expect.objectContaining({ name: "Mystery Move", sets: "3", reps: "8", percent: null, lift: null }),
        ],
      },
    });
  });

  it("falls back locally when the AI request fails or returns unusable JSON", async () => {
    process.env.OPENLLM_API_KEY = "test-key";
    process.env.OPENLLM_ENDPOINT = "https://example.invalid/v1/";
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ choices: [{ message: { content: "{\"exercises\": []}" } }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const response = await POST(request({ text: "legs day: 3x8 squat" }));

    expect(response.status).toBe(200);
    await expect(json(response)).resolves.toMatchObject({
      source: "local",
      program: {
        name: "Leg Day",
        exercises: [expect.objectContaining({ name: "Squat", sets: "3", reps: "8", lift: "squat" })],
      },
    });
  });
});
