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
  return response.json() as Promise<Record<string, unknown>>;
}

describe("describe-workout API", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.OPENAI_API_KEY;
    delete process.env.OPENLLM_API_KEY;
    delete process.env.OPENLLM_ENDPOINT;
    delete process.env.OPENAI_MODEL;
    delete process.env.OPENLLM_MODEL;
  });

  it("rejects invalid JSON before touching parser or AI work", async () => {
    const response = await POST(
      new Request("http://localhost/api/describe-workout", {
        method: "POST",
        body: "{",
      }),
    );

    await expect(read(response)).resolves.toEqual({ error: "Send JSON." });
    expect(response.status).toBe(400);
  });

  it("falls back to the deterministic parser when no AI key is configured", async () => {
    const response = await POST(
      jsonRequest({
        text: "Leg day: five by five squat at eighty percent",
        library: [{ id: "squat", name: "Back Squat", sets: "3", reps: "8", lift: "squat" }],
      }),
    );

    const payload = await read(response);
    expect(payload.source).toBe("local");
    expect(payload.program).toMatchObject({
      name: "Leg Day",
      exercises: [{ name: "Back Squat", sets: "5", reps: "5", percent: 80, lift: "squat" }],
    });
  });

  it("normalizes successful AI output through the same editable draft shape", async () => {
    process.env.OPENAI_API_KEY = "test-key";
    const fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  name: "AI Push",
                  exercises: [
                    { name: "bench press", sets: 5, reps: 5, percent: 82.6, lift: "bench" },
                    { name: "mystery lift", sets: "", reps: 1000, percent: 500, lift: "snatch" },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetch);

    const response = await POST(
      jsonRequest({
        text: "heavy push day",
        library: [{ id: "bench", name: "Bench Press", sets: "3", reps: "8", lift: "bench" }],
      }),
    );

    const payload = await read(response);
    expect(payload.source).toBe("ai");
    expect(payload.program).toMatchObject({
      name: "AI Push",
      exercises: [
        { name: "Bench Press", sets: "5", reps: "5", percent: 83, lift: "bench" },
        { name: "mystery lift", sets: "3", reps: "1000", percent: null, lift: null },
      ],
    });
    expect(fetch).toHaveBeenCalledWith(
      "https://api.openai.com/v1/chat/completions",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ Authorization: "Bearer test-key" }),
      }),
    );
  });

  it("returns local parser output if the AI provider fails or returns unusable content", async () => {
    process.env.OPENLLM_API_KEY = "test-key";
    process.env.OPENLLM_ENDPOINT = "https://example.invalid/v1/";
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 502 })));

    const response = await POST(jsonRequest({ text: "pull day: 3x12 row" }));

    const payload = await read(response);
    expect(payload.source).toBe("local");
    expect(payload.program).toMatchObject({
      name: "Pull Day",
      exercises: [{ name: "Row", sets: "3", reps: "12" }],
    });
  });
});
